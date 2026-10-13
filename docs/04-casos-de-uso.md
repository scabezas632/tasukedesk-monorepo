# 04 — Casos de uso

Nombres en código entre paréntesis. Todos los comandos llevan un actor identificado.

## Ingreso

| Caso de uso | Actor | Reglas clave |
|---|---|---|
| Abrir ticket (`OpenTicket`) | Cliente, sistema externo, agente, adaptador de correo | Idempotente por `{productId, source, externalId}` (ADR-0034); resuelve contacto; asigna número `{PREFIJO}-{secuencia}`; fija `ownerTeamId` con el equipo de nivel 1 del producto (ADR-0025); sin ese equipo se rechaza. Sin producto resoluble: el correo va a triage (número `TRI-`), widget y API se rechazan |
| Agregar mensaje del cliente (`AddCustomerMessage`, `POST /v1/tickets/:id/messages`) | Cliente | Hilado por correo (Fase 2). Según ADR-0035: en un `SOLVED`, el mensaje se agrega y el sistema reabre el ticket, en la misma transacción, hacia el estado con rol `REOPEN` (transición del sistema, sin aristas ni validadores; evento `TicketReopened`); en un `CLOSED`, el mensaje va al último ticket de su cadena de seguimientos (si está abierto, se agrega ahí) o abre un ticket de seguimiento vinculado (`origin.kind = FOLLOW_UP`), y la respuesta (201) dice el ticket que lo recibió (`ticketId`); en un `DISCARDED`, 409 `CONVERSATION_CLOSED`, sin guardar nada y sin revelar el descarte. Por correo (`ReceiveEmail`, ADR-0048) un mensaje a un descartado se guarda sin reabrir y sin anunciarse; si el motivo fue `NOT_SUPPORT`, programa en la misma transacción el aviso fijo de ADR-0035 §4 (`SendSystemNotice`, una sola vez por ticket) |
| Clasificar ticket de triage (`TriageTicket`, `POST /v1/triage/tickets/:id/classification`) | Cualquier agente activo de la organización con al menos un equipo (ADR-0051) | Recibe cualquier producto de la organización que recibe tickets (409 `PRODUCT_NOT_ACCEPTING_TICKETS` si no) y fija `ownerTeamId` con su equipo de nivel 1 (ADR-0025); estado `NEW` por defecto y versión vigente del flujo; el SLA corre desde la creación; conserva el número `TRI-`; no envía nada al cliente (ADR-0050); emite `TicketTriaged` con ids (ADR-0018). Cuerpo estricto `{ productId, expectedVersion? }`: una versión distinta de la del ticket es 409 `CONCURRENT_MODIFICATION`. El mismo producto otra vez responde lo mismo sin escribir; otro producto, 409 `TICKET_NOT_IN_TRIAGE`. Un agente sin equipo recibe 404. 200 `TriagedTicket` |
| Descartar ticket (`DiscardTicket`, `POST /v1/tickets/:id/discard`) | Triage: cualquier agente con equipo (ADR-0051). Producto: miembros del `ownerTeamId` del ticket (al menos `AGENT`) | Motivo obligatorio (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`); solo en `PENDING_TRIAGE` o categoría `NEW` sin respuesta pública previa; no se borra ni se avisa al cliente; se excluye del SLA, las métricas y los listados; emite `TicketDiscarded` (ADR-0024). En triage, un agente sin equipo recibe 404 y el ticket descartado queda sin lugar anterior (`previous` nulo) |
| Enviar acuse de recibo o aviso de `NOT_SUPPORT` (`SendSystemNotice`, tarea `ticketing.send-system-notice`) | Sistema (lo programa `TicketOpened` de un ticket nuevo por correo, o un correo guardado en un ticket descartado como `NOT_SUPPORT`) | Las dos excepciones de la regla de oro 1 (ADR-0050, ADR-0035 §4), por el puerto de avisos del sistema y nunca con el contenido de un mensaje. Uno por ticket y tipo (registro con escritura condicional); solo para tickets por correo, el acuse en un ticket de producto que no esté en triage ni descartado y con el acuse encendido, el aviso en un ticket que sigue descartado por `NOT_SUPPORT`; solo a remitentes autenticados que no sean direcciones de sistema ni casillas de la instalación; nunca por una casilla en solo lectura; a lo sumo 3 por dirección, producto y tipo en 24 horas. Lo que no sale queda registrado con su motivo (`DISABLED`, `SENDER_NOT_AUTHENTICATED`, `SYSTEM_ADDRESS`, `OWN_MAILBOX`, `MAILBOX_READ_ONLY`, `RATE_LIMITED`...). Reintenta como una respuesta y después abandona sin tocar el ticket; lo enviado emite `ticketing.acknowledgement-sent` o `ticketing.not-support-notice-sent` (ids) |
| Restaurar ticket descartado (`RestoreDiscardedTicket`, `POST /v1/tickets/:id/restore`) | Mismos roles | Hasta 30 días después (30 días exactos es dentro); vuelve al estado `NEW` que tenía y a su versión de flujo; si se archivó, al `NEW` por defecto del producto con la versión vigente del flujo; el SLA cuenta desde la creación (ADR-0024). Restaurar un ticket descartado desde triage todavía no está disponible (404 por esta ruta) |

## Mesa de ayuda

| Caso de uso | Reglas clave |
|---|---|
| Cambiar el asunto (`ChangeTicketSubject`, `PUT /v1/tickets/:id/subject`, ADR-0039) | Miembros del `ownerTeamId` del ticket (al menos `AGENT`), como descartar; un supervisor ajeno al equipo recibe 403 `SUBJECT_CHANGE_NOT_ALLOWED` y quien no ve el ticket, 404 | Cuerpo estricto `{ subject }` (texto recortado, NFC, 1 a 200 caracteres en una línea, o `null` para borrarlo); 204. Es interno: el cliente no ve el asunto. El mismo asunto no escribe nada; `CLOSED` y descartado no cambian (409). Evento `ticketing.ticket-subject-changed` con ids, nunca el texto |
| Cambiar la prioridad (`ChangeTicketPriority`, `PUT /v1/tickets/:id/priority`, A7; ADR-0020 fija el conjunto, no el valor de cada ticket) | Miembros del `ownerTeamId` del ticket (al menos `AGENT`), como descartar y como el asunto; un supervisor ajeno al equipo recibe 403 `PRIORITY_CHANGE_NOT_ALLOWED` y quien no ve el ticket, 404 | Cuerpo estricto `{ priority }` (`LOW`, `NORMAL`, `HIGH` o `URGENT`; no hay `null`, un ticket siempre tiene prioridad); 204. Es interno: el cliente no ve la prioridad. La misma prioridad no escribe nada; `CLOSED` y descartado no cambian (409); fuera del conjunto, 422 `VALIDATION_FAILED`. El rango que usa el orden por prioridad (`priorityRank`) se deriva de la prioridad en cada escritura, así que no se desfasa. Evento `ticketing.ticket-priority-changed` con ids y las dos prioridades (`from`, `to`; no son datos personales) |
| Vincular al cliente de un ticket con una empresa, desde el ticket (`LinkTicketCustomerToCompany`, `PUT /v1/tickets/:id/customer-company`, ADR-0041; el conteo previo es `GET /v1/tickets/:id/customer-open-tickets`) | `PRODUCT_ADMIN` del producto del ticket; quien ve el ticket y no lo es recibe 403 `CUSTOMER_COMPANY_LINK_NOT_ALLOWED` y quien no lo ve, 404 | Cuerpo estricto `{ companyId: uuid \| null, includeOtherOpenTickets?: boolean }`; 204. Vincula al contacto del ticket (el cuerpo nunca nombra un contacto), actualiza la empresa de la instantánea de este ticket y, con `includeOtherOpenTickets`, la de los demás tickets abiertos de ese cliente en el producto (ni `SOLVED`, `CLOSED` ni descartados; el conteo cuenta solo los que el agente ve). Desvincular (`null`) actualiza solo este ticket. Todo en una transacción. Evento `ticketing.ticket-company-changed` con ids (`from`, `to`) |
| Tomar / asignar ticket (`AssignTicket`, `PUT /v1/tickets/:id/assignee`) | Miembros del `ownerTeamId` del ticket; el asignado debe pertenecer a ese equipo; reasignar a otro agente requiere `SUPERVISOR`. Cambiar `ownerTeamId` no existe hoy (futuro, con varias mesas de ayuda) |
| Responder al cliente (`ReplyToCustomer`, `POST /v1/tickets/:id/replies`) | Solo miembros del `ownerTeamId` del ticket, cualquiera sea su rol (regla de oro 1); un `SUPERVISOR` o `PRODUCT_ADMIN` ajeno al equipo recibe 403 `REPLY_NOT_ALLOWED` y quien no ve el ticket, 404 | Cuerpo estricto `{ body, attachmentIds? }` (la visibilidad, el autor y la firma no se envían: 422; con archivos el texto puede estar vacío, ADR-0049). Crea un mensaje `PUBLIC` en `SCHEDULED` con `sendAt = ahora + ventana del producto` (ADR-0008; 0 envía de inmediato) y, en la misma transacción, la tarea programada que lo entrega. La firma del producto se resuelve con sus campos inteligentes y se guarda con la respuesta, aparte del cuerpo (ADR-0048 §8). No en un ticket `CLOSED`, descartado o en triage (409 `TICKET_NOT_MODIFIABLE`), ni en uno de correo cuya casilla esté en solo lectura (409 `MAILBOX_READ_ONLY`, decisión del 2026-10-12). 201 con el id y `sendAt`. Evento `ticketing.reply-scheduled` con ids |
| Cancelar envío (`CancelReplyDelivery`, `POST /v1/tickets/:id/replies/:messageId/cancel`) | Solo el autor (403 `REPLY_CANCEL_NOT_ALLOWED`), solo mientras `SCHEDULED` (409 `REPLY_DELIVERY_STATE_CONFLICT`) | Cancelar y enviar compiten por la misma actualización condicional (la versión del mensaje): gana uno solo, y el perdedor decide de nuevo con lo que dejó el ganador. Cancela también la tarea pendiente. 200 con el texto, para editarlo y enviarlo otra vez. Evento `ticketing.reply-cancelled` |
| Reenviar una respuesta fallida (`ResendReply`, `POST /v1/tickets/:id/replies/:messageId/resend`, ADR-0048 §9) | Miembros del `ownerTeamId`, con la política de `ReplyToCustomer` | Solo una respuesta `FAILED` (409 si no) y nunca con la casilla en solo lectura (409 `MAILBOX_READ_ONLY`): vuelve a `SCHEDULED` para envío inmediato, sin ventana, con una tarea nueva. Evento `ticketing.reply-resent` |
| Entregar una respuesta (`DeliverReply`, tarea `ticketing.deliver-reply` del scheduler) | El sistema | Ver «Envío diferido con deshacer» en [05](05-flujos.md). Es la mitad de entrega de `ReplyToCustomer` y el único que usa el puerto de salida al cliente (`CustomerReplyChannel`) |
| Enviar ahora (`SendReplyNow`) | Pendiente: adelantaría `sendAt` con el mismo mecanismo de reclamo |
| Agregar nota interna (`AddInternalNote`, `POST /v1/tickets/:id/notes`) | Cualquier agente (`AGENT` o superior) con acceso al ticket | Cuerpo estricto `{ body, attachmentIds? }`: con archivos el texto puede estar vacío; vincula los archivos en la misma transacción (hasta 10, 25 MB en total) |
| Subir un adjunto (`UploadAttachment`, `POST /v1/tickets/:id/attachments`, ADR-0049) | Quien puede agregar una nota interna; el cliente recibe 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED` y quien no ve el ticket, 404 | `multipart/form-data` con un campo `file`; se lee hasta el límite por archivo y se corta ahí (413 `ATTACHMENT_TOO_LARGE`). Tipo por contenido, con la lista de permitidos (415 `ATTACHMENT_TYPE_NOT_ALLOWED`); vacío o sin nombre, 422 `INVALID_ATTACHMENT`. Queda pendiente del agente y del ticket; 201 con id, nombre, tipo, tamaño y estado del escaneo |
| Vincular adjuntos a un mensaje (dentro de `AddInternalNote` y `ReplyToCustomer`) | Solo pendientes del mismo agente en el mismo ticket, no retenidos por el antivirus | Un id que no existe es 404 `ATTACHMENT_NOT_FOUND`; uno ajeno, ya enviado o retenido, 409 `ATTACHMENT_NOT_AVAILABLE`; más de 10, 422 `TOO_MANY_ATTACHMENTS`; una respuesta de más de 18 MB, 413. Un error deshace el mensaje entero |
| Descargar un adjunto (`OpenAttachment`, `GET /v1/tickets/:id/attachments/:attachmentId`, ADR-0049 §4) | La misma política que leer el mensaje: el agente que ve el ticket (y quien lo subió, mientras está pendiente); el cliente dueño, solo de mensajes `PUBLIC` y respuestas `SENT` | Quien no ve el mensaje recibe 404. Se transmite con `Content-Disposition: attachment`, `nosniff`, `Content-Security-Policy: sandbox` y `Cache-Control: private, no-store`; `?disposition=inline` muestra en línea solo imágenes raster. Retenido por el antivirus: 409 |
| Limpiar adjuntos huérfanos (tarea `ticketing.purge-pending-attachments`) | El sistema | Recurrente por organización: borra los bytes y la fila de cada pendiente de más de 24 horas, reclamándolo antes para que un mensaje que lo vincule a la vez gane o pierda limpio |
| Cambiar estado (`TransitionTicket`, `POST /v1/tickets/:id/transitions`) | Según la versión del flujo del ticket: la arista, el estado destino no archivado, las condiciones (rol mínimo, solo el asignado, equipos; todas, sin salto por rol) y los validadores (`NO_OPEN_ESCALATIONS`); las post-acciones no existen todavía. Quien no ve el ticket recibe 404; un `CLOSED`, descartado o en triage no se mueve. La reapertura de un `SOLVED` por un mensaje del cliente es una transición del sistema que no pasa por el flujo (ADR-0035; ver `AddCustomerMessage`) |
| Dividir ticket (`SplitTicket`, `POST /v1/tickets/:id/messages/:messageId/split`) | Quien puede agregar una nota interna al ticket | Copia un mensaje `PUBLIC` del cliente como primer mensaje de un ticket nuevo del mismo producto, contacto y fuente, con el equipo de nivel 1 vigente como dueño y vinculado con `origin.kind = SPLIT`; el original no cambia; dividir dos veces el mismo mensaje responde el primer ticket (201 y luego 200); no aplica a tickets descartados ni en triage; una nota interna o un mensaje que no escribió el cliente se rechaza (422); emite `TicketOpened` con el agente como actor (ADR-0035) |
| Cambiar el tema (`ChangeTicketTopic`, `PUT /v1/tickets/:id/topic`, ADR-0042) | Miembros del `ownerTeamId` del ticket (al menos `AGENT`), como la prioridad; un supervisor ajeno al equipo recibe 403 `TOPIC_CHANGE_NOT_ALLOWED` y quien no ve el ticket, 404 | Cuerpo estricto `{ topicId }`, siempre un id; 204. Un ticket puede abrirse sin tema, pero un cambio nunca lo deja sin tema (decisión de producto del 2026-10-09): `null` es 422 `VALIDATION_FAILED`. Vale cualquier tema activo del árbol del producto, raíz o subtema (la interfaz invita a elegir el más específico). Primero el estado del ticket: `CLOSED` y descartado son 409 `TICKET_NOT_MODIFIABLE`, sea cual sea el tema; luego el mismo tema responde 204 sin escribir nada, aunque ese tema se haya archivado después; solo un cambio real pregunta si el tema está disponible: uno archivado, de otro producto o desconocido es 422 `TOPIC_NOT_AVAILABLE`, como al abrir el ticket. Mover un tema en el árbol no cambia el `topicId` de los tickets. Evento `ticketing.ticket-topic-changed` con ids (`from`, `null` si no tenía tema; `to`, siempre un tema), nunca nombres |
| Derivar ticket (`EscalateTicket`, ADR-0055) | Miembros del `ownerTeamId` del ticket. Equipo destino del mismo producto y de nivel 2 o superior; motivo y resumen obligatorios. Un ticket en triage o descartado no admite derivaciones (ADR-0024). Con la primera derivación abierta, el ticket pasa al estado con el rol `INTERNAL_REVIEW` (transición del sistema) |
| Responder a la derivación (`ProvideEscalationInformation`, ADR-0055) | Miembros del `ownerTeamId` del ticket. Solo una derivación en `AWAITING_INFORMATION`: guarda la respuesta y la vuelve a `IN_PROGRESS`. No cambia el estado del ticket; si hace falta preguntarle al cliente, se usa `ReplyToCustomer` |
| Vincular a derivación existente (`LinkTicketToEscalation`) | Misma derivación para varios clientes (`ticketIds[]`). Fuera del piloto (ADR-0055) |
| Comunicar resolución | Responder al cliente desde "Pendiente de comunicar" |
| Usar respuesta rápida | Variables resueltas al enviar |

## Equipo especialista

| Caso de uso | Reglas clave |
|---|---|
| Tomar derivación (`TakeEscalation`) | Cualquier miembro activo del equipo destino |
| Solicitar información (`RequestInformation`) | Cualquier miembro activo del equipo destino. La derivación pasa a `AWAITING_INFORMATION`; llega a la mesa de ayuda, nunca al cliente, y el estado del ticket no cambia |
| Resolver derivación (`ResolveEscalation`) | Solo quien la tomó o un miembro del equipo destino con rol `SUPERVISOR` o superior. Nota de resolución obligatoria |
| Redirigir derivación (`RedirectEscalation`) | Cualquier miembro activo del equipo destino. Mismo producto, nivel 2 o superior; motivo; tramo nuevo con la instantánea del nivel; máximo 2 redirecciones por derivación, y al alcanzarlo solo se resuelve o se devuelve; mismo nivel reinicia el reloj del nivel, otro nivel aplica sus metas (ADR-0019) |
| Devolver a mesa de ayuda (`ReturnEscalation`) | Cualquier miembro activo del equipo destino. Motivo obligatorio; queda `RETURNED` (terminal). Si no quedan otras abiertas, el ticket vuelve al estado con el rol `REOPEN`; el cliente sigue viendo «En curso» |
| Ver el ticket derivado | El equipo destino ve el ticket y su conversación (públicos y notas internas) en solo lectura, sin el correo ni el teléfono del cliente; nunca responde al cliente (ADR-0003) |
| Agregar nota a la derivación | Desde panel, Slack o Linear |

Roles y membresías salen siempre de Tasuke Desk (regla de oro 9); las reglas del piloto, incluido cómo se mueve el
ticket con varias derivaciones abiertas, están en [ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md).

## Administración

Requiere `PRODUCT_ADMIN` en el producto (ADR-0017), salvo lo indicado como de plataforma.
Gestionar equipos (incluido su nivel) y miembros (cada producto tiene exactamente un equipo de
nivel 1: crear otro o cambiar el nivel de un equipo a 1 con uno existente se rechaza con
`HelpDeskAlreadyExistsError`, y un equipo de nivel 1 con tickets no puede cambiar de nivel,
`TeamOwnsTicketsError`; ADR-0025); editar flujos (estados, transiciones,
condiciones, validadores, post-acciones) con versionado; temas; políticas SLA del
cliente, metas internas por nivel y prioridad (ADR-0019) y horario laboral/feriados; reglas de notificación a Slack (evento → canal, con
excepciones por prioridad/tema, canales marcados `external`); fuentes de ingreso
(casillas de correo, claves de widget); respuestas al cliente (`ConfigureReplySettings`, `GET`/`PUT /v1/products/:productId/reply-settings`,
ADR-0048 §8: la ventana de envío diferido en segundos enteros de 0 a 60, 10 por defecto; el nombre del remitente, `AGENT_AND_PRODUCT` por
defecto o `PRODUCT_ONLY`; una firma de texto plano cuyos únicos campos inteligentes son `{{agent.displayName}}`, `{{product.name}}`,
`{{team.name}}` y `{{ticket.number}}`, cualquier otro se rechaza con 422 `INVALID_REPLY_SETTINGS`; y el idioma del cliente, `es` por defecto o
`en`; la leen todos los agentes con rol en el producto y la cambia el `PRODUCT_ADMIN`; evento `products.reply-settings-configured` sin su
contenido); acuse de recibo de los tickets nuevos por correo (`ConfigureAcknowledgement`, `GET`/`PUT /v1/products/:productId/acknowledgement`,
ADR-0050: apagado por defecto; una plantilla de texto plano de hasta 2.000 caracteres cuyos únicos campos son `{{ticket.number}}`,
`{{ticket.subject}}` y `{{product.name}}`, cualquier otro, o encenderlo sin plantilla, se rechaza con 422 `INVALID_ACKNOWLEDGEMENT_SETTINGS`; la
lectura trae también el texto sugerido en el idioma del cliente; la leen todos los agentes con rol en el producto y la cambia el `PRODUCT_ADMIN`;
evento `products.acknowledgement-configured` sin el texto); respuestas
rápidas de equipo; reglas de automatización; límite de redirecciones.

Administración de plataforma (`PLATFORM_ADMIN`): crear productos, crear y desactivar
agentes y vincular sus identidades, otorgar y revocar roles de producto, gestionar
proveedores de identidad y API keys. No da
acceso a los tickets. También lleva el registro de empresas (`CreateCompany`, `AddCompanyDomain`), que
es compartido por todos los productos (ADR-0032). Leer agentes y empresas no es administración: un `PRODUCT_ADMIN`
lee los agentes de su producto y las empresas (ADR-0036).

Contactos (ADR-0032): `ResolveContact` (interno, la cadena de resolución de docs/03) y
`LinkContactToCompany`, que vincula o desvincula un contacto de una empresa y exige `PRODUCT_ADMIN` de un
producto que conoce al contacto. `PRODUCT_ADMIN` también configura cómo el producto verifica a sus
clientes (`ConfigureCustomerIdentity`: emisor, URL de JWKS y algoritmos; ADR-0023).

### Administración de identidad por la API (slice 8a)

Es la primera API que necesita el panel (ADR-0016: el panel es un cliente más). Va por HTTP, solo con el token de acceso
de un agente y solo para `PLATFORM_ADMIN`, salvo la lectura de agentes, que también hace un `PRODUCT_ADMIN` con el alcance de la tabla
(ADR-0036): el guard solo autentica y la política del caso de uso decide (regla de oro 9). Un
cliente, una API key y la falta de credenciales reciben 401; cualquier otro agente recibe 403
`INSUFFICIENT_ROLE` **antes** de que se consulte nada, de modo que nadie descubre qué agentes, productos o claves existen. El
id de la ruta puede escribirse con cualquier combinación de mayúsculas; lo que no es un id es 404 (o el error de datos del
caso) sin repetir lo escrito. Los comandos sin nada que contar responden 204 sin cuerpo.

| Ruta | Caso de uso | Respuesta | Reglas clave |
|---|---|---|---|
| `GET /v1/agents` | `ListAgents` | 200, página de `Agent` | `PLATFORM_ADMIN` o `PRODUCT_ADMIN` (ADR-0036). Filtro `productId` (agentes con algún rol en el producto); páginas por cursor (25 por defecto, de 1 a 100), el más nuevo primero. Lista también a los inactivos. Para un `PRODUCT_ADMIN` el filtro es obligatorio (422 `INVALID_LIST_QUERY`, campo `productId`), debe ser un producto que administra (403 `INSUFFICIENT_ROLE`, exista o no) y cada agente trae solo sus roles en esos productos. 422 `INVALID_LIST_QUERY` para un cursor que la API no hizo |
| `GET /v1/agents/:id` | `GetAgent` | 200 `Agent` | `PLATFORM_ADMIN` o `PRODUCT_ADMIN` (ADR-0036). 404 `AGENT_NOT_FOUND`, también para un `PRODUCT_ADMIN` ante un agente sin rol en sus productos (no se revela que existe); solo ve sus roles en esos productos |
| `POST /v1/agents` | `RegisterAgent` | 201 `{ id }` | Cuerpo estricto: `displayName` y, opcional, `email`. Nunca `platformAdmin`, roles ni identidades (ADR-0017: el primer administrador sale de la semilla de despliegue). El correo no se devuelve, ni se audita ni se registra |
| `POST /v1/agents/:id/identities` | `LinkAgentIdentity` | 204 | `{ provider, subject }`. Una identidad pertenece a un solo agente (409 `IDENTITY_ALREADY_LINKED`, también si es del propio agente). Vincular otra identidad a la propia cuenta se permite (ADR-0026) |
| `PUT /v1/agents/:id/roles/:productId` | `GrantProductRole` | 204 | `{ role }` (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`). Otorga el rol o lo cambia; el mismo rol no escribe nada. El producto debe existir (422 `INVALID_AGENT_DATA`, campo `productId`). Nadie cambia sus propios roles (403 `SELF_ADMINISTRATION_NOT_ALLOWED`, ADR-0026) |
| `DELETE /v1/agents/:id/roles/:productId` | `RevokeProductRole` | 204 | 404 `MEMBERSHIP_NOT_FOUND` si no tenía rol. El agente sale de los equipos de ese producto cuando se procesa el evento (un miembro de equipo tiene al menos `AGENT` en su producto) |
| `PUT` y `DELETE /v1/agents/:id/platform-admin` | `SetPlatformAdmin` | 204 | Idempotente. Nadie cambia su propia marca. El último `PLATFORM_ADMIN` activo está protegido (409 `LAST_PLATFORM_ADMIN`, ADR-0026); por esta ruta no se alcanza, porque quien actúa es un administrador activo distinto del objetivo, así que la regla cubre las demás vías |
| `POST /v1/agents/:id/deactivation` | `DeactivateAgent` | 204 | Idempotente. Rige de inmediato (el agente se carga en cada petición): su token deja de servir y su identidad ya no intercambia; sale de sus equipos al procesarse el evento. También revoca, en la misma transacción, todas las sesiones del panel del agente (ADR-0040), cada una con su evento. Nadie se desactiva a sí mismo. Reactivar no se ofrece todavía |
| `GET /v1/api-keys` | `ListApiKeys` | 200, página de `ApiKey` | Filtro `productId`, mismo cursor. Dice producto, etiqueta, alcances, prefijo, quién la creó y cuándo, y cuándo se usó por última vez (resolución de un minuto) y se revocó. Nunca el secreto ni su hash |
| `POST /v1/api-keys` | `CreateApiKey` | 201 `{ id, key }`, `Cache-Control: no-store` | `{ productId, label, scopes }` (de uno a tres alcances del catálogo cerrado). La clave en claro (`tsk_<prefijo>_<secreto>`) existe **solo** en esta respuesta: se guarda solo su hash y no se muestra, audita ni registra jamás. El prefijo y el secreto los pone el sistema (el cuerpo es estricto). El producto debe existir (422 `INVALID_API_KEY_DATA`) |
| `POST /v1/api-keys/:id/revocation` | `RevokeApiKey` | 204 | Idempotente. La clave deja de autenticar de inmediato y sigue en la lista con su fecha de revocación. 404 `API_KEY_NOT_FOUND` |
| `GET /v1/me` | `GetMe` | 200 `Me` | Quién llama (ver «Consultas») |
| `POST /v1/auth/sessions` | `OpenAgentSession` | 201 `AgentSession`, `Cache-Control: no-store` | Solo servidores (el BFF del panel; ADR-0040). Mismo cuerpo y misma admisión que `POST /v1/auth/exchange` (que no cambia): `{ subjectToken }`, mismos 401, 404 y 503 y los mismos dos límites. Además del token de acceso de 15 minutos devuelve `refreshToken` (`tsr_…`, existe **solo** en esta respuesta; se guarda solo su hash) y `sessionExpiresAt`, lo más tarde que dura la sesión. Audita `identity.agent-session-started` (ids y proveedor) |
| `POST /v1/auth/sessions/refresh` | `RefreshAgentSession` | 200 `AgentSession`, `Cache-Control: no-store` | `{ refreshToken }`. Cada refresco rota: devuelve un token de acceso **y** un refresh token nuevos, y el presentado deja de servir. Vuelve a comprobar que el agente está activo y sigue vinculado a la identidad con la que se abrió la sesión (si no, la sesión se revoca); los roles se leen de nuevo. Todo rechazo es el mismo 401 `AUTHENTICATION_FAILED` (desconocido, retirado, vencido o revocado se ven igual). Un token retirado que vuelve fuera de los 30 s de gracia revoca la sesión entera; dentro de la gracia solo se rechaza. Vence a las `AGENT_SESSION_IDLE_SECONDS` sin refrescar o a las `AGENT_SESSION_MAX_SECONDS` desde la apertura. Freno por dirección del intercambio (un éxito devuelve su unidad) y presupuesto por sesión: 429 con `Retry-After`. No se audita |
| `POST /v1/auth/sessions/revocation` | `RevokeAgentSession` | 204 | `{ refreshToken }`, el vigente o uno retirado. Cierra la sesión (el logout del panel) y audita `identity.agent-session-revoked`. Idempotente y mudo: 204 también para un token desconocido o de una sesión ya terminada. Comparte el freno por dirección y no devuelve nada |

### Administración de la configuración por la API (slice 8b)

Misma forma que la anterior: solo el token de acceso de un agente (el resto, 401), el guard solo autentica y la política del caso de uso
decide (regla de oro 9), las rutas son nuevas (ADR-0016) y los comandos sin nada que contar responden 204. **Leer** la configuración de un producto
lo puede **cualquier agente con un rol en él** (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`; ADR-0038): un agente necesita los nombres
que hay detrás de los ids de sus tickets. **Cambiarla** sigue siendo del `PRODUCT_ADMIN` del producto, y la configuración de identidad de los
clientes solo se lee como administrador (administrador de plataforma o `PRODUCT_ADMIN`). Los productos mismos los lee además el administrador de plataforma, que los crea y
otorga sus roles. La marca de plataforma sin membresía no configura un producto ni lee sus equipos, estados, flujo o temas (ADR-0017). La
política responde antes de leer nada, así que un 403 no dice si el producto existe.

| Ruta | Caso de uso | Respuesta | Reglas clave |
|---|---|---|---|
| `POST /v1/products` | `CreateProduct` | 201 `{ id }` | Solo el administrador de la organización (`TENANT_ADMIN`; 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` a los demás, `PRODUCT_ADMIN` incluido). `{ name, prefix, ownerMembership? }`, cuerpo estricto; el prefijo son de 2 a 5 letras mayúsculas, único e inmutable (409 `PRODUCT_PREFIX_TAKEN`; `TRI` está reservado: 422 `INVALID_PRODUCT_DATA`). Nace con sus siete estados, la versión 1 del flujo y el equipo de nivel 1 «Mesa de ayuda» en la misma transacción, así que recibe tickets de inmediato. Salvo `ownerMembership: false`, quien lo crea pasa a ser `PRODUCT_ADMIN` del producto y miembro de esa mesa de ayuda, y ambos hechos quedan auditados (ADR-0030); si ya no puede serlo (desactivado entre tanto), 409 `PRODUCT_OWNER_UNAVAILABLE` y no se crea nada |
| `GET /v1/products` | `ListProducts` | 200, página de `Product` | Todos los productos para el administrador de plataforma; para otro agente, los productos donde tiene un rol, sea cual sea (una página vacía si no tiene ninguno; ADR-0038). La verificación de clientes (`customerIdentity`) solo se informa en los que administra: en los demás llega `null`. Cursor opaco, 25 por defecto, de 1 a 100, el más nuevo primero. 422 `INVALID_LIST_QUERY` para un cursor que la API no hizo |
| `GET /v1/products/:productId` | `GetProduct` | 200 `Product` | Administrador de plataforma o cualquier agente con un rol en el producto (ADR-0038); 404 `PRODUCT_NOT_FOUND`. Dice nombre, prefijo, si está activo y, solo al administrador de plataforma y al `PRODUCT_ADMIN` del producto, cómo verifica a sus clientes: emisor, **host** de las claves y algoritmos (`null` para los demás); nunca la URL de las claves (su query puede llevar un secreto) |
| `GET /v1/products/:productId/agents` | `ListProductAgents` | 200, página de `ProductAgent` | Cualquier agente con un rol **en este producto** (ADR-0038); la marca de plataforma sin rol y un rol en otro producto reciben 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED`, el mismo código que toda lectura de configuración (aunque el producto no exista). Vista reducida: `id`, `displayName` y `active`; nunca correo, identidades, roles ni marca de plataforma (eso es `GET /v1/agents`, ADR-0036, que no cambia). Los desactivados se listan, marcados como inactivos. Cursor opaco, 25 por defecto, de 1 a 100, el más nuevo primero; una consulta con parámetros no declarados es 422 |
| `PUT /v1/products/:productId/customer-identity` | `ConfigureCustomerIdentity` | 204 | `PRODUCT_ADMIN` del producto (el administrador de plataforma sin membresía, no). `{ issuer, jwksUri, algorithms? }` (ADR-0023, ADR-0032): reemplaza lo configurado y la misma configuración no escribe nada. 422 `INVALID_CUSTOMER_IDENTITY` nombra el campo y nunca el valor; 409 `CUSTOMER_ISSUER_TAKEN` si otro producto usa el emisor. El cambio se audita sin su contenido |
| `POST /v1/products/:productId/teams` | `CreateTeam` | 201 `{ id }` | `PRODUCT_ADMIN` del producto. `{ name, level }`, cuerpo estricto: el nivel 1 es la mesa de ayuda, de la que un producto tiene exactamente una (409 `HELP_DESK_ALREADY_EXISTS`, ADR-0025), y 2 o más son especialistas sin límite. Nace sin miembros; el producto recibe tickets cuando tiene su equipo de nivel 1 |
| `GET /v1/products/:productId/teams` | `ListTeams` | 200, página de `Team` | Cualquier agente con un rol en el producto (ADR-0038; 403 a los demás aunque el producto no exista). Cada equipo dice nombre, nivel, si es la mesa de ayuda y sus miembros **por id de agente**, nunca por nombre (los nombres se leen en `GET /v1/products/:productId/agents`, o en `GET /v1/agents` los administradores; ADR-0036 y ADR-0038). Mismo cursor, el más nuevo primero |
| `GET /v1/teams/:teamId` | `GetTeam` | 200 `Team` | Cualquier agente con un rol en el producto del equipo (ADR-0038); 404 `TEAM_NOT_FOUND`. Los equipos se leen y se cambian por su propio id (los casos de uso de equipos lo usan y de él sale el producto), así que el producto se resuelve leyendo el equipo primero: un ajeno distingue un equipo que existe de uno que no (dos ids imposibles de adivinar) |
| `POST /v1/teams/:teamId/members` | `AddTeamMember` | 204 | `PRODUCT_ADMIN` del producto del equipo. `{ agentId }`, cuerpo estricto, el id en cualquier capitalización. El agente tiene al menos `AGENT` en el producto: si no, 422 `MEMBER_NOT_IN_PRODUCT`, la misma respuesta para un agente que no existe o está inactivo (no se dice quién existe); 409 `TEAM_MEMBER_ALREADY_EXISTS` si ya pertenece |
| `DELETE /v1/teams/:teamId/members/:agentId` | `RemoveTeamMember` | 204 | `PRODUCT_ADMIN` del producto del equipo; 404 `TEAM_NOT_FOUND` o `TEAM_MEMBER_NOT_FOUND` |
| `PUT /v1/teams/:teamId/level` | `ChangeTeamLevel` | 204 | `PRODUCT_ADMIN` del producto del equipo. `{ level }` (ADR-0025): el mismo nivel no escribe nada; pasar a 1 con mesa de ayuda existente es 409 `HELP_DESK_ALREADY_EXISTS`, y una mesa de ayuda con tickets no sale del nivel 1 (409 `TEAM_OWNS_TICKETS`) |
| `GET /v1/products/:productId/statuses` | `GetStatusCatalog` | 200 `StatusCatalog` | Cualquier agente con un rol en el producto (ADR-0038; 403 a los demás aunque el producto no exista); 404 `PRODUCT_NOT_FOUND`. El catálogo es un solo agregado por producto y pequeño, así que no se pagina: todos los estados (los archivados también) con id, nombre, categoría, si está archivado y su rol de sincronización, y cuál es el `NEW` por defecto. Sin versión |
| `POST /v1/products/:productId/statuses` | `AddStatus` | 201 `{ id }` | `PRODUCT_ADMIN` del producto. `{ name, category }`, cuerpo estricto: la categoría es una de las seis fijas (regla de oro 5), el estado nace activo, sin rol de sincronización y sin ser el por defecto; 409 `STATUS_NAME_TAKEN` si un estado activo ya tiene el nombre (sin distinguir mayúsculas). El nombre es texto libre y no se audita |
| `PUT /v1/products/:productId/statuses/:statusId/name` | `RenameStatus` | 204 | `PRODUCT_ADMIN` del producto. `{ name }`: cambia solo el nombre (la categoría y el rol de sincronización, nunca); el mismo nombre no escribe nada; 409 `STATUS_NAME_TAKEN` o `STATUS_ARCHIVED`; 404 `STATUS_NOT_FOUND` (también para un estado de otro producto o un valor que no es un id, sin repetirlo) |
| `POST /v1/products/:productId/statuses/:statusId/archive` | `ArchiveStatus` | 204 | `PRODUCT_ADMIN` del producto. Los estados no se borran y archivar es idempotente. 409 `STATUS_ARCHIVE_NOT_ALLOWED` para el `NEW` por defecto, uno con rol de sincronización (`REOPEN` incluido) y el último activo de una categoría; 409 `STATUS_REFERENCED_BY_WORKFLOW` si la versión vigente del flujo lo usa (ADR-0027) |
| `PUT /v1/products/:productId/default-new-status` | `SetDefaultNewStatus` | 204 | `PRODUCT_ADMIN` del producto. `{ statusId }`: el `NEW` activo que recibe los tickets nuevos; el mismo no escribe nada; 422 `INVALID_STATUS_DATA` si no es de categoría `NEW`, 409 `STATUS_ARCHIVED`, 404 `STATUS_NOT_FOUND` |
| `GET /v1/products/:productId/workflow-versions` | `ListWorkflowVersions` | 200, página de `WorkflowVersionSummary` | Cualquier agente con un rol en el producto (ADR-0038: un ticket conserva la versión con la que nació; 403 a los demás aunque el producto no exista). Las versiones del flujo, la más nueva primero, con su número, cuándo se publicó y cuántas aristas tiene (no las aristas: una versión puede tener mil). Mismo cursor, que aquí lleva el número de la versión |
| `GET /v1/products/:productId/workflow-versions/:number` | `GetWorkflowVersion` | 200 `WorkflowVersion` | Cualquier agente con un rol en el producto (ADR-0038). La versión completa: cada arista con sus estados, condiciones (rol mínimo, solo el asignado, equipos) y validadores, todo por id. Lo que no es el número de una versión publicada (cero, con signo, con ceros, texto) es 404 `WORKFLOW_VERSION_NOT_FOUND`, sin repetirlo |
| `POST /v1/products/:productId/workflow-versions` | `PublishWorkflowVersion` | 201 `{ number }` | `PRODUCT_ADMIN` del producto. `{ basedOnVersion, transitions }`, cuerpo estricto: el grafo **completo** (no un delta) y la versión que se editó; el número lo pone el sistema (la siguiente) y las versiones anteriores no se tocan (ADR-0020, ADR-0027). 409 `CONCURRENT_MODIFICATION` si esa ya no es la vigente (otro administrador publicó antes). 422: `TRANSITION_STATUS_NOT_AVAILABLE` (arista a un estado archivado o que no es del producto), `SOLVED_TRANSITION_REQUIRES_VALIDATOR` (todo camino a `SOLVED` lleva `NO_OPEN_ESCALATIONS`, regla de oro 6), `REOPEN_STATUS_NOT_REFERENCED` (la versión referencia el estado con rol `REOPEN`, ADR-0035), `INVALID_WORKFLOW_DATA` (grafo mal formado o equipos de otro producto). Cada arista admite como mucho 100 equipos (un tope del cable, no del dominio) |
| `POST /v1/products/:productId/topics` | `AddTopic` | 201 `{ id }` | `PRODUCT_ADMIN` del producto. `{ name, parentTopicId? }`, cuerpo estricto: un tema del árbol de temas del producto (ADR-0020, ADR-0042; el primer tema crea el árbol), bajo `parentTopicId` o, sin él o con `null`, como raíz; 422 `TOPIC_PARENT_NOT_AVAILABLE` si el padre no es un tema activo del producto y `TOPIC_DEPTH_EXCEEDED` si quedaría en un cuarto nivel (la interfaz recomienda dos); 409 `TOPIC_NAME_TAKEN` si un hermano activo ya tiene el nombre (sin distinguir mayúsculas ni formas Unicode; uno archivado libera el suyo; el mismo nombre puede existir bajo otro padre). El nombre es texto libre y no se audita: el evento `products.topic-added` lleva el id del tema y el de su padre (`parentTopicId`, `null` en una raíz) |
| `GET /v1/products/:productId/topics` | `ListTopics` | 200, página de `Topic` | Cualquier agente con un rol en el producto (ADR-0038; 403 a los demás aunque el producto no exista). Los temas, los archivados también y marcados como tales (no hay un filtro: los documentos no lo piden), el más nuevo primero. Cada uno dice su padre (`parentTopicId`, `null` en una raíz) y su nivel (`depth`, de 1 a 3; ADR-0042), así que el cliente arma el árbol. Mismo cursor |
| `PUT /v1/topics/:topicId/name` | `RenameTopic` | 204 | `PRODUCT_ADMIN` del producto del tema (el tema se lee primero: de él sale el producto). `{ name }`; los tickets conservan el mismo id; el mismo nombre no escribe nada; 409 `TOPIC_NAME_TAKEN` (un hermano activo tiene el nombre) o `TOPIC_ARCHIVED`; 404 `TOPIC_NOT_FOUND` |
| `POST /v1/topics/:topicId/archive` | `ArchiveTopic` | 204 | `PRODUCT_ADMIN` del producto del tema. Los temas no se borran (los tickets siguen apuntándoles) y archivar es idempotente; 409 `TOPIC_HAS_ACTIVE_CHILDREN` si tiene hijos activos (se archivan o se mueven antes, ADR-0042); 404 `TOPIC_NOT_FOUND` |
| `POST /v1/topics/:topicId/restore` | `RestoreTopic` | 204 | `PRODUCT_ADMIN` del producto del tema (ADR-0042). Vuelve a activar un tema archivado; es idempotente. 409 `TOPIC_PARENT_ARCHIVED` si su padre está archivado (se restaura antes el padre) y `TOPIC_NAME_TAKEN` si un hermano activo tomó el nombre; 404 `TOPIC_NOT_FOUND`. Evento `products.topic-restored` con ids |
| `PUT /v1/topics/:topicId/parent` | `MoveTopic` | 204 | `PRODUCT_ADMIN` del producto del tema (ADR-0042). `{ parentTopicId }`, cuerpo estricto (`null`: pasa a ser raíz): el tema se mueve con su subárbol y los ids no cambian, así que los tickets conservan su tema. El mismo padre no escribe nada. 422 `TOPIC_MOVE_CYCLE` (bajo sí mismo o un descendiente), `TOPIC_DEPTH_EXCEEDED` (alguna hoja del subárbol, archivadas incluidas, quedaría en un cuarto nivel) o `TOPIC_PARENT_NOT_AVAILABLE`; 409 `TOPIC_NAME_TAKEN` (entre los nuevos hermanos) o `TOPIC_ARCHIVED`. Evento `products.topic-moved` con el id del tema y los de ambos padres (`fromParentTopicId`, `toParentTopicId`) |

Los ids de las rutas se aceptan en cualquier capitalización; lo que no es un id de un estado es un 404 y no se repite en el error.

#### Empresas (ADR-0032)

El registro de empresas es compartido por todos los productos, así que lo **lleva** (crea empresas y agrega dominios) **solo el administrador de la organización** (`TENANT_ADMIN`, la marca, leída de Tasuke): ningún rol de producto lo representa. Lo **lee** además cualquier agente con un rol en algún producto: un `PRODUCT_ADMIN` elige la empresa al vincular un contacto (ADR-0036) y todo agente lee la empresa que nombra un ticket (ADR-0038). Para cualquier otro agente, un 403 `COMPANY_ADMINISTRATION_NOT_ALLOWED` no dice si la empresa existe. Nombres y dominios no son datos personales ni contenido de tickets.

| Ruta | Caso de uso | Respuesta | Reglas clave |
|---|---|---|---|
| `POST /v1/companies` | `CreateCompany` | 201 `{ id }` | `{ name }`, cuerpo estricto (hasta 200 caracteres, en NFC); 409 `COMPANY_NAME_TAKEN` si otra empresa tiene el nombre (sin distinguir mayúsculas, blancos ni la forma de los acentos). Nace sin dominios. El nombre es texto libre y no se audita |
| `GET /v1/companies` | `ListCompanies` | 200, página de `Company` | `PLATFORM_ADMIN` o cualquier agente con un rol en algún producto (ADR-0036, ADR-0038). El registro, la más nueva primero, con los dominios de cada una. Mismo cursor |
| `GET /v1/companies/:companyId` | `GetCompany` | 200 `Company` | `PLATFORM_ADMIN` o cualquier agente con un rol en algún producto (ADR-0036, ADR-0038). 404 `COMPANY_NOT_FOUND` (también para un valor que no es un id, sin repetirlo) |
| `POST /v1/companies/:companyId/domains` | `AddCompanyDomain` | 204 | `{ domain }` tal como lo escribe el administrador (`@acme.example.com` y las mayúsculas valen): se guarda normalizado y el que ya tiene no escribe nada. 409 `COMPANY_DOMAIN_TAKEN` si es de otra empresa; 422 `FREE_EMAIL_DOMAIN_NOT_ALLOWED` para un proveedor gratuito de correo e `INVALID_COMPANY_DATA` (el campo, nunca el valor) para lo que no es un nombre DNS simple |
| `PUT /v1/companies/:companyId/name` | `RenameCompany` | 204 | `PLATFORM_ADMIN`. `{ name }`, cuerpo estricto, con las mismas reglas del nombre al crear; el nombre que ya tiene (recortado y en NFC) no escribe nada y cambiar solo las mayúsculas sí cuenta. 409 `COMPANY_NAME_TAKEN` si otra empresa tiene el nombre; 404 `COMPANY_NOT_FOUND`. Los contactos vinculados siguen vinculados (el vínculo es el id). Evento `contacts.company-renamed` con el id de la empresa: ni el nombre anterior ni el nuevo se auditan |
| `DELETE /v1/companies/:companyId/domains/:domain` | `RemoveCompanyDomain` | 204 | `PLATFORM_ADMIN`. El dominio tal como se escribe (se normaliza, igual que al agregarlo); el que la empresa no tiene **no es un error** (204 y no escribe nada, como agregar uno que ya tiene): borrar es idempotente y dos administradores a la vez no se pisan (el que pierde la carrera relee la empresa una vez y encuentra el trabajo hecho; solo un segundo conflicto seguido se informa, 409 `CONCURRENT_MODIFICATION`). 404 `COMPANY_NOT_FOUND`; 422 `INVALID_COMPANY_DATA` (el campo, nunca el valor) para lo que no es un nombre DNS simple. Los contactos ya vinculados **siguen vinculados** (el dominio nunca reemplaza a una empresa vinculada, ADR-0032); solo deja de encontrar a la empresa para direcciones nuevas de ese dominio, y queda libre para otra empresa. Evento `contacts.company-domain-removed` con el id de la empresa y el dominio (no es un dato personal) |

#### Contactos (ADR-0032)

| Ruta | Caso de uso | Respuesta | Reglas clave |
|---|---|---|---|
| `PUT /v1/products/:productId/contacts/:contactId/company` | `LinkContactToCompany` | 204 | `PRODUCT_ADMIN` de un producto que **conoce** al contacto (un token del producto lo identificó, o tiene al menos un ticket en él, sea cual sea el canal por el que llegó: Actualización de ADR-0032); el administrador de plataforma sin membresía, no (403 `CONTACT_ADMINISTRATION_NOT_ALLOWED`, que responde antes de leer nada). `{ companyId }` con el id de una empresa, o `null` para desvincular; la misma empresa no escribe nada. 404 `CONTACT_NOT_FOUND` para un contacto que no existe, que el producto no conoce (el de otro producto, o uno sin token del producto y sin tickets en él) o un valor que no es un id, sin repetirlo; 404 `COMPANY_NOT_FOUND`. El cambio se audita con los ids de las dos empresas, nunca con el correo ni el nombre |

No hay rutas para **leer ni listar contactos**: su correo y su nombre son datos personales y ningún documento dice que un administrador pueda verlos (ADR-0032 deja la lectura fuera). Quien vincula necesita el id del contacto y el de la empresa; el registro de empresas lo lee el administrador de plataforma y cualquier `PRODUCT_ADMIN` (arriba).

Todavía sin rutas HTTP: lo que el panel y el widget necesiten además (8c y 8d).

## Consultas

Bandeja personal (App Home de Slack y panel), cola por equipo, cola de "pendiente de
comunicar", búsqueda e historial, timeline de auditoría, estadísticas.

**Quién llama** (`GetMe`, `GET /v1/me`, slice 8a): ruta nueva, así que su respuesta distingue por `kind` sin envolver nada que
ya existía (ADR-0016). Un agente (token de Tasuke) recibe `AGENT` con su nombre, si está activo, la marca de plataforma, su rol
en cada producto y los ids de sus equipos; todo lo que Tasuke tiene para **esa** petición (regla de oro 9), nunca leído del
token, por lo que un rol otorgado o un equipo nuevo se ven en la siguiente llamada con el mismo token. Un cliente (token de su
producto y `product-key`) recibe `CONTACT` con su nombre y el producto de su token, y nada más: sin correo ni empresa. El
encabezado presente decide el guard: `product-key` es del cliente; un token de agente con `product-key`, o uno de cliente sin
él, es 401, y una API key (que va en `X-API-Key`) también (no es una persona). Si el JWKS del producto no responde, 503 como en
toda ruta del cliente.

El cuerpo de `POST /v1/tickets` acepta además un `subject` opcional (ADR-0039; mismas reglas que arriba, 422 si no las cumple). El ticket guarda también un `excerpt` de los primeros ~140 caracteres de su primer mensaje (espacios colapsados, sin partir un grafema), también para el ticket que nace de dividir un mensaje o de un seguimiento. Ambos son datos personales bajo `pii` y llegan solo al agente: `subject` (o `null`) y `excerpt` en cada elemento del listado y en la vista del agente; la vista del cliente no cambia.

`ListTickets` (`GET /v1/tickets`, slice 7b) es la base de las bandejas: filtros por producto,
equipo dueño, categoría de estado y asignado (nunca por nombre de estado: regla de oro 5), más el **número exacto** (`number=IBU-1042`, en
mayúsculas; a lo sumo un ticket, si el agente lo ve), la **prioridad** (`priority`) y el **tema** (`topicId`; con `topicScope=subtree` entran también los tickets de todos sus subtemas, archivados incluidos, según el árbol vigente, ADR-0042; sin él, o con `topicScope=topic`, solo los de ese tema, y `topicScope` sin `topicId` es 422 `INVALID_TICKET_QUERY`). El **historial** de un cliente y de una empresa son este mismo listado con un filtro más: `contactId` (el id que el agente ya tiene en `contact.contactId` de un ticket; no hay forma de buscar un cliente por nombre ni correo) y `companyId` (los tickets cuya instantánea del contacto tiene esa empresa, ADR-0041), en todos los productos que el alcance del agente alcanza; solo quitan tickets, nunca amplían lo que el agente ve, y un valor que no es un id es 422. La empresa tiene un índice propio (`contact.companyId`, `createdAt`, `_id`); el cliente usa el de «mis tickets». El orden es `sort`:
`newest` (por defecto, el más nuevo primero), `oldest`, `priority` (`URGENT`, `HIGH`, `NORMAL`, `LOW`, y dentro de cada una el más nuevo primero) o `triage` (el orden de la
bandeja del panel: por prioridad y, dentro de cada una, **el ticket que lleva más tiempo esperando primero**, es decir, la última actividad más antigua, el mismo «tiempo desde la última
actividad» que muestra cada fila; el id desempata). Un mensaje manda al ticket detrás de los que siguen esperando, así que su posición bajo `triage` puede cambiar entre dos páginas
(la clave de última actividad cambia, a diferencia de la de creación). Tiene índices propios por alcance (producto, equipo dueño y asignado) y la prioridad por SLA, en la Fase 4,
lo reemplazará. **Las páginas de `priority` y de `triage` no son una foto:** sus claves cambian (un cambio de prioridad; un mensaje mueve la última actividad), así que un ticket que cambia mientras se pagina puede volver a aparecer en una página posterior o saltarse; el cliente muestra cada ticket una vez, por su id. `newest` y `oldest` siguen la creación, que nunca cambia. La paginación es por cursor opaco (25 por página, de 1 a 100) y **cada orden tiene su propio
cursor**: uno de otro orden es 422 `INVALID_TICKET_QUERY` (`cursor`). Cada orden usa un índice (el de prioridad lleva un `priorityRank`
derivado de la prioridad, porque un almacén no ordena las palabras así). Con `discarded=true` se listan los tickets **descartados** (ADR-0024) en vez de los que están en
un flujo, con la misma visibilidad, los mismos filtros y órdenes, el estado que tenían (el filtro por categoría lee la que tenían) y `discard: { reason, discardedAt }` en cada
elemento (`null` en los demás). El alcance de visibilidad se aplica en la propia
consulta, con la misma regla que `GetTicket` (un test de paridad lo fija); sin `discarded=true` los tickets
descartados no aparecen. Quien no puede listar recibe 403 y quien no ve un ticket nunca lo
distingue de uno inexistente. La búsqueda de texto y el historial siguen pendientes.

**Cola de triage** (ADR-0018, ADR-0051): rutas propias bajo `/v1/triage`, para que la lista y la vista de un ticket de producto no
cambien (un ticket en triage no tiene producto, equipo dueño ni estado). Solo agentes; quién trabaja la cola lo decide el caso de uso:
cualquier agente activo de la organización que pertenece al menos a un equipo, de cualquier producto. Un agente sin equipo no la ve
(ADR-0017); el administrador de la organización la trabaja solo como agente.
- `GET /v1/triage` (`GetTriageSummary`): para cualquier agente, `{ member, pending }`; `pending` (cuántos tickets esperan) solo para
  quien trabaja la cola, `null` para los demás.
- `GET /v1/triage/tickets` (`ListTriageTickets`): los tickets en `PENDING_TRIAGE`, primero `URGENT` y luego la espera más larga
  (el orden `triage`), con el cursor de la lista (25 por página, de 1 a 100) y sin filtros. Cada fila sin la dirección del
  cliente. 403 `TRIAGE_NOT_ALLOWED` para un agente sin equipo. Un índice parcial propio sirve la cola.
- `GET /v1/triage/tickets/:id` (`GetTriageTicket`): el ticket con sus mensajes y su `version` (la que se manda al clasificar);
  404 para un agente sin equipo y para un ticket que ya tiene producto.
- `GET /v1/triage/products` (`ListTriageProducts`): los productos de la organización que reciben tickets, por nombre.
- Quienes trabajan la cola agregan notas internas con `POST /v1/tickets/:id/notes` y descartan con `POST /v1/tickets/:id/discard`; responder
  al cliente es 404 hasta clasificar (regla de oro 1).

**Mis tickets** (`ListMyTickets`, `GET /v1/me/tickets` con el token del cliente y su `product-key`, ADR-0035 §6): ruta propia del
cliente, para no romper el contrato de `/v1/tickets` (ADR-0016), que sigue siendo solo de agentes. Solo
los tickets del contacto en el producto de su token, con la misma paginación y la vista de cliente de ADR-0034 §6 sin mensajes
(`id`, `number`, cuándo se abrió y su `origin`, más su asunto en palabras del cliente y la categoría del estado, ADR-0043). No tiene
filtros, que son de los agentes: un cliente que manda uno recibe 422. Un token de agente, una API key o la falta de credenciales reciben 401.

**Temas del cliente** (`ListCustomerTopics`, `GET /v1/me/topics` con el token del cliente y su `product-key`, ADR-0042): los temas
activos del producto de su token, como un solo árbol (sin páginas: un árbol es chico), ordenado por nivel y por nombre dentro de cada
nivel, para que el widget los ofrezca en cascada al abrir una consulta. Cada tema dice solo `id`, `name`, `parentTopicId` y `depth`:
ni el producto ni los archivados. Un token de agente, una API key o la falta de credenciales reciben 401. Responde CORS como las demás
rutas del cliente (ADR-0044).

### Avisos personales (SP-17)

- **Ver mis avisos** (`ListMyNotifications`, `GET /v1/me/notifications`): solo agentes. Los avisos propios, del más nuevo al más
  viejo, por páginas con cursor, más la cantidad de no leídos. Se ocultan los de tickets que el agente ya no puede ver.
- **Contar no leídos** (`CountMyUnreadNotifications`, `GET /v1/me/notifications/unread-count`): lo que consulta la campana.
- **Marcar un aviso leído** (`MarkNotificationRead`, `POST /v1/me/notifications/:id/read`, 204, idempotente). Un aviso de otro
  agente, de un ticket que ya no ve o inexistente es 404 `NOTIFICATION_NOT_FOUND`.
- **Marcar todos leídos** (`MarkAllNotificationsRead`, `POST /v1/me/notifications/read-all`, 204, idempotente).
- **Registrar avisos** (`NotifyAgents`, el sistema): lo llama el manejador de eventos; `NotificationPolicy` decide los destinatarios.

## Estadísticas

Tiempo de primera respuesta y de resolución, cumplimiento del SLA del cliente y de las
metas internas por nivel, backlog por tema y por categoría de estado, volumen por canal y agente, porcentaje de
tickets resueltos sin derivar, tasa de redirección y devolución por equipo, tiempo entre
resolución de la derivación y comunicación al cliente. Todo filtrable por producto.

## Casillas de correo (ADR-0048)

Las administra el administrador de la organización (todas, y la casilla por defecto) y el `PRODUCT_ADMIN` de la casilla
de su producto. El refresh token nunca sale de la API.

| Ruta | Caso de uso | Respuesta | Reglas |
|---|---|---|---|
| `GET /v1/mailboxes` | `ListMailboxes` | 200 `{ items }` | Las casillas que el agente administra, con estado de conexión y última lectura (`lastSyncAt`); quien no administra ninguna, 403 `MAILBOX_ADMINISTRATION_NOT_ALLOWED` |
| `POST /v1/mailboxes` | `RegisterMailbox` | 201 `{ id }` | `{ address, aliases?, productId \| null, plusAddressing?, mode? }` (`mode`: `ACTIVE` por defecto o `READ_ONLY`); dirección y alias únicos en la instalación (409 `MAILBOX_ADDRESS_TAKEN`), una por producto y una por defecto (409 `MAILBOX_ALREADY_EXISTS`), sin subdirección (422 `INVALID_MAILBOX_DATA`) |
| `PUT /v1/mailboxes/:id` | `UpdateMailbox` | 204 | Reemplaza alias y opción de subdirección, y el modo si viene; la dirección no cambia |
| `POST /v1/mailboxes/:id/connection` | `StartMailboxConnection` | 200 `{ authorizationUrl, expiresAt }` | Intento de un solo uso (estado y PKCE, 10 minutos); 409 `MAILBOX_CONNECTION_NOT_CONFIGURED` sin cliente OAuth o sin clave maestra |
| `POST /v1/mailbox-connections` | `CompleteMailboxConnection` | 200 `{ mailboxId }` | `{ state, code }` que Google devolvió al panel; la cuenta debe ser la casilla (`getProfile`), si no 422 `MAILBOX_CONNECTION_FAILED` y se revoca lo concedido; Google caído, 503 `MAILBOX_PROVIDER_UNAVAILABLE` |
| `DELETE /v1/mailboxes/:id/connection` | `DisconnectMailbox` | 204 | Revoca el acceso en Google; el ingreso se detiene y las respuestas esperan |

`ReceiveEmail` (sin ruta) traduce cada correo leído en un ticket, un mensaje del cliente o una nota interna (ver
[05](05-flujos.md#correo-entrante-adr-0048)).
