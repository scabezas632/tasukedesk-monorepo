---
# Published on the documentation site by apps/site (Starlight).
title: "Actualizar y volver atrás"
description: "Actualizar el chart y las imágenes, y volver a una versión anterior."
slug: guias/despliegue-en-kubernetes/actualizar-y-volver-atras
sidebar:
  order: 3.06
---

# Actualizar y volver atrás

Cómo pasar a una versión nueva y cómo volver a la anterior. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## Actualizar

Las migraciones de datos funcionan como en [14](../14-operacion/01-actualizar.md) (solo hacia adelante, un candado para que
migre una instancia a la vez, rechazo de una versión anterior). En Kubernetes las corre el Job:

1. Leer las [notas de versión](../17-notas-de-version.md). Desde 0.1.0:
   [Actualizar desde 0.1.0](../17-notas-de-version.md#actualizar-desde-010) (sin valores obligatorios nuevos; las
   métricas, `api.metrics.*`, son opcionales y vienen apagadas).
2. Respaldar: una instantánea a demanda en Atlas (además de la restauración continua) y anotar la hora.
3. Elegir la versión nueva ([16](../16-versiones-y-publicacion.md)) y, si se quiere, verificarla. Si las imágenes se construyen, construirlas y subirlas (paso 1).
4. Comparar `values.yaml` del chart nuevo con el anterior (variables nuevas) y actualizar el archivo de valores.
5. `helm upgrade tasuke-desk oci://ghcr.io/scabezas632/charts/tasuke-desk --version <nueva> -n tasuke -f valores.yaml --timeout 20m --wait`
   (o `chart_version` en Terraform). Las imágenes cambian con el chart; con imágenes construidas, el chart de la copia
   y `--set api.image.tag=<nueva> --set panel.image.tag=<nueva>`.

El Job `…-migrate` aplica las migraciones pendientes **antes** de tocar los Deployments; si termina bien, se despliegan
los pods nuevos uno a uno. Mientras el Job corre, la versión anterior sigue atendiendo: si las notas de versión piden
detener el servicio durante una migración, antes del paso 5
`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0` (el `helm upgrade` vuelve a la
cantidad de réplicas de los valores).

Con el Job activo (`migrations.enabled: true`, por defecto) la API arranca con `MIGRATIONS_AUTO_RUN=false`: solo el Job
migra, y un pod que se recrea (por ejemplo al caer un nodo) no migra por su cuenta. `migrations.apiAutoRun: true` deja
que la API también lo haga; `migrations.enabled: false` quita el Job y la API migra al arrancar, como en Compose (en
ese caso conviene subir `api.startupProbe.failureThreshold`).

**Si el Job falla** (o supera `migrations.activeDeadlineSeconds`), `helm upgrade` falla antes de aplicar ningún otro
objeto: los Deployments no cambian y la versión anterior sigue en marcha. Una migración puede haber quedado aplicada a
medias solo dentro de la que falló: las anteriores quedan registradas y la que falló no. Qué hacer:

1. Leer el motivo: `kubectl logs job/tasuke-desk-migrate -n tasuke` (`migration_failed id=… location=…`). El Job y su
   pod quedan hasta la próxima release a propósito: el chart no los borra al fallar (`backoffLimit: 0`, sin
   reintentos que escondan el error).
2. Decidir según las notas de versión: si la causa es externa (Atlas no responde, falta espacio) se corrige y se repite
   el paso 5, que retoma desde la migración que falló; si la migración dejó datos que la versión anterior no lee, se
   restaura el respaldo del paso 2 (ver «Volver atrás»).
3. Si `helm` terminó por tiempo, el Job puede seguir migrando: esperar a que termine
   (`kubectl get job tasuke-desk-migrate -n tasuke`) antes de reintentar, porque el siguiente `helm upgrade` lo
   reemplaza aunque esté corriendo. `--timeout` debe ser mayor que `migrations.activeDeadlineSeconds` (15 minutos).

No usar `--atomic` (Helm 3) ni `--rollback-on-failure` (Helm 4): no deshacen migraciones y la vuelta automática oculta
el estado fallido que hay que revisar. La release queda en `failed` y el siguiente `helm upgrade` funciona sobre ella.
Si lo que falla es la **primera** instalación, no hay versión anterior: corregir la causa y repetir
`helm upgrade --install` (las migraciones aplicadas quedan registradas y no se repiten). Si `helm` responde que la
release no tiene versiones desplegadas, `helm uninstall tasuke-desk -n tasuke` y volver a instalar: la base, los
Secrets y el bucket quedan fuera del chart y no se tocan.

## Volver atrás

`helm rollback` solo vuelve a los manifiestos anteriores; **no deshace migraciones de datos**. Si la versión nueva
aplicó migraciones que la anterior no conoce, la anterior se niega a arrancar (`MigrationDowngradeError`). Volver atrás
de verdad es:

1. `kubectl scale deployment -n tasuke -l app.kubernetes.io/part-of=tasuke-desk --replicas=0`.
2. Restaurar en Atlas el respaldo del paso 2 de «Actualizar» (o un punto en el tiempo anterior a la actualización) y,
   con versionado, el bucket de adjuntos al mismo momento (ver «Respaldo»).
3. **Si se eliminaron los datos de alguien después del respaldo,** eliminarlos otra vez con las réplicas en 0
   ([abajo](#volver-a-eliminar-después-de-restaurar)).
4. `helm rollback tasuke-desk <revisión> -n tasuke --wait` (el rollback no ejecuta el Job de migraciones). Vuelve a crear
   las réplicas.

`MIGRATIONS_ALLOW_DOWNGRADE=true` (en `api.env`) arranca la versión anterior sin restaurar, solo si las notas de versión
dicen que lee bien esos datos.

### Volver a eliminar después de restaurar

Vale para toda restauración, también sin cambiar de versión. Un respaldo trae de vuelta a quien se eliminó después de hacerlo
([Datos personales](../14-operacion/11-datos-personales.md)), y hay que eliminarlo otra vez **antes de que la API atienda**.
Con las réplicas en 0, un Job con la misma especificación del pod de la API (requiere `jq`):

```bash
kubectl get deployment tasuke-desk-api -n tasuke -o json | jq --arg name tasuke-desk-privacy-reapply '
  {apiVersion: "batch/v1", kind: "Job",
   metadata: {name: $name, namespace: .metadata.namespace},
   spec: {backoffLimit: 0, ttlSecondsAfterFinished: 604800,
     template: {
       metadata: {labels: {"app.kubernetes.io/component": "privacy-reapply"}},
       spec: (.spec.template.spec
         | .restartPolicy = "Never"
         | .containers = [.containers[0]
             | .args = ["privacy", "reapply"]
             | del(.ports, .startupProbe, .livenessProbe, .readinessProbe, .lifecycle)])}}}' \
  | kubectl apply -f -
kubectl logs -n tasuke -f job/tasuke-desk-privacy-reapply
kubectl get job tasuke-desk-privacy-reapply -n tasuke      # Complete: no queda nada de nadie
```

- **Hacerlo con la versión que tiene el rol `privacy`.** El Job usa la imagen del Deployment, así que va antes del
  `helm rollback`. Una versión anterior a las eliminaciones no puede repetirlas.
- **Si el respaldo es de una versión anterior y se queda en la nueva,** correr primero las migraciones: el mismo Job con otro
  nombre y `.args = ["migrate"]`. Si se va a volver a la versión anterior, no: ella no lee una base migrada.
- **Al volver a la anterior, el Job trabaja sobre datos sin migrar.** Revisar en las notas de la versión si alguna migración
  cambió colecciones con datos de personas. Si fue así, `Complete` no alcanza como prueba: conviene quedarse en la nueva,
  migrar y ejecutar el Job ahí.
- **El registro de eliminaciones está en el bucket de adjuntos, y también en la base.** Si solo se restaura la base, el del
  bucket alcanza. Si además se devuelve el bucket a una fecha anterior, o los adjuntos están en GridFS, guardar antes la
  colección `erasure_register` de cada base de organización y devolverla antes del Job
  ([14](../14-operacion/02-respaldo-y-restauracion.md#personas-eliminadas-después-del-respaldo)).
- **Si el Job falla,** su registro dice qué queda, con ids y cantidades. Corregir la causa, borrar el Job y aplicarlo otra vez
  antes de volver a crear las réplicas.
