# 09 — Autenticación e identidad

Principio: **los guards autentican y los casos de uso autorizan.** Todo camino de
autenticación produce un `ActorRef` (agente, contacto, servicio o sistema). Los roles,
equipos y productos de un agente siempre vienen de Tasuke Desk, nunca de un token externo.

## Actores

| Actor | Canal | Mecanismo |
|---|---|---|
| Agente | Panel | Proveedor de identidad enchufable → sesión en Nuxt (BFF) |
| Agente | Slack | Firma de Slack + usuario de Slack mapeado a agente por correo |
| Agente | Scripts y herramientas propias | Token de acceso personal (ADR-0131), solo la API REST |
| Cliente | Widget / front del producto | JWT firmado por el producto |
| Servicio | Backend de otro producto | API key por producto (solo servidor) |
| Herramienta de monitoreo | `POST /v1/monitoring/signals` | Clave de su conexión con la organización ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6) |
| Webhooks | Slack, Linear, correo | Firma del proveedor |

## Agentes: proveedores enchufables

- **Google Workspace (objetivo):** OIDC con PKCE, restringido al dominio de la empresa. Sus ID tokens no llevan `jti` y viven cerca de una hora: se configura con `requireJti: false` y un
  `maxTokenAgeSeconds` acorde (ver «Reglas del token por proveedor»).
- **Usuarios del producto propio (inicio):** si el producto expone OIDC, se configura como
  un segundo proveedor OIDC. Si no, se usa un traspaso firmado (contrato más abajo): el panel redirige al
  producto, el producto firma un JWT de un solo uso (60 s, audiencia `tasuke-agent`) y
  redirige de vuelta; la API valida firma, emisor, audiencia, expiración, que no viva más de lo que el proveedor permite y que su `jti` no se haya usado antes.
- El agente debe existir, estar activo y tener la identidad vinculada en Tasuke Desk antes de
  poder entrar; no hay autoaprovisionamiento. Lo crea un administrador de plataforma
  (`PLATFORM_ADMIN`). Un agente puede tener varias identidades vinculadas, lo que permite
  migrar al SSO de Workspace sin perder historial y luego desactivar el proveedor del producto.
- Roles: membresía por producto (`AGENT`, `SUPERVISOR`, `PRODUCT_ADMIN`) y marca global
  `PLATFORM_ADMIN`, almacenadas en el agregado `Agent`; la pertenencia a equipos, en `Team`.
  Ver ADR-0017.
- Roles en Tasuke Dojo ([ADR-0170](adr/0170-academia-para-clientes.md) §9): aparte de los anteriores, un agente puede ser
  Autor (`AUTHOR`) o Editor (`EDITOR`) de un producto en la academia. Se guardan en `Agent.knowledgeMemberships`, los otorga
  el mismo `PLATFORM_ADMIN` y no dan nada en Desk: quien solo tiene un rol en Dojo no ve tickets, contactos ni
  configuración, y del producto lee, a lo sumo, su nombre, sus temas y su marca. El `PRODUCT_ADMIN` lo es en las dos aplicaciones, y
  cualquier rol en Desk permite leer Dojo.
- Baja: **desactivar al agente** corta de inmediato el acceso por panel (revoca sus sesiones y su token deja de servir), por intercambio y por Slack
  (por correo verificado), y siempre debe hacerse. Deshabilitar solo la identidad en el proveedor corta el intercambio de token y la
  apertura de sesiones, pero **no** una sesión del panel ya abierta, que puede durar hasta 10 horas (ADR-0040).

### Contrato del traspaso del puente de usuarios

Es lo que debe implementar un producto para ser proveedor de agentes sin exponer OIDC (y lo que imita `tools/dev-idp` en desarrollo y CI). El panel (BFF) y el producto
nunca se hablan servidor a servidor: el navegador del agente lleva el traspaso.

1. **Inicio.** El BFF crea un `state` aleatorio (al menos 128 bits, solo caracteres `A-Z a-z 0-9 . _ ~ -`, hasta 256), lo guarda en una cookie sellada de vida corta y redirige
   el navegador a `GET <ssoUrl>?state=<state>&redirect_uri=<callback del panel>`. `ssoUrl` es la dirección del producto (en la configuración del panel; nunca viene del navegador).
2. **Sesión del producto.** El producto exige que el agente tenga sesión en él. Debe aceptar solo `redirect_uri` de una lista cerrada (la dirección del callback del panel de cada
   entorno): nunca reflejar una dirección arbitraria. Si no la reconoce, responde 400 y no firma nada.
3. **Token.** El producto firma un JWT con asimetría (`ES256`, `RS256` o `EdDSA`; nunca `none` ni HMAC) con estas claims: `iss` (el emisor configurado en la API, exacto), `aud` =
   `tasuke-agent`, `sub` (identificador estable del usuario en el producto, hasta 255 caracteres), `email`, `jti` (único por token, hasta 255 caracteres), `iat` y `exp`, con `exp - iat` de
   **60 segundos como máximo** (el valor por defecto de la API). Publica sus claves públicas en un JWKS (`jwksUri`, con `kid`).
4. **Entrega por `form_post`.** El producto responde una página HTML con un formulario que se envía solo por `POST` a `redirect_uri` con dos campos, `state` y `subject_token`
   (el JWT), y un botón dentro de `<noscript>`. El token **no** viaja en la query string (acabaría en logs, cabeceras `Referer` y el historial). La página lleva
   `Cache-Control: no-store`, `Referrer-Policy: no-referrer` y una CSP que limita `form-action` al origen del callback.
5. **Callback del panel.** El BFF recibe el `POST`, exige que `state` coincida con el de su cookie (y la borra, de un solo uso), y envía `subject_token` a
   `POST /v1/auth/sessions` (ADR-0040). La API verifica firma contra el JWKS del proveedor configurado, emisor, audiencia `tasuke-agent`, expiración, que exista `sub`, que
   `exp - iat` no pase del máximo del proveedor y que el `jti` no se haya usado antes; después exige un agente activo con esa identidad vinculada (proveedor + `sub`).

### Proveedores por organización (ADR-0046)

Cada organización tiene sus propios proveedores de identidad de agentes, de tres tipos: `BRIDGE` (el traspaso firmado de más abajo), `OIDC` y
`GOOGLE_WORKSPACE` (el flujo de código de autorización, en la sección siguiente). Lo de esta sección vale para los tres salvo donde se dice.

- **Quién los administra:** el administrador de la organización (`TENANT_ADMIN`), en `/v1/identity-providers`: listar, crear, editar (`PUT`), habilitar
  (`PUT …/enabled`), deshabilitar (`DELETE …/enabled`) y borrar. Cada cambio queda auditado (`identity.identity-provider-*`, con el id, el slug y qué campos
  cambiaron; nunca una URL). Un `PRODUCT_ADMIN`, un servicio o un cliente reciben 403 o 401.
- **Qué se configura:** `slug` (el nombre con el que se vinculan las identidades de los agentes), `displayName` (de 1 a 100 caracteres), `issuer` (se compara
  tal cual con el `iss` de cada token), `jwksUri` y `ssoUrl` (adonde el panel lleva al navegador). Las tres URL deben ser `https` con un nombre DNS público
  (sin direcciones IP, sin `localhost` ni sufijos internos); si no, 422 `INVALID_IDENTITY_PROVIDER_DATA` con el nombre del campo. El token de un `BRIDGE`
  creado por la organización siempre exige `jti` y dura 60 segundos como máximo. Hasta 25 proveedores por organización.
  El emisor no cambia después de crear el proveedor (409 `IDENTITY_PROVIDER_ISSUER_IMMUTABLE`); para pasar a otro emisor se crea otro proveedor.
- **Unicidad:** el slug es único en la organización para siempre: un proveedor borrado lo conserva, así que ninguna identidad vinculada a él puede revivir.
  El emisor es único entre los proveedores que no están borrados ni retirados por el entorno. Ambos conflictos son 409. Otras organizaciones pueden usar el mismo slug y el mismo emisor.
- **Bloqueo:** no se puede deshabilitar ni borrar el último proveedor habilitado por el que puede entrar un administrador activo de la organización (409
  `LAST_ADMIN_SIGN_IN_PROVIDER`). Del lado de los agentes rige lo mismo: desactivar a un agente o quitarle la marca de administrador se rechaza (409
  `LAST_SIGNING_IN_TENANT_ADMIN`) si después ningún administrador activo podría entrar por un proveedor habilitado; un cambio que no quita ninguna vía de
  entrada nunca se rechaza. Todas estas comprobaciones, y el tope de proveedores, se serializan con el mismo cerrojo por organización.
- **Deshabilitar o borrar** revoca las sesiones del panel abiertas por ese proveedor (motivo `PROVIDER_DISABLED`) y cada refresco comprueba que el
  proveedor de la sesión siga habilitado. Un token de acceso ya emitido vive sus 15 minutos.
- **Verificación:** la API resuelve primero la organización del ingreso y lee sus proveedores habilitados; el `iss` del token debe ser el de uno de ellos.
  La organización nunca se deduce del `iss`. Una organización sin proveedores habilitados recibe el 401 genérico. Un token usado se recuerda por la huella RFC 7638 de
  la clave pública que verificó su firma, el emisor y el `jti` en toda la instalación: no sirve en ninguna otra organización que confíe en las mismas
  claves, aunque escriba de otra forma la URL del key set, y una organización que copia el emisor de otra con claves propias no puede gastar los tokens
  de la otra. El límite de ingresos por identidad cuenta por
  organización, proveedor y sujeto.
- **Descarga del key set (SSRF):** siempre sin redirecciones y con un tope de 64 KiB. Para los proveedores de una organización, solo direcciones públicas
  al conectar; para los de la instalación, también loopback (el proveedor de desarrollo). Una instalación cuyo proveedor está en una red privada ya no
  puede descargar su key set. Los key sets se guardan por política de descarga y URL (LRU de 100) y se comparten entre organizaciones.
- **La organización al iniciar sesión:** el cuerpo de `POST /v1/auth/exchange` y `POST /v1/auth/sessions` acepta un `tenant` opcional, el slug de la
  organización. Sin él, el modo `single` usa la organización por defecto. Un slug desconocido recibe el mismo 401 que cualquier ingreso fallido, y el
  token no se gasta. Con los subdominios del panel, la organización saldrá del `Host`.

**Instalación propia (modo `single`):** las entradas de `AGENT_IDENTITY_PROVIDERS` se insertan o actualizan al arrancar como proveedores de la organización
por defecto, gestionados por el entorno: se listan, pero cambiarlos por la API es 409 `IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT`. Conservan la regla de URL
de hoy (`http` solo en loopback) y sus `requireJti` y `maxTokenAgeSeconds`. La regla amplia solo alcanza a los endpoints de un emisor que está en la
propia máquina: los endpoints que publica el documento de discovery de un emisor público (Google, un OIDC externo) siguen la regla estricta y se
descargan solo hacia direcciones públicas. Una entrada que se quita de la variable queda deshabilitada (no borrada) y vuelve
si la entrada vuelve. Un proveedor retirado así libera su emisor: renombrar una entrada sin cambiar su emisor crea el proveedor nuevo y deja
deshabilitado el anterior (las identidades vinculadas al nombre anterior hay que volver a vincularlas). Si el slug o el emisor de una entrada ya son de un proveedor que gestiona la organización, la API no arranca y el error nombra solo
`AGENT_IDENTITY_PROVIDERS`. Las sesiones y el intercambio existen donde hay clave de firma (`AGENT_TOKEN_SIGNING_KEY`), aunque la variable esté vacía.

**Proveedores OIDC y Google Workspace en el entorno (configuración como código).** Además de las entradas de puente (sin `kind`, como siempre, o con
`"kind": "BRIDGE"`), `AGENT_IDENTITY_PROVIDERS` acepta entradas `OIDC`, `GOOGLE_WORKSPACE` y `GOOGLE`, que se siembran igual: proveedores de la organización por
defecto, gestionados por el entorno y de solo lectura por la API. Forma de cada entrada:

| Campo | Obligatorio | Efecto |
|---|---|---|
| `kind` | sí | `OIDC`, `GOOGLE_WORKSPACE` o `GOOGLE` (cuentas personales de Google, ADR-0047) |
| `name` | sí | El slug del proveedor (con el que se vinculan las identidades) |
| `displayName` | no | Nombre visible; por defecto, `name` |
| `issuer` | solo `OIDC` | El emisor (nunca el de Google); su documento de descubrimiento se lee al arrancar. Los tipos de Google usan siempre `https://accounts.google.com` y no admiten este campo |
| `clientId` | sí | El id del cliente que la organización registró para Tasuke en su proveedor |
| `clientSecretVariable` | sí | El **nombre** de otra variable de entorno que contiene el secreto del cliente. El secreto nunca va dentro del JSON; si esa variable falta o está vacía, la API no arranca y el error nombra solo esa variable |
| `clientAuthMethod` | no | `client_secret_basic` (por defecto) o `client_secret_post`. El entorno no admite `private_key_jwt`: nadie podría rotar una clave que la API no deja tocar |
| `redirectUris` | sí | Las URI de retorno registradas en el proveedor (de 1 a 10) |
| `allowedDomains` | solo `GOOGLE_WORKSPACE` | Los dominios de Workspace permitidos (`hd`); en `OIDC` es opcional y `GOOGLE` no lo admite |
| `jit` | no | `{ "enabled", "allowedDomains" }`, como en la administración por la API; por defecto, apagado |
| `accountManagementUrl` | no | Dónde gestiona el agente su cuenta en el proveedor (ADR-0102 §4.3); su perfil lo enlaza. Misma regla que en una entrada puente (ver abajo). Sin él, ninguno en `OIDC`, y el de Google (`https://myaccount.google.com`) en `GOOGLE_WORKSPACE` y `GOOGLE` |

- El secreto se sella al arrancar con la clave maestra (`SECRET_SEALING_KEYS` y `SECRET_SEALING_ACTIVE_KEY_ID`). Si hay una entrada `OIDC` o
  `GOOGLE_WORKSPACE` y no hay clave maestra, la API no arranca y el error nombra solo `AGENT_IDENTITY_PROVIDERS`, `SECRET_SEALING_KEYS` y
  `SECRET_SEALING_ACTIVE_KEY_ID`. Si el secreto no cambió, el arranque conserva el valor sellado guardado y no escribe nada; uno nuevo se sella y se
  audita como un cambio de `clientSecret` (el valor nunca). La comparación se hace con el secreto guardado en el momento de escribir: dos réplicas que
  arrancan a la vez no registran un cambio de secreto que no hubo.
- Estas entradas usan la misma regla de URL que las de puente: `https`, o `http` solo en `localhost` o `127.0.0.1`, para el emisor y las URI de retorno,
  siempre con la petición protegida (sin redirecciones, respuesta acotada). Los endpoints que publica el descubrimiento siguen esa regla solo si el emisor
  está en `localhost` o `127.0.0.1`; los de un emisor público siguen la regla estricta. Así el desarrollo local llega al flujo OIDC del proveedor de
  desarrollo.
- Si el emisor no responde al arrancar, la API arranca igual: un proveedor ya guardado conserva los endpoints que tenía y uno nuevo espera al siguiente
  arranque. Si la entrada de un proveedor guardado nombra ahora otro emisor y ese emisor no responde, el proveedor queda deshabilitado hasta que un
  arranque lo descubra: nunca sigue dando acceso con el emisor anterior. El log dice
  `environment_identity_provider_discovery_failed slug=<name> reason=<motivo> kept=<true|false> disabled=<true|false>` (nunca una URL ni un secreto).
- El tipo de un proveedor no cambia: una entrada que cambia de `BRIDGE` a `OIDC` (o al revés) con el mismo `name` impide arrancar; se usa un `name` nuevo.
- Dos entradas no pueden compartir emisor. El flujo OIDC del proveedor de desarrollo tiene por eso un emisor propio (`<emisor>/oidc`).
- Una entrada puente (sin `kind` o `"kind": "BRIDGE"`) acepta además, opcionales, `displayName` (de 1 a 100 caracteres, se recorta) y `ssoUrl` (la misma regla de URL
  que el resto de la entrada: `https`, o `http` solo en `localhost` o `127.0.0.1`), F77. Se guardan en el proveedor y las opciones de ingreso los devuelven: el
  nombre que muestra la página de ingreso y adónde envía al navegador su botón. Sin `displayName`, el proveedor se llama como su `name`; sin `ssoUrl`, las opciones
  de ingreso no traen `ssoUrl` para él. Las entradas que no los nombran se leen igual que antes. Cambiarlos o quitarlos en la entrada actualiza el proveedor en el
  siguiente arranque. Un valor inválido impide arrancar y el error nombra solo la variable.
- Cualquier entrada, de puente o de flujo de código, acepta además `accountManagementUrl`, opcional (ADR-0102 §4.3): el enlace de gestión de la cuenta que
  muestra la sección «Acceso» del perfil del agente. Debe ser `https` (el navegador de cada agente lo abre; nunca `http`, ni siquiera en `localhost`), no puede
  llevar usuario ni contraseña y tiene como máximo 2048 caracteres. Un valor vacío o solo con espacios equivale a no tenerlo. Cambiarlo o quitarlo en la entrada
  actualiza el proveedor en el siguiente arranque; un valor inválido impide arrancar y el error nombra solo la variable.

Ejemplo para desarrollo local, con el proveedor de desarrollo (puente y OIDC a la vez; la URI de retorno es la que registrará el panel):

```bash
AGENT_IDENTITY_PROVIDERS='[
  {"name":"dev-idp","displayName":"Desarrollo","ssoUrl":"http://127.0.0.1:4010/tasuke/sso","issuer":"http://127.0.0.1:4010",
   "jwksUri":"http://127.0.0.1:4010/.well-known/jwks.json","audience":"tasuke-agent"},
  {"kind":"OIDC","name":"dev-oidc","displayName":"Dev OIDC","issuer":"http://127.0.0.1:4010/oidc","clientId":"tasuke-dev",
   "clientSecretVariable":"DEV_OIDC_CLIENT_SECRET","redirectUris":["http://localhost:3001/auth/oidc/callback"]}
]'
DEV_OIDC_CLIENT_SECRET=<el mismo secreto que en DEV_IDP_OIDC_CLIENTS>
# En el proveedor de desarrollo:
DEV_IDP_OIDC_CLIENTS='[{"clientId":"tasuke-dev","secret":"<el mismo secreto>","redirectUris":["http://localhost:3001/auth/oidc/callback"]}]'
# En el panel (respaldo si la API no responde, y texto y ssoUrl de los botones de estos dos):
NUXT_AGENT_PROVIDERS='[{"name":"dev-idp","label":"Desarrollo","ssoUrl":"http://127.0.0.1:4010/tasuke/sso"},{"name":"dev-oidc","label":"Dev OIDC","kind":"OIDC"}]'
```

**Reglas del token por proveedor** (la API las hace cumplir; entrada de `AGENT_IDENTITY_PROVIDERS`):

| Campo | Por defecto | Efecto |
|---|---|---|
| `requireJti` | `true` | El token debe llevar `jti`. Cada `jti` se guarda por la clave que verificó la firma (su huella RFC 7638) y el emisor en toda la instalación hasta que el token ya no pueda verificarse (su `exp` más la tolerancia de reloj de 5 s), en una colección de Mongo con índice único y TTL: una segunda presentación, también concurrente o en otra réplica, es la misma respuesta 401 genérica (razón en el log: `TOKEN_REPLAYED`; el `jti` no se registra ni se repite). Rige igual para `POST /v1/auth/exchange` y `POST /v1/auth/sessions`. Si el inicio de sesión falla después de verificar el token por una razón que no es del token (el límite de la identidad, un error al escribir la sesión), el `jti` se libera y el mismo token puede presentarse de nuevo; si el inicio de sesión se completa, queda gastado |
| `maxTokenAgeSeconds` | `60` | Se rechaza el token cuando `exp - iat` lo supera, cuando no lleva `iat` o cuando su `iat` está en el futuro más allá de la tolerancia de reloj de 5 s: así la vida que queda nunca pasa de `maxTokenAgeSeconds` más la tolerancia (razones en el log: `TOKEN_TOO_LONG_LIVED`, `INVALID_CLAIMS`). Entre 1 y 86400 |

Un proveedor OIDC cuyos tokens no llevan `jti` (los ID tokens de Google) se configura con `"requireJti": false` y, por ejemplo, `"maxTokenAgeSeconds": 3600`: sin `jti` no hay nada que recordar, y
su vida corta es la única defensa contra el reuso (si el token lleva `jti`, también se recuerda). Que `state` coincida lo comprueba el BFF; la API no lee `email` (la identidad es proveedor + `sub`).

**Al actualizar un entorno con proveedores ya configurados.** Los valores por defecto (`requireJti: true`, `maxTokenAgeSeconds: 60`) se aplican también a las entradas que ya existen en
`AGENT_IDENTITY_PROVIDERS` y no dicen nada: no hace falta cambiarlas, pero se vuelven más estrictas al desplegar. Un proveedor OIDC cuyos ID tokens no llevan `jti` o viven más de 60 segundos
(Google Workspace) dejaría de poder entrar: antes de desplegar, añade a su entrada `"requireJti": false` y un `maxTokenAgeSeconds` acorde a la vida de su token (3600 para Google). El puente de
usuarios de un producto, que firma `jti` y vive 60 segundos como máximo, no necesita cambios. Un rechazo por esta razón aparece en el log como `INVALID_CLAIMS` o `TOKEN_TOO_LONG_LIVED`, con el proveedor.

Configuración del lado de Tasuke: una entrada de `AGENT_IDENTITY_PROVIDERS` por producto, `{ "name", "issuer", "jwksUri", "audience": "tasuke-agent" }` (más `requireJti` y `maxTokenAgeSeconds` si no
son los valores por defecto, y `displayName` y `ssoUrl` para su botón en la página de ingreso). El botón sale de las opciones de ingreso de la API (ver «Panel (Nuxt
como BFF)»). La lista del panel (`NUXT_AGENT_PROVIDERS`) es solo un respaldo para cuando la API no responde y un complemento: una entrada con el mismo `name` da la etiqueta
del botón cuando la API no da un `displayName` propio y el `ssoUrl` de un puente al que la API no le da uno.

### Proveedores OIDC y Google Workspace (ADR-0046 §1-§4)

Cómo crear el cliente OAuth de Google Workspace y configurarlo en una instalación propia: [13](13-instalacion/02-imagenes-dns-y-google.md#3-cliente-oauth-de-google-workspace).

Además de `BRIDGE`, una organización puede configurar proveedores `OIDC` (cualquier proveedor OpenID Connect: Entra ID, Okta, Keycloak), `GOOGLE_WORKSPACE` (cuentas de un
Workspace, restringidas por `hd`) y `GOOGLE` (cuentas personales de Google, por ejemplo `@gmail.com`, sin `hd`; ADR-0047). En todos la API es el único cliente OIDC
(confidencial): el panel nunca ve un secreto ni canjea un `code`. Un proveedor `OIDC` no puede usar el emisor de Google, en ninguna forma de escribirlo: es 422
`INVALID_IDENTITY_PROVIDER_DATA` en `issuer`, con un detalle que indica usar `GOOGLE` o `GOOGLE_WORKSPACE`, para que nadie pueda saltarse `hd`.

- **Qué se configura** (`POST`/`PUT /v1/identity-providers`): `issuer` (en `GOOGLE_WORKSPACE` y `GOOGLE` es siempre `https://accounts.google.com` y puede omitirse), `clientId` (la
  audiencia de los ID tokens, §2), `clientAuthMethod` (`client_secret_basic`, `client_secret_post` o `private_key_jwt`; Google solo admite los dos primeros), `clientSecret`
  (con los métodos de secreto), `redirectUris` (de 1 a 10 páginas de retorno registradas en el proveedor: `https` con nombre DNS público; el ingreso debe nombrar una de ellas
  exactamente), `allowedDomains` (solo `GOOGLE_WORKSPACE`, obligatorio: los dominios de Workspace cuyo `hd` puede entrar; `GOOGLE` no lo admite) y `jit` (más abajo). Los campos de otro tipo se
  rechazan con 422 nombrando el campo (`jwksUri` y `ssoUrl` son solo de `BRIDGE`).
- **Descubrimiento:** al crear (y al editar solo si cambia `clientAuthMethod`, porque el documento debe admitirlo), la API lee `<issuer>/.well-known/openid-configuration` con la protección contra SSRF (solo direcciones públicas, sin
  redirecciones, 64 KiB, 5 s). El documento debe nombrar exactamente el mismo `issuer`, sus endpoints deben ser `https` con nombre DNS público y, si los declara, admitir
  `code`, PKCE `S256`, el método de autenticación elegido y una firma asimétrica del ID token. Si no, 422 `IDENTITY_PROVIDER_DISCOVERY_FAILED` con un motivo constante
  (`UNREACHABLE`, `INVALID_DOCUMENT`, `ISSUER_MISMATCH`, `UNSAFE_ENDPOINT`, `UNSUPPORTED`). Los endpoints descubiertos se guardan con el proveedor y se listan.
  Las demás ediciones (nombre, secreto, URI de retorno, dominios, JIT) no dependen del descubrimiento: conservan los endpoints guardados y funcionan aunque el
  emisor no responda.
- **Descubrimiento al día:** la API guarda cuándo leyó el documento. Al iniciar un ingreso, si pasaron más de 24 horas (o no se sabe), lo vuelve a leer antes de
  armar la URL de autorización; y si al terminar un ingreso el endpoint de token o el conjunto de claves fallan (también una clave que el conjunto no conoce), lo
  vuelve a leer para el siguiente intento. Siempre con la misma protección contra SSRF y la regla de URL del proveedor, y acotado: una sola lectura a la vez por
  proveedor y no otra antes de 5 minutos desde la anterior, haya salido bien o mal. Si los endpoints cambiaron se guardan y se audita una edición del sistema
  (`identity.identity-provider-updated` con los nombres de los campos, nunca las URL); el log dice `provider_discovery_changed`. Si la lectura falla, se siguen usando
  los endpoints guardados y el log dice `provider_discovery_refresh_failed` con el motivo. Esto no reemplaza el arranque: el ingreso sigue con lo que hay.
- **Secretos guardados cifrados (§4):** el `clientSecret` se sella antes de cualquier otra cosa con cifrado de sobre (una clave de datos aleatoria de 256 bits por secreto,
  AES-256-GCM, envuelta por la clave maestra activa) y nunca se devuelve ni se registra; una edición sin `clientSecret` conserva el guardado. El valor sellado está ligado a
  su organización y a su proveedor: copiado a otra fila no se abre. Sin clave maestra, crear o editar un proveedor `OIDC`, `GOOGLE_WORKSPACE` o `GOOGLE` es 409
  `SECRET_SEALING_NOT_CONFIGURED`; los `BRIDGE` y todo lo demás siguen funcionando igual.
- **Los ID tokens de estos tipos nunca se aceptan en `POST /v1/auth/exchange` ni en `POST /v1/auth/sessions`:** solo entran por el flujo de código, porque cada ID token está
  atado a un intento de ingreso por su `nonce`.

**Clave maestra (variables de la API, solo nombres):** `SECRET_SEALING_KEYS`, una lista separada por comas de `<id>:<base64 de 32 bytes aleatorios>` (por ejemplo, generada con
`openssl rand -base64 32`), y `SECRET_SEALING_ACTIVE_KEY_ID`, el id con el que se sellan los secretos nuevos. Las dos juntas o ninguna (una sola impide arrancar). Para rotar:
añadir una clave nueva, hacerla activa y mantener la anterior en la lista mientras exista un secreto sellado con ella (el valor sellado nombra su clave). La clave maestra es
un secreto de la instalación: va en el gestor de secretos, nunca en el repositorio. Un adaptador de KMS puede reemplazar al llavero local más adelante.

### Ingreso con el flujo de código de autorización (ADR-0046 §3)

El panel lo usa para las entradas de `NUXT_AGENT_PROVIDERS` con `kind` (ver «Panel (Nuxt como BFF)» más abajo); su `redirectUri` es siempre
`<origen del panel>/auth/oidc/callback`, que debe estar registrada en el proveedor y en `redirectUris`.

**Opciones de ingreso (F63):** `GET /v1/auth/sign-in-options?tenant=<slug>` es público (nadie inició sesión todavía) y le dice a la página de ingreso qué
botones mostrar: los proveedores habilitados de la organización, del más antiguo al más nuevo, con su `slug` (el que recibe `POST /v1/auth/oidc/authorizations`),
su `displayName` y su `kind`, y en un proveedor `BRIDGE` su `ssoUrl` (adonde se envía a sus usuarios para ingresar: pública por naturaleza; así el panel no
necesita una lista propia para sus botones). Un `BRIDGE` de `AGENT_IDENTITY_PROVIDERS` trae el `displayName` y la `ssoUrl` de su entrada, y no trae `ssoUrl`
cuando su entrada no la nombra (F77). Nunca el emisor, el client id, otra URL, los dominios ni JIT. Sin `tenant`, la organización del modo configurado (en `single`, la
por defecto). Una organización que no existe responde 200 con la misma lista vacía que una sin proveedores, nunca 404, para no revelar qué organizaciones existen.
Se puede guardar en caché un minuto (`Cache-Control: public, max-age=60`). Tiene un límite propio por dirección (429 con `Retry-After`) y nunca gasta el freno
por dirección del ingreso: la página de ingreso se lee a través del servidor del panel, la misma dirección de todos los ingresos, y cargarla muchas veces no puede
cerrar el ingreso. Se configura con `SIGN_IN_OPTIONS_RATE_LIMIT` (por defecto 1200) y `SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS` (por defecto 60), opcionales; un
valor inválido impide arrancar y el error nombra solo la variable. Detrás del panel todas las cargas llegan desde la dirección de su servidor, salvo que la API
confíe en sus saltos (`TRUSTED_PROXIES`, docs/07) y cuente así la dirección de cada visitante: sin eso, conviene dimensionarlo para el tráfico total de la página
de ingreso.

1. El BFF pide `POST /v1/auth/oidc/authorizations` con `{ provider, redirectUri, tenant? }` (`tenant` como en el intercambio). La API responde 201
   `{ authorizationUrl, expiresAt }`: el endpoint de autorización del proveedor con `response_type=code`, `client_id`, `redirect_uri`, `scope=openid email profile`, un
   `state` y un `nonce` nuevos y el desafío PKCE `S256` (también para el cliente confidencial, RFC 9700). En Google se añade `hd` como pista.
2. El BFF lleva al navegador a esa URL; la persona entra en su proveedor, que la devuelve a la `redirectUri` con `code` y `state`.
3. El BFF envía `POST /v1/auth/oidc/sessions` con `{ state, code }` y recibe 201 con la misma sesión que `POST /v1/auth/sessions` (ADR-0040).

Lo que la API comprueba:

- **Intento de un solo uso:** cada inicio guarda un intento durante 10 minutos en la base del directorio (`agent_sign_in_attempts`, con TTL): el `state` y el `nonce`
  solo como resumen SHA-256 y el verificador PKCE sellado. El retorno lo consume de forma atómica: un `state` desconocido, usado o vencido es el 401 genérico. El intento
  dice a qué organización pertenece; el retorno no la nombra.
- **Canje del código:** en el endpoint de token descubierto, con el `redirect_uri` exacto, el verificador PKCE y la autenticación del cliente configurada, a través de la
  protección contra SSRF. Un código que el proveedor rechaza es el 401 genérico; un proveedor que no responde, 503 `SIGN_IN_RESTART_REQUIRED`: el intento ya se gastó (es de un solo uso, igual que el código en el proveedor), así que el BFF debe **iniciar un ingreso nuevo**; repetir la misma vuelta con el mismo `state` y `code` siempre es el 401.
- **ID token:** firma con el key set del proveedor (descarga protegida), `iss` del proveedor (Google: `https://accounts.google.com` o `accounts.google.com`), `aud` con el
  `clientId` (con varias audiencias, `azp` igual al `clientId`), `exp` futuro, `iat` no futuro ni anterior al inicio del intento, y el `nonce` del intento. En
  `GOOGLE_WORKSPACE`, el `hd` debe estar en `allowedDomains`. El ID token no necesita `jti`: el código es de un solo uso en el proveedor y el intento en Tasuke (§5).
- **Agente:** la identidad verificada (proveedor + `sub`) gasta el mismo límite por identidad que el intercambio y debe estar vinculada a un agente activo de la
  organización (o lo crea el alta automática). Todo rechazo es el 401 `AUTHENTICATION_FAILED`, con la razón solo en el log (`oidc_sign_in_failed reason=...`): nunca el
  `code`, el `state`, el `sub` ni el correo.
- **Límites:** las dos rutas usan el freno por dirección del intercambio. Iniciar gasta una unidad y no la devuelve (cada inicio guarda un intento); terminar la devuelve
  si se abrió la sesión.
- Sin clave de firma (`AGENT_TOKEN_SIGNING_KEY`) las dos rutas responden 404, como el intercambio. Deshabilitar el proveedor revoca las sesiones abiertas por él (§12).

### `private_key_jwt` (ADR-0046 §3, RFC 7523)

Con `clientAuthMethod: private_key_jwt`, Tasuke genera un par de claves RSA de 2048 bits por proveedor (RS256: es el algoritmo que aceptan todos los proveedores que admiten el
método; Entra ID solo acepta RSA). La parte privada se sella con la clave maestra; la pública se publica en
`GET /v1/auth/oidc/{tenant}/{provider}/jwks` (pública, sin autenticación, `Cache-Control: public, max-age=300`), que es la URL que la organización registra en su proveedor.
La API dice esa URL completa en la lista de proveedores (`keySetUrl`, solo con `private_key_jwt`) cuando conoce su propia URL pública: la variable opcional
`API_PUBLIC_URL` de la API (por ejemplo `https://api.desk.example.com`, o con el prefijo de ruta del proxy; `https`, o `http` solo en `localhost` o `127.0.0.1`, sin
consulta ni fragmento; un valor inválido impide arrancar). Sin ella vale `PUBLIC_URL` (ADR-0052), y sin ninguna de las dos el campo no aparece.
La aserción del cliente lleva `iss` y `sub` iguales al `clientId`, `aud` igual al endpoint de token, un `jti` aleatorio y un minuto de vida.

- **Rotación escalonada:** `POST /v1/identity-providers/{id}/client-keys` genera una clave nueva, la **publica de inmediato** y responde su `kid`, pero esa clave
  empieza a firmar solo después de un período de gracia de 600 segundos desde que se publicó (el doble del `max-age` de 300 s con que se sirve la URL de claves,
  derivado de la misma constante): los proveedores guardan en caché el conjunto de claves (Okta y Keycloak también), y así lo vuelven a leer antes de recibir una
  aserción firmada con la clave nueva. Mientras dura la gracia firma la clave anterior. `DELETE /v1/identity-providers/{id}/client-keys/{kid}` deja de publicar una
  clave; la que firma en ese momento no se puede quitar (409 `CLIENT_KEY_IN_USE`): durante la gracia es la anterior y después, la nueva. Una clave que todavía está en
  su gracia se puede retirar (cancela la rotación). Hasta 3 claves publicadas a la vez (409 `CLIENT_KEY_LIMIT_REACHED`). La lista de proveedores muestra el `kid` y la fecha de
  cada clave, nunca una clave privada, y también `signsFrom` (desde cuándo firma, fijado al publicarla: la primera clave del proveedor desde que se publicó, una rotada al terminar su gracia; quitar otra
  clave no lo cambia) y
  `signing` (si es la que firma ahora; solo una lo es).
- **Certificado de cada clave (para Entra ID):** algunos proveedores (Entra ID) no leen una URL de claves sino que piden **subir un certificado**. Por eso cada clave
  lleva un certificado X.509 autofirmado sobre su propio par de claves: sujeto y emisor `O=Tasuke Desk, OU=<kid>, CN=<slug del proveedor>` (nada de una persona), número
  de serie aleatorio, solo firma digital para autenticar al cliente, firmado con SHA-256 y RSA. Es válido desde unos minutos antes de crear la clave y durante 730 días,
  que es la vida de la clave: hay que rotar antes de que venza (la lista de proveedores muestra `certificateExpiresAt` de cada clave). El certificado aparece en la URL
  pública de claves como `x5c` (con su huella `x5t#S256`), y un administrador de la organización lo descarga en PEM con
  `GET /v1/identity-providers/{id}/client-keys/{kid}/certificate` (`application/x-pem-file`, archivo `<slug>-<kid>.pem`; 404 `CLIENT_KEY_NOT_FOUND` si la clave no está
  publicada). Las claves creadas antes de los certificados no tienen uno: rotar crea una que sí. Al rotar en Entra ID se sube el certificado nuevo y se borra el viejo
  después de quitar su clave.

### Alta automática (JIT, ADR-0046 §13)

Opcional por proveedor `OIDC` o `GOOGLE_WORKSPACE` y desactivada por defecto: `jit: { enabled, allowedDomains }`. Activada, un ingreso verificado cuya identidad no tiene
agente crea uno en la organización, **sin roles, sin equipos y sin la marca de administrador** (ADR-0026), vinculado a esa identidad. En todos los tipos el proveedor
debe decir `email_verified: true`: nunca se guarda un correo sin verificar. El dominio verificado es el `hd` en Google Workspace (y debe estar también en `allowedDomains`
del proveedor) o, en un proveedor `OIDC`, el dominio del correo. Un proveedor `GOOGLE` (cuentas personales) no admite JIT: activarlo es un 422
(ADR-0047), y en una entrada de `AGENT_IDENTITY_PROVIDERS` impide arrancar con un error que nombra la variable, la posición de la entrada y el motivo, porque cualquiera puede abrir una cuenta personal de Google con una dirección corporativa; esas personas entran cuando un administrador vincula su
identidad. Un subdominio no cuenta como el dominio. La lista de dominios de JIT nunca puede tener un
dominio de correo público (`gmail.com`, `googlemail.com`, `outlook.com`, `hotmail.com`, `live.com`, `yahoo.com`, `icloud.com`, `proton.me`, `protonmail.com` y otros de la
lista del dominio; ADR-0047): cualquiera abre una cuenta ahí, así que no prueba pertenecer a la organización. Un agente con una de esas direcciones entra solo cuando un
administrador vincula su identidad. En una instalación propia, los «Primeros pasos» del panel ofrecen activarla con un clic para el dominio del correo del
administrador que hace clic (`POST /v1/installation/first-steps/just-in-time`, la misma edición del proveedor; 409 `OWN_EMAIL_DOMAIN_UNKNOWN` si su cuenta no guarda un
correo; [13](13-instalacion/06-pagina-instalacion-y-primeros-pasos.md#la-lista-de-primeros-pasos)). El nombre del agente es el `name` del ID token o, si falta o está
en blanco, la parte local del correo. Cada decisión queda en el log como `jit_provisioning provider=<slug> outcome=<motivo>` (`PROVISIONED`, `JOINED_CONCURRENT`,
`DISABLED`, `EMAIL_NOT_VERIFIED`, `DOMAIN_NOT_ALLOWED`, `IDENTITY_TAKEN`, `INVALID_CLAIMS`; nunca el correo ni el nombre); los rechazos esperados siguen siendo el
401 genérico. `INVALID_CLAIMS` es un dato del ID token que un agente no admite (un correo con un espacio o demasiado largo): se rechaza así y el log nombra solo el
campo (`field=email`). Un error inesperado (la base de datos que no responde) es un error, no un rechazo. Si una persona entra dos veces a la vez por primera vez, se
crea un solo agente y los dos ingresos entran como él. El alta queda auditada como hecha por el sistema (`identity.agent-registered`, `identity.identity-linked` e
`identity.agent-provisioned`, con ids y el slug del proveedor; nunca el correo ni el nombre). Un agente desactivado que ya tiene la identidad nunca se reactiva por un
ingreso: se rechaza. Solo un administrador de la organización lo reactiva, a mano (`POST /v1/agents/:id/reactivation`); desde entonces
entra con las identidades que conserva vinculadas. Un administrador de la organización le da después lo que necesite.

### Proveedor de desarrollo (`tools/dev-idp`)

Paquete privado solo para desarrollo y CI: imita al producto del contrato anterior para entrar al panel en local y en Playwright. Ninguna app ni paquete puede depender de él
(`pnpm check:boundaries` lo comprueba) y por tanto no forma parte de sus builds. Genera sus claves ES256 en memoria en cada arranque, no lee la base de datos de Tasuke y
solo entrega a direcciones `localhost`, `127.0.0.1` o `[::1]`. El `POST` del selector, el que firma, se acepta si el navegador declara que es del mismo origen (`Sec-Fetch-Site: same-origin`, válido aunque `Origin` sea `null`) o, sin esa cabecera, si trae un `Origin` propio (su puerto en `localhost`, `127.0.0.1` o `[::1]`, o el de su emisor); un `POST` que no dice de dónde viene se rechaza.

- Arranque: `corepack pnpm --filter dev-idp dev`. Escucha en `127.0.0.1:${DEV_IDP_PORT}` (por defecto 4010). Como la API, `dev` lee su propio archivo de entorno,
  `tools/dev-idp/.env`, si existe (`node --env-file-if-exists=./.env`); `start`, el que usan las pilas e2e, no lo lee: recibe sus variables explícitas.
- Variables (solo nombres): `DEV_IDP_PORT`, `DEV_IDP_ISSUER` (opcional; por defecto `http://127.0.0.1:<puerto>`), `DEV_IDP_IDENTITIES` (opcional; JSON `[{ label, subject, email }]` con
  identidades listas para elegir junto a la entrada libre), `DEV_IDP_OIDC_CLIENTS` (opcional; JSON `[{ clientId, secret?, jwksUri?, redirectUris }]`: los clientes del flujo OIDC).
  Ejemplo de `tools/dev-idp/.env`, con valores de relleno:

  ```
  DEV_IDP_PORT=4010
  DEV_IDP_ISSUER=http://127.0.0.1:4010
  DEV_IDP_IDENTITIES=[{"label":"<nombre visible>","subject":"<sub>","email":"<correo>"}]
  DEV_IDP_OIDC_CLIENTS=[{"clientId":"<client id>","secret":"<secreto>","redirectUris":["http://localhost:3001/auth/oidc/callback"]}]
  ```
- **Flujo OIDC (ADR-0046 §3):** además del traspaso, sirve `/oidc/.well-known/openid-configuration` (emisor `<emisor>/oidc`, distinto del del traspaso), `/oidc/authorize` (la misma página de elección; devuelve `code`, `state` e `iss` a una
  `redirect_uri` registrada) y `/oidc/token` (PKCE `S256` obligatorio, códigos de un solo uso durante un minuto, `client_secret_basic`, `client_secret_post` o `private_key_jwt`
  verificado con las claves públicas del cliente y de un solo uso). Firma los ID tokens con la misma clave ES256, con `nonce`, `email`, `email_verified` y `name`. Los
  proveedores que configura una organización exigen `https` y un nombre DNS público, así que la API local llega a este flujo con una entrada `OIDC` de
  `AGENT_IDENTITY_PROVIDERS` (ver el ejemplo de la sección de instalación propia). Las pruebas e2e de la API usan un proveedor de prueba dentro del proceso
  (`apps/api/test/support/oidc-test-provider.ts`).
- En la API: una entrada de `AGENT_IDENTITY_PROVIDERS` con `name` `dev-idp`, `issuer` igual al emisor, `jwksUri` `<emisor>/.well-known/jwks.json` y `audience` `tasuke-agent`, y
  para su botón `"displayName":"Desarrollo"` y `"ssoUrl":"http://127.0.0.1:4010/tasuke/sso"` (ver el ejemplo de la sección de instalación propia). El agente que
  entra debe existir y tener vinculada la identidad (`dev-idp` + el `sub` elegido); para el administrador inicial, el propio arranque de la API (`BOOTSTRAP_ADMIN_*`) con proveedor
  `dev-idp` y el mismo `sub`.

### Panel en local (`apps/admin`)

Un secreto copiado de una plantilla sin reemplazar (un valor que, sin espacios alrededor, empieza con `<` y termina con `>`) hace fallar el arranque nombrando la
variable, nunca su valor: en la API, `AGENT_TOKEN_SIGNING_KEY`, `AGENT_SESSION_TOKEN_SECRET`, cada clave de `SECRET_SEALING_KEYS` y la variable que nombra el
`clientSecretVariable` de un proveedor del entorno; en `tools/dev-idp`, el `secret` de un cliente de `DEV_IDP_OIDC_CLIENTS`.

Variables (solo nombres; los valores van en el `.env` de cada app, que no se versiona; cada app trae su plantilla al lado: `apps/api/.env.template` y `apps/admin/.env.template`; la API lee `apps/api/.env`, el panel lee `apps/admin/.env`, y un `.env` en la raíz del repositorio se ignora sin avisar):

| Variable | Dónde | Para qué |
|---|---|---|
| `AGENT_SESSION_TOKEN_SECRET` | API | Secreto del servidor (al menos 32 bytes aleatorios, hexadecimal o base64url) del que se deriva el sucesor de cada refresh token. Obligatorio donde está `AGENT_TOKEN_SIGNING_KEY`: cualquier organización puede configurar sus proveedores en marcha (ADR-0046), aunque `AGENT_IDENTITY_PROVIDERS` esté vacía. Generarlo: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Cambiarlo solo rompe un reintento en vuelo |
| `TENANT_DEFAULT_NAME` | API | Opcional: el nombre con el que se crea la organización por defecto de la instalación propia (modo `single`), el que sus agentes ven en `GET /v1/me`. Sin valor, «Default organization». Se recorta y debe tener de 1 a 100 caracteres; uno inválido impide arrancar y el error nombra la variable, nunca el valor. Una organización por defecto que ya existe conserva su nombre |
| `NUXT_SESSION_PASSWORD` | panel | Clave (32 caracteres o más) que sella la cookie de sesión. En desarrollo se genera sola si falta; en producción es obligatoria |
| `NUXT_TASUKE_API_URL` | panel | Dirección de la API (por defecto `http://localhost:3000`) |
| `NUXT_AGENT_PROVIDERS` | panel | Opcional. JSON: no decide los botones (salen de las opciones de ingreso de la API); es la lista de respaldo cuando la API no responde y el complemento de un proveedor del mismo nombre (texto del botón cuando la API no da un `displayName` propio y `ssoUrl` de un puente que la API no da; ver «Panel (Nuxt como BFF)»; hasta 10), cada uno `{ "name", "label", "ssoUrl" }` para un puente o `{ "name", "label", "kind" }` con `kind` `OIDC`, `GOOGLE_WORKSPACE` o `GOOGLE` para el flujo de código (sin URL: dónde vive el proveedor solo lo sabe la API). `name` es el slug del proveedor en la API |
| `PUBLIC_URL` | API y panel | Opcional, solo en la instalación propia (modo `single`, [ADR-0052](adr/0052-instalacion-sin-friccion.md)): la única dirección pública (`https://desk.tuempresa.com`), donde se sirve el panel y `/v1` va a la API. Solo el origen; `https`, o `http` solo en `localhost` o `127.0.0.1` (`kubectl port-forward`, prueba local). La misma variable en los dos contenedores (en el panel no lleva el prefijo `NUXT_`). Cuando la variable explícita falta, da `API_PUBLIC_URL` (`<PUBLIC_URL>`), `PROBLEM_TYPE_BASE_URI` (`<PUBLIC_URL>/problems`), los `redirectUris` de una entrada OIDC o Google de `AGENT_IDENTITY_PROVIDERS` que no los declara (`<PUBLIC_URL>/auth/oidc/callback`) y el origen del panel (`NUXT_PANEL_ORIGIN`); la explícita gana siempre. Con `TENANCY_MODE=hosted` la API no arranca, y junto con `NUXT_PANEL_BASE_URL` el panel tampoco; el error nombra las variables |
| `CUSTOMER_PUBLIC_URL` | API | Opcional, solo en la instalación propia (modo `single`, [ADR-0170](adr/0170-academia-para-clientes.md) §8): la dirección para clientes (`https://academia.tuempresa.com`), donde responden las páginas públicas (las de los certificados y las de estado, [ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §8) y nada más. Solo el origen, con las mismas reglas que `PUBLIC_URL`, sin barra al final y con un nombre distinto del de `PUBLIC_URL` y del de `API_PUBLIC_URL`; un valor inválido impide arrancar. Sin ella esas páginas responden en `API_PUBLIC_URL`. Ver [13](13-instalacion/03-configuracion.md#dirección-para-clientes) |
| `STATUS_PUBLIC_URLS` | API | Opcional, solo en la instalación propia (modo `single`, [ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §8): los dominios para las páginas de estado, en una línea y con un espacio después de cada coma (`https://status.tuempresa.com, https://status.otrosistema.com`). Cada uno es un origen con las reglas de `CUSTOMER_PUBLIC_URL`, con un nombre que ninguna otra de estas direcciones usa; un valor inválido impide arrancar, y el error dice cuál de la lista. Ahí responden solo esas páginas, cada una en el que le dio el administrador. Sin ella responden en `CUSTOMER_PUBLIC_URL` y, si no hay, en `API_PUBLIC_URL`. Ver [13](13-instalacion/03-configuracion.md#dominios-para-las-páginas-de-estado) |
| `ACADEMY_PUBLIC_URLS` | API | Opcional, solo en la instalación propia (modo `single`, [ADR-0176](adr/0176-portal-de-la-academia.md) §2): los dominios para los portales de la academia, escritos como los de `STATUS_PUBLIC_URLS`. Un portal también puede usar la dirección para clientes, que no se repite aquí. Ver [13](13-instalacion/03-configuracion.md#dominios-para-los-portales-de-la-academia) |
| `NUXT_PANEL_ORIGIN` | panel | Origen público del panel (obligatorio tras un proxy inverso, salvo con `PUBLIC_URL`: valida `Origin` y fija el `redirect_uri`). Gana sobre `PUBLIC_URL`. No se combina con `NUXT_PANEL_BASE_URL` |
| `NUXT_PANEL_BASE_URL` | panel | Solo en una instalación alojada (API con `TENANCY_MODE=hosted`): la URL base de la que cuelga el panel de cada organización (`https://desk.example.com` sirve `acme` en `https://acme.desk.example.com`). `https` (`http` solo en `localhost` o `127.0.0.1`), sin ruta ni credenciales. Con `NUXT_PANEL_ORIGIN` a la vez, o con un valor inválido, el panel no arranca y el error nombra las variables. Vacía: un solo panel (modo `single`). Ver «Panel alojado» |
| `TENANCY_MODE` | API | Opcional: `single` (por defecto) o `hosted` (varias organizaciones, sin organización por defecto; `AGENT_IDENTITY_PROVIDERS`, `BOOTSTRAP_ADMIN_*`, `PUBLIC_URL`, `CUSTOMER_PUBLIC_URL`, `STATUS_PUBLIC_URLS` y `ACADEMY_PUBLIC_URLS` impiden arrancar). Ver [02](02-arquitectura.md) |
| `BOOTSTRAP_ADMIN_PROVIDER`, `BOOTSTRAP_ADMIN_SUBJECT`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` | API | Opcionales, modo `single`: el primer administrador de la organización, nombrado por adelantado (proveedor, `sub` y nombre; el correo es opcional). Todo o nada. Sin ellas, la API ofrece el código de configuración (ver «Primer administrador de la instalación propia») |
| `PANEL_BASE_URL` | API | Obligatoria con `TENANCY_MODE=hosted` e ignorada en `single`: la misma URL base que `NUXT_PANEL_BASE_URL`. Un ingreso OIDC de una organización solo puede volver a su propio subdominio (`<esquema>://<slug>.<host base>[:puerto]`), aunque el proveedor haya registrado otras direcciones; cualquier otra es el 401 genérico. `https` (`http` solo en `localhost` o `127.0.0.1`), solo el origen, sin ruta ni credenciales. Ausente o inválida: la API no arranca y el error nombra solo la variable |
| `TENANT_LOOKUP_RATE_LIMIT`, `TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS` | API | Opcionales (1200 y 60): límite por dirección de `GET /v1/tenants/by-slug/{slug}`, aparte del freno del ingreso. Ver [07](07-requisitos-no-funcionales.md) |
| `SCHEDULER_ENABLED`, `SCHEDULER_POLL_INTERVAL_MS`, `SCHEDULER_CONCURRENCY` | API | Opcionales (`true`, 2000 y 4): si el proceso ejecuta tareas programadas, la espera entre consultas sin trabajo y cuántas tareas corre a la vez. Ver [02](02-arquitectura.md#trabajo-programado) |
| `NUXT_TRUSTED_PROXY_HOPS` | panel | Cuántos proxies delante del panel pueden añadir `X-Forwarded-For` (0 por defecto: se usa la dirección del socket) |
| `DEV_IDP_PORT`, `DEV_IDP_ISSUER`, `DEV_IDP_IDENTITIES` | `tools/dev-idp` | Ver la sección anterior |
| `E2E_API_PORT`, `E2E_ADMIN_PORT`, `E2E_IDP_PORT`, `E2E_MONGODB_URI` | prueba de navegador | Opcionales: cambian los puertos que usa la prueba (por defecto 3100 la API, 3101 el panel y 4110 el proveedor de desarrollo, distintos de los de desarrollo) o usan un MongoDB propio en vez del efímero |

Pasos: con la API configurada con el proveedor `dev-idp` y un administrador inicial (`BOOTSTRAP_ADMIN_*`), ejecutar `corepack pnpm dev` desde la raíz del repositorio:
levanta MongoDB (`docker compose up -d --wait mongo`), construye los paquetes del espacio de trabajo de los que dependen la API y el panel
(`corepack pnpm turbo run build --filter=api^... --filter=admin^...`; con la caché de Turborepo no hace nada si no cambiaron; si falla, se detiene ahí), arranca el proveedor de desarrollo, espera a que responda su documento de descubrimiento OIDC (como máximo 60 s) y
después arranca la API y el panel (que escucha en el puerto 3001). Para esa espera solo usa `DEV_IDP_ISSUER` o `DEV_IDP_PORT` del entorno del proceso, no
`tools/dev-idp/.env`: un puerto distinto de 4010 hay que exportarlo también. Ctrl+C detiene todo salvo MongoDB, que sigue en Docker (`docker compose stop mongo`).
Si `COMPOSE_PROJECT_NAME` no está definida, usa `tasukedesk-monorepo`, así un worktree reutiliza el contenedor y el volumen de MongoDB del repositorio principal.
Alternativa, por separado: con MongoDB en marcha (`docker compose up -d mongo`), arrancar `corepack pnpm --filter dev-idp dev`, `corepack pnpm --filter api dev` y
`corepack pnpm --filter admin dev`. En Windows es la única forma: `corepack pnpm dev` detiene sus procesos por grupos de procesos POSIX, así que allí se
niega a arrancar (sale con error antes de lanzar nada) y remite a estos comandos. En `NUXT_AGENT_PROVIDERS`
la entrada es `{ "name": "dev-idp", "label": "Desarrollo", "ssoUrl": "http://127.0.0.1:4010/tasuke/sso" }`. Se abre `http://localhost:3001`, se elige el proveedor y se escribe
el `sub` del administrador inicial y cualquier correo.

**Base local tras pasar a colecciones por organización (ADR-0030):** al actualizar una base de desarrollo creada antes de que las colecciones guarden
`tenantId`, hay que borrarla (por ejemplo `docker compose down -v` y volver a levantar `mongo`) y sembrarla de nuevo. Mongoose (`init()`) crea los índices
nuevos pero nunca borra los anteriores: un índice único viejo (por ejemplo el del prefijo del producto o el del número de ticket sin organización) seguiría
rechazando datos válidos, y los documentos sin `tenantId` (agentes, productos, contactos, empresas, tickets, mensajes) quedan invisibles. Los contadores
viejos, con clave solo por prefijo, se ignoran: la numeración de cada organización vuelve a empezar en 1 y chocaría con los tickets ya guardados. La marca
del administrador de la organización se guarda en el campo `tenantAdmin` de cada agente (antes `platformAdmin`): una base anterior se queda sin
administradores y la siembra (`BOOTSTRAP_ADMIN_*`) no puede reponer uno mientras la identidad siga vinculada al agente viejo, así que también hay que
borrarla. Desde el directorio global (ADR-0030 §3) hay además una segunda base, con el nombre de la principal más `_directory` (por ejemplo
`tasuke_directory`): guarda las organizaciones, a qué organización pertenece cada producto, grupo de productos (ADR-0116), emisor, clave de API e identidad de agente, las sesiones del
panel y los tokens de proveedor ya usados. Los datos creados antes de ella no tienen entrada en el directorio y los guards los rechazan (401), y los
tokens de acceso emitidos antes no llevan `tid`: hay que borrar las dos bases (`docker compose down -v` borra ambas) y volver a sembrar. Lo mismo vale
para una base local con proveedores `private_key_jwt` cuyas claves de cliente se crearon antes de que cada clave guardara `signsFrom` (desde cuándo firma): la
API se niega a leer esos proveedores (F76), así que hay que borrar la base como en los demás casos. No hay entornos
desplegados, así que no hace falta migrar datos. Una organización con base propia (ADR-0030 §2) guarda sus datos en otra base del mismo servidor, con el
nombre que se le dio al crearla; la organización por defecto de la instalación propia siempre usa la base principal, así que la configuración local no
cambia. `docker compose down -v` también borra las bases propias.

Prueba de navegador (Playwright, un flujo completo: proveedor de desarrollo, panel, nombre del agente, cierre de sesión): una vez por máquina,
`corepack pnpm --filter admin exec playwright install chromium`; después `corepack pnpm turbo run test:e2e --filter=admin`. La prueba levanta su propio MongoDB efímero, la API, el
proveedor de desarrollo y el panel a partir de sus builds, sin tocar ningún `.env`. En CI el paso instala Chromium y no necesita secretos.

**Intercambio de tokens** (`POST /v1/auth/exchange`, ADR-0016): el token de un proveedor configurado se cambia por un token de
agente de Tasuke de 15 minutos, sin refresh. Cuenta a sus llamadores (el presupuesto de cada identidad verificada y un freno por dirección que gasta una unidad
por intento y la devuelve cuando se emite un token; 429 con `Retry-After`; ver [07](07-requisitos-no-funcionales.md)) y deja su rastro en la
auditoría: `identity.token-exchanged` (agente y proveedor) cuando entra un agente activo; un token que no verifica, o una identidad
que el proveedor respaldó pero que ningún agente activo tiene, solo se registran en el log con una razón constante (el segundo
caso, con el nombre del proveedor). Nunca el token, el sujeto ni los claims. El evento se registra después de emitir el token.
La rotación de la clave que firma estos tokens (`kid`) no está construida: hay una sola clave.

**Sesión del panel** (`POST /v1/auth/sessions`, `/sessions/refresh` y `/sessions/revocation`, ADR-0040): el intercambio no cambia, pero el BFF del panel no puede repetirlo cada
15 minutos (el token del puente de usuarios es de un solo uso y de 60 segundos como máximo). Abre una sesión en el servidor con la misma admisión del intercambio y recibe, además
del token de acceso, un refresh token opaco (`tsr_…`; solo su hash se guarda) que rota en cada refresco. Dura como máximo `AGENT_SESSION_MAX_SECONDS` (10 horas) y se pierde tras
`AGENT_SESSION_IDLE_SECONDS` (2 horas) sin refrescar. Cada refresco vuelve a comprobar que el agente esté activo y siga con la identidad vinculada, que el proveedor de la sesión siga habilitado (ADR-0046), y lee los roles de nuevo;
el refresco es idempotente: el sucesor de un token se deriva de un secreto del servidor (`AGENT_SESSION_TOKEN_SECRET`), así que repetir dentro de 30 segundos el token recién retirado (la respuesta se perdió, o un original lento termina después de su reintento) devuelve el mismo par sin cambiar la sesión; cualquier otro token retirado, o ese fuera de la ventana, revoca la sesión entera. Se audita el inicio y el fin anticipado de la sesión, no cada refresco. Es solo para
servidores: el refresh token vive en la sesión cifrada `httpOnly` del BFF y nunca llega al navegador.

**Quién llama:** `GET /v1/me` dice quién es el agente (nombre, si está activo, marca de plataforma, roles por producto y equipos,
todo cargado de Tasuke para esa petición) o el cliente (su nombre y el producto de su token). Una API key no es una persona: 401.

**Organización suspendida** (F17, [ADR-0030](adr/0030-workspace-multi-tenant.md)): sus datos se conservan y nadie trabaja en ella. Un agente con un token de
acceso de esa organización recibe 403 `TENANT_SUSPENDED` en toda ruta autenticada (ya probó quién es, así que sabe por qué); no se lee nada de la
organización. Los tokens de sus clientes y sus API keys reciben el 401 genérico de cualquier credencial que no sirve, y un ingreso que la nombra, el 401
genérico de una organización desconocida: la suspensión nunca se le dice a quien no probó ser su agente. Refrescar una sesión del panel de esa
organización es el 401 genérico de cualquier refresco rechazado (razón en el log: `TENANT_SUSPENDED`) y cerrarla responde 204 sin cambiar nada; la sesión
no se revoca: eso lo hará la acción de suspender del operador (S10). Al volver a `ACTIVE`, todo funciona como antes. El panel (F84), ante ese 403
en cualquier llamada que hace por el agente (también `GET /v1/me` al ingresar), cierra la sesión del panel, revoca la de la API (sin garantía) y
lleva al navegador a `/login?error=TENANT_SUSPENDED`, que muestra `errors.TENANT_SUSPENDED`; a un visitante anónimo nunca se le dice.

**Administración:** crear agentes, vincular identidades, otorgar y revocar roles de producto, dar y quitar la marca de plataforma y
desactivar agentes se hace por la API (`/v1/agents`, ver [04](04-casos-de-uso.md)), solo con el token de un `PLATFORM_ADMIN`;
nadie administra sus propios roles ni se desactiva a sí mismo (ADR-0026).

### Adjuntos en S3 en local (MinIO, opcional)

En local los adjuntos van a GridFS. Para probar el adaptador S3 contra un almacén real, el Compose de desarrollo trae un
MinIO bajo el perfil `s3`, apagado por defecto ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §1). Escucha
solo en `127.0.0.1` (API S3 en el puerto 9000, consola en el 9001) con credenciales de desarrollo fijas (`tasuke-dev` /
`tasuke-dev-secret`), y el servicio `minio-bucket` crea el bucket `tasuke-attachments`:

```bash
docker compose --profile s3 up -d minio minio-bucket
ATTACHMENT_STORE=s3 ATTACHMENT_S3_BUCKET=tasuke-attachments ATTACHMENT_S3_REGION=us-east-1 \
  ATTACHMENT_S3_ENDPOINT=http://localhost:9000 \
  AWS_ACCESS_KEY_ID=tasuke-dev AWS_SECRET_ACCESS_KEY=tasuke-dev-secret \
  corepack pnpm --filter api dev
```

- Las variables de la consola ganan a las de `apps/api/.env` (`node --env-file` no reemplaza una variable que ya existe),
  así que no hace falta tocar ese archivo. Las claves llegan al SDK por su cadena de credenciales por defecto; con
  `ATTACHMENT_S3_ENDPOINT` el adaptador usa direcciones por ruta. La región debe tener la forma de una región de AWS
  (`us-east-1` es la de MinIO por defecto).
- Para probar un cambio de almacén con datos, agregar `ATTACHMENT_STORE_PREVIOUS=gridfs` y, desde `apps/api` con la API
  compilada, `node --env-file-if-exists=./.env dist/main.js attachments copy-store [--verify]` con las mismas variables
  ([14 · Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md)).
- `docker compose stop minio` lo detiene; el contenido queda en el volumen `minio-data`.

### Búsqueda con Atlas Search en local (opcional)

El MongoDB del Compose de desarrollo no tiene Atlas Search, así que en **Plataforma › Búsqueda de tickets** la opción
«Atlas Search» aparece deshabilitada y la bandeja busca con los índices de texto
([ADR-0082](adr/0082-busqueda-de-texto-en-tickets.md), [14 · Búsqueda de texto y Atlas Search](14-operacion/05-diagnostico-y-limites.md#búsqueda-de-texto-y-atlas-search)).
Para probar el adaptador de Atlas Search contra un motor real está la imagen `mongodb/mongodb-atlas-local` (mongod y
mongot en un contenedor). El test de contrato `atlas-ticket-search.atlas.spec.ts` corre solo con
`ATLAS_SEARCH_MONGODB_URI`; sin ella se omite:

```bash
docker run -d --name atlas-local -p 127.0.0.1:27027:27017 mongodb/mongodb-atlas-local:8.3.13
# esperar a que el contenedor esté healthy (unos 10-20 segundos)
docker inspect -f '{{.State.Health.Status}}' atlas-local
cd apps/api
ATLAS_SEARCH_MONGODB_URI='mongodb://127.0.0.1:27027/?directConnection=true' \
  corepack pnpm exec vitest run --project unit atlas-ticket-search.atlas
docker rm -f atlas-local
```

- El test crea los dos índices de búsqueda, `tickets_search` y `messages_search`, y espera por su cuenta a que los dos
  estén `READY` (unos segundos por caso), por eso tarda más que
  los demás tests unitarios. Necesita compilados los paquetes de los que depende la API
  (`corepack pnpm turbo run build --filter=api^...`).
- En CI lo corre el job `api-atlas-search` de `.github/workflows/ci.yml`, con la misma imagen fijada por digest, y falla
  si el informe no muestra todos los tests ejecutados y aprobados (una suite omitida termina igual con código 0).

### Antivirus con ClamAV en local (opcional)

Sin configurarlo, la API no analiza los adjuntos. Para probar el adaptador contra un ClamAV real
([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md)) está su imagen oficial; ocupa alrededor de 1 GiB de memoria. El test
`clamav-malware.scanner.clamd.spec.ts` corre solo con `CLAMAV_TEST_ADDRESS`; sin ella se omite:

```bash
# en la raíz del repositorio: la prueba usa la configuración del kit
docker run -d --name clamav -p 127.0.0.1:3310:3310 --user clamav \
  -v "$PWD/deploy/compose/clamav/clamd.conf:/etc/clamav/clamd.conf:ro" \
  --entrypoint clamd clamav/clamav:1.5.5 --foreground
# esperar a que el contenedor esté healthy (unos 15 segundos)
docker inspect -f '{{.State.Health.Status}}' clamav
cd apps/api
CLAMAV_TEST_ADDRESS=127.0.0.1:3310 corepack pnpm exec vitest run --project unit clamav-malware.scanner.clamd
docker rm -f clamav
```

- La configuración es parte de lo que se prueba: con la que trae ClamAV, un archivo con contraseña sale como limpio.
- Para usarlo con la API local: `MALWARE_SCANNER=clamav` y `CLAMAV_HOST=127.0.0.1` en `apps/api/.env`
  ([variables](13-instalacion/03-configuracion.md#adjuntos)).
- En CI lo corre el job `api-atlas-search` de `.github/workflows/ci.yml`, junto con la suite de Atlas Search, y falla si alguna
  se omite.

### Datos de ejemplo (`tools/dev-seed`)

Un panel recién instalado está vacío. `tools/dev-seed` llena una instalación local con datos ficticios de todas las entidades, **solo a través de la API pública** (con `@tasuke/sdk`): nada
se inserta en MongoDB, así que se respetan los invariantes, la autorización y la auditoría, y no aparece ningún estado que la aplicación real no produzca. Es una herramienta de
desarrollo: ni `apps/` ni `packages/` pueden depender de ella (`corepack pnpm check:boundaries`).

Requisitos: MongoDB en marcha, la API con el proveedor `dev-idp` en `AGENT_IDENTITY_PROVIDERS` y el administrador inicial (`BOOTSTRAP_ADMIN_PROVIDER` `dev-idp` y `BOOTSTRAP_ADMIN_SUBJECT`
igual al `--admin-subject` de abajo, `admin-local` por defecto), y el proveedor de desarrollo (`corepack pnpm --filter dev-idp dev`). La primera vez en la máquina, o tras cambiar la
API, hay que construir el SDK: `corepack pnpm turbo run build --filter=dev-seed`.

```bash
corepack pnpm --filter dev-seed seed                       # un lote con los valores por defecto
corepack pnpm --filter dev-seed seed --tickets 20 --products 2
```

| Opción | Por defecto | Para qué |
|---|---|---|
| `--api` | `http://localhost:3000` | Dirección de la API |
| `--idp` | `http://127.0.0.1:4010` | Dirección del proveedor de desarrollo |
| `--provider` | `dev-idp` | Nombre del proveedor en `AGENT_IDENTITY_PROVIDERS` |
| `--admin-subject` | `admin-local` | `sub` del administrador inicial de plataforma |
| `--admin-email` | `admin@example.test` | Correo que firma el proveedor para ese administrador |
| `--tickets` | `60` | Tickets del lote (1 a 500), repartidos entre los productos |
| `--products` | `3` | Productos del lote (1 a 3: Obras, Facturación y Portal Clientes) |

No lee ningún `.env`: todo va por opciones. Entra como el administrador inicial (token del proveedor de desarrollo y `POST /v1/auth/exchange`) y, si no puede, termina con un mensaje
que apunta a la causa (¿están en marcha la API y el proveedor?, ¿coincide `BOOTSTRAP_ADMIN_SUBJECT`?). Cada paso lo hace quien lo haría en la realidad: la administración, la
plataforma; la configuración de un producto, su `PRODUCT_ADMIN`; el trabajo sobre los tickets, el equipo de la mesa de ayuda; y los tickets entran con la API key del producto, de modo
que los contactos los crea la propia API.

Qué crea un lote (los nombres y los correos son inventados; los dominios son `.test`, reservado para pruebas):

- Por producto: estados por defecto más uno propio, 5 o 6 temas principales (en los dos primeros productos, con subtemas en un segundo nivel y tickets en ellos, ADR-0042), la mesa de ayuda (nivel 1) y 1 o 2 equipos de especialistas con miembros, una segunda versión publicada del flujo de
  trabajo, la identidad de clientes (con una dirección de ejemplo) y dos API keys (una de backoffice, otra de analítica).
- Agentes, todos vinculados a una identidad del proveedor de desarrollo: por producto dos `AGENT`, un `SUPERVISOR` y un `PRODUCT_ADMIN`, y un administrador de plataforma más.
- 5 a 8 empresas con uno o dos dominios.
- Los tickets del lote, con contactos de dominios de empresas y de correo gratuito (`gmail.com`), cada prioridad, cada categoría de estado (`NEW`, `OPEN`, `WAITING_CUSTOMER`,
  `ON_HOLD`, `SOLVED`, `CLOSED`), notas internas, asignaciones y reasignaciones, cambios de prioridad, descartados por cada motivo (y uno restaurado), la división de un mensaje en un ticket
  nuevo y vínculos de contactos con empresas desde el ticket (también «vincular los demás tickets abiertos»).
- Derivaciones (ADR-0055, ADR-0056), por producto y por cada 20 tickets suyos (al menos una ronda si hay tickets que las admitan): 7 derivaciones si el producto tiene 2
  equipos de especialistas y 6 si tiene 1 (sin redirección). Quedan en `PENDING` una sin tomar y, con 2 equipos, otra redirigida del primero al segundo; 2 en `IN_PROGRESS` (una con notas de los dos lados, otra con una pregunta respondida por la mesa de ayuda), 1 en `AWAITING_INFORMATION`, 1 en
  `RESOLVED` y 1 en `RETURNED`. Deriva el agente de la mesa de ayuda que tiene el ticket; toma, pregunta, resuelve, devuelve y redirige el `PRODUCT_ADMIN`,
  que es miembro de todos los equipos de especialistas y de ninguna mesa de ayuda. Solo se derivan tickets que el lote deja en `OPEN` o `ON_HOLD`, después
  de moverlos, nunca uno resuelto, cerrado o descartado (regla de oro 6); las abiertas van en tickets de los dos agentes de la mesa de ayuda (así «Mis
  derivaciones» muestra filas en «Asignados a mí» y en «Mi equipo») y las cerradas, en otro ticket, que vuelve a `OPEN`.

Un lote nuevo agrega datos y nunca falla por los anteriores: los nombres que deben ser únicos llevan una etiqueta corta del lote (por ejemplo `agente-obr-1-k3x9`), y un producto cuyo
nombre o prefijo ya existe recibe otros. La salida imprime solo conteos e identificadores (nada de nombres ni correos, regla de oro 7), lo que la API rechazó (estado y código) y las
API keys por su identificador, sin el secreto.

Para entrar como un agente sembrado: en el proveedor de desarrollo (o en el panel, «Desarrollo») se escribe el `sub` que imprime el comando y cualquier correo, por ejemplo
`<sub>@example.test`. El comando termina con la lista, un agente por línea (rol, prefijo del producto y `sub`):

```text
PLATFORM_ADMIN  -      plataforma-k3x9
AGENT           OBR    agente-obr-1-k3x9
AGENT           OBR    agente-obr-2-k3x9
SUPERVISOR      OBR    supervisor-obr-k3x9
PRODUCT_ADMIN   OBR    admin-obr-k3x9
```

Lo que no se siembra, porque la API aún no lo permite a un agente o necesita algo que un script local no tiene: mensajes del cliente a un ticket existente (los firma el producto con
su propio token de cliente) y respuestas de la mesa de ayuda al cliente. Cuando existan, se agregan aquí.

Prueba: las funciones puras (datos, etiquetas, opciones) se prueban con `corepack pnpm test`; `corepack pnpm turbo run test:e2e --filter=dev-seed` levanta un MongoDB efímero, la API y el
proveedor de desarrollo, ejecuta el lote con poco volumen y comprueba, preguntándole a la API, productos, agentes que entran, estados, prioridades, derivaciones en cada estado (con «Mis derivaciones» de cada agente de la mesa de ayuda) y un segundo lote.

### Primer administrador de la instalación propia (ADR-0052)

En el modo `single`, sin `BOOTSTRAP_ADMIN_*` y mientras la organización no tiene ningún administrador activo, cada
arranque de la API genera un **código de configuración** de un solo uso (150 bits aleatorios en base32 de Crockford,
escrito en grupos de cinco), guarda solo su SHA-256 en el directorio con vencimiento de 24 horas y lo escribe **una
vez** en el log, con nivel `WARN` (`installation_setup_code setupCode=… expiresAt=…`). Con varias réplicas hay varios
códigos válidos; el reclamo los quema todos. El modo `hosted` nunca genera ni acepta un código.

- `GET /v1/installation/setup` (pública, sin caché, con el límite de las lecturas de la página de ingreso) responde
  `UNCLAIMED` o `CLAIMED`; en modo `hosted`, 404. El panel la usa para ofrecer «Configurar Tasuke» (`/setup`).
- La persona escribe el código y elige un proveedor del flujo de código; el BFF inicia el ingreso con
  `POST /v1/auth/oidc/authorizations` y `setupCode`. Un código que no es válido (equivocado, vencido, ya usado, o
  cualquiera en modo `hosted`) recibe el 401 genérico; el panel lo muestra como «código no válido». Los inicios con
  código gastan una unidad de un límite propio por dirección (10 cada 15 minutos; 429 con `Retry-After`), acierten o no.
- Al volver del proveedor, en una sola unidad de trabajo y con el candado de la administración: si la organización
  sigue sin administrador, se queman los códigos y la persona queda como `TENANT_ADMIN`, un agente nuevo vinculado a la
  identidad verificada (con el correo solo si el proveedor lo verificó) o el agente activo que ya la tenía. Lo registra
  el sistema (`installation-setup`). Un agente desactivado con esa identidad no se revive: el reclamo se rechaza y el
  código queda. Los roles salen de Tasuke, nunca de un claim (regla de oro 9).
- Un proveedor puente no puede llevar el código: con un puente, el primer administrador se nombra con
  `BOOTSTRAP_ADMIN_*`.

## Panel (Nuxt como BFF)

El servidor de Nuxt hace el login y guarda la sesión en una cookie cifrada `httpOnly`. El
navegador no maneja tokens; las llamadas pasan por rutas del servidor de Nuxt que usan el SDK.
El login abre una sesión de la API (`POST /v1/auth/sessions`) y guarda en esa cookie el token de acceso y el refresh token; antes de que el de acceso venza, el servidor
lo refresca (un refresco a la vez por sesión) y reemplaza ambos tokens. Cerrar sesión revoca la de la API y borra la cookie.

**Ingreso por el flujo de código (ADR-0046 §3).** Un botón de la página de inicio de sesión cuya entrada de `NUXT_AGENT_PROVIDERS` tiene `kind` lleva a
`/api/auth/login/<name>`. El BFF pide a la API `POST /v1/auth/oidc/authorizations` con el slug y su `redirectUri` (`<origen del panel>/auth/oidc/callback`), sin
organización (modo `single`: la organización por defecto), guarda el `state` del intento en una cookie sellada propia (`tasuke-oidc`: `HttpOnly`, `Secure`,
`SameSite=Lax`, solo para `/auth/oidc`, 10 minutos) y lleva al navegador a la URL de autorización que armó la API. El proveedor devuelve al navegador a
`/auth/oidc/callback` con `code` y `state`: el BFF exige que el `state` sea el de la cookie de ese navegador (así nadie puede hacer entrar a otra persona con
un intento propio), borra la cookie al primer uso y envía `{ state, code }` a `POST /v1/auth/oidc/sessions`; la sesión que recibe se guarda igual que la del
puente. Cualquier fallo vuelve a `/login` con un código: `LOGIN_STATE_INVALID` (otro navegador, un retorno repetido o vencido), `SIGN_IN_CANCELLED` (el proveedor
devolvió un error: la persona canceló o el proveedor no aceptó el ingreso), `AUTHENTICATION_FAILED` (la API rechazó el código o la identidad) y
`SIGN_IN_RESTART_REQUIRED` (el proveedor no respondió y el intento ya se gastó); en todos, la página ofrece empezar de nuevo. El BFF nunca guarda en el log el `code` ni el `state`, solo una clave constante (`login_failed`, `login_start_failed`).

**Botones de la página de inicio de sesión.** Salen de las opciones de ingreso de la API (`GET /v1/auth/sign-in-options`, sin organización en el modo
`single`), que el BFF pide al mostrar la página y otra vez al iniciar un ingreso: solo se puede iniciar un proveedor que la API ofrece. Un proveedor que la
organización crea o habilita por la pantalla de administración tiene botón al instante, y uno deshabilitado lo pierde. Un `BRIDGE` lleva al `ssoUrl` que da
la API; si no da uno (una entrada de puente de `AGENT_IDENTITY_PROVIDERS` sin `ssoUrl`), al de la entrada de `NUXT_AGENT_PROVIDERS` con el mismo `name`, y sin
ninguno no tiene botón. Un `ssoUrl` que no sea `https` (o `http` en esta máquina) o que lleve credenciales nunca se usa. El texto del botón es el
`displayName` de la API cuando tiene uno propio. Solo cuando no lo tiene (una entrada del entorno sin `displayName` se llama como su `name`), lo da el `label`
de la entrada de `NUXT_AGENT_PROVIDERS` con el mismo `name`, y sin esa entrada queda el `name`. `NUXT_AGENT_PROVIDERS` entera es la lista solo cuando la API no responde (sin conexión, un 5xx, su límite o más de 3 segundos sin
contestar: la llamada se cancela), con `sign_in_options_unavailable` en el log; una lista vacía de la API significa que la organización no tiene proveedores y no
muestra botones. Mientras la API responde, una `NUXT_AGENT_PROVIDERS` mal formada no rompe la página ni el inicio del ingreso: se ignora y el log dice
`agent_providers_invalid`; sin respuesta de la API, en cambio, el error nombra la variable.

**Panel alojado (S9, [ADR-0030](adr/0030-workspace-multi-tenant.md) §7).** Con `NUXT_PANEL_BASE_URL` el panel sirve a cada organización en su
subdominio (`<slug>.<base>`), y la API corre con `TENANCY_MODE=hosted`. Sin esa variable nada cambia.

- **Quién es el subdominio.** El BFF lee solo el encabezado `Host`, nunca `X-Forwarded-Host`: el proxy inverso delante del panel debe conservar
  `Host` (en nginx, `proxy_set_header Host $host`). Se acepta el dominio base o exactamente una etiqueta DNS debajo de él, en el puerto de la URL
  base; cualquier otro `Host` es 404. El origen de la organización (`https://<slug>.<base>`) se arma desde la configuración y el `slug`, nunca se
  copia de la petición: es el que exige la comprobación de `Origin` y la base de las dos direcciones de retorno (`/api/auth/callback` del puente y
  `/auth/oidc/callback` del flujo de código). La dirección de retorno sugerida en Organización › Proveedores de identidad también la da el servidor
  (`GET /api/organization`).
- **¿Existe la organización?** El BFF pregunta a la API (`GET /v1/tenants/by-slug/{slug}`) y guarda la respuesta en una caché acotada del proceso
  (60 segundos si existe, 10 si no; a lo sumo 1000 subdominios). Una organización desconocida, reservada o suspendida muestra la misma página
  «No encontramos esta organización» con estado 404 y un enlace al dominio base; nunca se dice que está suspendida. Si la API no responde (3
  segundos), el panel responde 503 y pide reintentar: falla cerrado, nunca dice «no encontrada». En esos casos ninguna ruta del BFF llama a la API
  para iniciar sesión.
- **El dominio base** muestra un formulario: la persona escribe la dirección de su organización y el navegador va a `<slug>.<base>/login`. No
  lista organizaciones ni pregunta si existe una.
- **Ingreso.** El BFF envía el `slug` del subdominio como `tenant` en las opciones de ingreso, en el inicio del flujo de código y en la apertura de
  la sesión del puente. Al terminar, guarda en la parte sellada de la sesión la organización de `GET /v1/me` (`id` y `slug`); si no es la del
  subdominio (o no viene), el ingreso falla con `AUTHENTICATION_FAILED` y la sesión de la API que se abrió se revoca. Una sesión presentada en el
  subdominio de otra organización, o sin organización, se borra y la petición sigue como anónima. En el modo `single` la organización se guarda pero
  no se compara.
- **Cookies.** Si la dirección pública configurada (`NUXT_PANEL_BASE_URL` o `NUXT_PANEL_ORIGIN`) es `https`, la sesión y las cookies de estado del
  puente y del flujo de código se llaman `__Host-nuxt-session`, `__Host-tasuke-login` y `__Host-tasuke-oidc` (`Secure`, `Path=/`, sin `Domain`):
  ningún otro subdominio puede leerlas ni fijarlas. En `http` local conservan sus nombres y rutas.
- **Actualización de un panel `https` anterior a S9.** Con los nombres `__Host-` activos, el BFF hace vencer las cookies viejas
  (`nuxt-session`, `tasuke-login` y `tasuke-oidc`, cada una en su ruta) cuando un navegador todavía las envía y, si la sesión vieja
  se puede abrir con la misma `NUXT_SESSION_PASSWORD`, cierra también su sesión de la API (si no, esa sesión vence sola en la API).
  Por eso cada agente vuelve a ingresar una vez después de actualizar.
- **Pendiente.** No hay prueba de navegador con dos organizaciones ni soporte de `*.localhost` en `tools/dev-idp`: llegan cuando se puedan crear
  organizaciones fuera de las pruebas de la API (ver [08](08-roadmap.md)). Hoy lo cubren las pruebas de extremo a extremo de la API con dos
  organizaciones y las del BFF con distintos `Host`.

**Administración de proveedores (Organización › Proveedores de identidad).** Solo para el administrador de la organización (la marca `platformAdmin` de
`GET /v1/me`); la API decide cada llamada. La lista muestra de cada proveedor su nombre, su identificador (`slug`), el tipo en palabras, si está habilitado, si
tiene alta automática (solo `OIDC` y `GOOGLE_WORKSPACE`) y si lo define la configuración de la instalación: esos se ven, pero no ofrecen ninguna acción (la API
respondería 409 `IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT`).

- **Crear y editar:** el formulario pide solo los campos del tipo elegido: `BRIDGE` el emisor, la URL de claves y la `ssoUrl`; `OIDC` el emisor, el cliente, las
  direcciones de retorno, los dominios (opcionales) y JIT; `GOOGLE_WORKSPACE` lo mismo sin emisor y con al menos un dominio; `GOOGLE` sin emisor, sin dominios y
  sin JIT (ADR-0047). La dirección de retorno del panel (`<origen>/auth/oidc/callback`) viene escrita al crear. El emisor se escribe al crear y después solo se
  muestra (no cambia). El secreto del cliente es de solo escritura: el campo empieza vacío, al editar se llama «Reemplazar el secreto» y vacío conserva el
  guardado; con `private_key_jwt` no hay secreto. Al pasar de `private_key_jwt` a un método de secreto no hay secreto guardado que conservar, así que el
  formulario lo pide antes de enviar.
- Cada proveedor habilitado aparece al instante como botón en la página de inicio de sesión (opciones de ingreso de la API).
- **Habilitar, deshabilitar y borrar** piden confirmación y dicen qué pasa: deshabilitar o borrar cierra en el acto las sesiones abiertas con ese proveedor, y
  el identificador de uno borrado queda reservado. Si es la última vía de entrada de un administrador, la API lo rechaza (409 `LAST_ADMIN_SIGN_IN_PROVIDER`) y el
  diálogo lo explica sin cerrarse.
- **Claves de cliente** (`private_key_jwt`): la URL de claves públicas para copiar, tal como la da la API (`keySetUrl`; sin `API_PUBLIC_URL` en la API no
  la hay, y la pantalla lo dice y sugiere subir el certificado), cada clave con su `kid`, su fecha, el vencimiento de su certificado y si firma ahora, desde cuándo
  firmará (una clave nueva, durante su gracia) o que ya no firma (`signing`, `signsFrom`), la descarga del certificado en PEM (`<slug>-<kid>.pem`) y rotar. Quitar
  una clave pide confirmación y no se ofrece para la que firma (la API la rechazaría con 409 `CLIENT_KEY_IN_USE`). Un certificado que vence en 30 días o menos, o
  ya venció, se avisa en la clave y, si es el de la clave que firma ahora, también en la fila del proveedor.
- Todo error de la API se muestra por su código (`errors.<código>` en los dos idiomas), nunca por su texto: `SECRET_SEALING_NOT_CONFIGURED`,
  `IDENTITY_PROVIDER_DISCOVERY_FAILED`, `IDENTITY_PROVIDER_ISSUER_IMMUTABLE`, `IDENTITY_PROVIDER_LIMIT_REACHED`, `CLIENT_KEY_IN_USE`, `CLIENT_KEY_LIMIT_REACHED`,
  `CLIENT_KEY_NOT_FOUND` y los demás.

## Clientes

El producto firma un JWT corto, con algoritmo asimétrico, con los datos de su usuario (audiencia
`tasuke-contact`, vigencia de minutos). Tasuke Desk lo verifica con las claves del producto
(URL de JWKS configurada por producto; clave pública configurada solo si el producto no tiene
JWKS), exige que `iss` coincida con el emisor configurado del producto que identifica el
`product-key` del widget, y el `ContactResolver` mapea las claims a un contacto (`productId` +
`sub`). No se consulta ningún directorio de usuarios. Solo ve sus tickets. Con `companyScope` en su token, que solo vale si
tiene una empresa y, cuando el token nombra una, si está registrada, ve en la academia el avance de la gente de esa empresa,
donde el producto lo haya encendido
([ADR-0170](adr/0170-academia-para-clientes.md) §10); esa marca todavía no le muestra los tickets de nadie más. Los tokens de cliente y de agente nunca son
intercambiables (audiencia y configuración de emisores distintas). Ver ADR-0023.

`ContactAuthGuard` (ADR-0023, detalles en ADR-0032): el `product-key` del widget (por ahora, el id del
producto) elige el producto; el token se verifica solo con sus claves y su emisor, con audiencia
`tasuke-contact`, vigencia máxima de 15 minutos y los claims `sub`, `email` y `name`. Un emisor pertenece a
un solo producto o a un solo grupo de productos (ver abajo). Todo fallo es el mismo 401 genérico; si el JWKS del producto no responde, 503. La URL de
JWKS se acota al configurarla y al leerla: HTTPS, nombre público, solo direcciones públicas al conectar,
sin redirecciones y con un tope de 64 KiB.

Claves públicas configuradas (ADR-0023, construidas por ADR-0044): en lugar de la URL de JWKS, el `PRODUCT_ADMIN` puede
configurar de una a cinco claves públicas (JWK con `kid`), excluyentes con la URL: una o la otra, nunca las dos. Varias claves
permiten rotar (el token elige la suya por `kid`). Solo se aceptan claves públicas de un tipo que un algoritmo permitido usa
(Ed25519 para EdDSA, P-256 para ES256, RSA de 2048 bits o más para RS256); una clave con miembros privados se rechaza, nunca
se recorta. No se descarga nada: un entorno local o de prueba firma con su propia clave sin publicar un JWKS. La lectura del
producto dice la fuente (`keySource`) y los `kid`, nunca el material de las claves; el cambio se audita sin su contenido.

Orígenes permitidos del widget (ADR-0044): la configuración de identidad de cliente suma `allowedOrigins`, hasta 20 orígenes
exactos (`https://host[:puerto]`, `http` solo para `localhost`, `127.0.0.1` y `[::1]`), vacía por defecto. Solo las rutas del
cliente (`POST /v1/tickets`, `GET /v1/me/tickets`, `GET /v1/tickets/{id}`, `POST /v1/tickets/{id}/messages`,
`GET /v1/tickets/{id}/attachments/{attachmentId}`, `POST /v1/me/attachments`, `GET /v1/me/attachments/rules`, `GET /v1/me/topics` y `GET /v1/me/form`, más `GET /v1/me/aliases` de los grupos de productos) responden CORS. El preflight se acepta si algún producto activo de una organización activa permite el
origen (el navegador no envía `product-key` en él; un estado de organización desconocido cuenta como no activo); la petición real con `Origin` debe venir de un origen del producto de su `product-key`, si no la API
responde 403 `ORIGIN_NOT_ALLOWED` sin procesarla. Siempre `Vary: Origin`, nunca `*` ni credenciales; una petición sin
`Origin` (de servidor a servidor) no cambia.

### Widget de un grupo de productos (ADR-0116)

Un grupo de productos ([ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md); el modelo, en
[03](03-modelo-de-dominio.md#grupo-de-productos-adr-0116)) tiene su propia identidad de cliente y su widget se monta con
`group-key` en lugar de `product-key`.

- **La clave.** El atributo `group-key` del widget (por ahora, el id del grupo) viaja en la cabecera `group-key`, con el
  mismo nombre (`apps/api/src/contacts/infrastructure/http/widget-key.headers.ts`). Las rutas del cliente son las mismas
  que las de un producto, más `GET /v1/me/aliases` (ver [04](04-casos-de-uso.md)).
- **Excluyente con `product-key`.** Un widget con los dos atributos es un error de configuración: muestra un aviso y no
  envía ninguna petición. Una petición con las dos cabeceras recibe el mismo 401 genérico que cualquier fallo de
  autenticación del cliente, y el CORS no le agrega cabeceras.
- **Verificación.** El token se verifica solo con las claves y el emisor del grupo, con las mismas reglas que el de un
  producto (audiencia `tasuke-contact`, algoritmos asimétricos, vigencia máxima de 15 minutos, URL de JWKS o claves
  públicas). El actor queda acotado al grupo (`CONTACT` con `groupId`), y los productos miembros se leen de Tasuke Desk en
  cada petición, nunca del token (regla de oro 9). Un grupo desconocido, uno sin identidad configurada o uno de una
  organización suspendida reciben el mismo 401. Un grupo no tiene estado activo propio: un alias de un producto inactivo
  simplemente no se ofrece.
- **Contacto.** El `ContactResolver` busca primero por `(groupId, sub)` y después por correo y por dominio, como hoy: la
  misma persona que entra por el widget de un producto y por el de un grupo es un solo contacto si comparte el correo.
- **Emisor único.** El emisor de un grupo es único en toda la instalación, entre productos y grupos: el directorio global
  (`customer_issuers`) dice si el dueño es un producto o un grupo, y configurar uno que ya tiene otro dueño es 409
  `CUSTOMER_ISSUER_TAKEN`. `tasuke` sigue reservado. Un producto y un grupo nunca comparten emisor: un token del widget
  del producto abriría tickets en los otros productos del grupo.
- **Orígenes permitidos.** El grupo tiene sus propios `allowedOrigins`, con las reglas de ADR-0044. El preflight se
  acepta si algún producto activo **o** algún grupo de una organización activa permite el origen; la petición real con
  `Origin` y `group-key` debe venir de un origen de **ese** grupo, si no, 403 `ORIGIN_NOT_ALLOWED`.
- **Apariencia pública.** `GET /v1/widget/appearance` con `group-key` devuelve la apariencia resuelta del grupo (grupo,
  luego organización) con sus logos; con las dos claves, ninguna o una desconocida, 404 `PRODUCT_NOT_FOUND`.

### Portal de la academia (ADR-0176)

En el portal no hay una página del producto que entregue tokens todo el tiempo: el cliente entra una vez y Tasuke Desk guarda su
sesión. Hay tres credenciales, y ninguna sirve en el lugar de otra:

| Credencial | Quién la emite | Dura | Qué abre |
|---|---|---|---|
| Token de ingreso, audiencia `tasuke-portal`, con `nonce` y `jti` | El producto o el grupo, con las claves de su identidad de clientes | 5 minutos como máximo, y sirve una vez | Una visita que ya empezó en ese navegador; nunca el widget ni la API |
| Sesión: un secreto al azar en la cookie `__Host-tasuke-session` (`Secure`, `HttpOnly`, `SameSite=Lax`) | Tasuke Desk | 8 horas, sin renovarse | La página del portal en ese dominio |
| Token de la academia, emisor `tasuke-portal` y audiencia `tasuke-academy` | Tasuke Desk, para una sesión abierta | 5 minutos como máximo | Las rutas de la academia de ese producto o ese grupo; ni los tickets ni nada del equipo |

- **Nadie empieza el ingreso de otra persona.** El `nonce` sale de la cookie de la visita y de ese dominio. La vuelta llega desde
  otro sitio, así que solo da un código de un uso, que vale 2 minutos y en ese navegador. Quien haga llegar su propio token a otra
  persona no la deja dentro de su cuenta.
- **La sesión se comprueba en cada pedido.** Termina con «Salir», al apagar el portal, al desactivar el producto o al cambiar su
  emisor o sus claves. De su secreto se guarda solo el hash.
- **El contacto es el mismo que en el widget,** por su `sub`. `companyScope` vale solo para la empresa que tenía al entrar.
- **Los fallos** no le dicen la causa al cliente. Quedan en el registro (`academy_portal_sign_in_failed reason=…`), sin el token ni
  datos de la persona. Qué debe firmar el producto está en [06](06-integraciones.md#portal-de-la-academia).

## Casillas de correo (ADR-0048)

La casilla de soporte se conecta con su **propio consentimiento OAuth**: la instalación tiene un cliente OAuth de tipo
**Interno** y una persona inicia sesión en Google con la cuenta de la casilla y concede solo
`https://www.googleapis.com/auth/gmail.modify`. Tasuke comprueba con `users.getProfile` que la cuenta es la dirección
registrada, sella el refresh token con `SECRET_SEALING_KEYS` (contexto `mailbox:<organización>:<casilla>`) y nunca lo
devuelve ni lo registra. Sin clave maestra no se puede conectar ninguna casilla.

En la consola de Google Cloud (el mismo proyecto del ingreso de agentes sirve):

1. **APIs y servicios › Biblioteca:** habilitar la **Gmail API**.
2. **Pantalla de consentimiento de OAuth:** tipo **Interno**; agregar el alcance `.../auth/gmail.modify`.
3. **Credenciales › ID de cliente de OAuth**, tipo **Aplicación web**, con un URI de redireccionamiento exacto:
   `https://<panel>/mailboxes/callback` (en local, `http://localhost:3001/mailboxes/callback`).
4. En la API: `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` (los dos o ninguno), y `GMAIL_OAUTH_REDIRECT_URI`,
   que sin definir se deriva de `PUBLIC_URL` (`<PUBLIC_URL>/mailboxes/callback`; la variable explícita gana).
   `GMAIL_POLL_INTERVAL_SECONDS` (15 por defecto) fija el sondeo. Las variables `GMAIL_API_URL` y
   `GMAIL_OAUTH_{AUTHORIZATION,TOKEN,REVOKE}_URL` existen solo para apuntar a un falso de Google en las pruebas.

En el panel, **Organización › Casillas de correo** (administrador de la organización) o **Producto › Casilla de correo**
(`PRODUCT_ADMIN`): registrar la dirección, pulsar **Conectar** e iniciar sesión **como la casilla**. Si Google revoca el
acceso (cambio de contraseña de la casilla, acceso retirado), la casilla queda **desconectada**, el panel lo muestra y pide
**Reconectar**; mientras tanto el ingreso se pausa y las respuestas esperan sin gastar intentos.

Para trabajar en local sin Google: `node apps/api/test/support/fake-google-server.ts` (desde la raíz del repositorio; es código de pruebas y no está en la imagen) levanta un falso de Google en el puerto 3625
(`FAKE_GOOGLE_PORT`), con cliente `tasuke-e2e` y secreto `secret` (`FAKE_GOOGLE_CLIENT_ID`, `FAKE_GOOGLE_CLIENT_SECRET`);
apuntar las variables de prueba de arriba a él. Acepta el consentimiento como la cuenta de `login_hint` y deja entregar
correos con `POST /_fake/deliver`.

## Servicios

API keys por producto con permisos acotados, guardadas hasheadas, rotables y revocables.
Nunca se usan desde el navegador.

Se administran por la API (`/v1/api-keys`, ver [04](04-casos-de-uso.md)), solo con el token de un `PLATFORM_ADMIN`: ni un
`PRODUCT_ADMIN` del producto ni una API key (con los alcances que tenga) las crean, leen o revocan. La clave en claro
(`tsk_<prefijo>_<secreto>`) aparece **solo** en la respuesta 201 de la creación, que no se guarda en cachés (`no-store`): se guarda
únicamente su hash, y el listado muestra el prefijo, nunca el secreto ni el hash; no está en un evento, en la auditoría ni en un
log. Una clave perdida se revoca y se reemplaza (rotar es crear la nueva, cambiar al llamador y revocar la vieja); revocada, deja
de autenticar de inmediato con el mismo 401 genérico.

## Herramientas de monitoreo (ADR-0173)

New Relic, Datadog, Grafana, Alertmanager u otra herramienta se identifica con la clave de su conexión, que es de la organización
y no de un producto ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6).

- **Solo sirve para enviar señales** a `POST /v1/monitoring/signals`. No lee ni publica nada, y ninguna otra ruta la acepta.
  Su `ActorRef` es `INTEGRATION` con `integration: 'MONITORING'` y sin producto, así que no llega a ningún ticket
  ([ADR-0126](adr/0126-actor-de-integracion.md)).
- **Formato y guardado.** `tsm_<prefijo>_<secreto>`, en la cabecera `X-Monitoring-Key`. Se guarda solo el hash del secreto, y la
  clave completa aparece una única vez, en la respuesta 201 (`no-store`) que la crea o la cambia.
- **Cambiarla sin perder alertas.** La anterior sirve 24 horas más, mientras se pega la nueva en la herramienta. Si se filtró, se
  corta en el momento. Cambiarla otra vez termina con la más vieja: nunca sirven más de dos. Por eso cambiarla y cortar la
  anterior nombran la clave actual que ve quien lo pide (`keyPrefix`): si se perdió la respuesta y alguien repite el pedido, o si
  otra persona la cambió mientras tanto, es un 409 y ninguna herramienta se queda sin la suya. Revocar la conexión termina con
  todas.
- **Organización.** El directorio global conoce la organización de cada clave por el hash del secreto, como con una clave de API.
- **Un solo 401.** `AUTHENTICATION_FAILED`, con el desafío `MonitoringKey`, para toda clave que no sirve: falta, está mal
  escrita, no existe, venció, se revocó, es de una organización suspendida o llegó con el encabezado `Origin`, que solo manda un
  navegador. El motivo queda solo en el registro (`monitoring_key_auth_failed reason=…`).
- **Quién la administra.** Solo el administrador de la organización (`TENANT_ADMIN`), nunca con un token de acceso personal. Quien
  publica ve la conexión y el prefijo de la clave.
- **Auditoría.** Crear, cambiar y revocar una conexión, y cambiar su clave o cortar la anterior, con ids y hechos: nunca el
  secreto, su hash ni el nombre.

## Tokens de acceso personal (ADR-0131)

Un token de acceso personal (PAT) es la credencial de un **agente** para usar la API REST desde scripts o herramientas
propias, en todos los productos en los que trabaja. Quien lo presenta actúa como ese agente: el guard de agentes carga
al agente en cada llamada, con sus productos, roles y equipos de ese momento, y los casos de uso deciden como siempre.

- **Sin administración de la organización.** El `ActorRef` de un PAT lleva `tenantAdmin: false` aunque el agente sea
  administrador, y la marca `credential: 'PERSONAL_ACCESS_TOKEN'`. Con un PAT no se crean ni revocan PAT, no se
  autorizan ni revocan IAs conectadas y no se vinculan ni desvinculan cuentas de acceso; tampoco sirve en el servidor
  MCP (`/v1/mcp`) ni en las rutas de sesión (`/auth/*`).
- **Formato y guardado.** `tsp_<prefijo>_<secreto>`, con un prefijo distinto del de las claves de API (`tsk_`). Se
  guarda solo el hash del secreto, y el texto completo aparece una única vez, en la respuesta 201 de la creación
  (`no-store`). Se envía en `Authorization: Bearer tsp_...`; una llamada con el encabezado `Origin` se rechaza aunque el
  token sea válido.
- **Organización.** El directorio global conoce la organización del token por el hash del secreto. Una organización
  suspendida responde el 401 genérico, como con una clave de API.
- **Vencimiento.** Opcional: 30, 90 o 365 días, o sin vencimiento; 90 por defecto. Un token vencido o revocado responde
  el mismo 401 genérico que uno que no existe.
- **Interruptor.** El administrador de la organización (`TENANT_ADMIN`, nunca con un PAT) los activa en «Organización → Acceso → Tokens de acceso personal»; están
  apagados por defecto. Apagado, ningún PAT autentica ni se crea, y al encenderlo vuelven los que no se revocaron ni
  vencieron.
- **Quién los gestiona.** Cada agente crea, lista y revoca los suyos en «Mi perfil», hasta 10 activos. El
  administrador ve y revoca los de todos, sin ver nunca un secreto. Desactivar a un agente revoca sus tokens.
- **Auditoría.** Crear y revocar emiten `identity.personal-access-token-created` y
  `identity.personal-access-token-revoked`, con ids y hechos, nunca el secreto ni su hash. El último uso se guarda como
  mucho una vez por minuto por token.
