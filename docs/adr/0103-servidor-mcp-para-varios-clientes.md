# ADR-0103: Servidor MCP para varios clientes: Slackbot y Claude

- Estado: Propuesta
- Implementación: Pendiente (propuesta sin aceptar; no hay código MCP)
- Decidida por: pendiente de aceptación. El dueño del producto decidió el 2026-11-07 que el piloto se integra con
  Slackbot **y** con Claude (claude.ai, Claude Desktop y Claude Code), con más clientes de IA después; este ADR propone
  cómo. El mismo día decidió la URL por organización y la vida de los tokens (preguntas abiertas 1 y 2).
- Fecha: 2026-11-07
- Modifica a: [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§1: la capa común sirve a dos puertas;
  §6: el OAuth por agente entra en el piloto, generalizado y con otra audiencia; §8: la configuración pasa a ser una
  lista de clientes; el alcance del piloto y «Fuera de alcance»: Claude entra)
- Relacionada con: [ADR-0011](0011-autenticacion.md) (sin usuarios ni contraseñas propios),
  [ADR-0016](0016-api-first-y-consumidores.md) (audiencias exclusivas),
  [ADR-0017](0017-roles-y-permisos.md) (roles leídos de Tasuke),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones),
  [ADR-0031](0031-perfiles-de-instalacion.md) (perfil liviano),
  [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) (refresh rotativo del panel),
  [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (proveedores de identidad; §2 audiencias; §12
  deshabilitar un proveedor), [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (instalación de Slack),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (`integration_settings`),
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (búsqueda de texto), ADR-0102 (perfil del agente; se trabaja en otra
  rama: la lista de «IAs conectadas» se coordina con él), [07](../07-requisitos-no-funcionales.md),
  [11](../11-oportunidades-y-paridad.md), [12](../12-modelo-de-producto.md)
- Complementada por: [ADR-0104](0104-conversacion-publica-en-los-clientes-mcp.md) (propuesta: la conversación pública
  de los tickets en los clientes MCP, una cuarta herramienta y el texto en `search_tickets`)

## Contexto
[ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) decidió un servidor MCP de solo lectura con Slackbot
como único cliente del piloto, identificado por la firma de Slack y el correo verificado (`slack_identity_auth`). El
OAuth por agente (§6, `manual_auth`) quedó como respaldo fuera del piloto, porque exige que Tasuke sea servidor de
autorización: la parte cara.

El 2026-11-07 el dueño del producto decidió que el piloto también se integra con **Claude** (claude.ai, Claude Desktop y
Claude Code), y que habrá más clientes de IA después. Claude no tiene la identidad de Slack: cada agente debe autorizar a
Claude con su propio inicio de sesión. Este ADR trae al piloto el OAuth por agente de ADR-0077 §6, generalizado para
cualquier cliente MCP.

### Lo verificado (2026-11-07)
Se consultaron las fuentes oficiales el 2026-11-07; lo que no dicen queda marcado **sin verificar**.

| Tema | Qué dicen las fuentes | Fuente |
|---|---|---|
| Especificación MCP | Revisión vigente: 2026-07-28. La autorización es opcional, pero un transporte HTTP **debería** (SHOULD) seguirla. El servidor MCP es un *resource server* de OAuth 2.1; el servidor de autorización puede estar en el mismo servicio o aparte | [versioning](https://modelcontextprotocol.io/specification/versioning), [authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| Descubrimiento | El servidor **debe** publicar Protected Resource Metadata (RFC 9728) con `authorization_servers`, por `WWW-Authenticate: Bearer resource_metadata=…` en el 401 o por well-known (con el camino insertado, `/.well-known/oauth-protected-resource/<path>`, o en la raíz). El servidor de autorización **debe** publicar sus metadatos (RFC 8414) o el descubrimiento de OIDC | [authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| PKCE y audiencia | PKCE con `S256` obligatorio, y `code_challenge_methods_supported` debe estar presente. El cliente envía `resource` (RFC 8707) y el servidor **debe** validar la audiencia. Prohibido reenviar tokens: el servidor «MUST NOT accept or transit any other tokens» | [authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| Registro de clientes | Prerregistro; Client ID Metadata Documents (CIMD, SHOULD, anunciado con `client_id_metadata_document_supported: true`); el registro dinámico (DCR, RFC 7591) es MAY y está deprecado | [authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| Alcances y tokens | Alcances por `scope` en `WWW-Authenticate`; `403 insufficient_scope`. El servidor de autorización **debe** rotar los refresh tokens de clientes públicos, comparar la URI de redirección de forma exacta y mostrar el host de redirección en el consentimiento; `iss` en la respuesta (RFC 9207), SHOULD | [authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) |
| Claude: versiones y transporte | Claude sigue las especificaciones de autorización 2025-03-26, 2025-06-18 y 2025-11-25 (todavía no la 2026-07-28); Streamable HTTP | [authentication](https://claude.com/docs/connectors/building/authentication.md), [building](https://claude.com/docs/connectors/building/index.md) |
| Claude: registro | Usa CIMD solo si el servidor de autorización anuncia `client_id_metadata_document_supported: true` **y** `"none"` en `token_endpoint_auth_methods_supported`; si no, DCR. Client id y secreto manuales, opcionales | [authentication](https://claude.com/docs/connectors/building/authentication.md) |
| Claude: flujo | Necesita un 401 para empezar. El `resource` de la PRM debe ser **exactamente** la URL que escribió el usuario; solo usa la primera entrada de `authorization_servers`. Redirección `https://claude.ai/api/mcp/auth_callback`, compartida por web, Desktop y móvil (puede pasar a `https://claude.com/api/mcp/auth_callback`: hay que admitir las dos). Endpoint de token en form-urlencoded, `invalid_grant` ante un refresh muerto, refresh rotado. Tiempos: 10 s para descubrimiento, registro y token; 30 s para el refresh | [authentication](https://claude.com/docs/connectors/building/authentication.md) |
| Claude: red | El tráfico sale de la nube de Anthropic, `160.79.104.0/21`, también el de Desktop | [authentication](https://claude.com/docs/connectors/building/authentication.md), [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| Claude: planes | Free (1 conector propio), Pro, Max, Team y Enterprise. En Team solo los Owners agregan conectores y después cada usuario se conecta con su propio OAuth. Desktop y claude.ai comparten los conectores remotos | [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| Claude: herramientas | Las herramientas necesitan `title` y `readOnlyHint` o `destructiveHint`; las de solo lectura pueden ejecutarse sin confirmación por llamada (criterio de revisión del directorio; para conectores propios, **sin verificar**). Unos 150 000 caracteres por resultado y 240 s por llamada | [review-criteria](https://claude.com/docs/connectors/building/review-criteria.md), [building](https://claude.com/docs/connectors/building/index.md) |
| Claude Code | `claude mcp add --transport http <name> <url>` y luego `/mcp`. Detecta CIMD con los metadatos en `https://claude.ai/oauth/claude-code-client-metadata`; si no, DCR; o un `--client-id` prerregistrado. Redirección por loopback `http://localhost:<port>/callback` con puerto aleatorio: el servidor de autorización debe aceptar `http://localhost/callback` y `http://127.0.0.1/callback` sin mirar el puerto. Resultados recortados a 25 000 tokens (`MAX_MCP_OUTPUT_TOKENS`). El tráfico sale de la máquina del usuario (deducido, **sin verificar**) | [Claude Code MCP](https://code.claude.com/docs/en/mcp) |
| Datos en Anthropic | Retención y uso para entrenamiento de los resultados de las herramientas: **sin verificar** en fuentes primarias | — |
| CIMD de claude.ai | La URL exacta de los metadatos del cliente que usa claude.ai web: **sin verificar** (se confirma en el spike) | — |

### Lo que hay hoy en el código (verificado en main, 2026-11-07)
- **Tokens propios de los agentes:** Tasuke ya firma sus tokens de acceso
  (`apps/api/src/identity/infrastructure/jose-agent-tokens.ts`: EdDSA, `iss: 'tasuke'`, `aud: 'tasuke-api'`, 15 minutos,
  claim `tid`). Hay una sola clave (`AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID`), sin JWKS de los tokens propios ni
  rotación.
- **No hay servidor de autorización:** no existen `/authorize`, `/token` de RFC 6749, metadatos del servidor de
  autorización, PRM ni DCR. Tasuke es **cliente** OIDC con PKCE S256
  (`apps/api/src/identity/application/start-oidc-sign-in.ts`) y tiene una API propia de intercambio y sesión
  (`auth.controller.ts`, [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md)).
- **Actor:** `AgentAuthGuard` (`identity/infrastructure/http/agent-auth.guard.ts`) y `ActorRefAssembler`
  (`identity/application/actor-ref.assembler.ts`) arman roles y equipos desde Tasuke. `TenantResolver.stampFromAgentToken`
  resuelve la organización por `tid`; `stampFromTenantSlug` existe para las rutas de inicio de sesión.
- **Configuración:** el puerto `IntegrationSettings`
  (`apps/api/src/installation/application/ports/integration-settings.ts`) solo guarda `contentInIntegrations`.
- **Límites de ritmo:** el puerto `shared/application/rate-limiter.ts` tiene un único adaptador en memoria, por proceso.
- **Audiencia en ADR-0077 §6:** decía que el MCP rechaza `tasuke-agent`, pero `tasuke-agent` es la audiencia de los
  tokens del proveedor puente (`identity/domain/agent-identity-provider.ts`, `BRIDGE_AUDIENCE`); la del token del panel
  es `tasuke-api`. Este ADR lo corrige en ADR-0077.

## Decisión
**En una línea:** una sola capa de herramientas de solo lectura (la de ADR-0077) con dos puertas: `/mcp/slack` para
Slackbot, sin cambios, y una puerta OAuth nueva por organización, `/o/<slug>/mcp`, para Claude y los clientes que
vengan. Tasuke actúa como servidor de
autorización OAuth 2.1, delega la autenticación en los proveedores de identidad de la organización y emite su propio
token con una audiencia exclusiva del MCP. Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Capa común | Las tres herramientas y la salida de ADR-0077 §1–§3, dos puertas (punto 1) |
| Autenticación | Delegada en los proveedores de ADR-0046; Tasuke autoriza y emite el token (punto 2) |
| Token | Audiencia = URI del recurso MCP de la organización; acceso de 15 minutos; refresh rotado, revocable y vencido a los 30 días sin uso; claves en un JWKS con rotación (punto 3) |
| Endpoints | PRM, metadatos RFC 8414, `/authorize`, `/token`, revocación (punto 4) |
| Registro | Solo CIMD con una lista cerrada de clientes; sin DCR (punto 5) |
| Configuración | Lista de clientes MCP habilitados por organización, apagada por defecto (punto 6) |
| Control del agente | Consentimiento, «IAs conectadas» y revocación por cliente (punto 7) |
| Red | Endpoints públicos con TLS; límites de ritmo compartidos entre réplicas (punto 8) |
| URL | `/o/<slug>/mcp` en los dos modos de instalación; Anthropic como tercero en la versión alojada (punto 9) |
| Registros | Los de ADR-0077 §10 más el client id; nunca tokens ni códigos (punto 10) |

### 1. Una capa de herramientas, dos puertas
- **Decisión:** la capa de ADR-0077 §1–§3 no cambia: las mismas tres herramientas, solo lectura, con el `ActorRef` del
  agente, y la misma salida («hechos, nunca texto escrito por personas», nunca contenido `INTERNAL`, nunca correo ni
  teléfono). Lo que cambia es la entrada:
  - `POST /mcp/slack` para Slackbot, con la identidad de ADR-0077 §4–§5, sin cambios.
  - `POST /o/<slug>/mcp` *(propuesto)*, la puerta OAuth para Claude y los clientes futuros, con el token del punto 3
    (la URL, en el punto 9).
  - Cada herramienta declara `title` y `readOnlyHint: true`. Las respuestas siguen acotadas a 10 filas (ADR-0077 §2), muy
    por debajo de los 25 000 tokens de Claude Code y de los 240 s por llamada de Claude.
  - [ADR-0104](0104-conversacion-publica-en-los-clientes-mcp.md) propone una cuarta herramienta,
    `get_ticket_conversation`, con la conversación pública del ticket en los productos que la encienden.
- **Razón:** la autorización vive en los casos de uso, así que agregar un cliente no agrega reglas: solo una forma de
  identificar al agente (regla de oro 3).

### 2. Autenticación delegada, autorización en Tasuke
- **Decisión:** la autenticación sigue en los proveedores de identidad de la organización
  ([ADR-0046](0046-proveedores-de-identidad-por-organizacion.md): Google Workspace, OIDC, puente). Tasuke actúa como
  **servidor de autorización OAuth 2.1**: en `/authorize` redirige al proveedor igual que el inicio de sesión del panel,
  mapea la identidad a un agente **activo**, muestra el consentimiento (punto 7) y emite su propio token (punto 3).
  - El paso del proveedor es un puerto: este ADR no decide ni descarta un inicio de sesión propio de Tasuke en el futuro.
    [ADR-0011](0011-autenticacion.md), que descarta usuarios y contraseñas propios, sigue vigente.
- **Razón:** un token de Google o de otro proveedor se emite para otra audiencia, y la especificación MCP prohíbe
  reenviarlo. Además, los roles salen siempre de Tasuke, nunca de claims externos (regla de oro 9).

### 3. Token del MCP
- **Decisión:**
  - **Audiencia:** la URI canónica del recurso MCP de la organización (RFC 8707), por ejemplo
    `https://<host>/o/<slug>/mcp`, distinta de `tasuke-api` y de `tasuke-contact`; un token de una organización no
    sirve en la puerta de otra. El MCP
    rechaza `tasuke-api` y la API del panel rechaza los tokens del MCP (regla de oro 10, ADR-0016, ADR-0046 §2). Reemplaza
    a `tasuke-mcp` de ADR-0077 §6.
  - **Claims:** `tid`, el id del agente, el client id y el alcance: uno solo, de lectura, `tickets:read` *(propuesto)*.
  - **Vida** (pregunta abierta 2, decidida): token de acceso de **15 minutos**, como `tasuke-api`; Claude lo renueva
    por su cuenta hasta 5 minutos antes de que venza. Refresh token **rotado en cada uso**, guardado con hash y
    revocable, como en [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md), que **vence a los 30 días sin
    uso**. Se revoca al desactivar al agente, al deshabilitar el proveedor (ADR-0046 §12), al deshabilitar el cliente en
    la organización (punto 6) o al revocarlo el agente (punto 7).
  - **Por qué esos tiempos:** los tokens de acceso son JWT sin estado, que el MCP valida sin consultar la base; una
    revocación tarda como máximo 15 minutos en alcanzar al token de acceso y es inmediata para el refresh token, que se
    busca por su hash en cada uso.
  - **Firma:** claves publicadas en un JWKS, con rotación. Es una pieza nueva: hoy hay una sola clave sin rotación.
- **Razón:** un token que solo sirve para el MCP y solo para leer limita el daño si un cliente de IA lo pierde.

### 4. Endpoints *(propuestos)*
- **Decisión:**
  - **PRM** con el camino insertado, `/.well-known/oauth-protected-resource/o/<slug>/mcp`, anunciada en el 401. Su
    `resource` es exactamente la URL del MCP que escribe el usuario (`https://<host>/o/<slug>/mcp`). No se publica en la
    raíz: allí no se puede nombrar una sola organización.
  - **401** con `WWW-Authenticate: Bearer resource_metadata=…, scope=…`; `403 insufficient_scope` si el alcance no
    alcanza.
  - **Metadatos RFC 8414** del servidor de autorización de la organización (emisor `https://<host>/o/<slug>`, metadatos
    en `/.well-known/oauth-authorization-server/o/<slug>`, también con el camino insertado) con
    `code_challenge_methods_supported: ["S256"]`, `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported: ["none"]`, e `iss` en la
    respuesta de autorización (RFC 9207).
  - `/authorize`, `/token` (form-urlencoded, `invalid_grant` ante un refresh muerto) y un endpoint de revocación.
  - Todos responden muy por debajo de los 10 s de Claude.
- **Razón:** es lo mínimo que exige la especificación y que Claude necesita para elegir CIMD en vez de DCR.

### 5. Registro de clientes: solo CIMD con una lista cerrada
- **Decisión:** Tasuke acepta solo clientes CIMD cuya URL de metadatos esté en una **lista cerrada** (al principio,
  Claude web y Desktop, y Claude Code). Sin DCR.
  - Redirecciones exactas: las dos de Claude (`https://claude.ai/api/mcp/auth_callback` y
    `https://claude.com/api/mcp/auth_callback`) y, solo para el cliente de Claude Code, loopback `localhost` y
    `127.0.0.1` sin mirar el puerto.
  - Sumar un cliente de IA es sumar una entrada a la lista (código o configuración), no un registro abierto.
- **Razón:** DCR está deprecado y crea un cliente por conexión; una lista cerrada deja saber siempre qué IAs pueden
  pedir un token.

### 6. Configuración por organización: lista de clientes
- **Decisión:** reemplaza el `mcpForSlackbot` de ADR-0077 §8 por una **lista de clientes MCP habilitados**,
  `mcpClients` *(propuesto, por ejemplo `['slackbot', 'claude']`)*, en `integration_settings`.
  - Apagada por defecto: sin el campo, ningún cliente. Solo la cambia `TENANT_ADMIN`, decidido en la política del caso de
    uso.
  - Campo aditivo: staging tiene datos y ningún documento existente cambia de forma.
  - Cada cambio emite un evento para la auditoría (ADR-0021) con el actor.
  - Habilitar un cliente muestra el aviso fijo de tercero de ADR-0077 §9 con el nombre de ese proveedor (Slack o
    Anthropic).
- **Razón:** cada cliente es una salida de datos a un tercero distinto; la organización la decide cliente por cliente.

### 7. Control del agente
- **Decisión:**
  - Pantalla de consentimiento con el nombre del cliente y el host de redirección.
  - Lista de **«IAs conectadas»** con revocación por cliente, en el perfil del agente (se coordina con ADR-0102).
  - Los consentimientos se guardan por agente y cliente, en una colección *(propuesta)*; otorgar y revocar emiten
    eventos.
- **Razón:** el agente autoriza a la IA a leer como él; tiene que poder ver y cortar ese acceso sin pedirlo a nadie.

### 8. Red y límites de ritmo
- **Decisión:** `/o/<slug>/mcp`, la PRM y los endpoints del servidor de autorización son públicos, con TLS. Una lista
  de IPs sola no sirve: claude.ai y Desktop salen de `160.79.104.0/21`, y Claude Code de la máquina de cada usuario.
  - Límite de tamaño del cuerpo y límites de ritmo por agente y por IP.
  - **Requisito de este ADR:** el limitador actual es en memoria por proceso; con más de una réplica hace falta uno
    compartido, respaldado en Mongo, en línea con el planificador.
- **Razón:** la ruta pública es la superficie nueva; sin un límite compartido, cada réplica multiplica el presupuesto.

### 9. URL por organización en los dos modos de instalación, y versión alojada
- **Decisión** (pregunta abierta 1, decidida): la puerta OAuth es `/o/<slug>/mcp` en la versión alojada **y** en el
  autohospedado. El servidor de autorización resuelve la organización por el slug del camino, con
  `stampFromTenantSlug`, antes de redirigir a sus proveedores de identidad, y la PRM, el recurso y la lista de
  proveedores se conocen desde la primera llamada.
  - El autohospedado usa el slug fijo de la organización por defecto, `DEFAULT_TENANT_SLUG` (`default`,
    `apps/api/src/shared/kernel/default-tenant.ts`), que se siembra al arrancar. Un solo camino de código, sin
    ramas por modo de instalación.
  - Hay precedente de la organización en el camino: `GET /v1/auth/oidc/:tenant/:provider/jwks` (`auth.controller.ts`).
  - La puerta de Slackbot, `/mcp/slack` (ADR-0077), no cambia: la organización sale del `team_id` verificado.
  - Anthropic entra en el registro de terceros que procesan datos de la versión alojada
    ([07](../07-requisitos-no-funcionales.md)), con lo mismo que ADR-0077 §9 dice de Slack.
- **Razón:** con el slug en la URL la organización se conoce antes de autenticar a nadie, sin preguntar ni adivinar, y
  un mismo código sirve a los dos modos. La promesa de IA local de [12](../12-modelo-de-producto.md) es sobre la IA que
  opera Tasuke Desk; Claude es una IA que la organización elige, como Slackbot.

### 10. Registros y trazas
- **Decisión:** lo mismo que ADR-0077 §10, más el client id. Nunca tokens, códigos de autorización, verificadores de
  PKCE ni refresh tokens en registros, trazas o eventos.
- **Razón:** son credenciales; registrarlas es entregarlas.

## Consecuencias
- Los agentes del piloto pueden preguntar por su trabajo desde Slackbot y desde Claude, viendo solo lo que ven en el
  panel.
- Tasuke pasa a ser **servidor de autorización** OAuth 2.1: PRM, metadatos, `/authorize`, `/token`, revocación, CIMD,
  consentimientos y refresh tokens del MCP *(todo propuesto)*.
- La firma de tokens gana un JWKS con rotación de claves, que también puede servir después a los tokens del panel.
- La instalación expone más rutas públicas y necesita un limitador de ritmo compartido entre réplicas.
- Anthropic recibe los hechos de las herramientas; su retención no está verificada. El aviso al habilitar el cliente lo
  dice.
- Cada cliente nuevo exige revisar sus redirecciones y su CIMD antes de sumarlo a la lista.

## Rollout
1. **Spike:** conectar claude.ai, Desktop y Claude Code a un servidor de autorización en staging y confirmar las URLs de
   CIMD, el comportamiento de `readOnlyHint` en conectores propios y el del refresh.
2. **Slice 1:** capa común de herramientas y `get_ticket` detrás de `/mcp/slack`, según ADR-0077.
3. **Slice 2:** JWKS y rotación de claves.
4. **Slice 3:** endpoints del servidor de autorización, lista cerrada de CIMD, consentimiento y su colección.
5. **Slice 4:** la puerta `/o/<slug>/mcp`, la lista de clientes en la configuración y las «IAs conectadas».
6. **Slice 5:** `search_tickets` y `list_my_escalations`.

## Fuera de alcance
- Herramientas que escriben.
- DCR.
- Un inicio de sesión propio de Tasuke.
- Otros clientes de IA más allá del mecanismo de la lista (punto 5).
- La conversación pública y la búsqueda por texto libre: las propone
  [ADR-0104](0104-conversacion-publica-en-los-clientes-mcp.md) (pregunta abierta 3).

## Alternativas consideradas
- **Reenviar el token de Google:** prohibido por la especificación MCP; además, sus claims no son roles de Tasuke.
- **Un servidor de autorización externo** (Keycloak, Auth0): otro componente que operar, en contra del perfil liviano
  de [ADR-0031](0031-perfiles-de-instalacion.md).
- **DCR:** deprecado y crea un cliente por conexión.
- **Una credencial de conector compartida:** descartada, como en ADR-0077: Tasuke no sabría quién pregunta.
- **Dejar Claude fuera del piloto:** contradice la decisión del dueño del producto del 2026-11-07.

## Preguntas abiertas
1. **URL por organización.** **Decidida (dueño del producto, 2026-11-07):** `/o/<slug>/mcp` en los dos modos de
   instalación; el autohospedado usa `DEFAULT_TENANT_SLUG`, sembrado al arrancar (punto 9). Un solo camino de código.
   Descartado: `/mcp` sin organización en el autohospedado y por organización solo en la versión alojada.
2. **Vida de los tokens del MCP.** **Decidida (dueño del producto, 2026-11-07):** token de acceso de 15 minutos, como
   `tasuke-api`; refresh token rotado en cada uso y vencido a los 30 días sin uso (punto 3). La revocación alcanza al
   token de acceso en 15 minutos como máximo y al refresh token de inmediato. Descartado: un token de acceso más largo,
   que retrasaría la revocación.
3. **Texto en `search_tickets`.** **Resuelta en [ADR-0104](0104-conversacion-publica-en-los-clientes-mcp.md)
   (propuesta):** usa la búsqueda de texto de [ADR-0082](0082-busqueda-de-texto-en-tickets.md) sobre el asunto, el
   número y el nombre del contacto, los cuerpos públicos solo en los productos con la conversación encendida y nunca las
   notas internas. Descartado: buscar en todos los cuerpos, que revelaría lo interno por las coincidencias.
4. **Retención de datos en Anthropic** de los resultados de las herramientas.
