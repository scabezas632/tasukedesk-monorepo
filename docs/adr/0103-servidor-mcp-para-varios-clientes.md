# ADR-0103: Servidor MCP para varios clientes: Slackbot y Claude

- Estado: Aceptada (2026-11-07)
- Implementación: Parcial (slice 1: capa de herramientas, mcpClients con slackbot, que no se habilita sin Slack conectado ni sin el secreto de firma de su app, su evento, get_ticket y la página «Asistentes de IA» con su catálogo y la página de cada cliente; slice 2: la puerta de Slackbot en `/v1/mcp/slack` con el verificador de ADR-0077 §5, un tope de 64 KiB del cuerpo antes de leerlo, errores de JSON-RPC y un límite de ritmo por agente; slice 3a: el anillo de claves del MCP, uno por organización y creado con el primer token que firma, con claves Ed25519 cuya privada se guarda sellada, una gracia de 10 minutos antes de que una clave rotada firme y la clave anterior verificando hasta que vence el último token que firmó, y la firma y verificación de tokens `at+jwt`; slice 3b, primera parte: `claude` en mcpClients (siempre disponible, sin Slack), los metadatos del servidor de autorización (RFC 8414) en la raíz, `/v1/oauth/authorize` con la lista cerrada de CIMD (Claude web y Desktop, Claude Code con loopback en cualquier puerto, y el plan B por `MCP_CLAUDE_CLIENT_ID`), las transacciones de autorización, el ingreso con el propósito `MCP_AUTHORIZATION` que no abre sesión del panel, la API del consentimiento con su token CSRF, la transacción atada al navegador que la empezó (una cookie `__Host-` por transacción cuyo valor reenvía el BFF, así dos autorizaciones en el mismo navegador no se pisan), el ingreso por el puente de usuarios del producto con su propio callback (`/v1/oauth/transactions/{t}/bridge-identity`, sin sesión del panel), un solo error genérico, la cancelación antes del ingreso y los códigos de autorización de un solo uso; slice 3b, segunda parte: los grants (uno por agente y cliente, con sus eventos `mcp.grant-issued` y `mcp.grant-revoked`, que la auditoría guarda con el cliente; de la rotación guarda el `kid`), `/v1/oauth/token` con PKCE S256 (el límite por cliente y agente se mira antes de gastar el código; reemplazar un grant revoca el anterior y guarda el nuevo en una sola unidad de trabajo; un `scope` en el refresh solo puede achicar el del token de acceso), el refresh token rotado con detección de reúso, la gracia de 30 segundos con el mismo sucesor, 30 días sin uso y 90 de vida, y `/v1/oauth/revoke`, con los errores de RFC 6749 en esas rutas, y deshabilitar `claude` en mcpClients o un proveedor de identidad revoca sus grants; la API no arranca sin `AGENT_SESSION_TOKEN_SECRET` donde puede firmar tokens del MCP; la rotación del anillo de claves es manual, de un TENANT_ADMIN, por `POST /v1/mcp-signing-keys/rotation`, con el evento `mcp.signing-key-rotated` en el outbox (el botón del panel queda para después); los límites de ritmo de `/v1/oauth/token` (por cliente y agente), `/v1/oauth/authorize` (60 por minuto) y los metadatos (600 por minuto, un presupuesto propio), por dirección, y de `/v1/mcp/slack` (por agente) se cuentan en Mongo, compartidos entre réplicas, con una ventana fija por clave y un índice TTL; slice 3b, panel: la pantalla `/oauth/consent`, que ofrece los proveedores de la organización como el ingreso y vuelve por los callbacks que el panel ya tiene registrados (`/auth/oidc/callback` y `/api/auth/callback`), que reconocen el ingreso de una autorización por su estado sellado y atan la identidad sin abrir una sesión del panel, y luego muestra la organización, quién entra, el host al que vuelve el navegador y lo que la IA podrá y no podrá hacer, con «Permitir» y «Cancelar» (también antes de entrar); el BFF reenvía el valor de la cookie de la transacción y guarda el token CSRF en una cookie sellada, sin que llegue al navegador; `/oauth/error` es el único error, con su referencia, salvo una decisión que puede pasar si se intenta de nuevo (la API inalcanzable, un fallo suyo o su límite de ritmo), que deja la pantalla del consentimiento con un aviso, su referencia y las opciones habilitadas, hasta la tercera vez seguida, que también va al error; las dos pantallas se sirven con `frame-ancestors 'none'`, `X-Frame-Options: DENY`, sin caché y sin referrer; Claude aparece en «Asistentes de IA» con su aviso de tercero (Anthropic), la dirección del servidor MCP para copiar y el aviso de que deshabilitarlo revoca las autorizaciones de los agentes; slice 3c: la puerta `POST /v1/mcp`, que acepta solo los tokens del MCP con el emisor y la audiencia de la organización (rechaza los de `tasuke-api`, `tasuke-agent` y `tasuke-contact`) y recarga en cada llamada el grant, el cliente, el proveedor y al agente activo, con un único 401 con la PRM en `WWW-Authenticate` sea cual sea la razón, `403 insufficient_scope` sin `mcp:tickets`, un límite de ritmo por agente (60 por minuto, en Mongo) y un tope de 64 KiB del cuerpo; la PRM (RFC 9728) en `/.well-known/oauth-protected-resource/v1/mcp`, dentro del presupuesto de los metadatos; y las «IAs conectadas» en «Mi perfil», con los grants propios del agente (cliente, cuándo se conectó y su última actividad, la última renovación del acceso) y su revocación inmediata (`GET` y `DELETE /v1/me/mcp-grants`), sin Slackbot; slice 4: `search_tickets` y `list_my_escalations` en las dos puertas, con los casos de uso del panel (`ListTickets`, `ListMyHelpDeskEscalations` y `ListTeamEscalations`) como el agente, argumentos cerrados (el producto por su prefijo de tickets; un prefijo que no es de ningún producto del agente responde como una búsqueda sin resultados), hasta 10 filas como hechos y el enlace «ver todo en el panel» con los filtros que su dirección admite (ni el número ni «SLA en riesgo»); las marcas de los clientes usan iconos genéricos del panel; el panel reenvía a la API los dos documentos de descubrimiento de la raíz, así un proxy que lleva solo `/v1` a la API no necesita reglas propias (§8); faltan el spike del Rollout 1 y, como opcionales, los logos oficiales de los clientes, pendientes del permiso de sus dueños: el de Slack según sus guías y una solicitud a su soporte, y el de Anthropic con su aprobación previa por marketing@anthropic.com)
- Decidida por: el dueño del producto, que la aceptó el 2026-11-07. Ese día decidió que el piloto se integra con
  Slackbot **y** con Claude (claude.ai, Claude Desktop y Claude Code), con más clientes de IA después; este ADR decide
  cómo. El mismo día decidió la URL por organización (y la corrigió ese mismo día) y la vida de los tokens (preguntas
  abiertas 1 y 2).
- Fecha: 2026-11-07
- Modificada durante la implementación (2026-11-09, decisión del dueño del producto): los dos documentos de
  descubrimiento de la raíz (`/.well-known/oauth-authorization-server` y `/.well-known/oauth-protected-resource/v1/mcp`)
  llegan al panel con todo lo que no es `/v1`, y el panel los reenvía a la API (§8). Así una instalación cuyo proxy
  lleva solo `/v1` a la API (el Caddyfile de Compose, el Ingress del chart) no necesita reglas propias para ellos.
- Modifica a: [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§1: la capa común sirve a dos puertas;
  §3: la salida no se lee del puerto `TicketDigests` de Slack; §4: la puerta de Slackbot pasa a `/v1/mcp/slack`; §6: el
  OAuth por agente entra en el piloto, generalizado y con otra audiencia; §8: la configuración pasa a ser una lista de
  clientes, con su propio evento y su propia página; pregunta abierta 1: las rutas públicas del ingress; el alcance del
  piloto y «Fuera de alcance»: Claude entra) y [ADR-0014](0014-result-y-problem-details.md) (excepción acotada: las
  rutas OAuth responden los errores de RFC 6749 y RFC 6750, y la puerta MCP errores de JSON-RPC, punto 4)
- Modificada por: [ADR-0128](0128-paginacion-y-conteos-en-el-mcp.md) (aceptada el 2026-12-01: las respuestas de `search_tickets` ya no se acotan a 10 filas;
  suma un cursor y la herramienta `count_tickets`), [ADR-0132](0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)
  (aceptada el 2026-12-02: ChatGPT, Cursor y Gemini como clientes; §5 admite un client id público prerregistrado y el
  loopback en más entradas), [ADR-0133](0133-mcp-remote-como-cliente-mcp-local.md) (aceptada el 2026-12-02:
  `mcp-remote` como cliente local para Claude Desktop, con su propia entrada en §5 y su valor en `mcpClients` en §6),
  [ADR-0153](0153-responder-desde-un-cliente-mcp.md) (aceptada el 2026-12-15: §1, cada herramienta declara sus
  anotaciones y `reply_to_ticket` no es de solo lectura; §3, el alcance `mcp:reply`; §6, la marca `reply` en cada
  entrada de `mcpClients`; §7, el texto del consentimiento; «Fuera de alcance»: herramientas que escriben) y
  [ADR-0156](0156-modificar-tickets-desde-un-cliente-mcp.md) (aceptada el 2026-12-16: §3, los alcances `mcp:edit`,
  `mcp:note`, `mcp:escalate` y `mcp:linear`; §6, cuatro marcas más en cada entrada de `mcpClients`; §7, sus textos del
  consentimiento) y [ADR-0157](0157-adjuntos-en-los-clientes-mcp.md) (aceptada el 2026-12-16: §3, el alcance
  `mcp:attachments`; §6, la marca `attachments` en cada entrada de `mcpClients`; §7, su texto del consentimiento)
- Relacionada con: [ADR-0011](0011-autenticacion.md) (sin usuarios ni contraseñas propios),
  [ADR-0016](0016-api-first-y-consumidores.md) (audiencias exclusivas),
  [ADR-0017](0017-roles-y-permisos.md) (roles leídos de Tasuke),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones; la organización por defecto, oculta),
  [ADR-0031](0031-perfiles-de-instalacion.md) (perfil liviano),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack es opcional: Claude funciona sin
  Slack), [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) (refresh rotativo del panel),
  [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (proveedores de identidad; §2 audiencias; §3 la API es
  el único cliente OIDC; §9 SSRF; §12 deshabilitar un proveedor; §13 alta automática; S9 slugs reservados),
  [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (instalación de Slack),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (`integration_settings`),
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (búsqueda de texto), ADR-0102 (perfil del agente; se trabaja en otra
  rama: la lista de «IAs conectadas» se coordina con él), [07](../07-requisitos-no-funcionales.md),
  [11](../11-oportunidades-y-paridad.md), [12](../12-modelo-de-producto.md)
- Complementada por: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (aceptada el 2026-11-25: la conversación pública,
  las notas internas, el diálogo de la derivación y los datos de los tickets en los clientes MCP, tres herramientas
  nuevas con sus propios alcances, cuatro permisos por cliente y el texto en `search_tickets`)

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
| CIMD de claude.ai | La URL de los metadatos del cliente que usan claude.ai web y Claude Desktop, `https://claude.ai/oauth/mcp-oauth-client-metadata`: **verificada el 2026-11-10** con Claude Desktop contra el piloto de staging (0.8.1), sin `MCP_CLAUDE_CLIENT_ID` | — |

### Lo que hay hoy en el código (verificado en main, 2026-11-07)
- **Tokens propios de los agentes:** Tasuke ya firma sus tokens de acceso
  (`apps/api/src/identity/infrastructure/jose-agent-tokens.ts`: EdDSA, `iss: 'tasuke'`, `aud: 'tasuke-api'`, 15 minutos,
  claim `tid`). Hay una sola clave (`AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID`), sin JWKS de los tokens propios ni
  rotación. El verificador separa los tokens solo por `iss` y `aud`.
- **Claves de cliente con rotación:** cada proveedor OIDC tiene un juego de claves de cliente (`private_key_jwt`,
  ADR-0046 §3): la parte privada sellada en la base, la pública en un JWKS por organización y proveedor, y una gracia de
  rotación antes de que una clave nueva firme (F50; `identity/domain/oidc-settings.ts`, `auth.controller.ts`).
- **No hay servidor de autorización:** no existen `/authorize`, `/token` de RFC 6749, metadatos del servidor de
  autorización, PRM ni DCR. Tasuke es **cliente** OIDC con PKCE S256
  (`apps/api/src/identity/application/start-oidc-sign-in.ts`): la URI de redirección debe ser una de las registradas en
  el proveedor (`redirectUris`). El BFF recibe el `code` en el callback del panel (`<origen del panel>/auth/oidc/callback`;
  el puente, en `/api/auth/callback`) y la API lo canjea ([09](../09-autenticacion.md), ADR-0046 §3); el producto del
  puente solo acepta los callbacks del panel. Tiene una API propia de intercambio y sesión (`auth.controller.ts`,
  [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md)).
- **Actor:** `AgentAuthGuard` (`identity/infrastructure/http/agent-auth.guard.ts`) recarga al agente en cada petición
  (desactivarlo corta en la siguiente) y `ActorRefAssembler` (`identity/application/actor-ref.assembler.ts`) arma roles y
  equipos desde Tasuke. `TenantResolver.stampFromAgentToken` resuelve la organización por `tid`.
- **Organizaciones y direcciones:**
  - `shared/infrastructure/tenancy/organizations-by-slug.ts`: un slug reservado (`default` incluido) y una organización
    que no está `ACTIVE` nunca se encuentran en un ingreso, igual que un slug que nadie tiene.
    `TenantResolver.stampFromTenantSlug` queda solo para la ruta del JWKS de un proveedor.
  - `shared/infrastructure/tenancy/tenancy.config.ts`: el modo `single` (autohospedado) tiene una organización por
    defecto oculta y una sola dirección pública, `PUBLIC_URL`; el modo `hosted` no tiene organización por defecto,
    prohíbe `PUBLIC_URL` y sirve cada organización en su propio subdominio de `PANEL_BASE_URL`.
  - `identity/infrastructure/config/api-public-url.config.ts`: todas las rutas de la API empiezan por `/v1`, que la
    dirección pública lleva a la API; no hay controladores fuera de `/v1` (ninguno `VERSION_NEUTRAL`).
  - `tenancy/domain/tenant.ts`: solo el operador cambia el slug de una organización, y el viejo queda reservado.
- **Configuración:** el puerto `IntegrationSettings`
  (`apps/api/src/installation/application/ports/integration-settings.ts`) solo guarda `contentInIntegrations`. El
  documento (`installation/infrastructure/persistence/mongo-integration-settings.ts`) exige ese campo y guarda
  `updatedAt` y `updatedBy` del documento entero.
- **Errores:** `ProblemDetailsFilter` es un filtro global (`app.module.ts`, ADR-0014): toda respuesta de error es
  `application/problem+json`.
- **Límites de ritmo:** el puerto `shared/application/rate-limiter.ts` tiene un único adaptador en memoria, por proceso.
- **Audiencia en ADR-0077 §6:** decía que el MCP rechaza `tasuke-agent`, pero `tasuke-agent` es la audiencia de los
  tokens del proveedor puente (`identity/domain/agent-identity-provider.ts`, `BRIDGE_AUDIENCE`); la del token del panel
  es `tasuke-api`. Este ADR lo corrige en ADR-0077.

## Decisión
**En una línea:** una sola capa de herramientas de solo lectura (la de ADR-0077) con dos puertas en la dirección de
cada organización: `/v1/mcp/slack` para Slackbot, con la identidad de Slack, y `/v1/mcp`, una puerta OAuth para Claude
y los clientes que vengan. Tasuke actúa como servidor de autorización OAuth 2.1, con el panel como cara en el
navegador; delega la autenticación en los proveedores de identidad de la organización y emite su propio token, con un
emisor y una audiencia exclusivos del MCP. Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Capa común | Las tres herramientas y la salida de ADR-0077 §1–§3, dos puertas bajo `/v1`, Streamable HTTP sin estado (punto 1) |
| Autenticación | Delegada en los proveedores de ADR-0046 por el callback del panel ya registrado; consentimiento siempre interactivo (punto 2) |
| Token | `at+jwt` con emisor y audiencia de la organización; acceso de 15 minutos; revocación inmediata; refresh rotado con detección de reúso, 30 días sin uso y 90 de vida; anillo de claves propio (punto 3) |
| Endpoints | PRM, metadatos RFC 8414, `/v1/oauth/authorize`, `/v1/oauth/token`, `/v1/oauth/revoke`; errores OAuth y JSON-RPC (punto 4) |
| Registro | Solo CIMD con una lista cerrada que fija URL, nombre y redirecciones; sin DCR (punto 5) |
| Configuración | `mcpClients` por organización, cliente por cliente, apagada por defecto, en su propia página (punto 6) |
| Control del agente | Consentimiento con alcances, «IAs conectadas» de los clientes OAuth y revocación inmediata (punto 7) |
| Red | Rutas públicas exactas, respuestas uniformes y límites de ritmo compartidos (punto 8) |
| URL | La dirección de la organización más `/v1/mcp`; Anthropic como tercero en la versión alojada (punto 9) |
| Registros | Los de ADR-0077 §10 más el client id; nunca tokens ni códigos (punto 10) |

### 1. Una capa de herramientas, dos puertas
- **Decisión:** la capa de ADR-0077 §1–§3 no cambia: las mismas tres herramientas, solo lectura, con el `ActorRef` del
  agente, y la misma salida («hechos, nunca texto escrito por personas», nunca contenido `INTERNAL`, nunca correo ni
  teléfono). Lo que cambia es la entrada, siempre en la dirección de la organización (punto 9):
  - `POST /v1/mcp/slack` para Slackbot, con la identidad de ADR-0077 §4–§5. Solo cambia el camino: ADR-0077 decía
    `/mcp/slack`, pero la dirección pública lleva a la API solo lo que empieza por `/v1`; el resto va al panel.
  - `POST /v1/mcp` *(propuesto)*, la puerta OAuth para Claude y los clientes futuros, con el token del punto 3.
  - **Protocolo:** Streamable HTTP sin estado y sin sesiones, como ADR-0077 §4. El servidor negocia las versiones del
    protocolo MCP que usa Claude (2025-06-18 y 2025-11-25) y se mantiene compatible con la 2026-07-28 donde se pueda.
  - Cada herramienta declara `title` y `readOnlyHint: true`. Las respuestas siguen acotadas a 10 filas (ADR-0077 §2), muy
    por debajo de los 25 000 tokens de Claude Code y de los 240 s por llamada de Claude.
  - **Sin depender de Slack:** la puerta OAuth funciona en una organización sin Slack conectado (ADR-0037). La salida se
    lee de un lector compartido del lado de ticketing y contactos *(propuesto)*, el mismo que pasa a usar Slack
    ([ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) §4), nunca del puerto `TicketDigests`, que es del
    contexto de Slack (ADR-0077 §3 lo nombraba).
  - [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) propone una cuarta herramienta,
    `get_ticket_conversation`, con la conversación pública del ticket.
- **Razón:** la autorización vive en los casos de uso, así que agregar un cliente no agrega reglas: solo una forma de
  identificar al agente (regla de oro 3).

### 2. Autenticación delegada, autorización en Tasuke
- **Decisión:** la autenticación sigue en los proveedores de identidad de la organización
  ([ADR-0046](0046-proveedores-de-identidad-por-organizacion.md): Google Workspace, OIDC, puente). Tasuke actúa como
  **servidor de autorización OAuth 2.1**: la API expone sus endpoints (punto 4) y el BFF del panel es su cara en el
  navegador. Las pantallas de ingreso y de consentimiento son del panel, con i18n y el sistema de diseño. El flujo:
  1. El cliente lleva el navegador a `/v1/oauth/authorize`. La API valida el cliente y su redirección exacta (punto 5),
     PKCE S256 y el `resource`, guarda la transacción de autorización *(propuesta)* y lleva el navegador al panel.
  2. El panel inicia el ingreso como hoy (`start-oidc-sign-in.ts`), y el intento de ingreso lleva un propósito
     *(propuesto: `MCP_AUTHORIZATION`)*. El proveedor vuelve al callback del panel que ya está registrado: ninguna
     organización registra una redirección nueva en su proveedor ni en el producto del puente. El puente funciona igual,
     con su propio callback. La API canjea el `code` como siempre y, por el propósito, no abre una sesión del panel:
     ata la identidad a la transacción.
  3. La identidad se mapea a un agente **activo**: uno que ya existe, o el que el alta automática de ADR-0046 §13 crearía
     en un ingreso (sin roles ni equipos, así que las herramientas no le devuelven nada). Las invitaciones y los códigos
     de configuración no se aceptan en este flujo.
     El ingreso del flujo MCP no sincroniza el nombre ni la foto del agente ([ADR-0102](0102-perfil-del-agente.md) §3.2 vale para el ingreso al panel)
     y nunca completa una vinculación de identidad.
  4. El panel muestra el consentimiento (punto 7), **siempre interactivo**: aunque el proveedor resuelva el ingreso sin
     pantalla (una sesión abierta en Google), el agente aprueba en el panel. La pantalla se sirve con
     `frame-ancestors 'none'` y su envío lleva un token CSRF atado a la transacción.
  5. Al aprobar, la API emite el código de autorización (punto 4) y el navegador vuelve a la redirección del cliente
     con `code`, `state` e `iss`.
  - El paso por el proveedor ocurre siempre, aunque el agente tenga una sesión abierta en el panel: así el grant guarda
    el proveedor y la identidad con que se autorizó (punto 3).
  - El paso del proveedor es un puerto: este ADR no decide ni descarta un inicio de sesión propio de Tasuke en el futuro.
    [ADR-0011](0011-autenticacion.md), que descarta usuarios y contraseñas propios, sigue vigente.
- **Razón:** un token de Google o de otro proveedor se emite para otra audiencia, y la especificación MCP prohíbe
  reenviarlo; además, los roles salen siempre de Tasuke, nunca de claims externos (regla de oro 9). Reusar el callback
  del panel evita pedirle a cada organización un cambio en su proveedor, y el panel ya tiene el idioma, el tema y el
  diseño de las pantallas de ingreso.

### 3. Token del MCP
- **Decisión:**
  - **Emisor y audiencia:** el emisor es el del servidor de autorización de la organización, su origen
    (`https://<host>`, punto 4), distinto de `tasuke`. La audiencia es la URI canónica del recurso MCP de la
    organización (RFC 8707), exactamente `https://<host>/v1/mcp` (punto 9). Un token de una organización no sirve en la
    puerta de otra. Reemplaza a `tasuke-mcp` de ADR-0077 §6.
  - **Formato:** JWT con `typ: at+jwt` (RFC 9068). Claims: `tid`, el id del agente, el client id y los alcances.
  - **Separación de audiencias** (regla de oro 10, ADR-0016, ADR-0046 §2): el MCP acepta solo su propio emisor y su
    propia audiencia. Rechaza `tasuke-api` (el token del panel), `tasuke-agent` (los tokens del proveedor puente) y
    `tasuke-contact`. La API del panel rechaza los tokens del MCP: no llevan `iss: 'tasuke'` ni la clave del panel.
  - **Alcances** *(propuestos)*: `mcp:tickets`, para los hechos de las tres herramientas, y
    `mcp:conversation`, para la herramienta de [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md).
    Encender la conversación para un cliente o un producto no amplía en silencio un grant que ya existe: la
    herramienta de la conversación exige el segundo alcance y, si falta, responde `403 insufficient_scope` con el
    alcance en `WWW-Authenticate`, y el cliente lo pide en un consentimiento nuevo.
  - **Vida del token de acceso** (pregunta abierta 2, decidida): **15 minutos**, como `tasuke-api`. Acota lo que sirve un
    token robado y coincide con el panel; no es la demora de la revocación, que es inmediata.
  - **Revocación inmediata:** la guarda del MCP *(propuesta)* recarga en cada llamada al agente (activo), el grant (no
    revocado), el cliente (habilitado en la organización, punto 6) y el proveedor con que se autorizó (habilitado),
    como `AgentAuthGuard` ya recarga al agente. Desactivar al agente, deshabilitar el proveedor (ADR-0046 §12),
    deshabilitar el cliente o revocar el grant (punto 7) cortan la siguiente llamada, aunque el token no haya vencido.
  - **Refresh token**, como [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) §3–§4: rotado en cada uso y
    guardado con hash. Presentar uno retirado revoca el grant entero (`REUSE_DETECTED`), salvo el inmediatamente
    anterior dentro de 30 segundos, que recibe el mismo sucesor: así sobreviven los reintentos concurrentes de Claude,
    que espera 30 s por un refresh. Vence a los **30 días sin uso** (decidido) y a los **90 días** desde la autorización
    *(propuesto)*; después, el agente vuelve a autorizar. Cada refresh recarga lo mismo que la guarda.
  - **Grant** *(propuesto)*: uno por agente y cliente. Guarda el proveedor y la identidad (proveedor + subject) con que
    se autorizó, los alcances y los vencimientos, para que deshabilitar el proveedor lo revoque (ADR-0046 §12).
  - **Firma:** un anillo de claves propio del MCP, con rotación. El servidor de recursos está en el mismo proceso, así
    que no hace falta publicarlo; un JWKS publicado es opcional. Las claves se guardan como el juego de claves de cliente
    que ya existe: la privada sellada en la base, con una gracia de rotación *(propuesto)*. Es una pieza nueva: los
    tokens del panel tienen una sola clave sin rotación.
- **Razón:** un token que solo sirve para el MCP, solo para leer y que se recarga en cada llamada limita el daño si un
  cliente de IA lo pierde.

### 4. Endpoints *(propuestos)*
- **Decisión:** `<host>` es la dirección de la organización (punto 9).

| Qué | Camino | Detalle |
|---|---|---|
| Puerta MCP | `POST /v1/mcp` | Sin token válido, `401` con `WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource/v1/mcp", scope="mcp:tickets"`; `403 insufficient_scope` si el alcance no alcanza |
| PRM (RFC 9728) | `GET /.well-known/oauth-protected-resource/v1/mcp` | Camino insertado. `resource` es exactamente `https://<host>/v1/mcp`, la URL que escribe el agente; `authorization_servers: ["https://<host>"]` |
| Metadatos del servidor de autorización (RFC 8414) | `GET /.well-known/oauth-authorization-server` | Emisor `https://<host>`, sin camino, así que los metadatos van en la raíz |
| Autorización | `GET /v1/oauth/authorize` | El flujo del punto 2 |
| Token | `POST /v1/oauth/token` | Form-urlencoded; `authorization_code` y `refresh_token`; `invalid_grant` ante un código o un refresh muerto |
| Revocación (RFC 7009) | `POST /v1/oauth/revoke` | Revoca el grant del token presentado |

  - **Metadatos:** `code_challenge_methods_supported: ["S256"]`, `client_id_metadata_document_supported: true`,
    `token_endpoint_auth_methods_supported: ["none"]`, los alcances del punto 3 e `iss` en la respuesta de autorización
    (RFC 9207). Se arman desde la configuración y la organización resuelta, nunca copiando la cabecera `Host`, como el
    origen del panel alojado ([09](../09-autenticacion.md)).
  - **Códigos de autorización:** de un solo uso, de 60 s como máximo, guardados con hash y atados a `client_id`,
    `redirect_uri`, `code_challenge` y `resource`. Presentar dos veces un código revoca lo que se emitió con él.
  - **Errores:** los endpoints OAuth responden los errores de RFC 6749 y RFC 6750 (`invalid_request`, `invalid_grant`,
    `WWW-Authenticate`) y la puerta MCP responde errores de JSON-RPC. Es una excepción explícita al `ProblemDetailsFilter`
    global (ADR-0014), acotada a esas rutas: los clientes OAuth y MCP no leen Problem Details.
  - Todos responden muy por debajo de los 10 s de Claude.
- **Razón:** es lo mínimo que exige la especificación y que Claude necesita para elegir CIMD en vez de DCR. Con el emisor
  en el origen, los metadatos quedan en la raíz, donde los busca cualquier cliente, y todo lo demás vive bajo `/v1`.

### 5. Registro de clientes: solo CIMD con una lista cerrada
- **Decisión:** Tasuke acepta solo clientes CIMD de una **lista cerrada**. Cada entrada fija la URL de los metadatos (el
  `client_id`), el `client_name` que muestra el consentimiento y las redirecciones exactas. Sin DCR. Al principio:
  - **Claude** (web y Desktop): `https://claude.ai/api/mcp/auth_callback` y `https://claude.com/api/mcp/auth_callback`.
  - **Claude Code:** metadatos en `https://claude.ai/oauth/claude-code-client-metadata` y loopback
    `http://localhost/callback` y `http://127.0.0.1/callback`, sin mirar el puerto. El loopback se acepta solo en esta
    entrada.
  - **Sin SSRF:** el servidor no busca URLs arbitrarias; la lista basta para validar. Si busca el documento para
    confirmarlo, solo una URL de la lista, por el cliente HTTP protegido de ADR-0046 §9, con tope de tamaño, tiempo de
    espera y caché.
  - **Plan B**, si el CIMD de claude.ai deja de servir (se verificó el 2026-11-10, «Lo verificado»): un client id público prerregistrado,
    que el agente escribe en la configuración avanzada de Claude (Claude admite un client id manual). Es otra forma de
    entrar a la misma lista, no un registro abierto.
  - Sumar un cliente de IA es sumar una entrada a la lista (código o configuración).
- **Razón:** DCR está deprecado y crea un cliente por conexión; una lista cerrada deja saber siempre qué IAs pueden
  pedir un token y a dónde vuelve cada una.

### 6. Configuración por organización: lista de clientes
- **Decisión:** reemplaza el `mcpForSlackbot` de ADR-0077 §8 por una **lista de clientes MCP habilitados**,
  `mcpClients` *(propuesto)*, en `integration_settings`. Cada entrada es un cliente con su permiso de conversación
  ([ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) §7), apagado por defecto en cada uno, por ejemplo
  `[{ client: 'slackbot', conversation: false }, { client: 'claude', conversation: true }]`.
  - Apagada por defecto: sin el campo, ningún cliente. Solo la cambia `TENANT_ADMIN`, decidido en la política del caso de
    uso `ConfigureMcpClients` *(propuesto; reemplaza a `ConfigureMcpAccess` de ADR-0077 §8)*.
  - **Forma del documento:** hoy el documento exige `contentInIntegrations` y guarda `updatedAt` y `updatedBy` del
    documento entero. Los ajustes nuevos van como subdocumentos propios, `{ value, updatedAt, updatedBy }`
    *(propuesto)*, por ejemplo `mcpClients: { value: [...], updatedAt, updatedBy }`. El esquema deja de exigir
    `contentInIntegrations` y el lector lo lee como apagado cuando falta: una lectura compatible hacia adelante, sin
    cambiar la forma de ningún documento existente (staging tiene datos).
  - **Evento:** cada cambio emite `installation.mcp-clients-configured` *(propuesto)* con `{ clients }` y el actor, para
    la auditoría (ADR-0021), en la línea de `installation.integration-content-configured`. Reemplaza a
    `installation.mcp-access-configured` de ADR-0077 §8.
  - **Dónde:** una página nueva de la organización en el panel, «Asistentes de IA» *(propuesta)*, no la de Slack. El
    «Sin Slack conectado, no hay MCP» de ADR-0077 §8 vale solo para Slackbot: Claude se habilita sin Slack (ADR-0037).
  - Habilitar un cliente muestra el aviso fijo de tercero de ADR-0077 §9 con el nombre de ese proveedor (Slack o
    Anthropic). Deshabilitarlo corta la siguiente llamada (punto 3) y revoca sus grants.
- **Razón:** cada cliente es una salida de datos a un tercero distinto; la organización la decide cliente por cliente.

### 7. Control del agente
- **Decisión:**
  - **Consentimiento:** el nombre del cliente (el `client_name` de la lista), el host de redirección, la organización y
    los alcances que pide, en palabras («ver tus tickets y derivaciones como hechos»; con `mcp:conversation`,
    «leer la conversación pública de los tickets» y el aviso de ADR-0104).
  - **«IAs conectadas»:** la lista de los grants OAuth del agente, con revocación por cliente, en el perfil del agente
    (se coordina con ADR-0102). Revocar corta la siguiente llamada (punto 3). Cada fila dice cuándo se conectó el
    cliente y su última actividad, que es la última renovación de su acceso (el refresh del grant), no la última
    llamada: no se guarda una marca por llamada (decidido el 2026-11-09). Un grant vencido no aparece y revocarlo
    responde como uno que no existe.
  - **Slackbot no aparece en la lista:** no tiene un grant por agente, porque la identidad sale de Slack (ADR-0077 §5).
    Un agente no puede revocar Slackbot para sí; lo deshabilita la organización (punto 6).
  - Los grants se guardan por agente y cliente, en una colección *(propuesta)*; otorgar y revocar emiten eventos.
- **Razón:** el agente autoriza a la IA a leer como él; tiene que poder ver y cortar ese acceso sin pedirlo a nadie.

### 8. Red y límites de ritmo
- **Decisión:** estas rutas son públicas, con TLS, en la dirección de cada organización. Las reglas del ingress:

| Ruta | Va a |
|---|---|
| `/v1/mcp`, `/v1/mcp/slack`, `/v1/oauth/*` | La API, como todo `/v1` |
| `/.well-known/oauth-protected-resource/v1/mcp` | La API, a través del panel |
| `/.well-known/oauth-authorization-server` | La API, a través del panel |
| Todo lo demás en la raíz | El panel (Nuxt) |

  - **Modificado durante la implementación (2026-11-09):** el proxy no tiene reglas para los dos documentos de la raíz:
    van al panel con todo lo demás, y el panel los pide a la API en la misma ruta (solo `GET` y `HEAD`). Manda el `Host`
    del visitante en `X-Forwarded-Host`, del que la API saca el slug en `hosted` (en `single` usa `PUBLIC_URL`), y su
    dirección en `X-Forwarded-For`, para el presupuesto de los metadatos; si el cliente revalida, también su
    `If-None-Match`. Responde lo que la API respondió: el estado (un `304` sin cuerpo, si el documento no cambió), el
    tipo, los encabezados de caché (`ETag` incluido), `Retry-After` y el cuerpo. No reenvía cookies ni tokens, ni ninguna otra ruta de
    `/.well-known`. Si la API no responde, contesta `503` (`API_UNREACHABLE`) sin nombrar la dirección de la API.

  - Modifica la pregunta abierta 1 de ADR-0077, que abría solo `/mcp/slack`: estas son las rutas que el ingress del
    piloto abre a Internet. Las pantallas del panel del flujo (ingreso, callback, consentimiento) las abre el navegador
    del agente, como el resto del panel.
  - Una lista de IPs sola no sirve: claude.ai y Desktop salen de `160.79.104.0/21`, y Claude Code de la máquina de cada
    usuario.
  - **Límites:** tope de tamaño del cuerpo. Ritmo por agente (`sub` del token) en `/v1/mcp`, por cliente y agente en
    `/v1/oauth/token`, y por IP solo en `/v1/oauth/authorize` y en los metadatos: todo el tráfico de claude.ai y Desktop
    sale del mismo rango de Anthropic, y un límite por IP en la puerta o en el token se repartiría entre todos los
    agentes de todas las organizaciones.
  - **Requisito de este ADR:** el limitador actual es en memoria por proceso; con más de una réplica hace falta uno
    compartido, respaldado en Mongo, en línea con el planificador.
  - **Respuestas uniformes:** una llamada sin token válido a `/v1/mcp` recibe siempre `401` con la PRM, sea cual sea el
    estado (cliente deshabilitado, organización sin MCP, subdominio bien formado que no es de ninguna organización), y
    la PRM y los metadatos responden igual en todos esos casos. Así nada revela qué organizaciones existen ni qué tienen
    habilitado. Los fallos dentro de `/v1/oauth/authorize` muestran un solo error genérico.
  - Es distinto del `404` de ADR-0077 §4 mientras la puerta de Slack está apagada. Claude necesita un `401` para empezar
    el descubrimiento («Lo verificado»): un `404` rompería el descubrimiento, y alternar `404` y `401` diría qué
    organizaciones habilitaron Claude. La puerta de Slack la llama solo Slack, con firma, sin descubrimiento OAuth.
- **Razón:** las rutas públicas son la superficie nueva; nombrarlas una por una deja cerrado todo lo demás, y sin un
  límite compartido cada réplica multiplica el presupuesto.

### 9. URL: la dirección de la organización más `/v1/mcp`
- **Decisión** (pregunta abierta 1, decidida): la puerta OAuth es la dirección de la organización más `/v1/mcp`.
  - **Autohospedado** (modo `single`): `https://<PUBLIC_URL>/v1/mcp`.
  - **Versión alojada** (modo `hosted`): `https://<slug>.<base>/v1/mcp`, el subdominio de la organización
    (`PANEL_BASE_URL`, `tenancy.config.ts`).
  - **La organización sale del host,** como ya hace el panel con su subdominio. En `hosted`, el slug del subdominio,
    con la regla de `organizations-by-slug.ts`: un slug reservado o una organización que no está `ACTIVE` no se
    encuentran. En `single`, la organización por defecto, que nunca se nombra por slug. No se usa
    `stampFromTenantSlug`, que queda para la ruta del JWKS de un proveedor.
  - La PRM, el recurso, el emisor y la lista de proveedores se conocen desde la primera llamada, antes de autenticar a
    nadie.
  - **Slackbot:** `/v1/mcp/slack`, en la misma dirección. La organización sale del `team_id` verificado (ADR-0077 §9).
  - Anthropic entra en el registro de terceros que procesan datos de la versión alojada
    ([07](../07-requisitos-no-funcionales.md)), con lo mismo que ADR-0077 §9 dice de Slack.
- **Razón:**
  - Una sola regla sirve a los dos modos sin nombrar el slug `default`, que está reservado y oculto (ADR-0046 S9,
    [ADR-0030](0030-workspace-multi-tenant.md)).
  - La versión alojada ya sirve cada organización en su subdominio.
  - Bajo `/v1`, porque la dirección pública lleva `/v1` a la API y todo lo demás al panel.
  - La promesa de IA local de [12](../12-modelo-de-producto.md) es sobre la IA que opera Tasuke Desk; Claude es una IA
    que la organización elige, como Slackbot.

### 10. Registros y trazas
- **Decisión:** lo mismo que ADR-0077 §10, más el client id. Nunca tokens, códigos de autorización, verificadores de
  PKCE ni refresh tokens en registros, trazas o eventos.
- **Razón:** son credenciales; registrarlas es entregarlas.

## Consecuencias
- Los agentes del piloto pueden preguntar por su trabajo desde Slackbot y desde Claude, viendo solo lo que ven en el
  panel.
- Tasuke pasa a ser **servidor de autorización** OAuth 2.1: PRM, metadatos, `/v1/oauth/authorize`, `/v1/oauth/token`,
  `/v1/oauth/revoke`, CIMD, transacciones, códigos, grants y refresh tokens del MCP *(todo propuesto)*. El panel gana
  las pantallas de ingreso y consentimiento del flujo.
- El MCP gana un anillo de claves con rotación, que también puede servir después a los tokens del panel.
- Cada llamada a la puerta OAuth recarga al agente, el grant, el cliente y el proveedor: unas lecturas más por llamada, a
  cambio de una revocación inmediata.
- La instalación expone más rutas públicas (punto 8) y necesita un limitador de ritmo compartido entre réplicas.
- Las rutas OAuth y MCP responden fuera de Problem Details (punto 4).
- **Cambiar el slug cambia la URL alojada:** solo el operador cambia el slug de una organización, y el viejo queda
  reservado (`tenant.ts`). La URL vieja deja de servir, y con ella el emisor y la audiencia de los tokens: los agentes
  deben volver a conectar Claude con la URL nueva.
- `integration_settings` gana subdocumentos con su propia fecha y su propio actor, y su lector tolera un documento sin
  `contentInIntegrations`.
- Anthropic recibe los hechos de las herramientas; su retención no está verificada. El aviso al habilitar el cliente lo
  dice.
- Cada cliente nuevo exige revisar sus redirecciones y su CIMD antes de sumarlo a la lista.

## Rollout
1. **Spike:** conectar claude.ai, Desktop y Claude Code a un servidor de autorización en staging. Confirmar el
   descubrimiento con la PRM de camino insertado, las URLs de CIMD (o el plan B del punto 5), las versiones del
   protocolo, el comportamiento de `readOnlyHint` en conectores propios y el del refresh.
   - **Verificado el 2026-11-10:** con 0.8.1 en staging, el dueño del producto conectó Claude Desktop de verdad. El cliente
     descubrió el servidor de autorización por la PRM de camino insertado y entró por los metadatos de cliente de la
     lista cerrada (punto 5), sin `MCP_CLAUDE_CLIENT_ID`. Siguen por confirmar los demás puntos del spike, cliente por
     cliente (versiones del protocolo, `readOnlyHint` y el refresh), y la prueba con Slackbot.
2. **Slice 1:** capa común de herramientas, el ajuste `mcpClients` (con `slackbot`), su evento, la página «Asistentes de
   IA» y `get_ticket`.
3. Después, la puerta de Slackbot y el camino OAuth avanzan por separado:
   - **Slice 2, Slackbot:** `/v1/mcp/slack` con el verificador de ADR-0077 §5.
   - **Slice 3a:** anillo de claves con rotación.
   - **Slice 3b:** endpoints del servidor de autorización, lista cerrada de CIMD, transacciones, códigos, grants,
     consentimiento en el panel y revocación.
   - **Slice 3c:** la puerta `/v1/mcp`, `claude` en `mcpClients` y las «IAs conectadas».
4. **Slice 4:** `search_tickets` y `list_my_escalations`, en las dos puertas.

## Fuera de alcance
- Herramientas que escriben.
- DCR.
- Un inicio de sesión propio de Tasuke.
- Otros clientes de IA más allá del mecanismo de la lista (punto 5).
- La conversación pública y la búsqueda por texto libre: las propone
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (pregunta abierta 3).

## Alternativas consideradas
- **Reenviar el token de Google:** prohibido por la especificación MCP; además, sus claims no son roles de Tasuke.
- **Un servidor de autorización externo** (Keycloak, Auth0): otro componente que operar, en contra del perfil liviano
  de [ADR-0031](0031-perfiles-de-instalacion.md).
- **DCR:** deprecado y crea un cliente por conexión.
- **Una credencial de conector compartida:** descartada, como en ADR-0077: Tasuke no sabría quién pregunta.
- **Tokens de acceso opacos** (una consulta a la base por llamada): como cada llamada ya recarga el grant, los dos
  sirven. Un token opaco no dice nada si se filtra y no necesita anillo de claves. Se queda el JWT: la firma, el emisor
  y la audiencia descartan un token ajeno antes de tocar la base, y sigue el camino de `jose` que ya existe.
- **El slug de la organización en el camino:** descartado (pregunta abierta 1).
- **Dejar Claude fuera del piloto:** contradice la decisión del dueño del producto del 2026-11-07.

## Preguntas abiertas
1. **URL por organización.** **Decidida (dueño del producto, 2026-11-07):** la dirección de la organización más
   `/v1/mcp`: `https://<PUBLIC_URL>/v1/mcp` en el autohospedado y `https://<slug>.<base>/v1/mcp` en la versión alojada;
   la organización sale del host (punto 9). Corrige la decisión anterior del mismo día, `/o/<slug>/mcp`, que no servía:
   el slug `default` está reservado y oculto (ADR-0046 S9, ADR-0030) y la versión alojada ya sirve cada organización en
   su subdominio. Descartado: `/o/<slug>/mcp` en los dos modos; `/mcp` sin organización en el autohospedado y por
   organización solo en la versión alojada.
2. **Vida de los tokens del MCP.** **Decidida (dueño del producto, 2026-11-07):** token de acceso de 15 minutos, como
   `tasuke-api`; refresh token rotado en cada uso y vencido a los 30 días sin uso (punto 3). La revocación es inmediata,
   porque la guarda recarga el grant en cada llamada; los 15 minutos acotan lo que sirve un token robado. La vida
   absoluta de 90 días la propone este ADR. Descartado: un token de acceso más largo, que alargaría lo que sirve un
   token robado.
3. **Texto en `search_tickets`.** **Resuelta en [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md)
   (propuesta):** usa la búsqueda de texto de [ADR-0082](0082-busqueda-de-texto-en-tickets.md). Siempre busca en el
   número, el asunto de trabajo (el asunto o, sin asunto, el extracto) y el nombre del contacto. Busca en los cuerpos
   públicos solo cuando el cliente puede recibir la conversación y el producto la enciende, y nunca en las notas
   internas. Descartado: buscar en todos los cuerpos, que revelaría lo interno por las coincidencias.
4. **Retención de datos en Anthropic** de los resultados de las herramientas.
