---
# Published on the documentation site by apps/site (Starlight).
title: "Instalación autohospedada (piloto)"
description: "Instalar Tasuke Desk en un servidor propio con Docker Compose: requisitos, DNS, Google Workspace, secretos, primer administrador, verificación y la casilla de Gmail."
slug: guias/instalacion
sidebar:
  order: 1
  label: Instalación con Docker Compose
---

# 13 — Instalación autohospedada (piloto)

Guía para instalar Tasuke Desk en un servidor propio con Docker Compose, con el kit de `deploy/compose`. Es la
instalación de referencia del perfil liviano ([ADR-0031](adr/0031-perfiles-de-instalacion.md)) para una sola
organización (modo `single`, [ADR-0030](adr/0030-workspace-multi-tenant.md)). La operación diaria (actualizar,
respaldar, restaurar, logs y salud) está en [14](14-operacion.md). Para Kubernetes en AWS (EKS, MongoDB Atlas, ALB
con ACM), con las mismas imágenes, ver [15](15-despliegue-en-kubernetes.md).

## La ruta corta

La instalación propia pide lo mínimo ([ADR-0052](adr/0052-instalacion-sin-friccion.md)):

1. **Un registro DNS** que apunte al servidor (por ejemplo `desk.tuempresa.com`); Caddy obtiene el certificado solo.
2. **El cliente OAuth de Google** (ID y secreto), con la dirección de retorno `https://desk.tuempresa.com/auth/oidc/callback`.
3. **`./scripts/install.sh`** en el kit (recomendado): pregunta la versión, la dirección, MongoDB (el del kit o uno
   externo como Atlas), Google, la casilla de Gmail y dónde guardar los adjuntos; escribe los archivos de
   configuración, genera las contraseñas de MongoDB y las claves de la instalación, valida todo con
   `docker compose config` y, si se le pide, arranca el servicio. Al terminar imprime los pasos que faltan con los
   valores de la instalación (`./scripts/next-steps.sh` los repite cuando haga falta). La vía manual
   (`./scripts/init.sh` y completar los archivos a mano) sigue disponible: [paso 4](#4-copiar-el-kit-y-crear-la-configuración).
4. **`docker compose up -d --wait`** (si el instalador no lo hizo), y `docker compose run --rm api doctor` para revisar
   la instalación ([14](14-operacion.md#diagnóstico)).
5. **Abrir `https://desk.tuempresa.com`**, seguir «¿Primera vez? Configurar Tasuke», escribir el código de
   configuración que la API dejó en su log (`docker compose logs api | grep installation_setup_code`) y entrar con
   Google: esa persona queda como administradora de la organización.

Los pasos detallados siguen. Para probar sin dominio, en la propia máquina, ver
[Prueba sin dominio](#prueba-sin-dominio).

## Qué se instala

| Servicio | Imagen | Para qué |
|---|---|---|
| `mongo` | `mongo:8.2` | MongoDB como replica set (`rs0`) de un miembro, con autenticación y archivo de clave entre miembros. Red interna, sin puertos publicados |
| `api` | `ghcr.io/scabezas632/tasuke-api` (publicada, [16](16-versiones-y-publicacion.md)) | La API con el rol `api`. Una sola réplica: los límites de uso se cuentan por proceso |
| `panel` | `ghcr.io/scabezas632/tasuke-panel` (publicada) | El panel de administración (Nuxt y su BFF) |
| `caddy` | `caddy:2.11-alpine` | Proxy inverso con TLS automático (Let's Encrypt). Es lo único que publica puertos (80 y 443) |

**Un solo nombre público** (`PUBLIC_URL`, por ejemplo `https://desk.tuempresa.com`), con rutas por camino:

- `/v1/*` va a la API. La llaman directamente el widget que los productos incrustan en sus páginas (desde el navegador
  de sus clientes, con CORS: [09](09-autenticacion.md#clientes)) y los backends de los productos con API keys, siempre en
  `<PUBLIC_URL>/v1`.
- Todo lo demás va al panel. El navegador de un agente solo habla con el panel; su servidor (BFF) llama a la API dentro
  de la red de Compose (`http://api:3000`), nunca por la dirección pública, y no expone tokens al navegador
  ([09](09-autenticacion.md#panel-nuxt-como-bff)). Las rutas propias del BFF viven bajo `/api/*` y nunca chocan con
  `/v1/*`.

Caddy conserva el encabezado `Host` y agrega `X-Forwarded-For` con la dirección del visitante. La API confía en la
subred interna `edge` (Caddy y el panel) como proxies (`TRUSTED_PROXIES`, [07](07-requisitos-no-funcionales.md)), y
el panel confía en un salto (`NUXT_TRUSTED_PROXY_HOPS=1`): así los frenos por dirección cuentan a cada visitante y no
al proxy. El Compose lo configura solo.

**Roles de la imagen de la API.** Una sola imagen con el rol como argumento o en `TASUKE_ROLE` (ADR-0031):

| Rol | Estado | Qué corre |
|---|---|---|
| `api` | Disponible (por defecto) | La API HTTP y el despachador del outbox en el mismo proceso (perfil liviano); antes de atender aplica las migraciones de datos pendientes ([14](14-operacion.md#actualizar)) |
| `migrate` | Disponible | Solo las migraciones de datos pendientes, y termina (código distinto de 0 si alguna falla) |
| `worker` | Reservado | Todavía no existe: la imagen se niega a arrancar con código de salida 64 |
| `scheduler` | Reservado | Igual que `worker` |

El perfil estándar (RabbitMQ y los roles `worker` y `scheduler` por separado) todavía no está construido.

## Requisitos

- Un servidor Linux x86_64 con 2 vCPU, 4 GB de RAM y 20 GB de disco como mínimo. Los límites de memoria del Compose
  suman unos 3 GB: MongoDB 1,5 GB (con 0,5 GB de caché), la API 768 MB, el panel 384 MB y Caddy 256 MB.
- Docker Engine con el plugin Compose v2 (probado con Docker 29.8 y Compose 5.5).
- Los puertos 80/TCP y 443/TCP abiertos desde internet (80 para el desafío ACME y la redirección a `https`; 443/UDP
  opcional, para HTTP/3).
- Salida a internet desde el servidor: Caddy pide los certificados y la API lee el documento de descubrimiento y las
  claves de Google.
- Un registro DNS (A o AAAA) que apunte al servidor.
- Una cuenta de administración de Google Workspace para crear el cliente OAuth.
- `openssl` 1.1.1 o posterior en el servidor, para `scripts/init.sh` y `scripts/install.sh` (está en casi cualquier
  Linux). Los scripts del kit son de `sh` (POSIX): no hace falta Node ni otra herramienta en el servidor.
- Acceso de lectura a las imágenes publicadas en GHCR, que por ahora son privadas: una cuenta de servicio de GitHub y
  su token con `read:packages` ([16](16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)). O, para construir
  las imágenes en lugar de descargarlas, Git y el repositorio.

## 1. Imágenes

Las imágenes de la API y del panel se publican con cada versión en GHCR, para `linux/amd64` y `linux/arm64`
([16](16-versiones-y-publicacion.md)). Usan Node 24 (`node:24-trixie-slim`), corren con el usuario sin privilegios
`node` y solo llevan las dependencias de producción.

1. Elegir la versión en las notas de versión (por ejemplo `1.4.2`): la misma para las dos imágenes y para el kit de
   `deploy/compose` (paso 4).
2. Con el token de solo lectura, en el servidor:

   ```bash
   printf '%s' "$TOKEN" | docker login ghcr.io --username <cuenta de servicio> --password-stdin
   ```

   Compose descarga las imágenes en el primer arranque (o antes, con `docker compose pull`).
3. Opcional: verificar la firma o la atestación de la versión ([16 §Verificar](16-versiones-y-publicacion.md#verificar)).

### Construir las imágenes desde el código

Para no depender del registro, o para una versión sin publicar, las imágenes se construyen desde el repositorio con el
archivo adicional `compose.build.yaml` del kit. Desde una copia del repositorio en la versión a instalar, con el kit en
`deploy/compose` (o con `TASUKE_SOURCE` apuntando a la copia):

```bash
git clone <url del repositorio> tasukedesk && cd tasukedesk
git checkout <etiqueta o commit de la versión>
cd deploy/compose
# En .env (paso 4): TASUKE_REGISTRY=localhost/tasuke y TASUKE_VERSION=<etiqueta sin la v, o el commit>
docker compose -f compose.yaml -f compose.build.yaml build
```

Desde ahí, **todos** los comandos de Compose de esta guía y de [14](14-operacion.md) llevan
`-f compose.yaml -f compose.build.yaml` (o `COMPOSE_FILE=compose.yaml:compose.build.yaml` en `.env`). Con
`TASUKE_REGISTRY=localhost/tasuke` nada se descarga de un registro en lugar de las imágenes locales.

## 2. DNS

Crear el registro y esperar a que resuelva (`dig +short desk.tuempresa.com`) antes del primer arranque: Caddy pide el
certificado al arrancar y Let's Encrypt limita los intentos fallidos.

## 3. Cliente OAuth de Google Workspace

Los agentes entran con su cuenta de Google Workspace (proveedor `GOOGLE_WORKSPACE`, detalle en
[09](09-autenticacion.md#proveedores-oidc-y-google-workspace-adr-0046-1-4)). En la consola de Google Cloud, con una
cuenta de administración del Workspace:

1. Crear (o elegir) un proyecto.
2. **Pantalla de consentimiento de OAuth:** tipo de usuario **Interno** (solo cuentas del Workspace), nombre de la
   aplicación y correo de soporte. Alcances: `openid`, `email` y `profile`.
3. **Credenciales › Crear credenciales › ID de cliente de OAuth**, tipo **Aplicación web**. En **URI de
   redireccionamiento autorizados**, exactamente `<PUBLIC_URL>/auth/oidc/callback` (por ejemplo
   `https://desk.tuempresa.com/auth/oidc/callback`).
4. Guardar el **ID de cliente** (`….apps.googleusercontent.com`) y el **secreto del cliente**.

Ya no hace falta conocer el identificador de Google (`sub`) de la primera persona administradora: se reclama con el
código de configuración (paso 6).

La casilla de soporte usa su propio cliente OAuth en este mismo proyecto: se configura después, en
[Conectar la casilla de soporte (Gmail)](#conectar-la-casilla-de-soporte-gmail). Sin él la instalación funciona y las
respuestas a tickets de correo esperan.

## 4. Copiar el kit y crear la configuración

Copiar la carpeta `deploy/compose` del repositorio en la misma versión que las imágenes (la etiqueta `vX.Y.Z`) al
servidor, por ejemplo a `/opt/tasuke`. Después, el instalador (recomendado) o la configuración a mano.

### Con el instalador (recomendado)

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

### A mano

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
  cliente.
- `panel.env`: nada; `NUXT_AGENT_PROVIDERS` ya trae el botón de respaldo de Google.

La API se niega a arrancar si un secreto conserva el valor de ejemplo, y el error nombra la variable (nunca el valor).

El Compose arma lo que depende de la topología: `MONGODB_URI` (con el usuario propio de la API), `PUBLIC_URL` para la
API y el panel, `TRUSTED_PROXIES`, `NUXT_TASUKE_API_URL` y `NUXT_TRUSTED_PROXY_HOPS`. No se escriben en los archivos.

### Una sola dirección: qué se deriva y qué gana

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
completa está en [09](09-autenticacion.md#panel-en-local-appsadmin).

### Adjuntos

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
| `ATTACHMENT_EXTRA_TYPES` | Opcional: `zip` para aceptar archivos comprimidos, bajo la responsabilidad de la instalación |

No se escriben claves de acceso si el servidor tiene un rol: el SDK usa su cadena de credenciales por defecto (en EKS, el
rol del pod por IRSA; en EC2, el perfil de instancia, con IMDSv2 y un límite de saltos de 2 para que lo alcance un
contenedor). En un servidor fuera de AWS, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` en `api.env` (el instalador las
pregunta), de un usuario de IAM con solo estos permisos y sin acceso a la consola. El rol (o el usuario) necesita `s3:PutObject`, `s3:GetObject` y `s3:DeleteObject` sobre `<bucket>/<prefijo>/*` (y `kms:GenerateDataKey` y
`kms:Decrypt` con una clave KMS); no necesita listar el bucket. Si falta un permiso, `GET /v1/health/ready` responde 503 y
el log de la API dice cuál (`attachment_store_probe_failed code=S3_PUT_OBJECT_DENIED permission=s3:PutObject`).

### MongoDB externo

En lugar del servicio `mongo` del kit, la API puede usar un MongoDB externo: un cluster de MongoDB Atlas (los requisitos
del cluster, del usuario y de la red están en [15 §2](15-despliegue-en-kubernetes.md#2-mongodb-atlas)) o un replica set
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
  [15 «Respaldo»](15-despliegue-en-kubernetes.md#respaldo)). Los secretos del kit se respaldan igual
  ([14](14-operacion.md#respaldo)).

## 5. Revisar los secretos generados

Este paso no genera nada: `scripts/init.sh` (paso 4, también cuando lo corre el instalador) ya escribió los secretos, en archivos temporales que renombra
recién cuando están completos, así que una ejecución interrumpida no deja archivos a medias. Si un archivo de secretos
existe pero le falta un valor, el script se detiene y lo dice: restaurarlo del respaldo; borrarlo solo si nada arrancó
nunca con él. Qué hay en cada archivo y qué pasa si se pierde:

| Variable | Archivo | Cómo la genera `init.sh` | Si se pierde o cambia |
|---|---|---|---|
| `MONGO_ROOT_PASSWORD`, `MONGO_APP_PASSWORD` | `.env` | `openssl rand -hex 24` | Solo se leen con el volumen vacío (ver «Solución de problemas») |
| `MONGO_REPLICA_SET_KEY` | `.env` | `openssl rand -base64 756` en una línea | Debe ser la misma en todos los miembros del replica set |
| `SECRET_SEALING_KEYS`, `SECRET_SEALING_ACTIVE_KEY_ID` | `api.secrets.env` | `k1:` y 32 bytes aleatorios en base64; `k1` | **Irrecuperable:** sin ella no se abren los secretos sellados en la base; hay que volver a cargarlos |
| `AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID` | `api.secrets.env` | Clave Ed25519 PKCS8 de `openssl genpkey`, en una línea con `\n`; `generated-1` | Cambiarla invalida los tokens emitidos: los agentes vuelven a ingresar |
| `AGENT_SESSION_TOKEN_SECRET` | `api.secrets.env` | `openssl rand -hex 32` | Cambiarlo solo rompe un refresco en vuelo |
| `NUXT_SESSION_PASSWORD` | `panel.secrets.env` | `openssl rand -hex 32` | Cambiarla cierra todas las sesiones del panel |
| `GOOGLE_CLIENT_SECRET` | `api.env` | No la genera: es el secreto del cliente OAuth (paso 3) | Se regenera en la consola de Google |

Una clave escrita en `api.env` o `panel.env` gana sobre la generada (los archivos `*.secrets.env` se cargan antes).
Guardar una copia de `.env`, `api.env`, `panel.env`, `api.secrets.env` y `panel.secrets.env` en el gestor de secretos
de la organización, aparte de los respaldos de la base ([14](14-operacion.md#respaldo)).

## 6. Primer administrador

Sin `BOOTSTRAP_ADMIN_*` (lo normal), mientras la organización no tiene ningún administrador activo, la API genera en
cada arranque un **código de configuración** de un solo uso y lo escribe una vez en su log, con nivel `WARN`
([ADR-0052](adr/0052-instalacion-sin-friccion.md)):

```bash
docker compose logs api | grep installation_setup_code
# … installation_setup_code setupCode=ABCDE-FGHJK-MNPQR-STVWX-YZ012-34567 expiresAt=… next=open <PUBLIC_URL>/setup …
```

1. Abrir `<PUBLIC_URL>` y seguir «¿Primera vez? Configurar Tasuke» (o abrir `<PUBLIC_URL>/setup`).
2. Pegar el código (no importan las mayúsculas ni los guiones) y elegir **Continuar con Google Workspace**.
3. Entrar con la cuenta de Google. Al volver, esa persona es la administradora de la organización.

El código vale 24 horas y solo se guarda su huella (SHA-256). Si venció, reiniciar la API (`docker compose restart
api`) da uno nuevo. Al reclamarlo se queman todos los códigos y la API deja de generarlos; la pantalla dice entonces
que la instalación ya tiene administrador. Un código equivocado recibe el mismo rechazo genérico que cualquier ingreso
fallido, y los intentos con código tienen un límite por dirección (10 cada 15 minutos). El alta queda registrada por el
sistema (`installation-setup`) en la auditoría.

Quien puede leer el log de la API puede reclamar la instalación mientras nadie lo hizo: reclamarla apenas arranca.

**Alternativa: nombrar al administrador por adelantado.** Con `BOOTSTRAP_ADMIN_PROVIDER=google` (el `name` de la
entrada de `AGENT_IDENTITY_PROVIDERS`), `BOOTSTRAP_ADMIN_SUBJECT` con su identificador de Google (`sub`, solo dígitos) y
`BOOTSTRAP_ADMIN_NAME` (`BOOTSTRAP_ADMIN_EMAIL` es opcional) en `api.env`, la API crea ese agente al arrancar y no
genera ningún código. Es la vía para un proveedor puente, que no puede llevar el código. El `sub` se lee con esa cuenta en
el [OAuth 2.0 Playground](https://developers.google.com/oauthplayground) (alcance `openid email`, **Exchange
authorization code for tokens**, y el `id_token` en `https://oauth2.googleapis.com/tokeninfo?id_token=<id_token>`). Si
esa identidad ya pertenece a un agente que no es administrador activo, la API no arranca y lo dice
(`bootstrap_admin_identity_taken`).

Los demás agentes se dan de alta desde el panel.

## 7. Primer arranque

```bash
cd /opt/tasuke
docker compose up -d --wait
```

El orden lo decide el Compose: MongoDB inicia el replica set y crea el usuario de la API, la API arranca cuando
MongoDB es primario, el panel cuando la API está lista, y Caddy pide el certificado. La primera vez tarda alrededor
de un minuto.

## 8. Verificación

- [ ] `docker compose ps`: `mongo`, `api` y `panel` en `healthy`; `caddy` en `Up` (no tiene healthcheck).
- [ ] `docker compose run --rm api doctor` termina con código 0 y `Resultado: 0 con falla`
      ([14, «Diagnóstico»](14-operacion.md#diagnóstico)). Las mismas comprobaciones están en el panel, en
      **Organización › Instalación** ([La página «Instalación»](#la-página-instalación)).
- [ ] `curl -fsS https://desk.tuempresa.com/v1/health/ready` responde `{"status":"ready"}`.
- [ ] `curl -fsS https://desk.tuempresa.com/v1/auth/sign-in-options` lista el proveedor `google`.
- [ ] `https://desk.tuempresa.com` abre la página de ingreso con un certificado válido, el botón de Google Workspace y
      el enlace «¿Primera vez? Configurar Tasuke».
- [ ] La primera persona reclama la instalación con el código (paso 6) y ve la administración de la organización.
- [ ] `curl -fsS https://desk.tuempresa.com/v1/installation/setup` responde `{"status":"CLAIMED"}`.
- [ ] El administrador inicial crea el primer producto desde el panel (ver [Primeros pasos](#primeros-pasos)).
- [ ] Un primer respaldo y su copia fuera del servidor ([14](14-operacion.md#respaldo)).

## Pasar de dos nombres a uno

Una instalación anterior a [ADR-0052](adr/0052-instalacion-sin-friccion.md) servía el panel y la API en dos nombres
(`PANEL_DOMAIN` y `API_DOMAIN`). Con el kit nuevo: en `.env`, `PUBLIC_URL=https://<nombre del panel>` en lugar de las
dos variables; en `api.env`, quitar `redirectUris` (o dejarlos si coinciden). Para no cortar el widget ni los backends
que todavía llaman al nombre viejo de la API, copiar `sites/legacy-api-domain.caddy.example` como
`sites/legacy-api-domain.caddy`, escribir en él ese nombre y reiniciar Caddy: sigue sirviendo la API ahí mientras los
productos pasan a `<PUBLIC_URL>/v1`. Después, borrar la copia y el registro DNS viejo. Las claves de `api.env` siguen
valiendo (ganan sobre las generadas).

## Prueba sin dominio

Para probar en la propia máquina, sin DNS ni certificado: en `.env`, `PUBLIC_URL=http://localhost:8080` y
`HTTP_PORT=8080` (Caddy escucha en el puerto publicado y sirve `http` en `localhost`), y en la consola de Google la
dirección de retorno `http://localhost:8080/auth/oidc/callback`. El instalador escribe `HTTP_PORT` solo a partir de la
dirección. El resto de la guía no cambia. `http` solo se acepta
en `localhost` o `127.0.0.1`: para una instalación real, el nombre con `https`.

## La página «Instalación»

Una vez reclamada, el administrador de la organización tiene **Organización › Instalación** en el panel (solo en la
instalación propia, `TENANCY_MODE=single`; en el modo `hosted` la página y sus rutas no existen,
[ADR-0052 §5](adr/0052-instalacion-sin-friccion.md)):

- **Comprobaciones:** las mismas de `doctor` (configuración, MongoDB y su replica set, migraciones, reloj, almacén de
  adjuntos, proveedores de ingreso, `PUBLIC_URL`, cliente de Gmail y casillas), corridas por la propia API con su
  entorno, cada una con su resultado y, si es un problema, su causa y su solución. El texto es el del informe de
  `doctor`. Una revisión sirve 30 segundos (las pruebas salen a la red); «Revisar de nuevo» corre otra pasado ese tiempo,
  y cada administrador tiene un límite de lecturas por minuto (429 con `Retry-After`). Nunca muestra un secreto.
- **Direcciones para copiar:** `PUBLIC_URL`, la de retorno del ingreso de agentes (`<PUBLIC_URL>/auth/oidc/callback`) y
  la de las casillas de Gmail (`GMAIL_OAUTH_REDIRECT_URI`, o `<PUBLIC_URL>/mailboxes/callback`), cada una con un botón
  para copiarla tal cual en el cliente OAuth. Las de cada proveedor del entorno aparecen en su comprobación.
- **Cliente OAuth de Gmail:** de dónde viene, su ID (nunca su secreto), la dirección de retorno que hay que autorizar en
  él y los pasos de Google Cloud. Si las variables `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` están puestas,
  mandan siempre y la sección es de solo lectura. Si no, el administrador escribe aquí el ID y el secreto y los guarda:
  el secreto queda sellado en la base del directorio (hace falta `SECRET_SEALING_KEYS`) y el cliente se usa desde ese
  momento (otra réplica lo toma en hasta 30 segundos). Hace falta `PUBLIC_URL` (o `GMAIL_OAUTH_REDIRECT_URI`) para saber
  la dirección de retorno. Un permiso de Google pertenece al cliente que lo dio: guardar un cliente con **otro ID**
  desconecta primero todas las casillas conectadas (el panel avisa cuántas y pide confirmar), que hay que volver a
  conectar en **Organización › Casillas de correo**; un secreto nuevo del mismo cliente las deja conectadas. `doctor` y
  esta página informan también el cliente guardado (`GMAIL_CLIENT_SAVED`). En el modo `hosted` el cliente es siempre
  el de las variables.

La API la sirve en `GET /v1/installation/status` y `GET`/`PUT /v1/installation/gmail-client`, solo para un
`TENANT_ADMIN`.

## Primeros pasos

Con la instalación verificada, el administrador inicial crea el primer producto desde el panel, sin usar la API:
**Organización › Productos › Nuevo producto**. Pide el nombre y el prefijo de los tickets (de 2 a 5 letras, como `IBU`
en `IBU-1042`; único en la organización, no se puede cambiar después y `TRI` está reservado para el triage) y la zona
horaria del producto (una zona IANA, como `America/Santiago`), la del horario laboral con el que se miden los plazos
del SLA. La casilla
«Ser su administrador inicial» viene marcada: quien lo crea queda como `PRODUCT_ADMIN` y miembro de la mesa de ayuda
que el producto trae de serie, y el panel lo lleva a la configuración del producto nuevo
([ADR-0030 §4](adr/0030-workspace-multi-tenant.md)). Si la desmarca, el producto se crea igual y después le da el rol a
otra persona en **Organización › Agentes**.

**SLA.** Un producto nuevo nace con el SLA activado y valores por defecto: calendario de lunes a viernes de 09:00 a
18:00 en su zona horaria, sin feriados, y metas de primera respuesta y resolución por prioridad en una política
«Estándar». Su `PRODUCT_ADMIN` los revisa en **Producto › SLA**: en **General**, el encendido, el calendario con sus
feriados y la pausa en revisión interna (apagada por defecto); en **Políticas**, las metas del cliente y las de cada nivel de derivación; en **Empresas**, qué política
tiene cada empresa (las demás usan la política por defecto). Solo reciben reloj los tickets creados con el SLA
activado, y un cambio de metas vale para los relojes que empiezan después.

### La lista de primeros pasos

Después del reclamo, el panel muestra al administrador de la organización una tarjeta «Primeros pasos de la
instalación» que lleva a **Primeros pasos** (también desde la página «Instalación»). Cada paso se marca solo, a partir
del estado real de la organización, y lleva a la pantalla donde se hace:

| Paso | Hecho cuando |
|---|---|
| Crear el primer producto | existe un producto |
| Conectar la casilla de soporte | hay una casilla conectada (en solo lectura si otra mesa de ayuda lee la misma casilla: [Piloto en paralelo](#piloto-en-paralelo-con-otra-mesa-de-ayuda-solo-lectura)) |
| Dejar entrar a los compañeros por el dominio de la empresa | el alta automática (JIT) está activa para el dominio del correo del administrador en un proveedor habilitado |
| Revisar el triage | algún agente pertenece a un equipo (quien tiene equipo trabaja el triage) |
| Sumar a los agentes | otro agente activo tiene un rol en algún producto |

El paso de JIT es la opción sugerida: con un clic, y tras una confirmación que explica qué hace, activa el alta
automática para el dominio del correo del administrador en un proveedor de la organización `OIDC` o `GOOGLE_WORKSPACE`
(en este, solo si el dominio está entre sus dominios). Es la misma edición del proveedor, con todas sus reglas
([09, «Alta automática»](09-autenticacion.md#alta-automática-jit-adr-0046-13)): nunca un dominio de correo público ni
cuentas personales de Google. En un proveedor del entorno (`AGENT_IDENTITY_PROVIDERS`) el panel muestra lo que hay que
agregar a su entrada (`"jit": { "enabled": true, "allowedDomains": ["<dominio>"] }`), porque esos proveedores no se
cambian desde el panel. «Ocultar los primeros pasos» los guarda para toda la organización.

## Conectar la casilla de soporte (Gmail)

Tasuke lee la casilla de soporte con la Gmail API y responde desde ella (ADR-0048). La casilla es una cuenta de Google
Workspace con su propia bandeja (no un alias ni un grupo de otra cuenta). Detalle de la autorización en
[09](09-autenticacion.md#casillas-de-correo-adr-0048).

### 1. Google Cloud (una vez)

En el mismo proyecto del paso 3, con una cuenta de administración:

1. **APIs y servicios › Biblioteca:** habilitar la **Gmail API**.
2. **Pantalla de consentimiento de OAuth:** tipo **Interno**; agregar el alcance
   `https://www.googleapis.com/auth/gmail.modify`.
3. **Credenciales › Crear credenciales › ID de cliente de OAuth**, tipo **Aplicación web**, con el URI de
   redireccionamiento exacto `<PUBLIC_URL>/mailboxes/callback` (por ejemplo `https://desk.example.com/mailboxes/callback`). Tasuke espera un cliente propio para la
   casilla (variables `GMAIL_OAUTH_*`, aparte de las del ingreso de agentes); se recomienda uno separado, aunque también
   sirve el del ingreso si se le agrega ese URI y se repiten su ID y secreto en las variables `GMAIL_OAUTH_*`.
4. En `api.env`: `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` (los dos o ninguno), y reiniciar la API
   (`docker compose up -d api`). El URI de retorno se deriva de `PUBLIC_URL`; `GMAIL_OAUTH_REDIRECT_URI` solo hace falta
   con dos nombres, o para otro valor (la variable explícita gana).

El dominio de la casilla debe tener SPF, DKIM y DMARC configurados en Google Workspace para que las respuestas lleguen.

### 2. Consola de administración de Google Workspace

Si la organización restringe las aplicaciones de terceros (**Seguridad › Acceso y control de datos › Controles de API ›
Acceso de apps de terceros**), buscar el cliente OAuth de Tasuke por su ID y marcarlo **De confianza** (o permitir el
alcance de Gmail); si no, Google bloquea el consentimiento.

### 3. En Tasuke

1. En el panel, **Organización › Casillas de correo** (o **Producto › Casilla de correo** para el administrador de un
   producto): **Registrar casilla** con la dirección existente, y su producto, o sin producto como casilla por defecto
   (su correo va a triage).
2. Elegir el **modo**: **Activa** (Tasuke crea tickets y responde desde la casilla) o **Solo lectura** (crea tickets y
   no envía nada a los clientes; ver [Piloto en paralelo](#piloto-en-paralelo-con-otra-mesa-de-ayuda-solo-lectura)).
   La opción «Responder con subdirección» viene apagada y conviene dejarla así salvo que los clientes usen programas de
   correo que pierden el hilo.
3. Pulsar **Conectar**, iniciar sesión en Google **con la cuenta de la casilla** (no con la propia) y aceptar.
4. Probar: escribir a la dirección desde otra cuenta; en menos de un minuto aparece como ticket. En modo Activa,
   responderlo desde el panel y comprobar que llega en el mismo hilo.

Tasuke lee el correo nuevo desde la conexión (no importa el anterior) y marca cada mensaje procesado con la etiqueta
`Tasuke/Procesado`; no archiva ni borra nada.

### 4. Desconexión y reconexión

Si cambia la contraseña de la casilla o alguien retira el acceso, Google revoca la autorización: la casilla aparece
**Desconectada**, el ingreso se pausa y las respuestas esperan. Se resuelve con **Reconectar**, iniciando sesión otra
vez como la casilla. Si estuvo desconectada más de unos días, ver la resincronización acotada en
[14](14-operacion.md#casillas-de-correo).

### Piloto en paralelo con otra mesa de ayuda (solo lectura)

Para probar Tasuke junto al sistema actual (por ejemplo Zendesk) sin escribir nunca a los clientes:

- Zendesk sigue como está, con su reenvío desde la casilla; no hay que cambiar nada en él.
- En Tasuke, registrar la misma casilla en modo **Solo lectura** y conectarla. Tasuke lee la casilla con la API, crea
  los tickets (con hilos, adjuntos y triage) y solo agrega sus etiquetas (`Tasuke/Procesado`; `Tasuke/Error` para un correo que no pudo tomar): no archiva, no borra y no
  marca como leído.
- Desde esos tickets no sale nada hacia el cliente: el panel muestra un aviso y el editor de respuestas desactivado;
  la API rechaza las respuestas (409 `MAILBOX_READ_ONLY`). Las notas internas funcionan.
- Al pasar la casilla a **Activa**, las respuestas nuevas salen por ella; lo que estaba en espera no se envía.

### 5. Problemas al conectar

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Google muestra «admin_policy_enforced» o vuelve al panel con el consentimiento rechazado (`access_denied`) | La organización bloquea apps de terceros, o se canceló el consentimiento | Marcar el cliente como De confianza (punto 2) y volver a **Conectar** |
| «No se pudo conectar» después de iniciar sesión | Se aceptó con otra cuenta que no es la casilla | **Conectar** otra vez e iniciar sesión con la cuenta de la casilla (Tasuke revoca el acceso de la cuenta equivocada) |
| «No se pudo conectar» con la cuenta correcta | La Gmail API no está habilitada en el proyecto, o falta el alcance `gmail.modify` (en el log de la API: `mailbox_connection_failed` con `reason` `MAILBOX_ACCESS_REFUSED` o `SCOPE_MISSING`) | Habilitarla y agregar el alcance (punto 1); volver a **Conectar** |
| Google responde `redirect_uri_mismatch` | El URI del cliente no coincide con `GMAIL_OAUTH_REDIRECT_URI` | El mismo URI, exacto, en ambos |
| El botón **Conectar** responde que no está configurado | Faltan las variables `GMAIL_OAUTH_*` o la clave maestra (`SECRET_SEALING_KEYS`) | Completar `api.env` y reiniciar la API |

## Conectar Slack

Slack es opcional ([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)): sin él la
instalación funciona completa desde el panel. Conectado, cada ticket tiene un hilo en el canal de su producto
([06](06-integraciones.md)). La instalación abre una conexión saliente con
Slack (Socket Mode, [ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md)): no hace falta exponer
ninguna URL pública, pero la API tiene que poder salir a `slack.com` y `wss-primary.slack.com` por HTTPS. Requiere la
clave de sellado (`SECRET_SEALING_KEYS`): sin ella el panel no ofrece guardar los tokens.

1. **Crear la app desde el manifiesto.** En la página **Instalación** del panel, sección **Slack**, copiar el
   manifiesto. En [api.slack.com/apps](https://api.slack.com/apps), **Create New App › From a manifest**, elegir el
   workspace de la organización y pegarlo. El manifiesto ya activa **Socket Mode** y la interactividad, y pide solo los
   alcances del piloto.
2. **Instalar la app** en el workspace (**Install to Workspace**) y copiar el **Bot User OAuth Token** (`xoxb-…`) de
   **OAuth & Permissions**.
3. **Token de nivel de app:** en **Basic Information › App-Level Tokens**, generar uno con el alcance
   `connections:write` y copiarlo (`xapp-…`).
4. **Pegar los dos tokens** en la página **Instalación** y guardar. Tasuke los valida con Slack (`auth.test` y una
   apertura de conexión), muestra el workspace conectado y los guarda sellados: no se vuelven a mostrar, solo se
   reemplazan o se quitan (**Desconectar Slack**).
5. **Invitar al bot** a cada canal que se va a usar (`/invite @Tasuke Desk`; el bot no escribe en canales a los que no
   lo invitaron) y elegir los canales: el de triage en la página **Instalación**, el de cada producto y el de cada
   equipo en **Producto › Slack** (su `PRODUCT_ADMIN`). Un canal compartido con otra organización (Slack Connect) se
   marca como externo y solo recibe el número, el estado, el enlace y el aviso de que el cliente escribió o recibió
   respuesta, nunca textos ni notas internas.

Desde los hilos los agentes trabajan los tickets: lo que escriben queda como nota interna y los botones toman, derivan,
cambian el estado y responden al cliente con la ventana para deshacer ([06](06-integraciones.md)). Para eso:

- La **interactividad** (botones y modales) ya viene activada por el manifiesto y llega por Socket Mode: no hay
  *Request URL* que configurar.
- Los **eventos** a los que se suscribe el bot son `message.channels` y `message.groups` (mensajes de los canales
  públicos y privados donde está el bot); el manifiesto los trae.
- Cada agente debe tener en Tasuke Desk el **mismo correo** que en Slack: un usuario de Slack sin agente activo con ese
  correo recibe un aviso y no puede hacer nada.
- No se pide ningún alcance nuevo: los mensajes efímeros usan `chat:write` y los modales no necesitan alcance. Los
  adjuntos escritos en Slack no se importan (no se pide `files:read`).

Variables opcionales de la API: `SLACK_LOCALE` (`es` o `en`, el idioma de lo que se publica y de las respuestas) y
`SLACK_SOCKET_MODE_ENABLED=false` para un proceso que no deba mantener la conexión. Los enlaces de los hilos usan
`PUBLIC_URL`. Con varias réplicas, una sola mantiene la conexión (un lease en MongoDB).

## Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Cualquier síntoma, para empezar | — | `docker compose run --rm api doctor`: cada problema trae su código, su causa y qué hacer ([14](14-operacion.md#diagnóstico)) |
| `api` no llega a `healthy` | Configuración inválida o un valor de ejemplo sin reemplazar | `docker compose logs api`: el error de arranque nombra la variable (`Invalid environment configuration: …`), nunca el valor |
| `install.sh: this installation is already configured` | Ya existe `.env`, `api.env` o `panel.env`; el instalador no pisa una instalación | Editar esos archivos, o `./scripts/install.sh --force` (conserva las credenciales de MongoDB y los archivos de secretos) |
| `install.sh: no answer for: …` | Las respuestas por tubería se terminaron antes que las preguntas | Completar las respuestas, o `--non-interactive` con opciones y variables de entorno |
| `mongo` queda `unhealthy` después de cambiar contraseñas en `.env` | Los usuarios se crean solo con el volumen vacío: el cambio en `.env` no cambia la base | Volver al valor anterior, o cambiar la contraseña en la base con `docker compose exec mongo mongosh -u root -p` (`db.getSiblingDB("admin").changeUserPassword(…)`) y después en `.env` |
| `mongo` no arranca: `MONGO_REPLICA_SET_KEY is not set` | Falta la clave del replica set en `.env` | Generarla (paso 5) |
| Caddy no obtiene el certificado | El DNS no apunta al servidor, el puerto 80 está cerrado o se alcanzó el límite de Let's Encrypt | `docker compose logs caddy`; corregir el DNS o el firewall y `docker compose restart caddy` |
| `api` no arranca: `Invalid environment configuration: PUBLIC_URL` | `PUBLIC_URL` no es un origen `https` (o `http` en `localhost`), tiene un camino, o la API corre con `TENANCY_MODE=hosted` | Dejar solo el origen, por ejemplo `https://desk.tuempresa.com` |
| `api` no arranca: `AGENT_IDENTITY_PROVIDERS (entry N: redirectUris is required when PUBLIC_URL is not set)` | Una entrada OIDC o Google sin `redirectUris` y sin `PUBLIC_URL` | Definir `PUBLIC_URL`, o escribir `redirectUris` en la entrada |
| `api` no arranca: `Invalid environment configuration: AGENT_TOKEN_SIGNING_KEY, AGENT_TOKEN_KEY_ID` | No se corrió `scripts/init.sh` (falta `api.secrets.env`) | Correr `./scripts/init.sh` y `docker compose up -d --wait` |
| No aparece `installation_setup_code` en el log | Ya hay un administrador activo, o `BOOTSTRAP_ADMIN_*` está definido | `curl <PUBLIC_URL>/v1/installation/setup`: `CLAIMED` significa que ya se reclamó |
| «Configurar Tasuke» dice que el código no es válido | Vencido (24 horas), ya usado, mal copiado o de otro arranque cuyo código se quemó | Reiniciar la API y usar el código nuevo del log |
| «Configurar Tasuke» no ofrece ningún botón | No hay un proveedor del flujo de código (Google Workspace, Google u OIDC) | Configurar `AGENT_IDENTITY_PROVIDERS`; un proveedor puente usa `BOOTSTRAP_ADMIN_*` |
| `Pool overlaps with other one on this address space` al arrancar | La subred interna `172.30.70.0/24` choca con otra red del servidor | Definir `TASUKE_EDGE_SUBNET` en `.env` con una subred libre (por ejemplo `172.31.70.0/24`) |
| Google responde `redirect_uri_mismatch` | La dirección de retorno no coincide | La misma URI, exacta, en la consola de Google y la que usa la API: `<PUBLIC_URL>/auth/oidc/callback`, o la de `redirectUris` si la entrada la declara |
| El ingreso vuelve a `/login` con `AUTHENTICATION_FAILED` | La cuenta no es del dominio de `allowedDomains`, o no tiene agente | Revisar el dominio; la primera persona entra por «Configurar Tasuke». El motivo está en el log de la API (`oidc_sign_in_failed reason=…`) |
| `environment_identity_provider_discovery_failed` en el log | La API no pudo leer el descubrimiento de Google (sin salida a internet) | Permitir la salida HTTPS del servidor y reiniciar la API |
| `ready` responde 503 con `attachment_store_probe_failed` en el log | El almacén de adjuntos no permite escribir, leer o borrar | Dar el permiso que nombra el log al rol de la API, o corregir el bucket, la región o el `ATTACHMENT_S3_ENDPOINT` |
| El panel muestra el botón pero no responde la API | El panel usa su lista de respaldo (`NUXT_AGENT_PROVIDERS`) porque la API no contesta | `docker compose ps` y `docker compose logs api` |
