# ADR-0077: Servidor MCP de solo lectura para consultar la mesa desde Slackbot

- Estado: Aceptada
- Implementación: Parcial (capa de herramientas y get_ticket según ADR-0103; la puerta de Slackbot en `/v1/mcp/slack` con el verificador del punto 5, el secreto de firma sellado (`PUT /v1/installation/slack/signing-secret`), el manifiesto con `mcp:connect` y `mcp_servers` mientras Slackbot está habilitado, el campo del secreto de firma en «Instalación › Slack» y el rechazo de habilitar Slackbot sin ese secreto; el OAuth por agente del punto 6, generalizado por ADR-0103, en la puerta `/v1/mcp` con sus metadatos de recurso protegido (RFC 9728) y las «IAs conectadas» del perfil del agente; los límites de ritmo por agente de las dos puertas se cuentan en Mongo, compartidos entre réplicas; `search_tickets` y `list_my_escalations` según ADR-0103, en las dos puertas; falta el spike de Slack)
- Decidida por: el dueño del producto (la dirección, el 2026-10-20, anotada en [11](../11-oportunidades-y-paridad.md):
  servidor MCP por agente, Slackbot como cliente preferido para el piloto, sin IA externa ni claves de API; las preguntas
  abiertas y la aceptación del ADR, el 2026-10-21, que entra en el piloto: ver «Preguntas abiertas»).
- Fecha: 2026-10-21
- Origen: la fila «Consultar la mesa desde un asistente de IA» de [11](../11-oportunidades-y-paridad.md) §2 («Necesita su
  propio ADR», anotado el 2026-10-20) y la pregunta abierta 1 de
  [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (cada forma de IA en Slack pide lo suyo con su propio ADR).
- Modifica a: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§1: la instalación pasa a recibir
  una conexión entrante, solo para el endpoint MCP; §2: el manifiesto suma `mcp_servers` y `mcp:connect`; §3: el
  secreto de firma se suma a los tokens sellados); [12](../12-modelo-de-producto.md) y
  [07](../07-requisitos-no-funcionales.md) (la IA local sin terceros es la que opera Tasuke Desk; Slack entraría en el
  registro de terceros que procesan datos de la versión alojada)
- Modificada por: [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (aceptada el 2026-11-07: OAuth por agente en el piloto para
  Claude, lista de clientes por organización, la puerta de Slackbot bajo `/v1` y las rutas públicas de la pregunta
  abierta 1) y [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (aceptada el 2026-11-25: la conversación pública, las notas
  internas, el diálogo de la derivación y los datos de los tickets, una excepción a §3 y a la pregunta abierta 2)
- Modificada por: [ADR-0128](0128-paginacion-y-conteos-en-el-mcp.md) (aceptada el 2026-12-01: `search_tickets` devuelve 10 filas por defecto y hasta 100,
  o 50 con texto, con un cursor, también en Slackbot, §2) y [ADR-0153](0153-responder-desde-un-cliente-mcp.md)
  (aceptada el 2026-12-15: §1, una herramienta escribe, `reply_to_ticket`, que responde al cliente por
  `ReplyToCustomer` solo desde los clientes OAuth, nunca desde Slackbot; «Fuera de alcance»: responder)
- Complementa a: [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (§7: tabla de lo que pediría la IA; la
  reinstalación de la app existente de «Rollout»)
- Relacionada con: [ADR-0011](0011-autenticacion.md) (autenticación),
  [ADR-0016](0016-api-first-y-consumidores.md) (API-first y audiencias exclusivas),
  [ADR-0017](0017-roles-y-permisos.md) (roles leídos de Tasuke), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md)
  (auditoría), [ADR-0028](0028-producto-open-source-servicio-gestionado.md) (versión alojada),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack es opcional; el panel es el espacio
  de trabajo completo),
  [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§2: audiencias de los agentes),
  [ADR-0052](0052-instalacion-sin-friccion.md) (§5: página «Instalación» y clave de sellado),
  [ADR-0062](0062-vistas-de-mis-derivaciones.md) (vistas de «Mis derivaciones»),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido de los mensajes en las integraciones),
  [12](../12-modelo-de-producto.md) (IA local de la versión alojada), conflicto C15 de
  [11](../11-oportunidades-y-paridad.md) §5 (IA frente a la minimización de datos)

## Contexto
Los agentes del piloto trabajan en Slack. Hoy pueden ver su trabajo en el Inicio de la app de Tasuke
([ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md)), pero no pueden **preguntar** («¿qué tickets míos vencen
hoy?», «¿en qué estado está IBU-1042?», «¿qué derivaciones esperan a mi equipo?») sin abrir el panel.

[11](../11-oportunidades-y-paridad.md) anota dos formas, apagadas por defecto, sobre una capa común de herramientas de
solo lectura que siempre actúa como el agente que pregunta: (1) un **servidor MCP por agente** y (2) una **IA dentro de
la app de Slack de Tasuke** con un puerto de IA. Para el piloto, el dueño del producto prefirió el 2026-10-20 que el
cliente MCP de la forma (1) sea **Slackbot**, la IA incorporada de Slack: sin IA externa que operar y sin claves de API.

Lo que hay hoy en el código y en la documentación:

- **Transporte de Slack:** Socket Mode, sin endpoint público ni firma que verificar; el EKS del piloto no acepta
  conexiones entrantes desde Internet (ADR-0054, contexto y §1). La instalación guarda sellados el token del bot y el de
  nivel de app (ADR-0054 §3); no guarda el secreto de firma (signing secret) de la app.
- **Identidad:** `SlackUserDirectory` mapea el usuario de Slack a un agente **activo** por el correo de `users.info`
  (`users:read.email`), con caché de 10 minutos; quien no se mapea no ejecuta nada (ADR-0054 §5, reglas de oro 3 y 9).
  El `ActorRef` del agente se arma con roles, membresías y equipos leídos de Tasuke Desk
  ([ADR-0017](0017-roles-y-permisos.md)).
- **Lecturas con la autorización en el caso de uso**, las mismas del panel y del Inicio:
  - `ListTickets` (`apps/api/src/ticketing/application/list-tickets.ts`) con los filtros de `ticket-list-filters.ts`:
    producto, categorías de estado, `assignees` (acepta `me`), `number` (el número exacto, por ejemplo `IBU-1042`),
    prioridades, temas, empresa, `breached`, `slaAtRisk` y `syncRole`. **No hay búsqueda por texto libre**: un motor
    dedicado es un adaptador opcional ([ADR-0031](0031-perfiles-de-instalacion.md)).
  - `GetTicket` (`apps/api/src/ticketing/application/get-ticket.ts`) y `GetTicketActivity`
    (`get-ticket-activity.ts`, conversación e historial,
    [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md)).
  - `ListMyHelpDeskEscalations` y `ListTeamEscalations`
    (`apps/api/src/escalations/application/escalation-queries.ts`), con las vistas de
    [ADR-0062](0062-vistas-de-mis-derivaciones.md).
- **Datos mínimos:** `TicketDigests` ya entrega a Slack número, producto, asunto de trabajo, nombre del contacto y
  empresa, nunca correo ni teléfono, con el correo y el teléfono exactos del contacto reemplazados en todo texto escrito
  por personas ([ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) §6). La regla de oro 7 deja llegar el
  texto escrito por personas **solo a canales internos de Slack**.
- **IA y terceros:** la IA local, sin terceros, es una exigencia de la **versión alojada**; en el autohospedado cada
  organización elige el modelo o el proveedor que quiera, bajo su responsabilidad ([12](../12-modelo-de-producto.md);
  conflicto C15 de [11](../11-oportunidades-y-paridad.md), aclaración del 2026-10-20).

### Lo verificado en la documentación de Slack (2026-10-21)
[11](../11-oportunidades-y-paridad.md) dejó tres puntos «pendientes de verificar». Se consultaron las fuentes oficiales
el 2026-10-21; lo que no dicen queda marcado **sin verificar**.

| Tema | Qué dice Slack | Fuente |
|---|---|---|
| Firma | Toda llamada al servidor MCP va firmada en `X-Slack-Signature`, también con `no_auth`. El esquema es el general: `v0:` + `X-Slack-Request-Timestamp` + `:` + cuerpo crudo, HMAC-SHA256 con el signing secret, en hexadecimal con el prefijo `v0=`; comparación en tiempo constante y rechazo si el instante difiere más de 5 minutos. Hay que verificar la firma antes de confiar en `_meta.slack`, que Slack agrega con cualquier `auth_type` | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client), [verifying-requests-from-slack](https://docs.slack.dev/authentication/verifying-requests-from-slack) |
| `_meta.slack` | Solo `user_id`, `team_id` y `enterprise_id`; **no trae el canal**. En Enterprise Grid, `team_id` es `null` para usuarios de la organización salvo que la llamada se resuelva en un workspace con la app instalada | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client) |
| Manifiesto y transporte | `mcp_servers` con `url` HTTPS y `auth_type` (`no_auth`, `slack_identity_auth`, `manual_auth`, `dynamic_client_registration`); `manual_auth` pide `auth_provider_key` y un proveedor en `external_auth_providers.oauth2` (`provider_type: CUSTOM`, PKCE opcional, redirección a `https://oauth2.slack.com/external/auth/callback`). Alcance del bot `mcp:connect`. Solo **Streamable HTTP** (sin stdio ni HTTP+SSE aparte) | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client) |
| Límites | Una herramienta debe responder en **60 segundos** o Slackbot la aborta; cada usuario tiene hasta 5 servidores MCP activos; una herramienta sin clasificación de solo lectura se trata como de escritura y pide confirmación; el usuario elige «Allow once», «Always allow» o «Deny» por llamada | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client) |
| Aprobación | Si el workspace exige aprobación, el administrador aprueba la app y **cada servidor MCP** por separado; el servidor no aparece en Slackbot hasta entonces; sumar un servidor de otro dominio pide aprobar de nuevo. Los servidores MCP están apagados por defecto hasta que un administrador los habilita | [admin-approval](https://docs.slack.dev/ai/slackbot-mcp-client/admin-approval), [blog de Slack, 2026-06-17](https://slack.com/blog/news/slackbot-mcp-security) |
| Apps internas no publicadas | Los ejemplos instalan la app con «Install to Workspace» y presentan el Marketplace como un paso opcional; el blog dice que tanto un socio como un **desarrollador interno** pueden declarar servidores MCP. Ninguna página dice de forma explícita que una app sin publicar funcione con Slackbot, y el blog menciona la revisión del App Directory para toda app: **sin verificar** de forma concluyente | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client), [distributing](https://docs.slack.dev/ai/slackbot-mcp-client/distributing), [blog de Slack](https://slack.com/blog/news/slackbot-mcp-security) |
| Distribución de una app | Tres niveles: **instalar en el propio workspace** («Install to Workspace», sin revisión ni OAuth, un token para ese workspace; es lo que hace la instalación autohospedada, ADR-0054); **distribución pública sin listar** («Activate Public Distribution» tras un checklist que solo muestra la configuración de la app; exige un flujo OAuth 2.0 de instalación y HTTPS en todas las URLs), y **Slack Marketplace** (ficha y revisión; una vez listada no se apaga con el interruptor). El checklist previo al envío de una app con MCP pide, entre otros: `mcp:connect`, URL HTTPS válida, autenticación configurada, la app instalada en el workspace, el conector visible en Slackbot, las herramientas listadas e invocadas, títulos y descripciones claros y `readOnlyHint` en cada herramienta. La página solo cubre el Marketplace: que alcance con instalar en el propio workspace queda **sin verificar** | [distribution](https://docs.slack.dev/distribution), [distributing](https://docs.slack.dev/ai/slackbot-mcp-client/distributing) |
| Dónde se procesa | Slack usa «third-party large language models (LLMs) hosted within our secure cloud infrastructure»; los datos no salen de la infraestructura de Slack, no se usan para entrenar y los proveedores de LLM no ven ni registran prompts ni salidas | [Security for AI features in Slack](https://slack.com/help/articles/28310650165907-Security-for-AI-features-in-Slack), [blog de Slack](https://slack.com/blog/news/slackbot-mcp-security) |
| Retención de la salida de las herramientas | Solo hay frases generales: las salidas se retienen «only as long as needed»; los resúmenes y respuestas de búsqueda son efímeros; las páginas del cliente MCP no hablan de la salida de las herramientas. **Sin verificar:** cuánto tiempo guarda Slack la conversación con Slackbot y la salida de una herramienta, y si la gobierna la retención del workspace | las mismas |
| Socket Mode | Ninguna página dice si `mcp_servers` convive con `socket_mode_enabled: true`; todos los ejemplos usan `false`. **Sin verificar** | [slackbot-mcp-client](https://docs.slack.dev/ai/slackbot-mcp-client) |
| Planes y control por herramienta | [11](../11-oportunidades-y-paridad.md) anotó el 2026-10-20 «disponible en todos los planes; el control por herramienta es solo de Enterprise». Las páginas leídas el 2026-10-21 no nombran planes; el control de administración es por app y por servidor, y el blog anuncia permisos más finos como «coming soon». **Sin verificar** de nuevo | [admin-approval](https://docs.slack.dev/ai/slackbot-mcp-client/admin-approval), [blog de Slack](https://slack.com/blog/news/slackbot-mcp-security) |
| Conexión por miembro | [11](../11-oportunidades-y-paridad.md) anotó el 2026-10-20 que cada miembro conecta su cuenta una vez. No se volvió a comprobar | — |

## Decisión
**En una línea:** Tasuke Desk expone un **servidor MCP de solo lectura** sobre Streamable HTTP, cuyas herramientas leen
con los mismos casos de uso y políticas que el panel **como el agente que pregunta**; Slackbot es su cliente en el
piloto, identificado con `slack_identity_auth` y firma verificada. Apagado por defecto, se enciende por organización, también
en la versión alojada, y no devuelve texto escrito por personas ni notas internas. Los nombres marcados
*(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Capa común | Herramientas de solo lectura independientes del cliente MCP, siempre con el `ActorRef` del agente (punto 1) |
| Herramientas | Tres: buscar tickets, leer un ticket, mis derivaciones (punto 2) |
| Contenido | Hechos y datos mínimos; sin texto de mensajes ni de la derivación y nunca notas internas (punto 3) |
| Transporte | Streamable HTTP en un endpoint HTTPS público, solo para el MCP; Slack sigue por Socket Mode (punto 4) |
| Identidad | Firma de Slack, workspace de la instalación, `users.info` → agente activo, como hoy (punto 5) |
| Respaldo | OAuth por agente (`manual_auth`) con una audiencia propia, fuera del piloto (punto 6) |
| Manifiesto | `mcp_servers` y `mcp:connect`, editando y reinstalando la app existente (punto 7) |
| Activación | Apagado por defecto; lo enciende el administrador de la organización (punto 8) |
| Versión alojada | Se ofrece como opción por organización, con Slack registrado como tercero (punto 9) |

### 1. Capa común de herramientas de solo lectura
- **Decisión:** un adaptador de entrada nuevo, `mcp` *(propuesto)*, traduce cada `tools/call` en una **consulta** de un
  caso de uso que ya existe, con el `ActorRef` del agente identificado (regla de oro 3). No hay lecturas propias del MCP
  ni proyecciones nuevas: lo que el agente no ve en el panel, no lo ve por el MCP.
  - La capa no depende del cliente: la misma lista de herramientas sirve a Slackbot y, si se acepta el punto 6, a otros
    clientes MCP. Lo único propio de cada cliente es cómo se identifica al agente.
  - El `ActorRef` se arma con el mismo ensamblador que el panel y Slack: roles, membresías y equipos salen de Tasuke Desk;
    nada de lo que traiga la llamada (ni `_meta.slack` ni el texto que escriba la IA) da permisos (regla de oro 9). El
    correo o el canal que mencione una pregunta no son prueba de nada (prompt injection).
  - **Ninguna herramienta escribe.** Toda herramienta se declara con la anotación de solo lectura de MCP
    (`readOnlyHint: true`), para que Slackbot no la trate como de escritura (que Slackbot lea esa anotación se comprueba
    en el spike de «Rollout»). Responder al cliente, cambiar estados, tomar,
    derivar o anotar quedan en el hilo, el Inicio y el panel (regla de oro 1).
- **Razón:** es la capa que [11](../11-oportunidades-y-paridad.md) pone debajo de las dos opciones; reusar los casos de
  uso garantiza que el asistente no ve más que el panel (ADR-0037 §1).

### 2. Herramientas
- **Decisión:** tres herramientas en la primera versión. Cada una devuelve como máximo 10 filas y un enlace «ver todo en
  el panel» con los filtros en la URL (`PUBLIC_URL`), como el Inicio (ADR-0074 §2).

| Herramienta *(propuesta)* | Caso de uso | Argumentos | Devuelve |
|---|---|---|---|
| `search_tickets` | `ListTickets` | producto (por su prefijo de tickets, `IBU`; decidido por el dueño del producto el 2026-11-09), categorías de estado, `assignedToMe`, número exacto, prioridad, `breached`, `slaAtRisk`; desde [ADR-0121](0121-rol-lector.md) §6, `company` (la empresa por su id o por su nombre exacto, sin coincidencia parcial) y `contactEmail` (el correo exacto del contacto, que nunca se devuelve, se registra ni se traza; un correo o una empresa que no existen dan la misma lista vacía que una sin tickets visibles) | filas de la bandeja (punto 3) |
| `get_ticket` | `GetTicket`, más `ListTicketEscalations` | número del ticket (`IBU-1042`) | el ticket y sus derivaciones como hechos (punto 3) |
| `list_my_escalations` | `ListMyHelpDeskEscalations` (mesa de ayuda) y `ListTeamEscalations` de cada equipo del agente | vista («Asignadas a mí», «Todas», «Derivé yo», o la cola de mis equipos) | filas de derivación (punto 3) |

  - Los argumentos son un esquema cerrado (zod en `packages/contracts`): sin texto libre que llegue a la base. «Buscar»
    es filtrar: no hay búsqueda por texto hasta que exista un motor de búsqueda.
  - Un rechazo de la política (no es su producto, no es su mesa de ayuda) devuelve el mismo resultado que «no existe»,
    con un texto fijo, para no revelar que el ticket existe.
  - Cada llamada responde muy por debajo de los 60 segundos de Slackbot: son lecturas paginadas que ya usa el panel.
- **Razón:** cubren las preguntas del piloto (qué es mío, qué vence, en qué está un ticket, qué me derivaron) con
  lecturas existentes. Más herramientas son más superficie para la misma autorización.

### 3. Qué devuelven: hechos, nunca texto escrito por personas
- **Decisión:** la salida lleva lo mismo que el Inicio (ADR-0074 §6), leído de `TicketDigests` y de las consultas del
  punto 2:
  - Ticket: número, producto, asunto de trabajo, nombre del contacto y empresa, estado y su categoría, prioridad, tema,
    asignado, insignia de SLA (ADR-0058 §4) y el enlace al panel.
  - Derivación: estado, equipo destino, nivel, asignado, insignia de la meta por nivel, número de tickets vinculados y el
    enlace.
  - **Nunca** el correo ni el teléfono del cliente (regla de oro 7), ni adjuntos ni sus nombres.
  - **Sin texto escrito por personas:** ni mensajes del cliente, ni respuestas, ni notas internas del ticket, ni motivos,
    resúmenes, preguntas, respuestas o notas de la derivación, se encienda o no la configuración de ADR-0070. El asunto de
    trabajo es la única excepción, como en el Inicio y en los hilos, con el correo y el teléfono exactos del contacto
    reemplazados (ADR-0070 §6).
  - **Notas internas y regla de oro 2:** la llamada no trae el canal (contexto), así que Tasuke no puede saber si la
    respuesta de Slackbot termina en un canal `external`. Por eso el MCP trata toda salida como si pudiera llegar a uno:
    **ningún contenido `INTERNAL`** sale por el MCP, y el canal que mencione la IA no se usa ni como filtro.
- **Razón:** la regla de oro 7 deja llegar texto escrito por personas solo a canales internos de Slack, y una conversación
  con Slackbot no es un canal de Tasuke: Slack la procesa con su LLM y su retención no está verificada (contexto). Sin
  texto, el MCP no necesita reglas de contenido propias ni cambiar la regla de oro. El MCP sirve para saber en qué está
  un ticket y si algo lo bloquea (una derivación abierta, una meta vencida), no para leer la conversación (pregunta
  abierta 2, decidida el 2026-10-21).

### 4. Transporte: Streamable HTTP en un endpoint público, solo para el MCP
- **Decisión:** la API expone `POST /mcp/slack` *(propuesto; ADR-0103: bajo `/v1`)* con Streamable HTTP sin estado (cada `tools/call` es una
  petición con su respuesta en JSON; sin sesión ni flujo del servidor hacia el cliente). Es la única ruta que Slack
  alcanza desde Internet; el resto de Slack sigue llegando por Socket Mode (ADR-0054 §1), sin cambios.
  - Se publica detrás del ingress de la instalación con TLS, con un límite de tamaño del cuerpo y de ritmo por usuario de
    Slack, y responde `404` mientras el MCP está apagado (punto 8), sin revelar que existe.
  - Si Slack no admite `mcp_servers` con `socket_mode_enabled: true` (sin verificar, contexto), el MCP no entra en el
    piloto hasta decidir el transporte HTTP de ADR-0054 §7: no se cambia todo Slack a HTTP por este ADR.
- **Razón:** Slackbot solo habla Streamable HTTP con una URL HTTPS; Socket Mode no lo sirve. Limitar la exposición a una
  ruta de solo lectura deja intacto el resto del modelo de ADR-0054.
- **Consecuencia para el piloto:** el EKS del piloto no acepta conexiones entrantes (ADR-0054). El MCP abre esa
  única ruta al público (pregunta abierta 1, decidida el 2026-10-21).

### 5. Identidad con `slack_identity_auth`
- **Decisión:** el manifiesto declara el servidor con `auth_type: slack_identity_auth`. Cada petición pasa, en este
  orden, por un verificador del adaptador *(propuesto)*; el primer fallo responde un error de MCP con un texto fijo y no
  ejecuta nada:
  1. **Firma:** `X-Slack-Signature` contra `v0:<X-Slack-Request-Timestamp>:<cuerpo crudo>` con HMAC-SHA256 y el signing
     secret de la app, comparación en tiempo constante; instante a más de 5 minutos, rechazado. Fallo: `401`, registrado
     como `SLACK_SIGNATURE_INVALID` *(propuesto)*.
  2. **Workspace:** `_meta.slack.team_id` debe ser el workspace de la instalación (el de `auth.test`, ADR-0054 §3), y
     `enterprise_id`, si viene, el de esa instalación. Un `team_id` nulo (Enterprise Grid) se rechaza en el piloto.
  3. **Agente:** `users.info` del `user_id` → correo → agente **activo** con `SlackUserDirectory`, con la caché de hoy
     (ADR-0054 §5). Sin agente: «Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk», el texto de
     `unmapped`, sin datos. Desactivar al agente corta el MCP cuando vence la caché, como el hilo.
  4. **Actor:** el ensamblador arma el `ActorRef` desde Tasuke (punto 1) y la herramienta llama al caso de uso.
  - El **signing secret** se pega en «Instalación › Slack» y se guarda **sellado** como los tokens (ADR-0054 §3,
    ADR-0052 §5); nunca va a un log, una traza ni un evento. Sin él, el MCP no se puede encender.
  - No se guarda nada por petición (no es un envoltorio de Socket Mode ni pasa por el inbox): es una lectura, así que
    repetirla no tiene efecto; la ventana de 5 minutos acota la reutilización de una petición capturada.
- **Razón:** es el mismo vínculo que ya usan el hilo y el Inicio (el correo verificado de Slack), sin cuentas nuevas ni
  tokens de Tasuke en manos de Slack. Ningún token de Tasuke viaja, así que no se mezclan audiencias (regla de oro 10).

### 6. Respaldo: OAuth por agente (`manual_auth`), fuera del piloto
- **Decisión:** si `slack_identity_auth` no basta (por ejemplo, Enterprise Grid con `team_id` nulo o una organización que
  no quiere confiar en el correo de Slack), el respaldo es `manual_auth`: Tasuke actúa como servidor de autorización
  OAuth con PKCE y cada agente autoriza a Slackbot con su propio inicio de sesión de Tasuke
  ([ADR-0046](0046-proveedores-de-identidad-por-organizacion.md)).
  - El token emitido lleva una audiencia **exclusiva** del MCP, `tasuke-mcp` *(propuesto)*: el MCP rechaza todo token
    que no se emitió para él, entre ellos `tasuke-api` (el token del panel), `tasuke-agent` (los tokens del proveedor
    puente) y `tasuke-contact`, y la API del panel no acepta `tasuke-mcp` (regla de oro 10, ADR-0016,
    ADR-0046 §2). Solo autoriza las herramientas de solo lectura.
  - El mismo servidor de autorización serviría a otros clientes MCP (opción 1 de [11](../11-oportunidades-y-paridad.md)).
  - No entra en el piloto; necesita su propio cambio (emisión, revocación y caducidad de los tokens).
- **Razón:** deja un camino conocido sin decidir ahora el servidor de autorización, que es la parte cara.

### 7. Manifiesto y reinstalación
- **Decisión:** el manifiesto de ADR-0054 §2 (con lo que sumó ADR-0074 §7) agrega el servidor y su alcance:

```yaml
oauth_config:
  scopes:
    bot:
      # ...los alcances de ADR-0054 §2...
      - mcp:connect                 # Slackbot como cliente MCP de este ADR
mcp_servers:
  tasuke:
    url: https://<PUBLIC_URL>/mcp/slack      # el endpoint del punto 4
    auth_type: slack_identity_auth          # punto 5; el correo sale de users:read.email
```

  - Sumar `mcp:connect` obliga a **editar el manifiesto de la app existente y reinstalarla**, nunca crear una app nueva
    (ADR-0074, «Rollout»). La página «Instalación» muestra el manifiesto con el bloque `mcp_servers` solo cuando el MCP
    está encendido, con la URL ya completada.
  - Si el workspace exige aprobación de apps, el administrador de Slack aprueba también el servidor MCP (contexto).
- **Razón:** ADR-0054 §2 pide solo lo que se usa; el bloque aparece solo para quien lo enciende.

### 8. Apagado por defecto, encendido por organización
- **Decisión:** una configuración de la organización, **«Consultar Tasuke Desk desde Slackbot»** *(propuesto)*, apagada
  por defecto, en la página de Slack del panel, junto a la de ADR-0070.
  - Solo la cambia `TENANT_ADMIN`, decidido en la política de `ConfigureMcpAccess` *(propuesto)*, como ADR-0070 §5. Se
    guarda en `integration_settings` (ADR-0070 §8) como un campo nuevo, `mcpForSlackbot` *(propuesto)*: sin el campo,
    apagada; ningún documento existente cambia de forma.
  - El cambio emite `installation.mcp-access-configured` *(propuesto)* con `{ enabled }` y el actor, para la auditoría
    (ADR-0021).
  - Sin Slack conectado, no hay MCP (ADR-0037). Encenderla no conecta a nadie: cada agente conecta Tasuke en Slackbot por
    su cuenta.
- **Razón:** es una salida de datos a un tercero (Slack y su LLM); la decide quien responde por la organización, no cada
  producto ni cada agente.

### 9. Versión alojada: una opción que cada organización enciende
- **Decisión:** en la versión alojada el MCP **se ofrece** con la misma configuración del punto 8, apagada por defecto, que
  cada organización alojada enciende por su cuenta. En el autohospedado es igual, bajo la responsabilidad de la
  organización, como cualquier proveedor de IA ([12](../12-modelo-de-producto.md)).
  - Slack queda en el **registro de terceros que procesan datos** de la versión alojada
    ([07](../07-requisitos-no-funcionales.md)), con lo que el MCP le entrega: los hechos del punto 3, nunca texto escrito
    por personas, contenido `INTERNAL`, correo ni teléfono.
  - Al encenderla, el panel le avisa al `TENANT_ADMIN`, con un texto fijo, que las respuestas las procesa la IA de Slack,
    un tercero, y no la IA local de Tasuke Desk; el evento del punto 8 registra quién lo aceptó.
  - La organización se resuelve por el `team_id` verificado (punto 5, paso 2) contra el workspace de su instalación;
    cómo se instala Slack en la versión alojada lo decide ADR-0054 §7, no este ADR.
- **Razón:** la promesa de IA local, sin terceros ([12](../12-modelo-de-producto.md), conflicto C15 de
  [11](../11-oportunidades-y-paridad.md)) es sobre la IA que **opera Tasuke Desk**, y sigue en pie. Slackbot es la IA que
  la organización ya usa en su propio Slack: Tasuke no llama a ningún modelo, solo responde hechos a quien la
  organización autorizó. Encenderlo es una salida de datos que elige la organización, no una IA de Tasuke, y por eso se
  registra y se avisa en vez de prohibirse (pregunta abierta 3, decidida el 2026-10-21).

### 10. Registros y trazas
- **Decisión:** cada llamada registra la herramienta, el `agentId`, el `tenantId`, el resultado y la duración; nunca los
  argumentos completos, la salida ni el correo de Slack. Los rechazos de firma o de mapeo se registran con su código y el
  `user_id` de Slack, sin el cuerpo.
- **Razón:** reglas de registro sin datos personales de la API; la salida es justamente lo que no debe repetirse.

## Consecuencias
- Los agentes del piloto pueden preguntar a Slackbot por su trabajo sin salir de Slack, y Slackbot ve solo lo que el
  agente ve en el panel, sin texto escrito por personas ni notas internas.
- La instalación pasa a tener **una ruta entrante** desde Internet; las demás llegadas de Slack siguen por Socket Mode.
  Operar el MCP exige un ingress con TLS y el signing secret sellado.
- La API gana el adaptador `mcp`, su verificador, las tres herramientas, la configuración `mcpForSlackbot` y su evento
  *(todo propuesto)*; no gana casos de uso nuevos.
- Sumar `mcp:connect` es una reinstalación de la app existente, que puede emitir un token del bot nuevo (ADR-0074,
  «Rollout»).
- **Prompt injection:** el asunto de trabajo lo escriben personas (puede venir del cliente) y llega al LLM de Slackbot.
  Como ninguna herramienta escribe, la inyección no puede actuar en Tasuke; sí podría inducir a Slackbot a usar otro
  servidor MCP del agente. La salida sin texto lo acota; Slack pide permiso por llamada a herramientas de terceros.
- La salida queda en Slack con la retención que Slack aplique, que no está verificada (contexto). La página de Slack del
  panel lo dice al encender la configuración.
- La retención del autohospedado sigue siendo de la organización: Tasuke no guarda nada nuevo por llamada.

## Rollout
1. **Spike:** con una app de prueba, comprobar lo que quedó sin verificar: que una app interna sin publicar aparece en
   Slackbot, que `mcp_servers` convive con Socket Mode, que la conexión por miembro funciona con `slack_identity_auth` y
   cuánto retiene Slack la salida. La app de prueba solo se instala en su workspace, sin distribución pública ni
   Marketplace, y el spike recorre los puntos del checklist de Slack que se comprueban ahí: el conector aparece en
   Slackbot, Slackbot lista las herramientas, las invoca y devuelve resultados. Si eso funciona, el piloto no necesita
   publicar la app.
   - **OAuth en el piloto:** no hace falta ningún flujo nuevo. Tasuke ya es cliente OAuth 2.0 / OIDC (inicio de sesión de
     agentes con Google, ADR-0046; conexión de Gmail, ADR-0048), pero no implementa la instalación «Add to Slack»
     (`oauth.v2.access`): los tokens se pegan en «Instalación» (ADR-0054). Tampoco es servidor de autorización: eso es el
     `manual_auth` del punto 6, fuera del piloto.
   - **Versión alojada:** si el spike muestra que Slackbot exige una app distribuida, o al ofrecerlo en la versión
     alojada (punto 9), hace falta la distribución pública con el flujo OAuth de instalación por workspace, que ya prevé
     ADR-0054 §7 con su propio ADR.
2. **Slice 1:** verificador (firma, workspace, agente), endpoint, `get_ticket` y la configuración del punto 8.
3. **Slice 2:** `search_tickets` y `list_my_escalations`.

Staging tiene datos, pero nada existente cambia de forma: el campo de `integration_settings` es aditivo.

## Fuera de alcance
- Herramientas que escriben (responder, cambiar estado, tomar, derivar, anotar).
- El OAuth por agente y otros clientes MCP (punto 6).
- La IA dentro de la app de Slack de Tasuke con un puerto de IA (opción 2 de [11](../11-oportunidades-y-paridad.md)) y la
  IA para agentes del conflicto C15.
- La búsqueda por texto libre.
- Pasar Slack entero a HTTP (ADR-0054 §7).

## Alternativas consideradas
- **Un conector MCP único compartido** (una URL y una credencial para todo el workspace): descartado. Tasuke no sabría
  quién pregunta, no podría aplicar las políticas del agente y cualquiera con acceso al asistente vería todo el producto,
  en contra de las reglas de oro 3 y 9 ([11](../11-oportunidades-y-paridad.md)).
- **IA dentro de la app de Slack de Tasuke** (opción 2): Slack entrega la pregunta firmada por Socket Mode, Tasuke mapea
  al agente, verifica el canal y llama al modelo por un puerto de IA, respondiendo solo a quien pregunta. Conoce el canal
  y no necesita un endpoint público, pero exige operar un modelo y su clave (o la IA local de la versión alojada, que no
  existe todavía) y pide `im:history` y `assistant:write` (ADR-0074 §7). Queda como evolución, con su propio ADR.
- **Clientes MCP externos con OAuth** (Claude, ChatGPT, Linear u otros, opción 1 completa): la misma capa, pero exige el
  servidor de autorización del punto 6 y pone una IA externa por agente; el dueño prefirió Slackbot para el piloto.
- **`no_auth` con el `user_id` de `_meta.slack` sin firma:** descartado; cualquiera que conozca la URL podría hacerse pasar
  por un agente.
- **Devolver el texto de los mensajes públicos desde el principio:** más útil para preguntar «qué dijo el cliente», pero
  saca de los canales internos texto escrito por personas, en contra de la regla de oro 7 tal como está (pregunta
  abierta 2).

## Preguntas abiertas
1. **Ruta entrante en el piloto.** El EKS del piloto no acepta conexiones desde Internet (ADR-0054). **Decidida
   (dueño del producto, 2026-10-21):** se abre solo `/mcp/slack` en el ingress, con TLS y límites de ritmo; el resto de
   la instalación sigue sin conexiones entrantes. Descartado: dejar el MCP fuera del piloto autohospedado.
2. **Texto en la salida.** **Decidida (dueño del producto, 2026-10-21):** hechos solamente (punto 3). El objetivo del
   MCP es que las personas conozcan el estado de un ticket y si algo lo bloquea, y eso lo dicen los hechos: la categoría
   de estado, el asignado, la insignia de SLA y las derivaciones abiertas con su equipo, nivel y meta. Descartado:
   devolver, con la configuración de ADR-0070 encendida, el texto recortado de los mensajes públicos, que exigía cambiar
   la regla de oro 7 y que lo procese el LLM de Slack.
3. **Versión alojada.** **Decidida (dueño del producto, 2026-10-21):** se ofrece como opción que cada organización
   alojada enciende, con Slack en el registro de terceros que procesan datos ([07](../07-requisitos-no-funcionales.md))
   y un aviso al encenderla (punto 9). La promesa de IA local de [12](../12-modelo-de-producto.md) sigue en pie para la
   IA que opera Tasuke Desk. Descartado: no ofrecerlo hasta decidir C15.
4. **Enterprise Grid.** **Decidida (dueño del producto, 2026-10-21):** se rechazan las llamadas con `team_id` nulo
   (punto 5) y, si una organización lo necesita, se resuelve con el OAuth del punto 6. El Slack del piloto es Business+,
   no Enterprise Grid, así que sus llamadas siempre traen `team_id`. Descartado: aceptar las de usuarios de la
   organización de Enterprise cuyo `enterprise_id` coincida.
5. **Herramientas de la primera versión.** **Decidida (dueño del producto, 2026-10-21):** las tres del punto 2;
   `list_my_escalations` es la que responde directo si algo bloquea el trabajo del agente. Descartado: solo `get_ticket` y
   `search_tickets`, dejando las derivaciones al Inicio (ADR-0074).
