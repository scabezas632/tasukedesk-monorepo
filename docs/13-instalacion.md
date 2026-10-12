# 13 — Instalación autohospedada (piloto)

Guía para instalar Tasuke Desk en un servidor propio con Docker Compose, con el kit de `deploy/compose`. Es la
instalación de referencia del perfil liviano ([ADR-0031](adr/0031-perfiles-de-instalacion.md)) para una sola
organización (modo `single`, [ADR-0030](adr/0030-workspace-multi-tenant.md)). La operación diaria (actualizar,
respaldar, restaurar, logs y salud) está en [14](14-operacion.md). Para Kubernetes en AWS (EKS, MongoDB Atlas, ALB
con ACM), con las mismas imágenes, ver [15](15-despliegue-en-kubernetes.md).

## Qué se instala

| Servicio | Imagen | Para qué |
|---|---|---|
| `mongo` | `mongo:8.2` | MongoDB como replica set (`rs0`) de un miembro, con autenticación y archivo de clave entre miembros. Red interna, sin puertos publicados |
| `api` | `ghcr.io/scabezas632/tasuke-api` (publicada, [16](16-versiones-y-publicacion.md)) | La API con el rol `api`. Una sola réplica: los límites de uso se cuentan por proceso |
| `panel` | `ghcr.io/scabezas632/tasuke-panel` (publicada) | El panel de administración (Nuxt y su BFF) |
| `caddy` | `caddy:2.11-alpine` | Proxy inverso con TLS automático (Let's Encrypt). Es lo único que publica puertos (80 y 443) |

**Dos nombres públicos.** `desk.example.com` sirve el panel y `api.desk.example.com` sirve la API:

- El navegador de un agente solo habla con el panel. El servidor del panel (BFF) llama a la API dentro de la red de
  Compose (`http://api:3000`), nunca por la dirección pública, y no expone tokens al navegador
  ([09](09-autenticacion.md#panel-nuxt-como-bff)).
- La API necesita un nombre público propio porque la llaman directamente el widget que los productos incrustan en sus
  páginas (desde el navegador de sus clientes, con CORS: [09](09-autenticacion.md#clientes)) y los backends de los
  productos con API keys. Separar los nombres evita mezclar las cookies y las rutas del panel con las de la API.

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
- Dos registros DNS (A o AAAA) que apunten al servidor: el del panel y el de la API.
- Una cuenta de administración de Google Workspace para crear el cliente OAuth.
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

Crear los dos registros y esperar a que resuelvan (`dig +short desk.example.com`, `dig +short api.desk.example.com`)
antes del primer arranque: Caddy pide los certificados al arrancar y Let's Encrypt limita los intentos fallidos.

## 3. Cliente OAuth de Google Workspace

Los agentes entran con su cuenta de Google Workspace (proveedor `GOOGLE_WORKSPACE`, detalle en
[09](09-autenticacion.md#proveedores-oidc-y-google-workspace-adr-0046-1-4)). En la consola de Google Cloud, con una
cuenta de administración del Workspace:

1. Crear (o elegir) un proyecto.
2. **Pantalla de consentimiento de OAuth:** tipo de usuario **Interno** (solo cuentas del Workspace), nombre de la
   aplicación y correo de soporte. Alcances: `openid`, `email` y `profile`.
3. **Credenciales › Crear credenciales › ID de cliente de OAuth**, tipo **Aplicación web**. En **URI de
   redireccionamiento autorizados**, exactamente `https://desk.example.com/auth/oidc/callback` (el nombre del panel).
4. Guardar el **ID de cliente** (`….apps.googleusercontent.com`) y el **secreto del cliente**.

**El `sub` del primer administrador.** El administrador inicial se identifica por su identificador de cuenta de
Google (el claim `sub`, solo dígitos), no por su correo. Para leerlo, con esa cuenta, en el
[OAuth 2.0 Playground](https://developers.google.com/oauthplayground): en el paso 1 escribir el alcance
`openid email` y autorizar; en el paso 2, **Exchange authorization code for tokens**; copiar el `id_token` de la
respuesta y abrir `https://oauth2.googleapis.com/tokeninfo?id_token=<id_token>`: el campo `sub` es el valor buscado
(y `email` confirma la cuenta). El token es de esa persona y vence en una hora; no hace falta guardarlo.

## 4. Copiar el kit y crear la configuración

Copiar la carpeta `deploy/compose` del repositorio en la misma versión que las imágenes (la etiqueta `vX.Y.Z`) al
servidor, por ejemplo a
`/opt/tasuke`, y crear los tres archivos de configuración a partir de sus ejemplos:

```bash
cd /opt/tasuke
cp .env.example .env              # lo lee Compose: imágenes, nombres, MongoDB
cp api.env.example api.env        # la API
cp panel.env.example panel.env    # el panel
chmod 600 .env api.env panel.env
```

Los tres tienen solo valores de ejemplo entre `<` y `>`: hay que reemplazarlos **todos**. La API se niega a arrancar
si un secreto conserva el valor de ejemplo, y el error nombra la variable (nunca el valor). Ninguno de los tres se
guarda en git (el `.gitignore` del kit los excluye).

- `.env`: `TASUKE_VERSION` con la versión del paso 1 (sin la `v`), `PANEL_DOMAIN`, `API_DOMAIN`,
  `ACME_EMAIL` y los valores de MongoDB.
- `api.env`: en `AGENT_IDENTITY_PROVIDERS`, el `clientId` del paso 3, la dirección de retorno con el nombre del panel
  y el dominio del Workspace en `allowedDomains`; en `GOOGLE_CLIENT_SECRET`, el secreto del cliente; los secretos de la
  sección siguiente y el administrador inicial.
- `panel.env`: `NUXT_SESSION_PASSWORD`. `NUXT_AGENT_PROVIDERS` ya trae el botón de respaldo de Google.

El Compose arma lo que depende de la topología: `MONGODB_URI` (con el usuario propio de la API), `API_PUBLIC_URL`,
`PROBLEM_TYPE_BASE_URI`, `TRUSTED_PROXIES`, `NUXT_TASUKE_API_URL`, `NUXT_PANEL_ORIGIN` y `NUXT_TRUSTED_PROXY_HOPS`.
No se escriben en los archivos.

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

No se configuran claves de acceso: el SDK usa su cadena de credenciales por defecto (en EKS, el rol del pod por IRSA). El
rol necesita `s3:PutObject`, `s3:GetObject` y `s3:DeleteObject` sobre `<bucket>/<prefijo>/*` (y `kms:GenerateDataKey` y
`kms:Decrypt` con una clave KMS); no necesita listar el bucket. Si falta un permiso, `GET /v1/health/ready` responde 503 y
el log de la API dice cuál (`attachment_store_probe_failed code=S3_PUT_OBJECT_DENIED permission=s3:PutObject`).

## 5. Generar los secretos

Cada valor en una sola línea. `openssl` está en casi cualquier Linux; la clave de firma se genera con Node dentro de
un contenedor, así que no hace falta instalarlo.

| Variable | Archivo | Cómo generarla | Si se pierde o cambia |
|---|---|---|---|
| `MONGO_ROOT_PASSWORD` | `.env` | `openssl rand -hex 24` | Solo se lee con el volumen vacío (ver «Solución de problemas») |
| `MONGO_APP_PASSWORD` | `.env` | `openssl rand -hex 24` (hexadecimal: va dentro de la cadena de conexión) | Igual que la anterior |
| `MONGO_REPLICA_SET_KEY` | `.env` | `openssl rand -base64 756 \| tr -d '\n'` | Debe ser la misma en todos los miembros del replica set |
| `SECRET_SEALING_KEYS` | `api.env` | `echo "k1:$(openssl rand -base64 32)"` (y `SECRET_SEALING_ACTIVE_KEY_ID=k1`) | **Irrecuperable:** sin ella no se abren los secretos de cliente sellados en la base; hay que volver a cargarlos |
| `AGENT_TOKEN_SIGNING_KEY` | `api.env` | El comando de abajo; el valor va **entre comillas simples** | Cambiarla invalida los tokens emitidos: los agentes vuelven a ingresar |
| `AGENT_SESSION_TOKEN_SECRET` | `api.env` | `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='` | Cambiarlo solo rompe un refresco en vuelo |
| `NUXT_SESSION_PASSWORD` | `panel.env` | `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='` | Cambiarla cierra todas las sesiones del panel |
| `GOOGLE_CLIENT_SECRET` | `api.env` | El secreto del cliente OAuth (paso 3) | Se regenera en la consola de Google |

Clave de firma de los tokens de agente (Ed25519, PEM en una línea con `\n`):

```bash
docker run --rm node:24-trixie-slim node -e 'const {privateKey}=require("node:crypto").generateKeyPairSync("ed25519");console.log(privateKey.export({type:"pkcs8",format:"pem"}).trim().replace(/\n/g,"\\n"))'
```

y en `api.env`: `AGENT_TOKEN_SIGNING_KEY='-----BEGIN PRIVATE KEY-----\nMC4C…\n-----END PRIVATE KEY-----'`.

Guardar una copia de `.env`, `api.env` y `panel.env` en el gestor de secretos de la organización, aparte de los
respaldos de la base ([14](14-operacion.md#respaldo)).

## 6. Primer administrador

En `api.env`, `BOOTSTRAP_ADMIN_PROVIDER=google` (el `name` de la entrada de `AGENT_IDENTITY_PROVIDERS`),
`BOOTSTRAP_ADMIN_SUBJECT` con el `sub` del paso 3 y `BOOTSTRAP_ADMIN_NAME` con su nombre (`BOOTSTRAP_ADMIN_EMAIL` es
opcional). La API crea ese agente, con la marca de administrador de la organización, la primera vez que arranca sin
ninguno; en los arranques siguientes no hace nada (`bootstrap_admin_already_present` en el log), así que las variables
pueden quedar. Si esa identidad ya pertenece a un agente que no es administrador activo, la API no arranca y lo dice
(`bootstrap_admin_identity_taken`). Los demás agentes se dan de alta desde el panel.

## 7. Primer arranque

```bash
cd /opt/tasuke
docker compose up -d --wait
```

El orden lo decide el Compose: MongoDB inicia el replica set y crea el usuario de la API, la API arranca cuando
MongoDB es primario, el panel cuando la API está lista, y Caddy pide los certificados. La primera vez tarda alrededor
de un minuto.

## 8. Verificación

- [ ] `docker compose ps`: `mongo`, `api` y `panel` en `healthy`; `caddy` en `Up` (no tiene healthcheck).
- [ ] `curl -fsS https://api.desk.example.com/v1/health/ready` responde `{"status":"ready"}`.
- [ ] `curl -fsS https://api.desk.example.com/v1/auth/sign-in-options` lista el proveedor `google`.
- [ ] `https://desk.example.com` abre la página de ingreso con un certificado válido y el botón de Google Workspace.
- [ ] El administrador inicial entra con Google y ve la administración de la organización.
- [ ] El administrador inicial crea el primer producto desde el panel (ver [Primeros pasos](#primeros-pasos)).
- [ ] `docker compose logs api | grep bootstrap_admin` muestra `bootstrap_admin_created` una sola vez.
- [ ] Un primer respaldo y su copia fuera del servidor ([14](14-operacion.md#respaldo)).

## Primeros pasos

Con la instalación verificada, el administrador inicial crea el primer producto desde el panel, sin usar la API:
**Organización › Productos › Nuevo producto**. Pide el nombre y el prefijo de los tickets (de 2 a 5 letras, como `IBU`
en `IBU-1042`; único en la organización, no se puede cambiar después y `TRI` está reservado para el triage). La casilla
«Ser su administrador inicial» viene marcada: quien lo crea queda como `PRODUCT_ADMIN` y miembro de la mesa de ayuda
que el producto trae de serie, y el panel lo lleva a la configuración del producto nuevo
([ADR-0030 §4](adr/0030-workspace-multi-tenant.md)). Si la desmarca, el producto se crea igual y después le da el rol a
otra persona en **Organización › Agentes**.

## Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `api` no llega a `healthy` | Configuración inválida o un valor de ejemplo sin reemplazar | `docker compose logs api`: el error de arranque nombra la variable (`Invalid environment configuration: …`), nunca el valor |
| `mongo` queda `unhealthy` después de cambiar contraseñas en `.env` | Los usuarios se crean solo con el volumen vacío: el cambio en `.env` no cambia la base | Volver al valor anterior, o cambiar la contraseña en la base con `docker compose exec mongo mongosh -u root -p` (`db.getSiblingDB("admin").changeUserPassword(…)`) y después en `.env` |
| `mongo` no arranca: `MONGO_REPLICA_SET_KEY is not set` | Falta la clave del replica set en `.env` | Generarla (paso 5) |
| Caddy no obtiene el certificado | El DNS no apunta al servidor, el puerto 80 está cerrado o se alcanzó el límite de Let's Encrypt | `docker compose logs caddy`; corregir el DNS o el firewall y `docker compose restart caddy` |
| `Pool overlaps with other one on this address space` al arrancar | La subred interna `172.30.70.0/24` choca con otra red del servidor | Definir `TASUKE_EDGE_SUBNET` en `.env` con una subred libre (por ejemplo `172.31.70.0/24`) |
| Google responde `redirect_uri_mismatch` | La dirección de retorno no coincide | La misma URI, exacta, en la consola de Google y en `redirectUris` de `AGENT_IDENTITY_PROVIDERS` |
| El ingreso vuelve a `/login` con `AUTHENTICATION_FAILED` | La cuenta no es del dominio de `allowedDomains`, o su `sub` no es el de `BOOTSTRAP_ADMIN_SUBJECT` y no tiene agente | Revisar el dominio y el `sub` (paso 3). El motivo está en el log de la API (`oidc_sign_in_failed reason=…`) |
| `environment_identity_provider_discovery_failed` en el log | La API no pudo leer el descubrimiento de Google (sin salida a internet) | Permitir la salida HTTPS del servidor y reiniciar la API |
| `ready` responde 503 con `attachment_store_probe_failed` en el log | El almacén de adjuntos no permite escribir, leer o borrar | Dar el permiso que nombra el log al rol de la API, o corregir el bucket, la región o el `ATTACHMENT_S3_ENDPOINT` |
| El panel muestra el botón pero no responde la API | El panel usa su lista de respaldo (`NUXT_AGENT_PROVIDERS`) porque la API no contesta | `docker compose ps` y `docker compose logs api` |
