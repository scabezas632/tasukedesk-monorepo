---
# Published on the documentation site by apps/site (Starlight).
title: "Respaldo, logs y salud"
description: "Respaldo, logs, salud, métricas y límites del piloto en un despliegue en Kubernetes."
slug: guias/despliegue-en-kubernetes/operacion
sidebar:
  order: 3.07
---

# Respaldo, logs y salud

La operación diaria en Kubernetes: respaldo, logs, salud y límites del piloto. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## Respaldo

| Qué | Dónde | Respaldo |
|---|---|---|
| Bases `tasuke` y `tasuke_directory` | Atlas | Cloud Backup: instantáneas programadas y restauración continua a un punto en el tiempo |
| Adjuntos (cuando la API los guarde en S3) | Bucket S3 | Versionado del bucket (y, si se quiere, AWS Backup para S3 con restauración a un punto en el tiempo) |
| Secretos del operador | Secrets Manager | Su propia retención; nunca junto a los respaldos de la base |
| Claves generadas (Secret `tasuke-desk-generated`) | El cluster | Exportarlo cifrado al gestor de secretos al instalar ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)); sin copia no se recuperan |
| Valores del chart | Repositorio de infraestructura de la organización | Control de versiones |

- **La base y los adjuntos se restauran juntos, al mismo momento.** Los metadatos de cada adjunto viven en MongoDB y el
  contenido en S3: restaurar solo uno deja adjuntos sin contenido o contenido sin dueño. Con versionado, la retención
  de versiones anteriores (`noncurrent_version_expiration_days`) debe cubrir la de los respaldos de Atlas.
- Atlas restaura sobre el mismo cluster o sobre otro; detener la API antes (paso 1 de «Volver atrás») para que nada
  escriba durante la restauración.
- **Antes de abrir el servicio** hay que volver a eliminar a quien se eliminó después del respaldo:
  [Volver a eliminar después de restaurar](06-actualizar-y-volver-atras.md#volver-a-eliminar-después-de-restaurar).
- Los respaldos tienen datos personales: limitar quién puede restaurar o descargar instantáneas en Atlas.
- Practicar una restauración en un cluster aparte antes de necesitarla, como el simulacro de
  [14](../14-operacion/02-respaldo-y-restauracion.md#simulacro-probado).

### Cambiar el almacén de adjuntos

Pasar de GridFS (el valor por defecto del chart) a S3, o de un bucket a otro, con datos guardados: no basta con cambiar
`api.attachments.store`. Se declara el almacén anterior en `api.attachments.previous`, se copia con el rol
`attachments copy-store` de la imagen en un Job con el ServiceAccount de la API y se verifica con `--verify` antes de
quitarlo. Los valores, el Job y el cierre están en
[Cambiar el almacén de adjuntos](../14-operacion/06-cambiar-el-almacen-de-adjuntos.md#pasos-en-kubernetes).

## Logs

```bash
kubectl logs -n tasuke deploy/tasuke-desk-api -f
kubectl logs -n tasuke deploy/tasuke-desk-panel --since=1h
kubectl logs -n tasuke job/tasuke-desk-migrate
```

- La API escribe en la salida estándar una línea por evento con una clave constante y sin colores; por diseño no
  registra correos, teléfonos, cuerpos de mensajes, tokens ni secretos (regla de oro 7,
  [07](../07-requisitos-no-funcionales.md)). Aun así son registros internos.
- Kubernetes guarda poco y rota solo: para conservarlos, un recolector del cluster (por ejemplo Fluent Bit hacia
  CloudWatch Logs) con la retención que defina la organización.
- Los registros de acceso del ALB (atributo `access_logs.s3.enabled` en `ingress.loadBalancerAttributes`) incluyen la
  IP de cada visitante y la dirección completa que pidió, también la de una página pública con su código: activarlos solo si
  hacen falta y con una retención corta.

## Salud y monitoreo

| Comprobación | Cómo |
|---|---|
| Arranque y vida de la API | Sondas `startupProbe` y `livenessProbe` en `GET /v1/health` (no depende de MongoDB) |
| La API puede atender | Sonda `readinessProbe` y chequeo del ALB en `GET /v1/health/ready` (503 si MongoDB no responde; el motivo en el log: `readiness_check_failed`) |
| El panel responde | Sondas y chequeo del ALB en `GET /login` |
| Estado de los pods | `kubectl get pods -n tasuke`; `kubectl describe pod` muestra sondas que fallan |
| Grupos de destino del ALB | Consola de EC2 › Target groups (los destinos deben estar `healthy`) |

Un monitor externo debería consultar `https://desk.tuempresa.com/v1/health/ready` y `https://desk.tuempresa.com/login`:
también prueba el DNS, el certificado y el ALB. A diferencia de Compose, Kubernetes reinicia un contenedor cuya sonda
de vida falla.

### Métricas

Las métricas operativas de la API (catálogo y alertas sugeridas en [14](../14-operacion/04-salud-y-metricas.md#métricas)) vienen apagadas. Con
`api.metrics.enabled: true`, cada pod de la API las sirve en el puerto `api.metrics.port` (9464), que solo alcanza el
Service sin IP `<release>-api-metrics`: ni el Service de la API, ni el Ingress, ni el ALB lo publican.

```yaml
api:
  metrics:
    enabled: true
    # Anotaciones prometheus.io/scrape, /port y /path en los pods (por defecto, true).
    podAnnotations: true
    # Con el Prometheus Operator (kube-prometheus-stack): un ServiceMonitor. Requiere su CRD.
    serviceMonitor:
      enabled: false
      labels: {}          # lo que elige su serviceMonitorSelector, por ejemplo release: kube-prometheus-stack
    # Con api.networkPolicy.enabled: quién puede leer el puerto de métricas. Vacío: ningún pod del cluster (un
    # Prometheus del cluster no puede leerlas; kubectl port-forward sí, porque entra al pod por el kubelet).
    allowedFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: monitoring
```

Para mirarlas a mano: `kubectl port-forward -n tasuke deploy/tasuke-desk-api 9464` (queda en primer plano) y, en otra
terminal, `curl -s localhost:9464/metrics`.

El chart fija `METRICS_ENABLED`, `METRICS_PORT` y `METRICS_HOST=0.0.0.0`: el Service y el recolector llegan a la
dirección del pod, así que el servidor no puede escuchar en otra (`api.env` no puede cambiarlo y una clave del Secret
`api.existingSecret` no gana). El puerto no puede ser el de la API (3000): el chart lo rechaza al instalar.

Opciones en AWS, de la más simple a la más completa:

- **CloudWatch Container Insights** con la recolección de Prometheus del agente de CloudWatch: descubre los pods por las
  anotaciones `prometheus.io/*` y publica las series como métricas de CloudWatch (con su costo por métrica); las
  alarmas se arman en CloudWatch.
- **Amazon Managed Service for Prometheus** con un recolector administrado (o un agente en el cluster) que lea el
  `ServiceMonitor` o las anotaciones, y **Amazon Managed Grafana** para tableros y alertas.
- **kube-prometheus-stack** dentro del cluster (Prometheus, Alertmanager y Grafana): `serviceMonitor.enabled: true` con
  la etiqueta que su Prometheus selecciona.

Con una réplica, una métrica por pod basta; con más, los gauges de la base informan el mismo valor en cada pod (usar
`max`) y los contadores se suman (`sum(rate(...))`).

## Escala y límites del piloto

- **Una sola réplica de la API** (`api.replicaCount: 1`). Los límites de uso (el freno del ingreso, las consultas
  públicas) se cuentan por proceso: N réplicas dejan pasar N veces cada límite. Durante una actualización conviven un
  momento el pod viejo y el nuevo; el despachador del outbox y el scheduler reclaman su trabajo de forma atómica, así
  que esa superposición es segura.
- El panel no guarda estado (la sesión vive en una cookie sellada): admite más réplicas.
- Con una réplica, un PodDisruptionBudget bloquea el vaciado de nodos o no protege nada: queda apagado. Un vaciado de
  nodo es un corte breve de la API.
- Atlas escala aparte (cambio de tier sin cortes); el tamaño de la base y de las conexiones se vigila en Atlas.
