---
# Published on the documentation site by apps/site (Starlight).
title: "Copiar el kit y crear la configuración"
description: "Paso 4: el instalador o la configuración a mano, la dirección pública, los adjuntos y un MongoDB externo."
slug: guias/instalacion/configuracion
sidebar:
  order: 1.03
---

# Copiar el kit y crear la configuración

El paso 4: copiar el kit al servidor y crear su configuración, con el instalador o a mano. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

Copiar la carpeta `deploy/compose` del repositorio en la misma versión que las imágenes (la etiqueta `vX.Y.Z`) al
servidor, por ejemplo a `/opt/tasuke`. Después, el instalador (recomendado) o la configuración a mano.

## Con el instalador (recomendado)

```bash
cd /opt/tasuke
./scripts/install.sh
```

Pregunta, en orden, y ofrece entre corchetes el valor que toma con Enter:

| Pregunta | Qué escribe |
|---|---|
| Versión a instalar (la del paso 1, sin la `v`) | `TASUKE_VERSION` en `.env` |
| Dirección pública: `https://desk.tuempresa.com`, o `http://localhost:8080` para probar (`http` solo en `localhost` o `127.0.0.1`) | `PUBLIC_URL`, y `HTTP_PORT` o `HTTPS_PORT` si la dirección lleva puerto |
| Correo para la autoridad de certificados (solo con `https`) | `ACME_EMAIL` |
| MongoDB: el replica set del kit, o uno externo (Atlas o propio) con su cadena de conexión | Con uno externo, `COMPOSE_FILE` y `MONGODB_URI` en `.env` ([MongoDB externo](#mongodb-externo)) |
| Ingreso con Google Workspace (opcional ahora): ID y secreto del cliente del paso 3 y dominios del Workspace | `AGENT_IDENTITY_PROVIDERS` y `GOOGLE_CLIENT_SECRET` en `api.env` |
| Cliente de Gmail para la casilla (opcional) | `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` en `api.env` |
| Adjuntos: GridFS (por defecto) o S3, con bucket, región, prefijo, clave KMS y endpoint; y, solo para un servidor fuera de AWS y si se responde que sí, las claves de un usuario de IAM | `ATTACHMENT_*` (y, con claves, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY`) en `api.env` ([Adjuntos](#adjuntos)) |

Los secretos se escriben sin eco y **nunca se muestran**: el resumen final dice solo si están definidos. Ninguna
respuesta puede tener saltos de línea ni otros caracteres de control (se rechazan). El instalador **nunca toma las
credenciales de AWS de quien lo corre** (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, perfiles): las claves de S3 se
escriben solo si se piden explícitamente. Con las respuestas confirmadas prepara `.env`, `api.env` y `panel.env` en
una carpeta temporal, los valida con `docker compose config` y recién entonces los pone en su lugar (permisos `600`;
interrumpido con Ctrl+C, no reemplaza nada), corre `scripts/init.sh` para las contraseñas de MongoDB y las claves de la instalación, valida
con `docker compose config`, pregunta si arranca el servicio (`docker compose up -d --wait`, con `docker login ghcr.io`
hecho antes mientras los paquetes sean privados) y termina con `scripts/next-steps.sh`.

Sin Google, la instalación arranca igual, pero la primera persona reclama la instalación **entrando** con Google: los
pasos que faltan lo recuerdan, y basta completar `AGENT_IDENTITY_PROVIDERS` y `GOOGLE_CLIENT_SECRET` en `api.env` (las
líneas quedan comentadas como modelo) y `docker compose up -d`.

**Sin preguntas**, para automatizar: `--non-interactive`, los valores en opciones o variables de entorno, y los secretos
**solo** en variables de entorno (una opción los dejaría a la vista en la lista de procesos). Las claves de S3 van en
`--s3-access-key-id` y `TASUKE_S3_SECRET_ACCESS_KEY`, nunca en las variables `AWS_*` propias. `./scripts/install.sh --help`
lista todo.

```bash
MONGODB_URI='mongodb+srv://tasuke:…@cluster0.abcde.mongodb.net/tasuke?retryWrites=true&w=majority' \
GOOGLE_CLIENT_SECRET='…' \
./scripts/install.sh --non-interactive --start \
  --tasuke-version 1.4.2 --public-url https://desk.tuempresa.com --acme-email operaciones@tuempresa.com \
  --mongo external --google-client-id 1234-abc.apps.googleusercontent.com --google-domains tuempresa.com
```

**No pisa una instalación.** Si ya existe `.env`, `api.env` o `panel.env`, se niega sin tocar nada (código de salida
2). Con `--force` los vuelve a escribir a partir de las respuestas, pero conserva del `.env` anterior el nombre de la
base, los usuarios, las contraseñas de MongoDB y la clave del replica set (la base ya los usa), `TASUKE_REGISTRY` y
`TASUKE_EDGE_SUBNET`, y la topología de MongoDB: con una base externa, su `MONGODB_URI` y `COMPOSE_FILE` (con lo que se
le haya agregado, como `compose.build.yaml`) siguen salvo que se elija otra (`--mongo`, `MONGODB_URI` o la respuesta a la
pregunta, que la ofrece por defecto). Nunca reemplaza `api.secrets.env` ni `panel.secrets.env`. Lo demás que se haya editado a mano en esos tres archivos se pierde: copiarlo
antes. Códigos de salida: 0 terminado, 1 falló un paso (por ejemplo `docker compose config` o el arranque), 2 rechazado
(configuración existente, o un valor que falta o no es válido).

`deploy/compose/ci/install-smoke.sh` prueba el instalador en una copia del kit (respuestas por tubería, sin preguntas,
`--force` con MongoDB externo, rechazos) y corre en CI.

## A mano

```bash
cd /opt/tasuke
./scripts/init.sh
```

El script crea `.env` (lo lee Compose), `api.env` (la API) y `panel.env` (el panel) a partir de sus ejemplos, genera
las contraseñas de MongoDB dentro de `.env` y escribe **una sola vez** las claves de la instalación en
`api.secrets.env` y `panel.secrets.env` (permisos `600`). Nunca sobrescribe un archivo ni un valor que ya existe:
correrlo de nuevo no cambia nada. Ninguno de estos archivos se guarda en git (el `.gitignore` del kit los excluye).

Quedan por completar los valores entre `<` y `>`:

- `.env`: `TASUKE_VERSION` con la versión del paso 1 (sin la `v`), `PUBLIC_URL` (solo el origen, por ejemplo
  `https://desk.tuempresa.com`) y `ACME_EMAIL`.
- `api.env`: en `AGENT_IDENTITY_PROVIDERS`, el `clientId` del paso 3 y el dominio del Workspace en `allowedDomains`
  (sin `redirectUris`: la API usa `<PUBLIC_URL>/auth/oidc/callback`); en `GOOGLE_CLIENT_SECRET`, el secreto del
  cliente. Opcional en cualquier entrada: `accountManagementUrl`, el enlace donde cada agente gestiona su cuenta en el
  proveedor. Debe ser `https`, sin usuario ni contraseña y de 2048 caracteres como máximo; vacío equivale a no tenerlo.
  En las entradas de Google, sin él se usa `https://myaccount.google.com` (ver [09](../09-autenticacion.md)).
- `panel.env`: nada; `NUXT_AGENT_PROVIDERS` ya trae el botón de respaldo de Google.

La API se niega a arrancar si un secreto conserva el valor de ejemplo, y el error nombra la variable (nunca el valor).

El Compose arma lo que depende de la topología: `MONGODB_URI` (con el usuario propio de la API), `PUBLIC_URL` para la
API y el panel, `TRUSTED_PROXIES`, `NUXT_TASUKE_API_URL` y `NUXT_TRUSTED_PROXY_HOPS`. No se escriben en los archivos.

## Una sola dirección: qué se deriva y qué gana

Con `PUBLIC_URL` (solo en el modo `single`; la API no arranca con ella en modo `hosted`, y el panel tampoco junto con
`NUXT_PANEL_BASE_URL`), cuando la variable explícita no está definida:

| Variable | Valor derivado |
|---|---|
| `API_PUBLIC_URL` (API) | `<PUBLIC_URL>` (las rutas de la API ya empiezan por `/v1`) |
| `PROBLEM_TYPE_BASE_URI` (API) | `<PUBLIC_URL>/problems` |
| `redirectUris` de una entrada OIDC o Google de `AGENT_IDENTITY_PROVIDERS` que no la declara | `[<PUBLIC_URL>/auth/oidc/callback]` |
| `NUXT_PANEL_ORIGIN` (panel) | `<PUBLIC_URL>` |
| `GMAIL_OAUTH_REDIRECT_URI` (API, casilla de correo) | `<PUBLIC_URL>/mailboxes/callback` |

La variable explícita gana siempre. `PUBLIC_URL` es `https`, o `http` solo en `localhost` o `127.0.0.1`. La lista
completa está en [09](../09-autenticacion.md#panel-en-local-appsadmin).

## Dirección para clientes

Opcional. Es un nombre aparte para las páginas públicas, que abre cualquiera que tenga el enlace:

- la de un certificado de la academia, si su dueño lo hace público ([ADR-0170](../adr/0170-academia-para-clientes.md) §7 y §8);
- las de estado, que enciende la administración de la organización en Tasuke Shirase
  ([ADR-0173](../adr/0173-comunicados-y-estado-del-servicio.md) §8). Pueden tener además
  [dominios propios](#dominios-para-las-páginas-de-estado).

Sin configurar nada, esos enlaces empiezan con `PUBLIC_URL`. Con este nombre no muestran la dirección del panel. En él no
responde nada más, salvo un [portal de la academia](#dominios-para-los-portales-de-la-academia) si lo elige, y las rutas de la
API que usa la academia, que piden siempre el token de un cliente, haya o no un portal.

1. Crear el registro DNS de ese nombre hacia el mismo servidor y esperar a que resuelva
   (`dig +short academia.tuempresa.com`).
2. En `.env`:

   ```bash
   CUSTOMER_PUBLIC_URL=https://academia.tuempresa.com
   ```

   Va solo el origen, sin barra al final y con un nombre distinto del de `PUBLIC_URL`. Es `https`, o `http` solo en
   `localhost` o `127.0.0.1`. Con otro valor la API no arranca, y su registro dice qué variable corregir.
3. `docker compose up -d`. Caddy obtiene el certificado TLS de ese nombre y le manda todos sus pedidos a la API.
4. `docker compose run --rm api doctor`: la comprobación «Dirección para clientes» dice si el nombre resuelve y si su
   certificado TLS sirve.

El instalador no la pregunta, y `./scripts/install.sh --force` la conserva.

**Conviene definirla antes de compartir el primer enlace:** antes de que un producto encienda «Certificados con enlace público» en
Tasuke Dojo, o de que se encienda una página de estado en Tasuke Shirase. Un enlace ya compartido no se puede corregir:

- **Los que empiezan con `PUBLIC_URL` siguen sirviendo:** la API los lleva a la dirección nueva.
- **Si la dirección para clientes cambia, la anterior tiene que redirigir.** Escribir la nueva en `.env`, copiar
  `sites/former-customer-address.caddy.example` como `sites/former-customer-address.caddy` con el nombre anterior, y correr
  `docker compose up -d` y `docker compose restart caddy`. El registro DNS del nombre anterior tiene que seguir apuntando al
  servidor mientras haya enlaces que lo usen.
- **Si se quita, también:** en esa copia va el valor de `PUBLIC_URL`, sin barra al final, en lugar de `{$CUSTOMER_SITE}`.

## Dominios para las páginas de estado

Opcional ([ADR-0173](../adr/0173-comunicados-y-estado-del-servicio.md) §8). Las páginas de estado de Tasuke Shirase pueden
responder en nombres propios, donde no responde nada más. Hay dos formas, y se pueden combinar:

| Para tener | En `STATUS_PUBLIC_URLS` | En el panel, en «Cambiar» |
|---|---|---|
| Un dominio por sistema, como `status.ventas.com` | Uno por sistema | Cada página con el suyo, «El dominio solo» |
| Un dominio que comparten, como `status.tuempresa.com/ventas` | Uno | Cada página con ese, «Con un final»; la general puede tenerlo solo |

1. Crear el registro DNS de cada nombre hacia el mismo servidor y esperar a que resuelva
   (`dig +short status.tuempresa.com`).
2. En `.env`, todos en una línea y con un espacio después de cada coma:

   ```bash
   STATUS_PUBLIC_URLS=https://status.tuempresa.com, https://status.ventas.com
   ```

   Cada uno sigue las reglas de la dirección para clientes: solo el origen, sin barra al final, y con un nombre que ninguna otra
   dirección de la instalación usa.
3. `docker compose up -d`. Caddy obtiene el certificado TLS de cada nombre y le manda todos sus pedidos a la API. Si la lista
   tiene un error, la API no arranca, y Caddy puede no arrancar tampoco: el registro de la API dice qué corregir.
4. `docker compose run --rm api doctor`: «Dominios de las páginas de estado» dice si cada nombre resuelve y si su certificado TLS
   sirve.
5. En el panel, en Tasuke Shirase › Página de estado, el administrador de la organización le da a cada página su dominio. Una que
   todavía no se encendió ya propone uno.

El instalador no los pregunta, y `./scripts/install.sh --force` los conserva.

**Los enlaces ya compartidos:**

- **Los que una página tenía antes siguen sirviendo:** llevan a su dominio mientras esté encendida.
- **Para cambiar un dominio por otro,** sumar el nuevo sin sacar el anterior, y elegirlo en cada página. Los enlaces con el
  anterior llevan al nuevo mientras los dos estén en la lista.
- **Si se saca uno que una página usa,** los enlaces con ese dominio dejan de servir. La página vuelve a responder en la dirección
  para clientes o, si no hay, en `PUBLIC_URL`. Si el dominio vuelve a la lista, la página vuelve a él.

## Dominios para los portales de la academia

Opcional ([ADR-0176](../adr/0176-portal-de-la-academia.md) §2). Un portal es la academia de un producto, o de un grupo de
productos, en un dominio de la empresa, donde el cliente entra con la cuenta que ya tiene. Siempre necesita un dominio propio:
en `PUBLIC_URL` está la sesión del equipo.

| Para tener | Qué configurar |
|---|---|
| Un solo portal | La [dirección para clientes](#dirección-para-clientes), por ejemplo `https://academy.tuempresa.com`. Los certificados públicos usan el mismo nombre |
| Varios portales, o uno en un nombre aparte | `ACADEMY_PUBLIC_URLS`, con uno por portal |

1. Crear el registro DNS de cada nombre hacia el mismo servidor y esperar a que resuelva
   (`dig +short academy.tuempresa.com`).
2. En `.env`, todos en una línea y con un espacio después de cada coma:

   ```bash
   ACADEMY_PUBLIC_URLS=https://academy.tuempresa.com, https://academy.otramarca.com
   ```

   Siguen las reglas de los dominios de las páginas de estado. **La dirección para clientes no se repite aquí:** un portal ya la
   puede elegir, y con el mismo nombre dos veces ni la API ni Caddy arrancan.
3. `docker compose up -d`. Caddy obtiene el certificado TLS de cada nombre.
4. `docker compose run --rm api doctor`: «Dominios de los portales de la academia» dice si cada nombre resuelve y si su
   certificado TLS sirve.
5. En el panel, en Tasuke Dojo › Configuración › Portal de la academia, el administrador elige el dominio y enciende el portal.
   Antes hace falta la página del producto que identifica al cliente: la guía trae un
   [ejemplo para copiar](../06-integraciones.md#portal-de-la-academia).

El instalador no los pregunta, y `./scripts/install.sh --force` los conserva. Si se saca de la lista uno que un portal usa, ese
portal deja de responder hasta que se elija otro.

## Adjuntos

Por defecto los archivos se guardan en MongoDB (GridFS, en la base de la organización): no hace falta nada más y el
respaldo de la base los incluye, pero el disco de MongoDB crece con ellos (hay que dimensionarlo). Para guardarlos en un
bucket S3 privado, en `api.env`:

| Variable | Valor |
|---|---|
| `ATTACHMENT_STORE` | `gridfs` (por defecto) o `s3` |
| `ATTACHMENT_S3_BUCKET`, `ATTACHMENT_S3_REGION` | Obligatorias con `s3` |
| `ATTACHMENT_S3_PREFIX` | Carpeta de la instalación en el bucket (por defecto `attachments`) |
| `ATTACHMENT_S3_KMS_KEY_ID` | Opcional: cifrado SSE-KMS con esa clave; sin ella, SSE-S3 |
| `ATTACHMENT_S3_ENDPOINT` | Opcional: un almacén compatible con S3 (MinIO u otro), con direcciones por ruta |
| `ATTACHMENT_MAX_FILE_BYTES`, `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_FILES_PER_MESSAGE` | Opcionales: los límites (10 MB, 25 MB, 18 MB y 10 por defecto) |
| `ATTACHMENT_MAX_CUSTOMER_BYTES` | Opcional: el tamaño total de los archivos que manda un cliente en un mensaje, por correo, desde el widget o en la página de los campos que faltan, y el máximo de cada uno ([ADR-0162](../adr/0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md)); sin ella, los límites de los demás mensajes. Recomendado: `36700160` (35 MB), con al menos 1,5 GiB de memoria para la API. No puede ser menor que `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES` ni mayor que 50 MB |
| `ATTACHMENT_MAX_FIELD_FILES` | Opcional: cuántos archivos tienen entre todos los campos de archivo de un ticket (ADR-0143); 10 por defecto, 100 como máximo. Es aparte del límite de un mensaje |
| `ATTACHMENT_MAX_FIELD_BYTES` | Opcional: el tamaño total de esos archivos; 25 MiB por defecto. Es aparte de los límites de un mensaje. El proxy de la API tiene que aceptar envíos de ese tamaño, para la página donde el cliente completa los campos (ADR-0145) |
| `ATTACHMENT_EXTRA_TYPES` | Opcional, bajo la responsabilidad de la instalación: `zip` para aceptar archivos comprimidos y `mpp` para aceptar archivos de Microsoft Project, que pueden llevar macros (ADR-0162), y `xls` para aceptar los Excel de antes de 2007, solo si no tienen macros ni contraseña ([ADR-0180](../adr/0180-excel-antiguo-sin-macros.md)). Con los tres: `zip,mpp,xls` |
| `CUSTOMER_UPLOAD_RATE_LIMIT`, `CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS` | Opcionales: cuántos archivos puede subir un contacto desde el widget en cada ventana (30 cada 600 segundos por defecto, contados en MongoDB para todas las réplicas; pasado el límite responde 429) ([ADR-0111](../adr/0111-adjuntos-del-cliente-desde-el-widget.md)) |
| `CUSTOMER_MAX_PENDING_UPLOADS` | Opcional: cuántos archivos puede tener un contacto subidos y todavía sin enviar con un mensaje (20 por defecto; pasado el límite responde 422) |
| `MALWARE_SCANNER` | Opcional: `none` (por defecto, los adjuntos no se analizan) o `clamav`. Ver [Antivirus](#antivirus) |
| `CLAMAV_HOST`, `CLAMAV_PORT` | Dónde escucha `clamd`, sin `tcp://`. El host es obligatorio con `clamav`; el puerto es 3310 por defecto. Ese puerto no tiene contraseña ni cifrado: solo la API debe alcanzarlo |
| `CLAMAV_TIMEOUT_MS` | Opcional: cuánto espera la API por cada archivo, en milisegundos (30000 por defecto, entre 1000 y 600000) |

No se escriben claves de acceso si el servidor tiene un rol: el SDK usa su cadena de credenciales por defecto (en EKS, el
rol del pod por IRSA; en EC2, el perfil de instancia, con IMDSv2 y un límite de saltos de 2 para que lo alcance un
contenedor). En un servidor fuera de AWS, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` en `api.env` (el instalador las
pregunta), de un usuario de IAM con solo estos permisos y sin acceso a la consola. El rol (o el usuario) necesita `s3:PutObject`, `s3:GetObject` y `s3:DeleteObject` sobre `<bucket>/<prefijo>/*` (y `kms:GenerateDataKey` y
`kms:Decrypt` con una clave KMS); no necesita listar el bucket. Si falta un permiso, `GET /v1/health/ready` responde 503 y
el log de la API dice cuál (`attachment_store_probe_failed code=S3_PUT_OBJECT_DENIED permission=s3:PutObject`).

**Cambiar de almacén con adjuntos guardados** (de GridFS a S3, de S3 a GridFS o entre buckets) no se hace solo con
`ATTACHMENT_STORE`: los adjuntos existentes quedarían sin contenido. Se sigue
[Cambiar el almacén de adjuntos](../14-operacion/06-cambiar-el-almacen-de-adjuntos.md), que usa estas variables solo
durante el cambio:

| Variable | Valor |
|---|---|
| `ATTACHMENT_STORE_PREVIOUS` | `gridfs` o `s3`: el almacén del que se sale. Sin valor, no hay cambio en curso. No puede ser el vigente |
| `ATTACHMENT_PREVIOUS_S3_BUCKET`, `_REGION`, `_PREFIX`, `_KMS_KEY_ID`, `_ENDPOINT` | Como las `ATTACHMENT_S3_*`, para un anterior `s3` |

## Antivirus

Opcional y apagado por defecto: analiza con ClamAV cada adjunto antes de que alguien pueda descargarlo o enviarlo
([ADR-0193](../adr/0193-antivirus-para-los-adjuntos.md)). Los archivos nunca salen del servidor.

El kit trae ClamAV listo en `compose.clamav.yaml`. Antes de encenderlo, el servidor necesita **4 GB de memoria más**: ClamAV usa
cerca de 1 GB en reposo y casi 2 GB mientras carga sus firmas nuevas. También necesita salida HTTPS a `database.clamav.net`, para
descargarlas una vez al día.

1. En `.env`, agregar el archivo al final de la lista (sin otros archivos, queda así):

   ```bash
   COMPOSE_FILE=compose.yaml:compose.clamav.yaml
   ```

2. Arrancarlo: `docker compose up -d`. La primera vez tarda unos 20 segundos en estar listo.
3. Comprobarlo: `docker compose run --rm api doctor`. La línea «Antivirus» dice que detecta el archivo de prueba y de cuándo son sus
   firmas.

`compose.clamav.yaml` ya define `MALWARE_SCANNER`, `CLAMAV_HOST` y `CLAMAV_PORT`: no hace falta repetirlos en `api.env`.

Qué cambia para las personas:

| El archivo | Qué pasa |
|---|---|
| Está limpio | Se descarga y se envía como siempre |
| Está infectado | Un cliente no puede subirlo. Si llegó por correo, o si se analizó después de subirlo, el ticket se abre igual y el archivo queda bloqueado. El cliente lee «No pudimos aceptar este archivo» |
| No se puede analizar | Se descarga y se envía, con el aviso «No se pudo analizar» junto a su nombre. Descargarlo pide confirmación al agente y al cliente ([ADR-0195](../adr/0195-confirmar-la-descarga-de-un-archivo-sin-revisar.md)) |
| Llega mientras ClamAV no responde | Por correo o subido por un cliente, el ticket se abre y el archivo espera bloqueado hasta que vuelva. El cliente lee «Estamos revisando este archivo» ([ADR-0194](../adr/0194-cuarentena-para-los-archivos-de-los-clientes.md)). Un agente que sube uno recibe un error para reintentar |

Los adjuntos que ya estaban guardados no se analizan.

**Con un ClamAV propio**, sin `compose.clamav.yaml`: `MALWARE_SCANNER=clamav` y `CLAMAV_HOST` en `api.env`. Su `clamd.conf` tiene que
llevar `AlertEncrypted yes` y `AlertExceedsMax yes`: sin esas dos opciones responde que un archivo con contraseña está limpio, y el
panel diría «Analizado» de algo que nadie pudo abrir. También importan sus límites, y `clamav/clamd.conf`, en el kit, sirve de
ejemplo:

- `StreamMaxLength` y `MaxScanSize` tienen que superar los 50 MB.
- `MaxFileSize` tiene que ser **mayor que `MaxScanSize`**. Al revés, ClamAV saltea sin avisar un archivo muy grande escondido
  dentro de un `zip` o de un documento de Word, y responde que el conjunto está limpio. `doctor` no lo comprueba.

Un falso positivo, las alertas y los registros están en [Antivirus](../14-operacion/03-logs.md#antivirus) de la guía de operación.

## Videos de los artículos

Opcional. Con un almacén para ellos, los artículos de Tasuke Dojo pueden llevar videos
([ADR-0170](../adr/0170-academia-para-clientes.md) §1). Sin él, el editor no ofrece subirlos y el resto de la academia
funciona igual. Hace falta un bucket S3 privado, o un servicio compatible: puede ser el de los adjuntos, en otra carpeta. En
`api.env`:

| Variable | Valor |
|---|---|
| `ARTICLE_VIDEO_STORE` | `s3`. Sin valor, no se suben videos |
| `ARTICLE_VIDEO_S3_BUCKET`, `ARTICLE_VIDEO_S3_REGION` | Obligatorias con `s3` |
| `ARTICLE_VIDEO_S3_PREFIX` | Carpeta de los videos en el bucket (por defecto `videos`) |
| `ARTICLE_VIDEO_S3_KMS_KEY_ID` | Opcional: cifrado SSE-KMS con esa clave; sin ella, el que tenga el bucket |
| `ARTICLE_VIDEO_S3_ENDPOINT` | Opcional: un almacén compatible con S3, en una dirección `https` a la que lleguen los navegadores del equipo y de los clientes |

Un video no pasa por la API: el navegador lo sube y lo reproduce directo en el almacén, con direcciones que firma la API y
que duran una hora como máximo. Por eso hacen falta tres cosas más:

1. **Los permisos** de los adjuntos (`s3:PutObject`, `s3:GetObject` y `s3:DeleteObject`), también sobre
   `<bucket>/<carpeta de los videos>/*`.
2. **Una regla CORS en el bucket**, para que el panel pueda subir los videos (`PUT`) y leerlos al sumarles el audio de otro
   idioma (`GET`):

   ```json
   [
     {
       "AllowedOrigins": ["https://desk.tuempresa.com"],
       "AllowedMethods": ["PUT", "GET"],
       "AllowedHeaders": ["content-type", "if-none-match", "x-amz-server-side-encryption", "x-amz-server-side-encryption-aws-kms-key-id"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   El origen es `PUBLIC_URL`, sin barra final. Los dos últimos encabezados solo hacen falta con `ARTICLE_VIDEO_S3_KMS_KEY_ID`.
3. **La CSP de la página donde está la academia**, si tiene una: `media-src` con la dirección del almacén
   (`https://<bucket>.s3.<región>.amazonaws.com`, o la de `ARTICLE_VIDEO_S3_ENDPOINT`).

`doctor` sube, lee y borra un archivo de prueba con esas direcciones, y le pregunta al bucket si el panel puede subir y
leer ([Diagnóstico](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)).

- **Cuánto ocupan:** cada video se guarda en hasta tres calidades, unos 70 MB por minuto entre todas.
- **Quién los convierte:** el navegador de quien los sube, así que el servidor no necesita más memoria ni CPU. Conviene Chrome
  o Edge en su última versión; en Linux no convierten el sonido, que ya tiene que ser AAC. Un navegador que no puede lo dice y
  no sube nada.

## Subtítulos de los videos

Opcional. Los subtítulos se suben en un archivo `.vtt` o `.srt` sin configurar nada. Con un servicio que los escriba, Dojo ofrece
además «Generar» ([ADR-0179](../adr/0179-un-video-por-articulo.md) §7). Lo pide una persona, video por video, y alguien los
revisa antes de publicarlos. El único servicio por ahora es Amazon Transcribe, y necesita los videos en S3 de AWS: con un almacén
compatible (`ARTICLE_VIDEO_S3_ENDPOINT`) la API no arranca.

1. **Antes de conectarlo, prohíba que AWS use los audios.** Si nadie le dice que no,
   [los usa para mejorar el servicio](https://docs.aws.amazon.com/transcribe/latest/dg/opt-out.html). Se prohíbe con una política de
   AWS Organizations, desde la cuenta que administra la organización. Active ahí las políticas de exclusión de servicios de IA
   («AI services opt-out policies»), cree una con este contenido y asóciela a la raíz, o a la cuenta donde está Tasuke Desk:

   ```json
   { "services": { "transcribe": { "opt_out_policy": { "@@assign": "optOut" } } } }
   ```

   Con `default` en lugar de `transcribe` vale para todos los servicios de IA de AWS. AWS borra además lo que ya había guardado
   para eso. Tasuke Desk no puede poner esta política ni comprobarla. Desde la cuenta donde está instalado, la que rige se ve con:

   ```bash
   aws organizations describe-effective-policy --policy-type AISERVICES_OPT_OUT_POLICY
   ```

2. **Dele al rol de la API tres permisos más.** En Terraform, `writes_captions = true` en el módulo `attachments-bucket`. A mano:

   | Permiso | Recurso |
   |---|---|
   | `transcribe:StartTranscriptionJob` | `*` (AWS no deja limitarlo) |
   | `transcribe:GetTranscriptionJob`, `transcribe:DeleteTranscriptionJob` | `arn:aws:transcribe:<región>:<cuenta>:transcription-job/tasuke-*` |

3. **Actívelo** en `api.env` con `ARTICLE_CAPTIONS_GENERATOR=transcribe` y reinicie la API.

`doctor` prueba los tres permisos con un video que no existe
([Diagnóstico](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)).

- **Qué sale de su cuenta:** nada va a otro proveedor. Transcribe lee del bucket la versión más liviana del video, en la región de
  `ARTICLE_VIDEO_S3_REGION`, que tiene que ofrecer el servicio. Lo que escribe queda en un almacenamiento de AWS hasta que la API lo
  recoge y borra el trabajo.
- **Cuánto tarda y cuánto cuesta:** minutos, y [USD 0,006 por minuto de video](https://aws.amazon.com/transcribe/pricing/)
  (consultado el 2026-12-29). Lo que no terminó en dos horas se da por perdido.
- **En qué idiomas:** español de América e inglés de Estados Unidos, según el idioma en que se escribe el artículo. En una traducción
  aparece solo si tiene su propio audio.
- **Con el bucket cifrado con una clave propia (SSE-KMS):** la documentación de AWS no dice con qué permisos lee Transcribe un
  archivo así, y no lo probamos. Genere los subtítulos de un video antes de contárselo al equipo.

## MongoDB externo

En lugar del servicio `mongo` del kit, la API puede usar un MongoDB externo: un cluster de MongoDB Atlas (los requisitos
del cluster, del usuario y de la red están en [15 §2](../15-despliegue-en-kubernetes/02-imagenes-atlas-y-secretos.md#2-mongodb-atlas)) o un replica set
propio. El instalador lo configura; a mano, en `.env`:

```bash
COMPOSE_FILE=compose.yaml:compose.external-mongo.yaml
MONGODB_URI='mongodb+srv://<usuario>:<contraseña>@<cluster>.<id>.mongodb.net/tasuke?retryWrites=true&w=majority&appName=tasuke-desk'
```

- `compose.external-mongo.yaml` deja fuera el servicio `mongo` y entrega `MONGODB_URI` a la API. `COMPOSE_FILE` en `.env`
  hace que todos los comandos de Compose lo usen; con imágenes propias, los tres:
  `COMPOSE_FILE=compose.yaml:compose.external-mongo.yaml:compose.build.yaml`.
- La cadena va entre comillas simples (Compose la toma literal, aunque la contraseña tenga `$`), en una línea, y nombra
  la base de la organización (`/tasuke`); el directorio es `<base>_directory`. El usuario necesita `readWrite` sobre las
  dos y nada más.
- El servidor tiene que estar permitido en el acceso de red de la base: en Atlas, su IP pública en la lista de acceso
  (nunca `0.0.0.0/0`).
- Los valores `MONGO_*` de `.env` quedan sin uso. `scripts/backup.sh` y `scripts/restore.sh` trabajan sobre el servicio
  del kit: con una base externa, el respaldo es el del proveedor (en Atlas, Cloud Backup con restauración continua,
  [15 «Respaldo»](../15-despliegue-en-kubernetes/07-operacion.md#respaldo)). Los secretos del kit se respaldan igual
  ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)).
