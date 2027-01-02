---
# Published on the documentation site by apps/site (Starlight).
title: "Valores del chart e instalación"
description: "Pasos 5 y 6: los valores del chart, la casilla de correo y la instalación con Helm."
slug: guias/despliegue-en-kubernetes/valores-e-instalacion
sidebar:
  order: 3.04
---

# Valores del chart e instalación

Los pasos 5 y 6: escribir los valores del chart e instalarlo. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## 5. Valores del chart

Un archivo de valores propio (sin secretos: los valores quedan guardados en el registro de la release). Referencia
completa y comentada: `helm show values` del chart (o `deploy/helm/tasuke-desk/values.yaml`); ejemplo mínimo, con
las imágenes por la caché de extracción de ECR (paso 1) y la etiqueta por defecto, la versión del chart:

```yaml
publicUrl: https://desk.tuempresa.com    # un nombre: /v1 a la API, el resto al panel
# customerPublicUrl: https://academia.tuempresa.com   # opcional: ver «Dirección para clientes»
# statusPublicUrls: [https://status.tuempresa.com]     # opcional: ver «Dominios para las páginas de estado»
# academyPublicUrls: [https://academy.tuempresa.com]   # opcional: ver «Dominios para los portales de la academia»

api:
  image:
    repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-api
  existingSecret: tasuke-api
  # Subredes del ALB y subredes de las que toman dirección los pods del panel; nunca la VPC entera.
  trustedProxies: 10.20.0.0/24,10.20.1.0/24,10.20.16.0/20,10.20.32.0/20
  env:
    # Sin redirectUris: la API usa https://desk.tuempresa.com/auth/oidc/callback.
    AGENT_IDENTITY_PROVIDERS: '[{"kind":"GOOGLE_WORKSPACE","name":"google","displayName":"Google Workspace","clientId":"<client id>.apps.googleusercontent.com","clientSecretVariable":"GOOGLE_CLIENT_SECRET","allowedDomains":["<dominio del Workspace>"]}]'

panel:
  image:
    repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-panel
  env:
    NUXT_AGENT_PROVIDERS: '[{"name":"google","label":"Google Workspace","kind":"GOOGLE_WORKSPACE"}]'

  # Adjuntos en el bucket del paso 4 (ADR-0049). Sin este bloque quedan en MongoDB (GridFS), que en Atlas cuesta más y tiene tope por nivel.
  attachments:
    store: s3
    s3:
      bucket: <bucket del paso 4>
      region: <región>
      prefix: attachments                 # el mismo prefijo que el módulo de Terraform
      kmsKeyId: <ARN de la clave KMS>     # solo si el bucket usa SSE-KMS; si no, SSE-S3

serviceAccount:
  irsaRoleArn: arn:aws:iam::<cuenta>:role/<rol del paso 4>

ingress:
  scheme: internet-facing               # o internal
  certificateArn: arn:aws:acm:<región>:<cuenta>:certificate/<id>   # salida certificate_arn de acm-certificate
  externalDns:
    enabled: true                       # con el módulo external-dns; si no, el registro a mano (paso 6)
```

`deploy/helm/tasuke-desk/ci/single-address-values.yaml` y `ci/port-forward-values.yaml` son ejemplos completos de los
dos modos.

El primer administrador ([13 §6](../13-instalacion/04-arranque-y-verificacion.md#6-primer-administrador): el código de configuración, o
`BOOTSTRAP_ADMIN_*` en `api.env`) y el cliente de Google ([13 §3](../13-instalacion/02-imagenes-dns-y-google.md#3-cliente-oauth-de-google-workspace))
son iguales que en Compose. El chart arma lo que depende de la topología y se niega a renderizar si `api.env` o
`panel.env` lo repiten: `PORT`, `PUBLIC_URL` (o, con `hosts.*`, `API_PUBLIC_URL` y `PROBLEM_TYPE_BASE_URI`),
`CUSTOMER_PUBLIC_URL`, `STATUS_PUBLIC_URLS`, `ACADEMY_PUBLIC_URLS` y `TRUSTED_PROXIES` de la API; `NUXT_TASUKE_API_URL`, `PUBLIC_URL` (o `NUXT_PANEL_ORIGIN`),
`NUXT_SESSION_PASSWORD` y `NUXT_TRUSTED_PROXY_HOPS` del panel; también falla si se definen `publicUrl` y `hosts.*` a la vez, o
ninguno; `MIGRATIONS_AUTO_RUN` (ver «Actualizar»); `ATTACHMENT_STORE` y `ATTACHMENT_S3_*`, que salen de `api.attachments`;
`ARTICLE_VIDEO_*` y `ARTICLE_CAPTIONS_GENERATOR`, que salen de `api.articleVideos`; y, con `clamav.enabled`, `MALWARE_SCANNER`,
`CLAMAV_HOST` y `CLAMAV_PORT`.

**Adjuntos** ([ADR-0049](../adr/0049-adjuntos.md)). `api.attachments.store: s3` guarda los archivos en el bucket con el rol
de la ServiceAccount (IRSA): no hay claves de acceso en ningún valor ni Secret. Con `s3`, el chart exige `bucket` y
`region`; `endpoint` solo hace falta para un almacén compatible con S3 que no es AWS. Los límites (`ATTACHMENT_MAX_*`) y
`ATTACHMENT_EXTRA_TYPES` van en `api.env` ([13](../13-instalacion/03-configuracion.md#adjuntos)). La API prueba el almacén al arrancar y en
cada consulta de preparación (como mucho cada cinco minutos): si al rol le falta `s3:PutObject`, `s3:GetObject` o
`s3:DeleteObject` (o el permiso de la clave KMS), el pod no queda listo y su log dice cuál.

**Antivirus** ([ADR-0193](../adr/0193-antivirus-para-los-adjuntos.md), opcional). `clamav.enabled: true` agrega un ClamAV en un pod
aparte, uno solo para todas las réplicas de la API, y le dice a la API dónde escucha:

- **Memoria:** el nodo necesita 3 GiB libres para él, con un límite de 4 (`clamav.resources`).
- **Disco:** hasta 4 GiB del nodo para desempaquetar lo que analiza (`clamav.tmpSizeLimit`) y 2 GiB para sus firmas. Analiza cuatro
  archivos a la vez y los demás esperan; si se pasara de ese límite, Kubernetes bajaría el pod.
- **Red:** el pod necesita salida HTTPS a `database.clamav.net`, para descargar sus firmas una vez al día. Su puerto no tiene
  contraseña ni cifrado: el chart agrega una NetworkPolicy que solo deja entrar a la API y a `helm test`, y hace falta un cluster que
  las aplique.
- **Arquitectura:** la imagen oficial es solo para `linux/amd64`. Como las de Tasuke, se puede servir desde un registro propio
  (`clamav.image.repository`).
- **Firmas:** vienen en la imagen y cada pod nuevo descarga las que falten. `clamav.signaturesClaim` las guarda en un volumen propio de
  2 GiB, que también conserva las [excepciones](../14-operacion/03-logs.md#antivirus).
- **Reinicios:** actualizar Tasuke no lo reinicia, salvo que la versión cambie algo de su pod, como la imagen de ClamAV o su
  configuración; las notas de esa versión lo dicen. Mientras arranca, alrededor de un minuto, los archivos que mandan los clientes
  esperan bloqueados y los agentes no pueden adjuntar.

`helm test` comprueba que detecte un archivo de prueba y que sus firmas sean recientes. Para usar un ClamAV propio, `clamav.enabled`
queda apagado y `MALWARE_SCANNER` y `CLAMAV_HOST` van en `api.env`. Qué ven las personas, en
[13](../13-instalacion/03-configuracion.md#antivirus).

**Videos de los artículos** ([ADR-0170](../adr/0170-academia-para-clientes.md) §1, opcional).
`api.articleVideos.store: s3`, con `bucket` y `region`, los guarda en un bucket privado, que puede ser el de los adjuntos en
otra carpeta (`prefix`, por defecto `videos`), con el mismo rol. El navegador los sube y los reproduce directo en el bucket, así
que hace falta la regla CORS que agrega `panel_origins` del módulo `attachments-bucket`
([13](../13-instalacion/03-configuracion.md#videos-de-los-artículos) explica las tres condiciones). El pod no depende de este
almacén para quedar listo: `helm test` dice si algo falta.

**Subtítulos de esos videos** ([ADR-0179](../adr/0179-un-video-por-articulo.md) §7, opcional).
`api.articleVideos.captionsGenerator: transcribe` hace que Amazon Transcribe los escriba cuando alguien lo pide en Dojo. Antes hay
que prohibirle a AWS que use los audios, con una política de su organización, y después darle al rol los permisos de
`writes_captions` ([13](../13-instalacion/03-configuracion.md#subtítulos-de-los-videos) explica los tres pasos). El chart se niega a
renderizar si los videos no están en S3 de AWS.

**Proxies de confianza detrás del ALB** ([07](../07-requisitos-no-funcionales.md)). A la API llegan dos saltos que
informan la dirección del visitante en `X-Forwarded-For`: el ALB, desde direcciones de las subredes donde vive
(`target-type: ip`), y el servidor del panel, que llama a la API desde la IP de su pod y reenvía a propósito la
dirección del agente para que el freno del ingreso cuente a cada persona ([09](../09-autenticacion.md)). Hay que confiar
en esos dos y en nada más: quien esté dentro de un rango de confianza puede declarar cualquier dirección y saltarse el
freno o falsear la dirección que queda en la auditoría.

- `api.trustedProxies` (`TRUSTED_PROXIES`, obligatorio): los CIDR de las subredes del ALB (las públicas para
  `internet-facing`, las privadas para `internal`) y los de las subredes de las que toman dirección los pods del panel
  (las de los nodos o, con redes personalizadas del CNI, las de los pods). **Nunca el CIDR de toda la VPC.** Sin el
  panel en la lista, todos los ingresos del panel comparten un solo freno por dirección.
- `api.networkPolicy` (opcional, recomendado): si las subredes del panel también alojan otros pods, cualquiera de ellos
  podría hacerse pasar por un proxy. Con `api.networkPolicy.enabled: true` y las subredes del ALB en
  `api.networkPolicy.allowedCidrs`, a la API solo llegan el panel y el ALB. Necesita un cluster que aplique
  NetworkPolicy (en EKS, el CNI de la VPC con las políticas de red activadas, o Calico).
- `panel.trustedProxyHops` (`NUXT_TRUSTED_PROXY_HOPS`): `1` con el ALB solo (por defecto); `2` si hay CloudFront
  delante del ALB.

**El ALB.** `ingress.scheme` decide si es público (`internet-facing`) o solo accesible desde la red interna
(`internal`; en ese caso el widget y los productos también deben llegar a la API por esa red). Otras opciones:
`ingress.groupName` para compartir un ALB con otras Ingress, `ingress.inboundCidrs` para limitar quién llega,
`ingress.sslPolicy` (por defecto TLS 1.2 y 1.3) e `ingress.annotations` para lo demás (por ejemplo
`alb.ingress.kubernetes.io/wafv2-acl-arn`).

**Actualizaciones sin 502.** Al reemplazar un pod, el controlador lo saca del grupo de destino recién cuando Kubernetes
empieza a terminarlo, y el ALB tarda unos segundos en dejar de enviarle pedidos; después espera a que terminen los que
están en curso (`ingress.deregistrationDelaySeconds`, 15 s; el valor de AWS por defecto, 300 s, solo hace más lentos
los despliegues). Por eso cada contenedor sigue atendiendo `preStopSleepSeconds` (20 s) antes de recibir la señal de
parada, y `terminationGracePeriodSeconds` deja tiempo además para el cierre ordenado. El chart se niega a renderizar si
la espera es menor que el retraso de desregistro o si el plazo de terminación no la supera. La etiqueta
`elbv2.k8s.aws/pod-readiness-gate-inject=enabled` del namespace (paso 6) completa el otro lado: un pod nuevo no cuenta
como listo hasta que el ALB lo considera sano, así que el despliegue no detiene un pod viejo antes de tiempo.

### Dirección para clientes

Opcional ([ADR-0170](../adr/0170-academia-para-clientes.md) §8). `customerPublicUrl` es un origen `https` con un nombre propio,
donde responden las páginas públicas (las de los certificados y las de estado) y nada más. Sin él, responden en la dirección
de la instalación. Conviene definirlo antes de compartir el primer enlace, porque después no se puede corregir
([13](../13-instalacion/03-configuracion.md#dirección-para-clientes)).

- El chart agrega ese nombre a la Ingress, con todas sus rutas hacia la API. Con `ingress.externalDns.enabled`, external-dns
  crea también su registro, si está dentro de su `domain_name`; si no, hay que crearlo a mano hacia el mismo ALB.
- El certificado de `ingress.certificateArn` tiene que cubrir los dos nombres.
- El chart se niega a renderizar si es el nombre de `publicUrl` o de `hosts.*`, o si no es un origen `https` en minúsculas.

**Si más adelante cambia, el nombre anterior tiene que redirigir** mientras haya enlaces que lo usen. Con el ALB alcanza con una
Ingress más, que conserva su registro DNS y un certificado que lo cubra:

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: tasuke-desk-former-customer-address
  namespace: tasuke
  annotations:
    alb.ingress.kubernetes.io/scheme: internet-facing
    alb.ingress.kubernetes.io/group.name: <el de ingress.groupName>   # sin un grupo en común, se crea otro ALB
    alb.ingress.kubernetes.io/listen-ports: '[{"HTTPS":443}]'
    alb.ingress.kubernetes.io/certificate-arn: <ARN del certificado del nombre anterior>
    alb.ingress.kubernetes.io/actions.redirect: >
      {"type":"redirect","redirectConfig":{"host":"academia.tuempresa.com","path":"/#{path}","query":"#{query}","port":"443","protocol":"HTTPS","statusCode":"HTTP_301"}}
spec:
  ingressClassName: alb
  rules:
    - host: cursos.tuempresa.com          # el nombre anterior
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: redirect            # el nombre de la anotación actions.redirect
                port:
                  name: use-annotation
```

### Dominios para las páginas de estado

Opcional ([ADR-0173](../adr/0173-comunicados-y-estado-del-servicio.md) §8). `statusPublicUrls` es una lista de orígenes `https`
donde responden solo las páginas de estado: uno por sistema, o uno que comparten. Cuál usa cada página se elige en el panel
([13](../13-instalacion/03-configuracion.md#dominios-para-las-páginas-de-estado)).

```yaml
statusPublicUrls:
  - https://status.tuempresa.com
  - https://status.ventas.com
```

- El chart agrega cada nombre a la Ingress, con todas sus rutas hacia la API. External-dns crea también su registro, si está
  dentro de su `domain_name`; si no, hay que crearlo a mano hacia el mismo ALB.
- **El certificado tiene que cubrir cada nombre.** Para uno de otro dominio sirve un certificado aparte: `ingress.certificateArn`
  acepta varios, separados por comas.
- El chart se niega a renderizar si un nombre se repite, si ya es el de otra dirección de la instalación o si no es un origen
  `https` en minúsculas.
- **Para cambiar un dominio por otro,** sumar el nuevo sin sacar el anterior y elegirlo en cada página: mientras el anterior siga en
  la lista, sus enlaces llevan al nuevo.

### Dominios para los portales de la academia

Opcional ([ADR-0176](../adr/0176-portal-de-la-academia.md) §2). `academyPublicUrls` es una lista de orígenes `https`, uno por
portal. Cuál usa cada portal se elige en el panel
([13](../13-instalacion/03-configuracion.md#dominios-para-los-portales-de-la-academia)).

```yaml
academyPublicUrls:
  - https://academy.tuempresa.com
```

- **Con un solo portal alcanza con `customerPublicUrl`,** que el portal también puede elegir. Ese nombre no se repite en la lista.
- El registro DNS, el certificado y las comprobaciones del chart son los de los dominios de las páginas de estado.

### Casilla de correo (ADR-0048)

`api.gmail.clientId` activa la conexión de casillas; el resto está en
[Conectar la casilla de soporte (Gmail)](05-producto-gmail-y-slack.md#conectar-la-casilla-de-soporte-gmail).

## 6. Instalar

```bash
kubectl create namespace tasuke
# Recomendado (antes del primer install: solo afecta a los pods nuevos): el controlador agrega una readiness gate y
# el despliegue espera a que el ALB considere sano cada pod nuevo antes de detener uno viejo.
kubectl label namespace tasuke elbv2.k8s.aws/pod-readiness-gate-inject=enabled
# El Secret del paso 3 (ExternalSecret aplicado y sincronizado):
kubectl get secret tasuke-api -n tasuke

helm upgrade --install tasuke-desk oci://ghcr.io/scabezas632/charts/tasuke-desk --version <versión> \
  -n tasuke -f valores.yaml --timeout 20m --wait
```

O con Terraform: `deploy/terraform/example` crea el bucket y su rol, y con `dns_zone_name` la zona, el certificado y
external-dns (paso 4), e instala el chart publicado con `helm_release` (`chart_version`, y el token en
`chart_registry_password`, leído de Secrets Manager) y los mismos valores.

Orden: el Job de migraciones corre primero (en una base vacía aplica las migraciones iniciales), después se crean los
Deployments y el controlador crea el ALB (uno o dos minutos). Al terminar, `helm` imprime las notas del chart: la
dirección, cómo leer el código de configuración, si el DNS y el certificado quedan a cargo de external-dns y ACM, cómo
correr el diagnóstico y qué falta (la dirección de retorno en Google y conectar el buzón en el panel). Luego:

1. **DNS:** con external-dns, nada (el registro aparece solo en uno o dos minutos: `dig +short desk.tuempresa.com`).
   Sin él, leer el nombre del ALB, `kubectl get ingress -n tasuke -o jsonpath='{.items[0].status.loadBalancer.ingress[0].hostname}'`,
   y crear un registro CNAME (o alias en Route 53) del nombre hacia él. Con `hosts.*`, uno por nombre, y otro para la
   dirección para clientes y para cada dominio de las páginas de estado, si los hay.
2. **Primer administrador:** `kubectl logs deploy/tasuke-desk-api -n tasuke | grep installation_setup_code` y abrir
   `<publicUrl>/setup` ([13 §6](../13-instalacion/04-arranque-y-verificacion.md#6-primer-administrador)). Con varias réplicas de la API, cada una
   escribe su código y cualquiera sirve.
3. **Verificar** como en [13 §8](../13-instalacion/04-arranque-y-verificacion.md#8-verificación), cambiando `docker compose ps` por
   `kubectl get pods -n tasuke` (todos `Running` y listos) y los logs por `kubectl logs deploy/tasuke-desk-api -n tasuke`.
4. **Diagnosticar:** `helm test tasuke-desk -n tasuke --logs` corre el rol `doctor` de la imagen en un pod con el entorno,
   los Secrets y la ServiceAccount de la API (su rol de IAM, para probar el bucket) e imprime el informe
   ([14, «Diagnóstico»](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)). Falla si alguna comprobación falla; los avisos no la hacen fallar
   (`doctor.allowWarnings`). El pod queda hasta el próximo `helm test`: `kubectl logs tasuke-desk-doctor -n tasuke`.
   `doctor.helmTest: false` lo quita.
   Las mismas comprobaciones están en el panel, en **Organización › Instalación**
   ([13, «La página Instalación»](../13-instalacion/06-pagina-instalacion-y-primeros-pasos.md#la-página-instalación)).
5. **Respaldar** el Secret `tasuke-desk-generated` (paso 3).

### Sin dominio: port-forward

Para probar sin DNS ni certificado: `publicUrl: http://localhost:3001` e `ingress.enabled: false`
(`deploy/helm/tasuke-desk/ci/port-forward-values.yaml`; `panel.trustedProxyHops: 0` porque no hay proxy delante), en
Google la dirección de retorno `http://localhost:3001/auth/oidc/callback`, y en la máquina propia:

```bash
kubectl port-forward -n tasuke svc/tasuke-desk-panel 3001:80
```

El panel llega a la API dentro del cluster; el widget y los backends de los productos no llegan a la API en este modo.
El chart rechaza `http` fuera de `localhost` o `127.0.0.1`, y una dirección `http` con la Ingress encendida.
