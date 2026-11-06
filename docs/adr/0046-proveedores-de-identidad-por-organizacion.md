# ADR-0046: Proveedores de identidad de agentes por organización

- Estado: Aceptada (2026-10-10)
- Implementación: Completa
- Modifica: [ADR-0016](0016-api-first-y-consumidores.md) (la audiencia `tasuke-agent` como única audiencia aceptada),
  [ADR-0030](0030-workspace-multi-tenant.md) (§7 y la consecuencia sobre los proveedores de identidad),
  [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) (el refresco también comprueba que el proveedor
  siga habilitado)
- Modificada por: [ADR-0047](0047-cuentas-personales-de-google.md) (el tipo `GOOGLE` para cuentas personales; `OIDC` no
  admite el emisor de Google; JIT nunca por un dominio de correo público),
  [ADR-0052](0052-instalacion-sin-friccion.md) (§10: el primer administrador por código de configuración y la
  dirección de retorno derivada de `PUBLIC_URL`)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (los roles se leen de Tasuke),
  [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (emisores de los clientes),
  [ADR-0026](0026-sin-autoadministracion-de-roles.md) (nadie se otorga permisos),
  [ADR-0028](0028-producto-open-source-servicio-gestionado.md) (servicio gestionado)
- Fecha: 2026-10-10

## Contexto
[ADR-0030](0030-workspace-multi-tenant.md) decidió que los proveedores de identidad de los agentes pasan de
configuración de la instalación a configuración por organización, sin decidir cómo. Hoy:

- Los proveedores son configuración de la instalación: la variable `AGENT_IDENTITY_PROVIDERS` en la API
  (`agent-auth.config.ts`) y `NUXT_AGENT_PROVIDERS` en el panel (`agent-providers.ts`), con a lo sumo diez.
- El esquema de un proveedor exige `audience` igual al literal `tasuke-agent`. Un ID token de Google Workspace
  lleva como `aud` el client id de la aplicación, así que hoy no se puede configurar.
- No hay flujo de código de autorización de OIDC ni lugar donde guardar un client secret: el único camino es el
  traspaso firmado del puente de usuarios del producto ([09](../09-autenticacion.md)).
- El key set de un proveedor de agentes se descarga sin la protección contra SSRF (`createRemoteJWKSet` sin
  `customFetch`), a diferencia del de los emisores de clientes, que pasa por `createJwksFetch`
  (`guarded-jwks-fetch.ts`: solo direcciones públicas al conectar, sin redirecciones, 64 KiB como máximo).
- Un token usado se recuerda por proveedor y `jti` (`agent_used_tokens`).
- El servicio gestionado ([ADR-0028](0028-producto-open-source-servicio-gestionado.md)) atiende a muchas
  organizaciones, y cada una necesita su propio SSO.

## Decisión

### 1. Tipos de proveedor
- **`OIDC`:** genérico. El emisor se descubre con `.well-known/openid-configuration`, descargado a través de la
  protección contra SSRF. Cubre Entra ID, Okta y cualquier proveedor que cumpla OIDC.
- **`GOOGLE_WORKSPACE`:** emisor predefinido de Google y el claim `hd` (dominio de Workspace) obligatorio.
- **`BRIDGE`:** el traspaso firmado de hoy, con audiencia `tasuke-agent` y la `ssoUrl` a la que el panel lleva al
  navegador.
- SAML queda fuera de alcance.

### 2. Audiencia
- Cada proveedor `OIDC` o `GOOGLE_WORKSPACE` usa su client id como audiencia.
- Se mantiene el principio de [ADR-0016](0016-api-first-y-consumidores.md): la audiencia debe ser exclusiva del
  ingreso del personal a Tasuke. Un client id dedicado a Tasuke cumple esa condición. El literal `tasuke-agent`
  sigue siendo la audiencia de `BRIDGE`, y `tasuke-contact` nunca se acepta para un agente (regla de oro 10).

### 3. La API es el único cliente OIDC
- La API es un cliente confidencial. El BFF solo redirige a la URL de autorización que arma la API y le devuelve el
  `code`; la API lo canjea y abre la sesión de siempre ([ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md)).
- PKCE también para el cliente confidencial (RFC 9700), `state` y `nonce` atados al intento de ingreso y un
  `redirect_uri` registrado que debe coincidir exactamente.
- Autenticación del cliente con `private_key_jwt` cuando el proveedor la admite; si no (Google), con client secret.
- Aclaración (S8b): la clave de `private_key_jwt` es un par RSA (RS256) que Tasuke genera por proveedor; la parte pública se publica en una URL pública por
  organización y proveedor, y la aserción lleva como `aud` el endpoint de token. Los ID tokens de los tipos `OIDC` y `GOOGLE_WORKSPACE` solo se aceptan en este
  flujo, nunca en el intercambio de tokens ni en la apertura de sesión del puente.
- Aclaración (2026-11-05): el inicio acepta un campo opcional `selectAccount` (sí o no). Con `true`, la API agrega ella
  misma `prompt=select_account` a la URL que arma, para los tipos `OIDC`, `GOOGLE_WORKSPACE` y `GOOGLE`; ningún valor de
  `prompt` viene de quien llama. El panel lo usa en «Probar con otra cuenta» tras un ingreso rechazado. El BFF sigue
  sin tocar la URL.

### 4. Secretos guardados cifrados
- Los client secrets se guardan con cifrado de sobre: una clave de datos por secreto, AES-256-GCM, y esa clave
  envuelta por una clave maestra que viene de la configuración de la instalación o de un KMS.
- La API nunca devuelve un secreto (solo escritura) y se admite rotar la clave maestra.
- Aclaración (S8b): la clave maestra es un llavero de la instalación (`SECRET_SEALING_KEYS` y `SECRET_SEALING_ACTIVE_KEY_ID`); el valor sellado nombra la clave que
  lo selló y está ligado a su organización y proveedor. Sin clave maestra, los proveedores `OIDC` y `GOOGLE_WORKSPACE` se rechazan y todo lo demás funciona igual.
- Un hash no sirve: el secreto se presenta al proveedor, así que hay que poder recuperarlo.

### 5. Edad del token y `jti` según el tipo
- Son fijos por tipo, no configurables. El flujo de código se apoya en el `code` de un solo uso y en el `nonce`.
- `BRIDGE` conserva lo de hoy: `jti` obligatorio y edad máxima corta.
- Aclaración (S8a): un `BRIDGE` creado por una organización tiene esas reglas fijas (`jti` obligatorio, 60 segundos). Los
  proveedores de `AGENT_IDENTITY_PROVIDERS` conservan sus `requireJti` y `maxTokenAgeSeconds`, porque son configuración de la
  instalación y así una instalación existente sigue funcionando sin cambios.

### 6. Claves de unicidad
- El slug del proveedor es único por organización; su id interno, único en la instalación.
- La identidad del agente (proveedor y sujeto) sigue siendo única por organización (decisión Q1,
  [02](../02-arquitectura.md)).
- La clave de un token usado pasa a ser `[issuer, jti]` en toda la instalación: un token ya usado se rechaza en
  cualquier organización.
- Aclaración (S8a): la clave incluye también la clave pública que verificó la firma del token, por su huella RFC 7638
  (SHA-256): `[huella, issuer, jti]`. Una organización puede configurar cualquier emisor con claves propias y no debe
  poder gastar los tokens de otra. Se usa la huella y no el texto de `jwksUri` porque dos URL distintas pueden servir las
  mismas claves (una barra final, mayúsculas en el host, una query): las organizaciones que confían en las mismas claves
  comparten el registro de tokens usados, escriban la URL como la escriban.
- La clave del límite de ingresos incluye la organización.

### 7. Verificación
- El verificador resuelve primero la organización, después sus proveedores y recién entonces compara `iss`. La
  organización nunca se deduce de `iss`.
- Los key sets se cachean y se comparten por `jwksUri` (LRU acotado); la audiencia y la política de dominio son de
  cada organización.
- Aclaración (S8a): la clave del caché es la política de descarga junto con el `jwksUri`. Así, la URL que configura una
  organización nunca se descarga con la regla más amplia de los proveedores de la instalación (loopback permitido), aunque
  coincida con la de uno de ellos.

### 8. La organización al iniciar sesión
- Mientras no existan los subdominios del panel, las peticiones de intercambio y de sesión aceptan un slug de
  organización opcional. En el modo `single` se usa la organización por defecto.
- Un slug desconocido recibe el mismo 401 genérico que cualquier ingreso fallido, para no revelar qué
  organizaciones existen.
- Con subdominios, el BFF la deduce del `Host` ([ADR-0030](0030-workspace-multi-tenant.md) §7).
- Aclaración (S9): en el modo `hosted` no hay organización por defecto: un ingreso sin slug (canje, apertura de
  sesión, inicio del flujo de código) recibe el 401 genérico y las opciones de ingreso sin slug son una lista
  vacía. En los dos modos, un slug reservado (`default` incluido) o de una organización que no está `ACTIVE`
  recibe la misma respuesta que uno desconocido. El panel alojado envía siempre el slug de su subdominio en las
  opciones de ingreso, en el inicio del flujo de código y en la apertura de la sesión del puente, y rechaza un
  ingreso cuya organización (según `GET /v1/me`) no es la del subdominio. `AGENT_IDENTITY_PROVIDERS` y
  `BOOTSTRAP_ADMIN_*` impiden arrancar en modo `hosted`: cada organización configura sus proveedores (§11).

### 9. SSRF
- Los proveedores que configura una organización siguen las reglas estrictas que ya rigen para los emisores de
  clientes: `https`, nombre DNS público, comprobación de la dirección al conectar, sin redirecciones y con tope de
  tamaño de la respuesta.
- Los proveedores de la configuración de la instalación conservan la regla de URL de hoy (`http` en loopback para
  desarrollo), pero también se descargan con la protección contra SSRF.
- Aclaración (F53): esa regla amplia vale solo cuando el emisor configurado está en la propia máquina (`localhost` o
  `127.0.0.1`). Los endpoints que publica el documento de discovery de un emisor público son contenido remoto: aunque el
  proveedor sea de la instalación, siguen la regla estricta (`https`, nombre DNS público, dirección pública al
  conectar), y ese documento y esos endpoints se descargan con la protección estricta.

### 10. Instalación propia (modo `single`)
- Los proveedores de `AGENT_IDENTITY_PROVIDERS` se insertan o actualizan al arrancar, marcados como gestionados por
  el entorno, y son de solo lectura por la API.
- Un proveedor que se quita del entorno queda deshabilitado.
  > Modificado por [ADR-0052](0052-instalacion-sin-friccion.md): una entrada OIDC sin `redirectUris` usa
  > `<PUBLIC_URL>/auth/oidc/callback`, y sin `BOOTSTRAP_ADMIN_*` el primer administrador se reclama con el código de
  > configuración que la API escribe en el log.

### 11. Administración
- El administrador de la organización (`TENANT_ADMIN`) crea, edita, deshabilita y borra proveedores. Todo cambio se
  audita.
- Protección contra el bloqueo: no se puede deshabilitar ni borrar el último proveedor por el que puede entrar un
  administrador activo de la organización. La designación excepcional del operador
  ([ADR-0030](0030-workspace-multi-tenant.md) §4) sigue siendo el último recurso.
- Por ahora no hay una lista de emisores permitidos por el operador.
- El emisor de un proveedor no cambia después de crearlo (409 al intentarlo); para pasar a otro emisor se crea otro proveedor.

### 12. Deshabilitar un proveedor
- Revoca las sesiones abiertas a través de él.
- Cada refresco comprueba además que el proveedor de la sesión siga habilitado
  ([ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) §5).

### 13. Alta automática (JIT)
- Opcional por proveedor y desactivada por defecto.
- Activada, un ingreso por ese proveedor cuyo dominio verificado esté permitido (`hd` de Google o un dominio de
  correo verificado por el proveedor) crea un `Agent` sin roles y sin equipos. Se mantiene
  [ADR-0026](0026-sin-autoadministracion-de-roles.md): nadie se otorga permisos. El alta queda auditada.
- Aclaración (S8b): el dominio verificado es el `hd` en Google (que además debe estar entre los dominios del proveedor) y, en un proveedor `OIDC`, el dominio del
  correo solo con `email_verified` verdadero. Un agente desactivado que ya tiene la identidad nunca se reactiva.

### 14. Organización sin proveedores
- Una organización sin proveedores habilitados rechaza el ingreso con el 401 genérico.
- No se ofrece «encontrar mis organizaciones» por correo: la organización nunca sale del proveedor. Queda en el
  backlog ([08](../08-roadmap.md)) porque requiere el correo saliente.

## Consecuencias
- Cambia el esquema de configuración de proveedores: la audiencia deja de ser un literal fijo y un proveedor pasa a
  tener tipo, organización y estado.
- Las identidades, los tokens usados y los límites de ingreso llevan la organización o el emisor en su clave.
- La API guarda secretos recuperables por primera vez: la clave maestra pasa a ser un secreto de la instalación que
  hay que custodiar y poder rotar.
- La descarga del key set de los agentes queda protegida contra SSRF igual que la de los clientes.
- Secuencia de implementación:
  - **S8a**, base sobre el modelo del puente: endpoints de administración, verificador por organización, protección
    contra SSRF en el key set de los agentes, claves con organización y siembra desde el entorno.
  - **S8b**: flujo de código de autorización, secretos cifrados y alta automática.

## Alternativas consideradas
- **El BFF como cliente OIDC:** el secreto viaja y vive en dos procesos, y cada consumidor de la API tendría que
  reimplementar OIDC.
- **Mantener solo el puente:** cada organización tendría que operar su propio firmador de tokens.
- **Una lista de proveedores para toda la instalación:** sin SSO por organización.
- **Clave de token usado por organización:** más débil, porque el mismo token podría usarse una vez en cada
  organización.
