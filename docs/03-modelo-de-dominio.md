# 03 — Modelo de dominio

## Agregados y entidades

| Concepto | Contexto | Descripción |
|---|---|---|
| Agente | identity | Persona que atiende tickets: identidades vinculadas, membresías por producto (`{ productId, role }`) y marca de administrador de plataforma (ADR-0017) |
| Producto | products | Configuración por producto: equipos, flujo, temas, SLA, horario laboral, fuentes de ingreso, reglas de notificación, ventana de envío diferido |
| Equipo | products | Pertenece a un producto y tiene un **nivel** (`level`, ADR-0019). Nivel 1: **mesa de ayuda**; nivel 2 o superior: equipos especialistas |
| Flujo (workflow) | products | Grafo versionado de estados y transiciones, por producto (a futuro, por tipo de ticket) |
| Ticket | ticketing | Caso frente al cliente. Dueño: la mesa de ayuda |
| Mensaje | ticketing | Público o interno. Las respuestas públicas tienen estado de entrega |
| Derivación | escalations | Solicitud interna de la mesa de ayuda a un equipo especialista, vinculada a uno o más tickets |
| Relación entre tickets | ticketing | `TicketRelation`: dos tickets del mismo producto relacionados sin derivación (ADR-0076 §1) |
| Respuesta común | ticketing | `CommonReply`: un texto enviado como una respuesta por ticket a un grupo de tickets, con un solo «Deshacer» (ADR-0076) |
| Dependencia (solicitud interna) | ticketing | `TicketDependency`: un ticket de origen espera a un ticket de otro producto que abrió una solicitud interna, con bloqueo débil al resolver ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md)) |
| Contacto / Empresa | contacts | Solicitante y su empresa |
| Catálogo de campos | products | `CustomFieldCatalog`: los campos personalizados de un producto, un documento por producto con control de versión; las reglas por tema viven en el `TopicTree` ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md)) |
| Catálogo de campos de la organización | products | `OrganizationCustomFieldCatalog`: los campos comunes a los productos de una organización, un documento por organización con control de versión; cada producto los adopta en su `CustomFieldCatalog` ([ADR-0120](adr/0120-catalogo-de-campos-de-la-organizacion.md)) |
| Marca | products, installation | `Brand`: el logotipo, los colores y el radio de un producto o de la organización, que heredan el widget y las páginas públicas; cada superficie puede reemplazar los suyos ([ADR-0163](adr/0163-marca-y-paginas-publicas.md)). El color de destacado (`highlight`) es opcional, solo lo usa el portal de la academia y ninguna superficie lo reemplaza ([ADR-0182](adr/0182-color-de-destacado-e-imagen-de-los-cursos.md) §1). La categoría de Tasu (`tasuCategory`: `general` o `construction`) dice cómo va vestida la mascota en el widget y en la academia, y la de la organización, también en el panel; ninguna superficie la reemplaza ([ADR-0185](adr/0185-tasu-por-categoria-de-empresa.md)) |
| Páginas públicas | products, installation | La encuesta de satisfacción y el formulario de los campos que faltan, que el cliente abre desde un correo: su encabezado, fondo, tema, calificación y textos en español y en inglés (`PublicPageOptions`) son de un producto o de la organización y se heredan opción por opción (ADR-0163 §5) |
| Grupo de productos | products | `ProductGroup`: varios productos de la organización detrás de un solo widget, con su propia identidad de cliente, su apariencia y sus alias ordenados ([ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md)) |
| Respuesta rápida | canned-responses | Texto con campos permitidos y adjuntos opcionales que el agente inserta en un compositor, sin enviar nada. Siempre de un producto, con alcance de producto, de equipo o personal; filtrable por tema ([ADR-0080](adr/0080-respuestas-rapidas-por-producto.md)) |
| Regla de automatización | automations | Evento o tiempo → condición → acción. Como mucho una acción de estado: por categoría (`SET_STATUS_CATEGORY`) o a un estado específico por su id (`SET_STATUS`, [ADR-0144](adr/0144-estado-especifico-en-las-automatizaciones.md)) |
| Tarea programada | scheduling | Trabajo con fecha de ejecución (`runAt`) |
| Aviso personal | notifications | Aviso de un agente en el panel (SP-17): tipo, ticket (id y número), producto, leído o no. Sin texto ni datos del cliente |
| Suscripción | notifications | `CustomerSubscription`: un agente sigue un contacto o una empresa para enterarse de sus tickets nuevos o vinculados, hasta 200 por agente ([ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md)) |

## Aviso personal (SP-17)

Un **aviso personal** (`AgentNotification`, colección `agent_notifications`) le cuenta a un agente algo que lo toca. Tipos:

| Tipo | Quién lo recibe | Cuándo |
|---|---|---|
| `TICKET_ASSIGNED` | el agente asignado, salvo que se haya asignado él mismo | `ticketing.ticket-assigned` |
| `CUSTOMER_MESSAGE` | el agente asignado al ticket, si hay uno | `ticketing.customer-message-added` (solo mensajes públicos) |
| `ESCALATION_OPENED` | cada miembro activo del equipo destino, salvo quien derivó o redirigió | `escalations.escalation-opened` y `escalations.escalation-redirected` |
| `ESCALATION_INFORMATION_REQUESTED` | el agente asignado al ticket, si hay uno, salvo que sea quien preguntó | `escalations.information-requested` (ADR-0056 §2) |
| `ESCALATION_RESOLVED` | el agente asignado al ticket, si hay uno, salvo que sea quien la resolvió | `escalations.escalation-resolved` (ADR-0056 §2) |
| `ESCALATION_RETURNED` | el agente asignado al ticket, si hay uno, salvo que sea quien la devolvió | `escalations.escalation-returned` (ADR-0056 §2) |
| `SLA_AT_RISK` | el agente asignado al ticket o, si no tiene, los miembros con rol `SUPERVISOR` o superior de su mesa de ayuda (`ownerTeamId`) | `ticketing.sla-at-risk` (ADR-0058 §5): a un reloj del cliente le queda el 25 % de la meta o menos |
| `SLA_BREACHED` | los mismos que `SLA_AT_RISK` | `ticketing.sla-breached` (ADR-0058 §5): un reloj del cliente alcanzó su meta |
| `REPLY_BOUNCED` | el autor de la respuesta y el agente asignado al ticket, sin duplicados; si el ticket no tiene asignado, el autor y los miembros con rol `SUPERVISOR` o superior de su mesa de ayuda (`ownerTeamId`) | `ticketing.reply-bounced` ([ADR-0061](adr/0061-rebotes-del-correo-saliente.md) §7): rebotó una respuesta por correo. Una demora no avisa |
| `INTERNAL_REQUEST_REPLIED` | el interlocutor de la solicitud: el asignado actual del ticket de origen o, si no tiene, quien la abrió | `ticketing.reply-delivered` de una respuesta del otro producto en el ticket dependiente ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md) §5). Apunta al ticket de origen |
| `INTERNAL_REQUEST_RESOLVED` | los mismos que `INTERNAL_REQUEST_REPLIED` | `ticketing.ticket-dependency-resolved` (ADR-0110 §3). Apunta al ticket de origen |
| `CUSTOMER_FIELDS_CHANGED` | el agente asignado al ticket, si hay uno | `TicketCustomFieldsChanged` con el contacto como actor ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md) §10): el cliente editó campos de su ticket. Sin los valores ni los nombres de los campos |
| `SUBSCRIPTION_TICKET` | cada agente que sigue el contacto del ticket o su empresa, si ve el ticket, salvo quien lo causó; uno por agente aunque siga a los dos | `ticketing.ticket-opened` (contacto y empresa del ticket) y `ticketing.ticket-company-changed` hacia una empresa seguida ([ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md) §2). La visibilidad se comprueba al crear el aviso. Un ticket en triaje o importado no avisa |
| `MAINTENANCE_DUE` | quien publicó la mantención o, si ya no puede publicar, todos los que pueden | la tarea `bulletins.maintenance-reminder` ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §2): llegó su inicio y sigue «Programada», o su fin y sigue abierta. No es de un ticket: llega como aviso de cuenta |
| `INCIDENT_DRAFTED` | todos los que pueden publicar | la tarea `bulletins.announce-draft` ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6): una alerta del monitoreo dejó un borrador por revisar. Llega como aviso de cuenta |
| `PERSONAL_DATA_REQUEST_DUE` | cada responsable de privacidad | la tarea `privacy.request-reminder` ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §1): a una solicitud abierta le quedan 7 o 2 días, o vence hoy. Lleva su número y el día, nunca de quién es. Llega como aviso de cuenta |
| `PERSONAL_DATA_ERASURE` | cada responsable de privacidad | la tarea `privacy.erase-person` (ADR-0191 §4): un borrado no comenzó porque un ticket sigue abierto, se detuvo o terminó. Llega como aviso de cuenta |

La regla «quién se entera de qué» es una sola, `NotificationPolicy` (aplicación), para el panel y para un futuro notificador de Slack.
Un aviso guarda ids, el número del ticket, el producto, el tipo, el reloj de un aviso de SLA (`slaClock`: `FIRST_RESPONSE` o
`RESOLUTION`) y cuándo se creó y se leyó: nunca texto de un mensaje, el asunto ni
datos del cliente (reglas de oro 2 y 7). El de una mantención guarda además su título, el que leen los clientes, y el de un
borrador, los nombres de los componentes que fallan y de sus grupos, nunca el de un servicio. Un aviso por
destinatario y evento de origen. Se conserva 90 días (índice TTL). Si el agente pierde acceso al ticket, el aviso se oculta (no se borra): el acceso se consulta al leer, con la misma regla que la bandeja.

**Avisos de SLA (ADR-0058 §5).** Cada reloj del cliente que corre tiene dos tareas agendadas (`ticketing.sla-notice`, clave
`ticketing.sla-notice:<ticket>:<reloj>:<tipo>`): en riesgo (`atRiskFrom`, queda un cuarto de la meta) y vencido (`dueAt`). Se
reagendan en la misma transacción de todo cambio que mueve los relojes (estado, prioridad, descarte, respuesta entregada, recálculo por
cambio de calendario) y se cancelan si el reloj se pausa, se cumple o se detiene. Al vencer la tarea, el ticket vuelve a decidir con su
reloj de ese momento: una tarea vieja no hace nada. **Cada aviso sale una vez por tramo de vencimiento** del reloj (`sla.noticesSent`,
decisión de producto del 2026-10-15): una pausa y reanudación no lo repiten; un tramo nuevo sí: un reloj cumplido que vuelve a correr (una
reapertura) o uno que salió de la condición (un cambio de prioridad que lo dejó a tiempo, o que ya no está vencido) y vuelve a entrar. Un aviso de riesgo de un reloj
que ya venció no sale (lo cubre el de vencido). Un producto con el SLA apagado no avisa. Destinatarios con roles y membresías de Tasuke
Desk (regla de oro 9). Cada aviso queda en la campana y, si el agente lo pidió y su organización lo activó, llega también por mensaje
directo de Slack ([ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md) §3); el correo como canal todavía no existe.

## Ticket

Campos principales: `id`, `number`, `productId` (vacío = ticket en triage), `ownerTeamId`
(vacío = ticket en triage), `assigneeId`, `statusId`, `statusCategory` (copia de la categoría de `statusId`: la categoría de un
estado es fija, así que la del ticket cambia solo cuando el ticket pasa a otro estado, y la transición actualiza ambos a la vez), `workflowVersion`, `priority`, `topicId` (opcional), `source`,
`contactSnapshot` (nombre, correo, empresa al momento de crear), `slackThreadTs` (lo guarda el adaptador de Slack en `slack_threads`, uno por ticket y canal, no el ticket: el núcleo no sabe de Slack, ADR-0037),
`statusChangedAt` (instante del último cambio de estado; un ticket guardado sin él lo toma de `createdAt`), `solvedAt` (ADR-0107: instante en que entró por última vez en un estado de categoría `SOLVED`; un cambio dentro de `SOLVED` lo conserva y salir de `SOLVED` lo deja en `null`), `firstResponseAt`, `lastMessageAt`, `messageCount`, `origin`, `subject` y `excerpt` (ADR-0039: asunto opcional y extracto del primer mensaje del cliente; datos personales bajo `pii`, que el anonimizador vacía), `groupId`, `aliasId` y `aliasLabel` (ADR-0116 §8: el grupo de productos y el alias por los que entró, ver «Grupo de productos»), `customFields` (ADR-0118 §3: los valores de sus campos personalizados, ver «Campos personalizados»), `version`. Un ticket descartado guarda además, en `discard`, el motivo, el
instante y el lugar que tenía (`statusId`, `statusCategory`, `workflowVersion`), que es lo que necesita restaurarlo. `origin` (ADR-0035)
es `null` salvo en un ticket que nació de otro: `{ kind: FOLLOW_UP, ticketId }` (el seguimiento de un `CLOSED`) o
`{ kind: SPLIT, ticketId, messageId }` (un mensaje dividido de un hilo), `{ kind: MOVE, ticketId }` (el ticket de origen de
uno movido a otro producto, ADR-0095) o `{ kind: INACTIVE_PRODUCT_REPLY, ticketId }` (un ticket de triage abierto por un
correo que respondía a un ticket de un producto inactivo, ADR-0115 §4; nace solo en triage); solo ids.

### Equipo dueño (ADR-0025)

- `ownerTeamId`: equipo de nivel 1 (mesa de ayuda) dueño de la relación con el cliente. Se fija
  en `OpenTicket` (equipo de nivel 1 del producto) o en `TriageTicket`, y no cambia durante la
  vida del ticket. Reemplaza al antiguo `teamId`; los especialistas no son un equipo del ticket,
  trabajan en derivaciones.
- `assigneeId`: agente asignado, o ninguno; cualquier agente activo con un rol en el producto del ticket (ADR-0063). Al
  desactivar al agente, el sistema desasigna sus tickets que no estén `CLOSED` ni descartados (ADR-0065); quitarle un rol no lo hace.
- Las políticas (responder al cliente, descartar, cambiar el asunto) usan la pertenencia al `ownerTeamId`
  del ticket, nunca la búsqueda de "la mesa de ayuda del producto".

### Prioridad y tema (ADR-0020)

- `priority`: enumeración fija `LOW`, `NORMAL` (por defecto), `HIGH`, `URGENT`; no es configurable
  por producto, porque las metas de SLA se definen por prioridad (ADR-0019).
  La cambia la mesa de ayuda (los miembros del equipo dueño) con `PUT /v1/tickets/:id/priority`; el conjunto es fijo, el valor de cada ticket no. El cliente no la ve.
- `topicId`: **tema** (`Topic`) del ticket, opcional al crear. Los temas de un producto forman un
  árbol de hasta tres niveles (dos recomendados: servicio y problema, ej. "Aplicación Mobile →
  Problema de Login"; ADR-0042); el nombre es único entre hermanos y cualquier nodo es seleccionable.
  Lo administra `PRODUCT_ADMIN` y un tema en uso se archiva, no se borra. Los miembros del equipo
  dueño lo cambian con `ChangeTicketTopic` (a otro tema activo: un cambio nunca deja el ticket sin tema). No es la categoría de estado (`StatusCategory`).
- `bulletinId`: el comunicado de Tasuke Shirase al que está vinculado, o `null` ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §5; ver
  [Comunicados](#comunicados-de-tasuke-shirase-adr-0173-2)).

### Ingreso, mensajes y acceso (ADR-0034)

Decisiones de la slice 7a donde este documento no decía o era ambiguo:

- Ingreso idempotente por `{ productId, source, externalId }`: un reintento responde el mismo ticket; un
  cliente nunca recibe el ticket de otro. El producto y la fuente salen del actor, no del cuerpo.
- La petición que abre el ticket es su primer mensaje `PUBLIC`, escrito por el contacto. `Ticket` no tiene
  asunto (ADR-0039 lo cambia: ahora tiene un `subject` opcional y un `excerpt`). La instantánea del contacto guarda `companyId` y, bajo `pii`, nombre y correo; no sale por la API. La empresa de la instantánea sigue un vínculo hecho desde el ticket por un `PRODUCT_ADMIN` mientras el ticket está abierto (ADR-0041); el nombre y el correo no cambian.
- El cliente ve su ticket y solo los mensajes `PUBLIC`; el agente ve todo, sin el correo del contacto.
- Ve el ticket: el contacto que lo abrió y todo agente con un rol en su producto (ADR-0063). Lo trabaja (notas, transiciones,
  dividir, adjuntos) el agente del `ownerTeamId` o `SUPERVISOR` o más del producto; el agente del producto que solo lo lee cambia
  únicamente el tema, la prioridad y el asignado, y las demás escrituras le responden 404, como al especialista (ADR-0055 §6). El
  asignado actual con un rol en el producto trabaja el ticket como el equipo dueño (notas, adjuntos, transiciones, dividir), pero no
  responde al cliente ni cambia el asunto, descarta o vincula empresa; lo pierde al dejar de ser el asignado (ADR-0063 §7). Quien
  no lo ve recibe 404; quien lo ve pero no puede la acción, 403.
- Un ticket `CLOSED` no cambia. Según ADR-0035, un mensaje del cliente reabre un `SOLVED` y, en un `CLOSED`, abre un ticket de
  seguimiento (ver «Mensajes de un cliente en `SOLVED`, `CLOSED` y `DISCARDED`», en «Transiciones, descarte y listados»).

### Transiciones, descarte y listados (slice 7b)

Decisiones donde este documento y los ADR no decían o eran ambiguos. No hay un ADR nuevo: ninguna cambia uno vigente.

**Cambiar estado (`TransitionTicket`).** El flujo que decide es la **versión** que el ticket tiene (ADR-0027): publicar una
versión nueva no lo toca. En este orden, para que nadie aprenda lo que no debe: quien no ve el ticket recibe 404 (el cliente
dueño no transiciona: la ruta solo acepta agentes y su token recibe 401, y el caso de uso lo rechaza con 403); un ticket `CLOSED`, `DISCARDED` o en triage no se mueve (409); la versión
tiene la arista hacia ese estado y el estado destino no fue archivado después (409 `INVALID_TRANSITION`: ADR-0027 deja intactas
las versiones ya publicadas y pide que ticketing trate como no disponible una transición hacia un estado archivado; un ticket que
ya está en un estado archivado sí puede salir por las aristas de su versión); las **condiciones** de la arista valen para el actor
(403); y los **validadores** pasan (409). Las condiciones se cumplen todas y **ningún rol las salta**: un `SUPERVISOR` fuera del
equipo dueño ve el ticket, pero solo lo mueve por una arista que no nombre equipos. El estado se pide por id, nunca por nombre ni
por categoría (regla de oro 5). El validador `NO_OPEN_ESCALATIONS` (regla de oro 6) pregunta a un puerto
(`OpenEscalationsReader`); hasta la Fase 3 el adaptador responde que no hay derivaciones abiertas, y el contexto de derivaciones
lo reemplazará sin tocar el caso de uso. Un validador que ticketing no sabe evaluar es un fallo, nunca uno que pasa. Evento
`TicketStatusChanged` (`from` y `to` son las **categorías**; los estados van por id) y entrada de auditoría.

**Descartar y restaurar (ADR-0024).** Solo un ticket de producto en una categoría `NEW` y que ningún agente respondió en
público (en cualquier estado de entrega: aún no hay respuestas de agente, y la consulta ya existe para cuando las haya), por los
miembros del `ownerTeamId` con al menos `AGENT`. Un `SUPERVISOR` fuera del equipo ve el ticket y no lo descarta (403). Un ticket en
triage lo descarta cualquier agente con equipo (ADR-0051); para un agente sin equipo no existe (404). El ticket descartado no sale en
los listados (se cuenta aparte) y el agente que lo ve lee el motivo y el instante en `discard`; el estado que muestra es el que
tenía. Restaurar: dentro de los 30 días desde el descarte (30 días exactos es dentro); vuelve al estado `NEW` que tenía, con la
versión de flujo en la que estaba, si ese estado sigue admitiendo tickets. Si se archivó, el ADR manda al `NEW` por defecto del
producto y no dice con qué versión del flujo: el estado por defecto pertenece al grafo vigente y quizá no al antiguo (un ticket
puesto ahí con una versión vieja no podría salir), así que corre en la versión **vigente**, como el ticket que sale de triage
(ADR-0018). Si el producto no admite tickets en ese momento, lo dice (409).

**Listados (`ListTickets`, `GET /v1/tickets`).** Solo para agentes; el cliente tiene una ruta propia («mis tickets», más abajo). Lo que un agente puede ver es la regla de
`TicketAccessPolicy.viewerOf` escrita como dato (`TicketVisibilityScope`: los productos donde es `SUPERVISOR` o más, los
productos donde tiene algún rol y sus equipos) y **forma parte de la consulta**: lo que no puede ver no se lee, nada se filtra
después. Un test la compara con `viewerOf` para cada actor y cada ticket. Filtros (solo quitan tickets): producto, equipo dueño,
categoría de estado, asignado (un agente, `me` o `unassigned`). Orden fijo: `(createdAt, id)`, más nuevo primero, que ninguna
escritura cambia, así que un ticket que se asigna o se responde entre dos páginas no mueve las páginas (paginación por claves).
Páginas de 1 a 100 (25 por defecto); el cursor es texto opaco, sin firmar a propósito (quien lo edita solo elige dónde empezar:
lo que ve lo decide la consulta). Cada fila lleva los hechos del ticket y el solicitante sin correo, que el almacén ni siquiera
lee. Índices (todos terminan en el orden de la lista): por producto, por equipo dueño (ADR-0025), por asignado, por producto
y categoría y, para el cliente, por contacto y producto.

**«Mis tickets» (`ListMyTickets`, `GET /v1/me/tickets`, ADR-0035 §6).** Ruta propia del cliente, para no romper el contrato de
`/v1/tickets` (ADR-0016): `GET /v1/tickets` sigue siendo solo de agentes y responde `TicketList` como antes, y esta responde
`CustomerTicketList`. Solo entra un cliente (`product-key` más el token de su producto): un token de agente, una API key o la falta de
credenciales es 401, y el caso de uso rechaza a quien no sea cliente. Sus tickets son solo los suyos, en el producto de su token: el
contacto y el producto salen del actor y **forman parte de la consulta**; `companyScope` no la amplía, un cursor propio tampoco y los
tickets descartados no salen en ningún listado (un test compara la consulta con `viewerOf`). Cada fila es lo que el cliente lee de un
ticket sin sus mensajes: `id`, `number`, cuándo se abrió y de dónde vino (`origin`: tipo y id del ticket, no el mensaje), y nada de
estado (conflicto C14 abierto), asignado, equipo, contadores ni última actividad. La paginación es la del listado de agentes (`limit` y
`cursor`, validados igual). No tiene filtros, que son de los agentes: la consulta es estricta, así que un cliente que
manda uno recibe 422, porque filtrar por categoría de estado revelaría lo que la vista oculta. La respuesta no lleva `viewer`: la ruta
ya dice de quién es la página. El índice es `{ contactId, productId, createdAt, _id }`.

**Mensajes de un cliente en `SOLVED`, `CLOSED` y `DISCARDED`** (ADR-0035, sustituye ADR-0034 §8; `AddCustomerMessage`).
- **`SOLVED`:** el mensaje se agrega y, en la misma transacción, el ticket vuelve a la categoría `OPEN` en el estado con el rol
  `REOPEN` del producto (por rol, nunca por nombre; la semilla lo da a «En progreso»). Es una transición del sistema (actor `SYSTEM`):
  no pasa por las aristas, condiciones ni validadores del flujo. El asignado y el equipo dueño se conservan, la versión del flujo
  también, y se emite `TicketReopened` (ids, estados, categorías y el mensaje que la causó). Si la versión del flujo del ticket no
  referencia el estado `REOPEN` (una versión publicada antes de la regla), el ticket se reabre igual y se deja un aviso en el log
  con ids solamente, una vez confirmada la transacción. Publicar una versión nueva exige que referencie ese estado (como origen o
  destino de una transición: `REOPEN_STATUS_NOT_REFERENCED`, 422).
- **`CLOSED`:** sigue inmutable y el mensaje va al **último ticket de su cadena de seguimientos**. Si ese está abierto, el mensaje se
  agrega ahí (y, si está `SOLVED`, se reabre) para que dos respuestas seguidas no abran dos tickets. Si está `CLOSED` (o el ticket aún
  no tiene seguimiento), se abre un ticket nuevo del mismo producto, contacto y fuente, con número propio, el equipo de nivel 1
  vigente como dueño, el estado `NEW` por defecto en la versión vigente del flujo, ese mensaje como primer mensaje y
  `origin: { kind: FOLLOW_UP, ticketId }` (el último de la cadena). `TicketOpened` lo anuncia con el origen (no hay un
  `CustomerMessageAdded` además). Un producto que no admite tickets lo rechaza como `OpenTicket` (409), antes de gastar un número.
  Cada ticket tiene a lo sumo un seguimiento (índice único parcial): si dos mensajes llegan a la vez, el que pierde lee al ganador
  en una transacción nueva y agrega su mensaje ahí. La respuesta (201) dice el ticket que recibió el mensaje (`ticketId`), para
  que el widget cambie a él.
- **`WAITING_CUSTOMER`** (P18): el mensaje se agrega y, en la misma transacción, el ticket vuelve a `OPEN` en el estado con
  el rol `REOPEN`, como transición del sistema registrada con `TicketStatusChanged` (actor `SYSTEM`). En `NEW`, `OPEN` u
  `ON_HOLD` el ticket no cambia de estado. A la inversa, una respuesta entregada (`ReplyDelivered`) lleva un ticket en `NEW`
  u `OPEN` al primer estado activo de categoría `WAITING_CUSTOMER` del catálogo, si la versión de su flujo lo referencia
  (detalle en [05](05-flujos.md), «Estado automático de la conversación»).
- **`DISCARDED`** (o una cadena que termina en un descartado): 409 `CONVERSATION_CLOSED` en el widget y la API, sin guardar nada y
  sin decir que el ticket fue descartado ni por qué (confirmarlo a quien envía spam es lo que ADR-0024 evita). Por correo (Fase 2)
  el mensaje se guardará sin reabrir y, si el motivo fue `NOT_SUPPORT`, el cliente recibirá un único aviso del sistema: **Fase 2, no
  implementado**.

**Dividir un ticket (`SplitTicket`, `POST /v1/tickets/:id/messages/:messageId/split`, ADR-0035 §5).** Un agente que puede agregar una
nota interna al ticket crea un ticket nuevo a partir de **un mensaje `PUBLIC` del cliente**: mismo producto, contacto y fuente, el
equipo de nivel 1 vigente como dueño, el estado `NEW` por defecto, número propio, una copia del cuerpo como primer mensaje y
`origin: { kind: SPLIT, ticketId, messageId }`. El original no cambia y no registra ningún evento; `TicketOpened` del ticket nuevo
lleva como actor al agente. Quien no ve el ticket recibe 404 y su cliente, 403 (`SPLIT_NOT_ALLOWED`); un ticket descartado responde
409 y uno en triage no es de nadie. El mensaje se nombra por el ticket al que pertenece: otro mensaje es 404 `MESSAGE_NOT_FOUND`; una nota
interna o un mensaje público que no escribió el cliente es 422 `MESSAGE_NOT_SPLITTABLE`. Idempotente por (ticket, mensaje): dividir
dos veces responde el ticket de la primera vez (201 y luego 200) sin escribir nada, también bajo carrera (índice único parcial). Un
producto que no admite tickets lo rechaza (409). ADR-0035 no fija esos códigos ni que el producto deba admitir tickets: son decisiones
de la implementación.

**Estados archivados.** Se hizo lo que ADR-0027 define: las transiciones hacia un estado archivado no están disponibles y un
ticket en un estado archivado conserva su categoría y sale por las aristas de su versión. Los tickets de un estado archivado (o sin
salida en la versión vigente) se pasan a la versión vigente con la pasada de [ADR-0142](adr/0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md)
(sección siguiente); no existe el consumidor de `products.status-archived`.

**Pasar los tickets a la versión vigente (ADR-0142).** `Ticket.adoptWorkflowVersion` cambia el número de versión que el ticket guarda
(solo hacia una mayor: si ya tiene la de destino o una mayor no hace nada) y, cuando su estado no tiene salida en la versión vigente
(ni arista que salga de él ni rol de sincronización) o está archivado, lo mueve al destino que eligió el administrador, sin pasar por
las aristas, condiciones ni validadores del flujo, como la reapertura de ADR-0035. Un destino nunca es `CLOSED` y es `SOLVED` solo si el
origen también lo es (el método lo rechaza con `INVALID_TICKET_DATA`, campo `statusCategory`); que un destino `SOLVED` cumpla
`NO_OPEN_ESCALATIONS` (regla de oro 6) lo comprueba el caso de uso por ticket. Un ticket `CLOSED` es inmutable y uno descartado o en
triage no está en ningún flujo (`TicketNotModifiableError`). Registra `ticketing.ticket-workflow-version-changed` (`ticketId`,
`productId`, `from`, `to`, `migrationId`) y, si cambió de estado, `ticketing.ticket-status-changed` con la versión nueva.

El agregado **`TicketMigration`** (colección `ticket_migrations`, un documento por pasada) guarda la versión de destino, los destinos
elegidos, quién la pidió, su estado (`RUNNING`, `COMPLETED`, `SUPERSEDED`), los totales, la posición del recorrido
(`workflowVersion`, `ticketId`) y hasta 100 tickets que no se pudieron pasar con su motivo (`OPEN_ESCALATIONS`, `STATUS_MAPPING_MISSING`,
`DESTINATION_UNAVAILABLE`, `CONCURRENT_MODIFICATION`). Hay a lo sumo una `RUNNING` por producto (índice único parcial). Emite
`ticketing.ticket-migration-requested` (ids de origen y destino, para la auditoría) y `ticketing.ticket-migration-finished`.

Casos de uso (`ticketing`, `PRODUCT_ADMIN` del producto, regla de oro 9): `PreviewTicketMigration` (cuenta los tickets y lista los estados que
necesitan destino), `StartTicketMigration` (versión vigente, una sola pasada en curso, destinos válidos; guarda la pasada y programa la tarea
`ticketing.migrate-tickets` en la misma transacción), `GetTicketMigration` y `RunTicketMigration` (la tarea: páginas de 100, hasta 20 por
ejecución, una unidad de trabajo por ticket con hasta tres intentos, actor `SYSTEM` con motivo `workflow-migration` y la correlación
`workflow-migration:<id>`; guarda el avance por página, así que una ejecución interrumpida sigue donde quedó). Las reglas de automatización
por evento ignoran los cambios que lleven esa correlación; `RearmTimeRules` los sigue recibiendo.

### Campos personalizados (ADR-0118)

[ADR-0118](adr/0118-campos-personalizados-del-ticket.md) deja que cada producto pida datos propios de su negocio. Fases 1
a 3 construidas; la analítica por campo queda para un ADR futuro de informes personalizados de tickets.

- **Catálogo** (`CustomFieldCatalog`, contexto `products`, un documento por producto con control de versión). Cada campo
  (`CustomFieldDefinition`) tiene `key` (estable, única entre activos y archivados), `label`, `help` opcional, `type`
  (`TEXT`, `NUMBER`, `DATE`, `CHECKBOX`, `SELECT`, `MULTI_SELECT` o `FILE`), `fill`, `source`, `trust`, `defaultRule`,
  `visibleToCustomer`, `sharedWithIntegrations` y una condición opcional. La `key`, el `type`, el `fill`, el `source` y el
  `trust` no cambian. Un campo no se borra: se archiva. Hasta 20 campos activos por producto. Lo administra el
  `PRODUCT_ADMIN`; lo lee cualquier agente con un rol en el producto.
- **Campos de la organización** ([ADR-0120](adr/0120-catalogo-de-campos-de-la-organizacion.md), fase 1). El
  `OrganizationCustomFieldCatalog` (un documento por organización, hasta 30 campos activos) define un dato común una sola
  vez; lo administra el administrador de la organización. Un producto lo **adopta**: su catálogo suma una entrada con
  `scope: ORGANIZATION` y el mismo `fieldId`, que cuenta en sus 20. El nombre, la ayuda y las opciones `STATIC` se leen
  siempre de la organización; el orden, las reglas, la condición, `visibleToCustomer` y `sharedWithIntegrations` son del
  producto. **Dejar de usar** archiva solo la entrada del producto; archivar en la organización la retira de todos.
- **Modo de llenado** (`fill`): `MANUAL` (lo escribe el cliente), `SUGGESTED` (la página del producto puede dejar un valor
  ya elegido, que el cliente ve y puede cambiar) o `CONTEXT` (lo manda el producto, el cliente no lo ve y los agentes lo
  leen sin editarlo). Un `CONTEXT` es `TEXT` (hasta 200), `NUMBER` o `SELECT` estático, sin regla por tema, condición ni
  visibilidad para el cliente, y tiene `trust`: `PAGE` (informado por la página sin firmar, solo diagnóstico: nunca decide
  una automatización) o `TOKEN` (firmado en el token del cliente).
- **Origen de las opciones** (`source`, de un `SELECT` o `MULTI_SELECT` no `CONTEXT`): `STATIC`, opciones escritas por el
  administrador (hasta 100), u `HOST`, opciones que el producto firma para cada cliente en su token. Sin opciones en el token,
  un campo `HOST` no aparece ni se exige al cliente; un servicio con API key o un agente lo envían como `{ value, label }`.
- **Claims del token del cliente** (ADR-0023): `tasuke_fields` (`{ <key>: { options: [{ value, label }] } }`, las opciones de
  los campos `HOST`) y `tasuke_context` (`{ <key>: texto | número }`, los campos `CONTEXT` con `trust: TOKEN`), con claves
  planas también en un grupo. Son datos, no autorización: nunca entran en el `ActorRef` ni se guardan en el contacto
  (regla de oro 9). Un claim inválido o sobre su tope rechaza el token (401).
- **`MULTI_SELECT`**: varias opciones, estáticas u `HOST`, en `MANUAL` o `SUGGESTED`. El valor es una lista de `value`
  distintos y su `label` una lista de instantáneas.
- **`FILE`** ([ADR-0143](adr/0143-campo-de-archivo-en-el-formulario.md), «Archivo» en el panel): el archivo que el
  formulario pide al cliente, por ejemplo la factura o la foto de un daño. Solo `fill: MANUAL`, nunca controla una
  condición y puede ser un campo de la organización. El administrador fija «Cuántos archivos» (`maxFiles`, de 1 a 10; 1
  por defecto) y «Qué tipos acepta» (`accepts`: Imágenes, PDF, Documentos, Hojas de cálculo, Presentaciones, Videos y
  Otros; sin marcar acepta cualquier tipo que la instalación permita). La categoría sale del tipo detectado por el
  contenido y nunca amplía la lista de la instalación. El valor es la lista de ids de los adjuntos, sin `label`; la
  fila del adjunto suma un `customFieldId` opcional (un archivo está en un campo como mucho). Los archivos de todos los
  campos de un ticket tienen un cupo propio (10 archivos y 25 MB por defecto), aparte del de un mensaje. Lo que el
  cliente da a los campos después de abrir, contando lo que reemplazó o quitó, llega como mucho a cuatro veces ese cupo.
  - **Abrir**: el widget pide el archivo con «Hasta N archivos», y un campo obligatorio mantiene «Enviar» sin habilitar
    hasta que el archivo esté subido. Cada archivo es una subida pendiente de ese contacto, que `OpenTicket` vincula al
    primer mensaje y al campo. Un servicio con API key no sube archivos: no se le exige el campo (el ticket queda con
    «Faltan campos obligatorios») y un valor de archivo suyo responde 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED`.
  - **Después de abrir**: el cliente agrega y quita archivos con las reglas de la edición (el campo obligatorio no se
    vacía). El agente elige, con «Elegir de la conversación», un archivo de un mensaje `PUBLIC` que escribió el cliente
    (nunca de una nota interna ni de una respuesta de agente) y puede quitar archivos; quitar saca el archivo del campo,
    no del ticket. Cada cambio es `TicketCustomFieldsChanged` con ids, nunca nombres.
  - **Dónde se ven**: en la sección «Campos», en el primer mensaje con el nombre del campo (los dados al abrir) y en la
    actividad (los agregados después; no es un mensaje, no reabre el ticket ni cuenta como respuesta).
  - **Fuera de un `FILE`**: condiciones y reglas de automatización, placeholders, analítica, filtros de la bandeja y la
    búsqueda de texto.
- **Regla por tema**: `HIDDEN` (oculto), `OPTIONAL` (opcional) o `REQUIRED` (obligatorio). Cada tema del `TopicTree` puede
  fijarla para un campo; vale la del tema más cercano que la fija subiendo hacia la raíz y, si ninguno, la `defaultRule`
  (también para un ticket sin tema). Archivar un campo descarta sus reglas.
- **Condición**: «si el campo A vale X (o uno de X, Y), este campo pasa a `OPTIONAL` o `REQUIRED`». Solo sube la regla; A
  es un `SELECT` o `MULTI_SELECT` estático («contiene») o un `CHECKBOX`, `MANUAL` o `SUGGESTED`, y tiene que estar
  visible; hasta dos niveles y sin ciclos.
- **Valores del ticket** (`customFields`): `{ fieldId, key, type?, fill, trust?, value, label? }`, sin vacíos; `type` y
  `fill` son los del campo al guardar (un valor anterior a la fase 3 sin `fill` se lee como `MANUAL`), `trust` solo en un
  `CONTEXT`, y `label` es la instantánea del nombre de la opción (una lista en `MULTI_SELECT`). Un valor `HOST` del cliente
  tiene que estar entre las opciones del token de esa petición y toma su `label`. `OpenTicket` los valida contra el formulario del tema (422
  `CUSTOM_FIELD_NOT_AVAILABLE` o `CUSTOM_FIELD_INVALID`, con `customFieldErrors: [{ key, reason }]`) y exige los
  obligatorios; un ticket de correo se abre sin ellos. Pasar a `SOLVED` no los exige. Los valores que un cambio de tema o de
  condición oculta se conservan.
- **Edición**: el agente con un rol en el producto (`ChangeTicketCustomFields`, salvo en un `CLOSED` o descartado) y el
  cliente (`ChangeMyTicketCustomFields`), solo los campos con `visibleToCustomer` que no están ocultos para el tema,
  mientras el ticket no esté en `SOLVED` o `CLOSED` ni descartado. Cada edición es `TicketCustomFieldsChanged` (actor,
  valor anterior y nuevo), en la historia del ticket; los valores de un ticket nuevo se guardan al abrirlo, sin ese evento (`TicketOpened` no los nombra). Los valores nunca se registran en logs (regla de oro 7).
- **Contexto del producto**: `context` de `OpenTicket` llena desde el widget solo los campos `PAGE`; `tasuke_context` del
  token, solo los `TOKEN`; una API key, ambos. Lo no declarado, lo que llega por el canal equivocado o con un tipo inválido
  se descarta sin rechazar el ticket. La vista del cliente nunca trae un valor `CONTEXT` ni un `trust`.
- **Automatizaciones** (ADR-0085): la condición `CUSTOM_FIELD` compara un campo por id (`IS`/`IS_NOT` para `SELECT` y
  `CHECKBOX`, `CONTAINS` para `MULTI_SELECT`, `IS`/`GT`/`LT` para `NUMBER`; nunca `TEXT`, `DATE` ni un `CONTEXT` `PAGE`), el
  disparador `CUSTOM_FIELDS_CHANGED` corre con `TicketCustomFieldsChanged` y las plantillas usan `{{ticket.fields.<key>}}`.
  Ninguna acción cambia un campo.
- **Herencia al mover y al dividir** (ADR-0095, ADR-0143 §9): un `FILE` hereda **copias** de sus archivos (tarea
  `ticketing.copy-moved-attachments`), solo los que caben en el campo destino (`maxFiles` y categorías), en orden. El
  ticket nuevo conserva cada valor cuya `key` es un campo activo del
  destino con el mismo `type` y `fill` (y `trust`, en `CONTEXT`); un valor de opción además necesita el mismo `source` y, en
  `STATIC`, que cada valor sea una opción del destino, con su `label`. Lo demás queda solo en el ticket original. Sin evento
  nuevo.
- **Bandeja**: filtro por valor dentro de un producto y columnas por campo (ADR-0118 §10).
- **Integraciones**: un `FILE` compartido muestra solo cuántos archivos tiene, y sus nombres únicamente con el contenido
  de ADR-0070; nunca se sube un archivo. Los clientes MCP reciben la cantidad con el permiso de los datos del ticket, y
  nombre, tipo y tamaño solo con el de los mensajes públicos (ADR-0104). Solo los campos con `sharedWithIntegrations`, en el mensaje padre del hilo de Slack en canales
  internos; un `TEXT` además necesita el contenido de mensajes de ADR-0070 (ver [06](06-integraciones.md)).
- **Panel**: la página «Formulario» de la configuración del producto administra campos, reglas y condiciones, con la
  vista previa del widget; la pantalla «Temas» muestra las reglas solo lectura. Si el producto recibe correo, también dice
  qué campos se piden por correo y, en el tema elegido, con qué automatización o cuál sugiere crear (ADR-0145 §4,
  ADR-0152 §7). Los campos van en una línea con el detalle desplegable y los temas en un árbol plegable (ADR-0152). El detalle del ticket tiene la sección
  «Campos», con el aviso «Faltan campos obligatorios», el botón «Pedir al cliente» en un ticket de correo (ADR-0145 §8) y,
  plegados, los valores que «No aplican a este tema».

### Identificadores (ADR-0018)

- `id`: UUIDv7 generado en el dominio, guardado como BSON UUID. Se usa en rutas de la API,
  referencias entre agregados y eventos.
- `number`: `{PREFIJO}-{secuencia}` (ej. `IBU-1042`), inmutable, para las personas (búsqueda,
  asunto del correo, hilo de Slack). La API permite consultar por número.
- Prefijo de producto: 2 a 5 letras mayúsculas, definido al crear el producto, único e
  inmutable. `TRI` está reservado.
- La secuencia puede tener saltos (el contador no se revierte si la transacción aborta); no es
  un error.

### Triage (ADR-0018)

El ingreso normal siempre resuelve el producto (clave del widget, API key, casilla de correo).
Triage cubre solo casos límite: correo a una dirección sin producto o dirigido a varias
casillas de producto a la vez. Widget y API sin producto resoluble se rechazan.

- El ticket en triage no tiene producto, flujo ni estado de producto: usa el estado de sistema
  `PENDING_TRIAGE` (categoría `NEW`, fuera de cualquier flujo).
- Número con prefijo reservado `TRI` (ej. `TRI-57`), que conserva para siempre tras clasificarse.
- `TriageTicket` asigna el producto y, con él, el equipo mesa de ayuda dueño (`ownerTeamId`); el ticket recibe el estado `NEW` por
  defecto del producto y la versión vigente de su flujo, y se emite `TicketTriaged`. El SLA del
  producto corre desde la creación del ticket (el tiempo en triage cuenta).
- Lo atiende cualquier agente activo de la organización que pertenece al menos a un equipo, de
  cualquier producto (ADR-0051, que reemplaza el equipo de triage y el ajuste `triageTeamId`). Un
  agente sin equipo no ve tickets (ADR-0017); el administrador de la organización atiende triage
  solo como agente.
- Sin respuesta pública hasta clasificar; las notas internas están permitidas para el equipo
  de quien atiende triage (el evento `internal-note-added` lleva `productId` nulo).
- El correo a un buzón de un producto inactivo, o una respuesta que se enlaza a un ticket de un producto inactivo, también abre un
  ticket en triage, con `origin` `INACTIVE_PRODUCT_REPLY` hacia el ticket que respondía cuando se habría agregado a él (ADR-0115 §4).
- `TriageTicket` admite cualquier producto de la organización que recibe tickets. Es idempotente
  para el mismo producto; otro producto es `TICKET_NOT_IN_TRIAGE` (409), y una versión del ticket
  distinta de la indicada, `CONCURRENT_MODIFICATION` (409).
- Quien atiende triage descarta un ticket en triage: queda en `DISCARDED` sin lugar anterior en un
  producto (`previous` nulo) y el evento lleva `productId` y `previousStatusId` nulos. Restaurarlo
  a triage todavía no está construido.

### Descarte (ADR-0024)

- `DISCARDED` es un estado de sistema terminal, fuera de cualquier flujo (como `PENDING_TRIAGE`),
  sin categoría de estado: el SLA, las estadísticas y las automatizaciones lo excluyen.
- `DiscardTicket` exige un motivo (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`) y solo aplica a un ticket en
  `PENDING_TRIAGE` (cualquier agente con equipo, ADR-0051) o a un ticket de producto en categoría `NEW` sin respuesta
  pública de agente alguna (equipo dueño `ownerTeamId`, rol `AGENT` o superior).
- El ticket nunca se borra y el cliente no recibe aviso. Se emite `TicketDiscarded` (auditado, con el motivo y el estado anterior).
- `RestoreDiscardedTicket`: mismos roles, hasta 30 días después; vuelve al estado anterior. Mientras
  está descartado, sus relojes del SLA están en pausa y se reanudan con el tiempo acumulado
  ([ADR-0059](adr/0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md)). A los 90 días de
  descartado pierde sus datos personales ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §6), y sus adjuntos pueden
  irse antes, con la retención de la organización ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md)).

## Equipo y nivel (ADR-0019)

Un equipo es un grupo concreto de personas; el nivel es el escalón de la cadena de soporte al
que pertenece. Varios equipos pueden compartir nivel, salvo el nivel 1.

- `Team.level` es un entero definido por `PRODUCT_ADMIN`. Nivel 1: mesa de ayuda, dueña del
  cliente (`isHelpDesk` equivale a `level === 1`). Nivel 2, 3, ...: especialistas (ej.
  Onboarding, Facturación y Soporte técnico en N2; Desarrollo en N3).
- Cada producto tiene exactamente un equipo de nivel 1 (ADR-0025). `products` lo impone al crear
  un equipo y al cambiar su nivel: un segundo equipo de nivel 1 se rechaza con
  `HelpDeskAlreadyExistsError`, y un equipo de nivel 1 con tickets no puede cambiar de nivel
  (`TeamOwnsTicketsError`).
- El camino a varias mesas de ayuda queda preparado: cada ticket guarda su `ownerTeamId`. Habilitarlo
  exigiría relajar esa invariante y agregar una regla de enrutamiento por fuente de ingreso
  (futuro, no implementado).
- Una derivación solo puede dirigirse a equipos de nivel 2 o superior.

## SLA y metas por nivel (ADR-0019)

Entra en el piloto con [ADR-0058](adr/0058-relojes-de-sla-y-calendario-laboral.md): el SLA del cliente, las metas por
nivel y el calendario laboral, con la pausa en `ON_HOLD` desactivada por defecto. Desde [ADR-0135](adr/0135-meta-de-primera-respuesta-opcional-por-producto.md) el producto también decide si mide la primera respuesta (`measureFirstResponse`, encendido por defecto): apagado, sus tickets solo tienen el reloj de resolución. También desde [ADR-0136](adr/0136-tiempo-para-tomar-opcional-por-equipo-derivado.md) cada equipo derivado puede dejar de medir el tiempo para tomar (`unmeasuredTakeTeamIds`, vacía por defecto): un tramo de derivación puede no tener reloj «Tomar» (`take` nulo) o tenerlo suspendido (`takeSuspended`), y entonces solo cuenta «Resolver»; el interruptor sigue al equipo, no a su nivel. `Team.level` y la instantánea de nivel
de la derivación existen desde antes.

| Nivel | Meta | Corre desde | Pausa |
|---|---|---|---|
| N1 | SLA del cliente: primera respuesta y resolución del ticket | Creación del ticket (ADR-0018) | `WAITING_CUSTOMER`; `ON_HOLD` configurable, desactivada por defecto; mientras está derivado, una respuesta marcada «Esperar respuesta del cliente» (ADR-0058 §3) |
| N2 o superior | Meta interna (`LevelTarget`) por producto × nivel × prioridad: tiempo para tomar la derivación y para resolverla | Llegada de la derivación a ese nivel | `AWAITING_INFORMATION` |

- Todos los relojes usan el horario laboral y los feriados del producto.
- Un ticket recibe reloj solo si el SLA de su producto ya estaba activado en su creación, también si llega por triage;
  cada reloj conserva las metas con las que empezó (salvo un cambio de prioridad) y un cambio de calendario aplica al
  tiempo que falta ([ADR-0059](adr/0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md)).
- [ADR-0060](adr/0060-politicas-de-sla-por-empresa.md): las metas (N1 y por nivel) son de **políticas de SLA** con
  nombre del producto, una de ellas por defecto; cada empresa puede tener una asignada por producto y el resto usa la
  por defecto. El calendario, la pausa en `ON_HOLD` y el encendido siguen siendo del producto. La política se elige al
  empezar cada reloj con la empresa de la instantánea del contacto del ticket, y el ticket (y cada tramo de una
  derivación) guarda el id de la política con la que empezó (`policyId`). Un cambio de prioridad toma la política que la
  empresa tiene en ese momento; un cambio de empresa del ticket hecho desde el ticket (ADR-0041, también desvincular)
  recalcula sus relojes desde su inicio con la política de la nueva empresa, incluida la resolución detenida de un
  ticket `SOLVED` (§8.9), y los del tramo actual de sus derivaciones abiertas por el evento
  `ticketing.ticket-company-changed`. Un cambio de empresa por la ruta del contacto no toca los tickets, salvo el vínculo
  por dominio de [ADR-0092](adr/0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md): al agregar un
  dominio a una empresa, los tickets no cerrados ni descartados **sin empresa** de los contactos que se vinculan la toman
  y recalculan sus relojes como un cambio desde el ticket (un actor de sistema). El agente ve el
  nombre de la política en el detalle del ticket y de la derivación («Política eliminada» si se borró: el reloj conserva
  su id y sus metas); el cliente nunca.
- Redirigir a un equipo del mismo nivel reinicia el reloj de ese nivel; a un equipo de otro nivel
  aplican las metas del nuevo nivel desde ese momento. El tiempo total se conserva siempre.
- No hay metas por equipo. Posible mejora futura: un ajuste opcional por equipo que sobrescriba
  la meta del nivel.

Reglas de los relojes del cliente (N1), como están construidas (detalle en [04](04-casos-de-uso.md), «Relojes del SLA del cliente»):

- Cada ticket guarda sus dos relojes; cambian en la misma transacción que el cambio del ticket que los mueve, así que dos
  cambios simultáneos no se pisan (decide la versión del ticket).
- El reloj arranca cuando el ticket entra en un producto, solo si el SLA de ese producto ya estaba encendido cuando se creó el
  ticket (`enabledAt`, el instante del último encendido; ADR-0059 §1), y cuenta desde la creación del ticket.
- Cada reloj conserva la meta con la que empezó; solo el cambio de prioridad toma las metas vigentes (ADR-0059 §2). Un cambio de
  calendario vale para el tiempo que falta; lo ya contado no se recalcula, y un proceso en segundo plano mueve los vencimientos
  guardados (ADR-0059 §3). Un ticket descartado pausa sus relojes (ADR-0059 §4).
- La primera respuesta cumplida es definitiva. La resolución se cumple al entrar en `SOLVED` y vuelve a correr si se reabre.
- El vencimiento se guarda solo mientras el reloj corre (para ordenar y filtrar), redondeado al minuto hábil siguiente.
- El tiempo hábil es tiempo real transcurrido dentro del horario. Un horario que cae en el salto del cambio de hora de
  primavera abre o cierra cuando termina el salto; una hora que ocurre dos veces (otoño) abre o cierra en su primera
  ocurrencia, de modo que un intervalo que cae entero dentro de la hora repetida cuenta una sola vez.

Reglas de los relojes por nivel (N2 o superior), como están construidas (detalle en [04](04-casos-de-uso.md), «Relojes de las
metas por nivel»):

- Cada tramo de la derivación guarda sus dos relojes, tomar y resolver; cambian en la misma transacción que el cambio de la
  derivación que los mueve.
- Una derivación recibe relojes solo si el SLA de su producto ya estaba encendido cuando se abrió (`openedAt >= enabledAt`): es
  la regla de ADR-0059 §1 aplicada a la derivación, que no nace vencida el día en que se enciende el SLA.
- Una redirección cierra el tramo y detiene sus relojes, que quedan en él para los reportes por nivel; el tramo nuevo empieza
  relojes nuevos con las metas vigentes. El tiempo total de la derivación se conserva en sus instantes.
- La prioridad de una derivación es la de su ticket; un cambio de prioridad recalcula los relojes de sus derivaciones abiertas.

## Estados custom y categorías

Cada producto define sus estados, pero cada uno pertenece a una categoría fija:

| Categoría | Significado | Reloj SLA |
|---|---|---|
| `NEW` | Recién creado | Corre |
| `OPEN` | En trabajo | Corre |
| `WAITING_CUSTOMER` | Esperando al cliente | Pausado |
| `ON_HOLD` | Esperando terceros / interno | Corre por defecto; pausa configurable por producto (ADR-0058), que al cambiar alcanza a los tickets abiertos (ADR-0168) |
| `SOLVED` | Resuelto, reabrible | Detenido |
| `CLOSED` | Terminal, inmutable | Detenido |

SLA, estadísticas y automatizaciones operan sobre la categoría, no sobre el nombre.
Reglas: al menos un estado por categoría y producto; un estado por defecto para `NEW`;
los estados en uso no se borran, se archivan (con migración de tickets).

Estados de sincronización que cada producto debe tener configurados (cuatro roles): **"En revisión interna"**
(categoría `ON_HOLD`, mientras el ticket tiene al menos una derivación o una dependencia abierta y le toca al otro lado),
**"Información solicitada"** (rol `INFORMATION_REQUESTED`, categoría `OPEN`, desde
[ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) §4: mientras algún elemento abierto de la ventana espera
a la mesa de ayuda; el reloj del SLA corre porque la mesa de ayuda debe actuar), **"Pendiente de comunicar"** (categoría
`OPEN`, al cerrarse el último elemento abierto de la ventana si alguno se resolvió; el reloj del SLA corre porque la
mesa de ayuda debe actuar) y, desde ADR-0035, **"En progreso"** con el rol `REOPEN` (categoría `OPEN`): el estado al que
un mensaje del cliente devuelve un ticket `SOLVED` y, desde ADR-0055, al que vuelve el ticket cuando todos los
elementos de la ventana se devolvieron o se descartaron.
Se encuentran por rol, nunca por nombre. Mientras un ticket está en un estado con el rol `INTERNAL_REVIEW` o
`PENDING_COMMUNICATION`, las vistas del cliente informan la categoría `OPEN` («En curso»): derivar no cambia lo que ve el
cliente («Información solicitada» ya es de categoría `OPEN`); los agentes, el SLA y las estadísticas siguen con la categoría real
([ADR-0053](adr/0053-aviso-al-cliente-al-derivar.md) §7). Cuando todas las derivaciones se devuelven, el estado con el rol
`REOPEN` ya es de categoría `OPEN`, así que el cliente sigue viendo «En curso» (ADR-0055 §2).

Modelado (ADR-0027): el catálogo de estados de un producto es un solo agregado (`StatusCatalog`); un
estado no se archiva si es el `NEW` por defecto, tiene un rol de sincronización (`INTERNAL_REVIEW`,
`PENDING_COMMUNICATION`, `REOPEN`, `INFORMATION_REQUESTED`) o es el último activo de su categoría; un catálogo que no tiene exactamente un estado activo con
cada rol, y el de `REOPEN` en la categoría `OPEN`, no se carga (un catálogo anterior a ADR-0035 no se rellena: no hay datos que
migrar; a uno anterior a ADR-0125 lo completa la migración `2026-11-30-001-information-requested-status`, y una hora después la
tarea `products.finish-information-requested-rollout` de cada organización completa los catálogos que un proceso de la versión
anterior sembró durante el despliegue). Cada versión del flujo es un documento inmutable; publicar una versión nueva exige indicar
sobre cuál se editó y que referencie el estado `REOPEN` (ADR-0035). Los temas forman un único árbol por producto (`TopicTree`, ADR-0042): hasta tres niveles y nombre único entre hermanos activos. Mover un tema
(`MoveTopic`) mueve su subárbol sin cambiar ningún id y se rechaza si crea un ciclo o si alguna hoja, archivadas incluidas, quedaría en un cuarto nivel; un tema con
hijos activos no se archiva, y uno archivado se restaura (`RestoreTopic`) solo bajo un padre activo. El árbol entero es un documento con versión: dos escrituras
concurrentes sobre él no pueden ganar las dos. Eventos `products.topic-added` (con `parentTopicId`), `-renamed`, `-moved` (padres de origen y destino), `-archived`
y `-restored`, solo con ids. Un tema que ningún ticket tiene y sin hijos, archivados incluidos, se puede **eliminar** (`DeleteTopic`,
[ADR-0115](adr/0115-eliminar-productos-y-temas-sin-tickets.md) §2): sale del árbol, de las respuestas rápidas, de las reglas (que se pausan) y de
los temas excluidos de la encuesta en la misma transacción (`products.topic-deleted`); uno que algún ticket tiene solo se archiva.

**Producto activo o inactivo** (ADR-0115 §3-4). El `TENANT_ADMIN` desactiva (`DeactivateProduct`) y reactiva un producto sin tocar
su configuración: uno inactivo no abre ni clasifica tickets, no autentica clientes y su correo va a triage, pero sus tickets se siguen
leyendo y trabajando. Solo un producto inactivo y sin tickets ni derivaciones se elimina (`DeleteProduct`), con todo lo que solo
existe por él; la auditoría y analytics se conservan.

### Valores iniciales de un producto (ADR-0020)

`CreateProduct` siembra ocho estados editables en nombre: Nuevo (`NEW`, por defecto), En
progreso (`OPEN`, con el rol `REOPEN`) y Pendiente de comunicar (`OPEN`), Esperando cliente (`WAITING_CUSTOMER`), En revisión
interna (`ON_HOLD`), Resuelto (`SOLVED`), Cerrado (`CLOSED`) e Información solicitada (`OPEN`, con el rol
`INFORMATION_REQUESTED`, el último, ADR-0125 §4), y un flujo simple (versión 1):

```
Nuevo → En progreso ⇄ Esperando cliente
En progreso ⇄ En revisión interna → Pendiente de comunicar → En progreso | Resuelto
En progreso → Resuelto            (validador: sin derivaciones abiertas)
Resuelto → En progreso            (reapertura manual; la del cliente no usa la arista: es una transición del sistema, ADR-0035)
En progreso → Esperando cliente   (también automática al entregarse una respuesta; el mensaje del cliente lo devuelve, P18)
Resuelto → Cerrado                (manual en la Fase 1)
Información solicitada → En progreso | Resuelto   (para sacarlo a mano; el sistema entra y sale sin aristas, ADR-0125 §4)
```

Crear un producto exige además un prefijo único e inmutable (ADR-0018). Solo admite tickets
cuando tiene su equipo de nivel 1.

## Transiciones

Cada transición tiene:

- **Condiciones**: quién puede ejecutarla (rol de producto, asignado, equipo).
- **Validadores**: qué debe cumplirse (ej. nota de resolución, tema definido, sin
  derivaciones abiertas para pasar a `SOLVED`).
- **Post-acciones**: asignar, notificar, cambiar prioridad, enviar encuesta.

Los flujos se versionan; el ticket guarda la versión con la que opera. `ticketing` evalúa condiciones y validadores al mover un
ticket (ver «Transiciones, descarte y listados»); las post-acciones no existen todavía.

## Mensajes y visibilidad

- `PUBLIC`: visible para el cliente. Solo la mesa de ayuda dueña del ticket (`ownerTeamId`) puede crearlos.
- `INTERNAL`: nota interna; nunca sale por un canal de cliente.
- Estado de entrega de respuestas públicas:
  `SCHEDULED → SENDING → SENT | FAILED`, `SENT → FAILED` (rebote, [ADR-0061](adr/0061-rebotes-del-correo-saliente.md))
  o `SCHEDULED → CANCELLED`. Una respuesta `FAILED` vuelve a `SCHEDULED` cuando un miembro de la mesa de ayuda dueña la
  reenvía (`FAILED → SCHEDULED`, ADR-0048), también si rebotó.
- Una respuesta tiene un número de envío (`sendNumber`): 1 en el primer envío; cada reenvío lo incrementa. Un rebote solo
  aplica al envío actual de una respuesta `SENT`; uno repetido o de un envío anterior no hace nada (ADR-0061 §3). Una
  demora informada por el servidor del cliente guarda `deliveryDelayedAt` y la respuesta sigue `SENT`; el reenvío lo
  limpia. Los efectos de `ReplyDelivered` (primera respuesta del SLA, pase a la espera del cliente) no se deshacen con un
  rebote, y el estado del ticket no cambia (ADR-0061 §5).
- Una respuesta guarda, además del cuerpo, la firma resuelta y el nombre del remitente con que sale (datos personales del
  agente, bajo `pii`), el instante de envío previsto y, al entregarse, el instante real. El cliente solo lee los mensajes
  `PUBLIC` que escribió y las respuestas `SENT`; la consulta lo pide así al almacén.
- Eventos: `ReplyScheduled`, `ReplyCancelled`, `ReplyDelivered`, `ReplyFailed` (con un motivo: `RECIPIENT_REJECTED`,
  `MESSAGE_REJECTED`, `RETRIES_EXHAUSTED`, `ATTACHMENTS_NOT_CLEARED`: un archivo infectado, o uno que el antivirus no
  aprobó dentro de la hora siguiente al momento de envío, ADR-0049 §5, `MAILBOX_READ_ONLY`: la casilla está en solo
  lectura, ADR-0048, o `DATA_FROZEN`: los datos del cliente se congelaron mientras esperaba, ADR-0191 §5), `ReplyBounced` (`ticketing.reply-bounced`: la respuesta pasa a `FAILED` con el motivo `BOUNCED` y
  un código de rebote: `UNKNOWN_RECIPIENT`, `MAILBOX_FULL`, `MAILBOX_UNAVAILABLE`, `REJECTED` u `OTHER`;
  [ADR-0061](adr/0061-rebotes-del-correo-saliente.md) §4 y §6) y `ReplyResent`; solo ids, nunca el texto, la firma ni la
  dirección. `ReplyFailed` dice que no hubo `ReplyDelivered`; `ReplyBounced`, que sí lo hubo.

### Correo (ADR-0048)

Un mensaje que llegó (o salió) por correo guarda su `email`: el `Message-ID` (único en la organización: la clave de
ingreso idempotente y del hilado), si el remitente pasó SPF o DKIM alineado (`senderAuthenticated`), dónde empieza la
cita (`quoteStart`), dónde empieza la firma del cliente (`signatureStart`, antes de la cita, o `null`) y dónde va cada
imagen en línea guardada (`inlineImages`: desplazamiento, largo e id del adjunto), estos dos solo en el correo recibido
desde [ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md), los mensajes citados que se pudieron separar
(`quotedMessages`, solo posiciones del cuerpo, [ADR-0167](adr/0167-historial-del-correo-como-conversacion.md)), si el cuerpo se truncó a 20.000 caracteres y los
archivos que no se guardaron con su motivo. Cada
ticket de correo tiene su `EmailConversation`: los participantes (bajo `pii`), si el remitente que lo abrió estaba
autenticado y el hilo de Gmail en cada casilla. Un adjunto `derived` lo generó Tasuke del correo (HTML original, texto
completo): solo para agentes. Un ticket abierto en triage por correo (`Ticket.openInTriage`) no tiene producto ni equipo
y lleva número `TRI-`.

### Adjuntos (ADR-0049)

- `Attachment` (`attachments`): un archivo de un mensaje. Se sube primero como `PENDING`, ligado al agente que lo subió y
  al ticket; la nota interna o la respuesta que lo nombra lo vincula (`LINKED`, con el id del mensaje) en su propia
  transacción, y nunca cambia de mensaje. Un pendiente sin vincular se borra a las 24 horas (`DELETING` mientras se
  borra). Hereda la visibilidad de su mensaje (regla de oro 2): el de una nota nunca sale al cliente.
- El tipo se detecta por el contenido (firma de bytes y, en Office y OpenDocument, sus partes), se compara con la
  extensión del nombre y debe estar en la lista de permitidos; ejecutables, scripts, instaladores, archivos Java o
  Android, documentos con macros, HTML y SVG se rechazan siempre. Límites de la instalación: 10 MB por archivo, 25 MB por
  mensaje que entra (y por nota), 18 MB por respuesta que sale, 10 archivos por mensaje.
- Estado del escaneo: `NOT_SCANNED` (sin antivirus), `PENDING`, `CLEAN`, `INFECTED` o `UNSCANNABLE`; `PENDING` e `INFECTED` no se
  descargan ni se envían. `UNSCANNABLE` es un archivo que el antivirus no pudo revisar, por ejemplo uno con contraseña: se
  descarga y se envía, el panel lo avisa junto a su nombre, y descargarlo pide confirmación al agente y al cliente
  ([ADR-0195](adr/0195-confirmar-la-descarga-de-un-archivo-sin-revisar.md)). `PENDING` es un archivo retenido:
  lo subió un cliente, o llegó por correo o por una importación, mientras el antivirus no respondía, y la tarea `ticketing.scan-held-attachments` lo analiza después ([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md) §3). Si
  la instalación ya no tiene antivirus, pasa a `NOT_SCANNED`. El cliente lee que se está revisando, o que no se aceptó, sin el motivo
  ([ADR-0194](adr/0194-cuarentena-para-los-archivos-de-los-clientes.md)). No confundirlo con el adjunto pendiente de su mensaje.
- Un mensaje guarda los ids de sus archivos en orden (`attachmentIds`); con al menos uno, su cuerpo puede estar vacío
  (ADR-0049 §7). El nombre del archivo es dato personal (`pii.filename`): nunca va a un evento, un log ni una tarea.
- Retención ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md)): un adjunto vinculado expira cuando vence
  el plazo de la organización (90 días por defecto), contado desde que el ticket se resolvió, se cerró o se descartó
  (`Ticket.retentionStartsAt`, que vuelve a `null` al reabrirse) o desde su subida. La tarea lo reclama (`EXPIRING`),
  borra su contenido y lo deja `EXPIRED` con `expiredAt`, sin nombre ni SHA-256. Nada expira hasta que el administrador
  de la organización guarda la configuración (ver [04](04-casos-de-uso.md#retención-de-los-adjuntos-adr-0072)).

## Derivación

Estados: `PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`, `RESOLVED`, `RETURNED`.

Abierta en `PENDING`, `IN_PROGRESS` y `AWAITING_INFORMATION`; cerrada (terminal) en `RESOLVED` y `RETURNED`.
Las reglas del piloto las fija [ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md).

- La crea un miembro de la mesa de ayuda dueña del ticket (`ownerTeamId`) con equipo destino (nivel 2 o superior),
  motivo y resumen obligatorio. Guarda una instantánea del nivel en que está. Un ticket en triage o descartado no
  admite derivaciones (ADR-0024), y tampoco uno `SOLVED` (primero se reabre: regla de oro 6) ni `CLOSED`.
- Cualquier miembro activo del equipo destino puede **tomarla** (también cuando está asignada a otro: la asignación es una
  reserva y no bloquea, [ADR-0130](adr/0130-asignar-una-derivacion-no-la-toma.md) §2), **solicitar información** (a la mesa de ayuda, nunca
  al cliente), **redirigirla** a otro equipo del mismo producto (nivel 2 o superior) o **devolverla** a la mesa de
  ayuda (motivo obligatorio; queda `RETURNED`, terminal, y si hace falta se crea otra). **Resolverla** (nota
  obligatoria) solo puede quien la tomó o un miembro del equipo destino con rol `SUPERVISOR` o superior. Roles y
  membresías salen siempre de Tasuke Desk (regla de oro 9).
- Solicitar información la pasa a `AWAITING_INFORMATION`; la mesa de ayuda contesta con «Responder a la derivación»
  (`ProvideEscalationInformation`), que la vuelve a `IN_PROGRESS`. Desde ADR-0125 §3 el ticket se mueve por turnos:
  pasa de «En revisión interna» a «Información solicitada» y, al responderse, vuelve (ver «Sincronización con el ticket»).
  Si hay que preguntarle al cliente, la mesa de ayuda lo hace con `ReplyToCustomer`.
- Al desactivar a quien la tomó, el sistema la **libera** (ADR-0065): `IN_PROGRESS` vuelve a `PENDING` en el mismo tramo, sin
  tomar y sin redirección nueva; `AWAITING_INFORMATION` sigue esperando la respuesta, sin quien la tomó, y al responderse pasa a
  `PENDING` en lugar de `IN_PROGRESS`. El reloj de tomar queda cumplido, el ticket no se mueve y el equipo no recibe aviso. Evento
  `escalations.escalation-released`.
- Quién la tiene se puede **asignar** y **soltar** ([ADR-0071](adr/0071-asignar-una-derivacion.md)), siempre en el mismo tramo.
  Asignan y sueltan los miembros activos del equipo destino y los `SUPERVISOR` o más del producto, aunque no sean del
  equipo; nunca la mesa de ayuda por serlo. Solo puede tenerla un miembro activo del equipo del tramo actual (422
  `ASSIGNEE_NOT_IN_TEAM`). Asignar nunca cambia el estado ni toca los relojes (ADR-0130): desde `PENDING` la deja `PENDING`
  con el asignado como quien la tiene y sin tomar (`takenBy` con el asignado, `takenAt` nulo; también cuando alguien se la
  asigna a sí mismo), y el reloj de tomar sigue corriendo; en `IN_PROGRESS` o `AWAITING_INFORMATION` cambia quien la tiene
  (evento `escalations.escalation-assigned`, con el nuevo y el anterior). Pasar a `IN_PROGRESS` es siempre **tomarla**, y solo
  entonces se cumple el reloj de tomar; el evento `escalations.escalation-taken` lleva `previousAgentId` (el asignado que
  tenía, o nulo). Soltarla es la liberación de arriba hecha por una persona, y también vale para una `PENDING` asignada: vuelve
  sin nadie a la cola del mismo equipo (sigue `PENDING`) y el evento `escalations.escalation-released` nombra a quien la
  soltó (`releasedBy`); al desactivar a un agente se sueltan también las pendientes asignadas a él. Avisa al asignado, a quien
  la perdió y, al soltarla, a los miembros del equipo; nunca a quien actuó.
- Redirigir mantiene la misma derivación e historial y guarda un tramo nuevo con el equipo y la instantánea de su
  nivel. Si el destino es del mismo nivel, el reloj de las metas de ese nivel se reinicia; si es de otro nivel, rigen
  las metas del nuevo nivel. El tiempo total se conserva (ADR-0019). Máximo de 2 redirecciones por derivación (el
  valor por defecto de ADR-0004); al alcanzarlo solo se puede resolver o devolver.
- El equipo destino ve el ticket y su conversación (mensajes públicos y notas internas) en solo lectura, sin el correo
  ni el teléfono del cliente, y nunca responde al cliente (ADR-0003). El acceso es de cada equipo por el que pasó cada
  derivación del ticket, abierta o cerrada (el equipo del que se redirigió lo conserva como historial). Puede agregar notas a la derivación
  mientras está abierta, igual que la mesa de ayuda dueña del ticket (ADR-0056 §1); una derivación cerrada no admite notas.
- El agregado guarda `ticketIds[]` desde el primer día (mismo problema afectando a varios clientes). La mesa de ayuda
  dueña del ticket vincula otros tickets abiertos del mismo producto a una derivación abierta, hasta 50, y los desvincula,
  salvo el de origen (ADR-0066, desde el panel). Cada ticket vinculado se comporta como derivado (ventana,
  estado, aviso al cliente, regla de oro 6) y guarda en su vínculo los ids de contacto y empresa de su cliente. Las metas
  por nivel usan la prioridad y la empresa del **ticket que rige**: el vinculado con la meta de resolución más corta para
  el nivel actual, recalculado al vincular, al desvincular y al cambiar la prioridad o la empresa de uno de ellos.
- Los eventos llevan ids solamente, más lo que necesitan las metas por nivel de la Fase 4: el momento de cada hecho, el
  equipo y el nivel de cada tramo, y cuándo entra y sale de `AWAITING_INFORMATION`.

**Sincronización con el ticket (ADR-0055 §5, ADR-0125 §2-3).** La **ventana** del ticket cuenta sus derivaciones abiertas y
sus dependencias abiertas (solicitudes internas, ADR-0110 §3); las dos comparten el mismo cálculo (`EscalationWindow`) y el
ticket guarda en `escalationWindow` si algo de la ventana se resolvió. Al abrirse el primer elemento de la ventana, el
ticket pasa al estado con el rol `INTERNAL_REVIEW`. Al cerrarse el último, pasa al estado con el rol `PENDING_COMMUNICATION`
si alguna derivación de esa ventana se resolvió o algún ticket dependiente terminó en `SOLVED` o `CLOSED`, o al de rol
`REOPEN` si todas se devolvieron o se descartaron. Mientras la ventana sigue abierta, se mueve por **turnos**: un elemento
espera a la mesa de ayuda si es una derivación en `AWAITING_INFORMATION` o una dependencia cuyo ticket dependiente está en
`WAITING_CUSTOMER`; cuando hay al menos uno, el ticket pasa de `INTERNAL_REVIEW` a `INFORMATION_REQUESTED`, y cuando ya no
queda ninguno, vuelve. El turno se recalcula sobre toda la ventana en cada cambio (eventos
`escalations.information-requested` y `escalations.information-provided`, y el seguimiento de la dependencia), y cada movimiento parte
solo del rol que puso el sistema: si un agente movió el ticket, no se toca. Si el primer elemento de una ventana nueva ya
espera a la mesa de ayuda, el ticket pasa directo a «Información solicitada». El cierre de la ventana aplica también desde
«Información solicitada». El aviso al cliente de ADR-0053 («Aviso al derivar») solo lo abre una derivación, nunca una
dependencia. Son transiciones del sistema (actor `SYSTEM`), como la reapertura de ADR-0035: no usan aristas, condiciones
ni validadores, nunca salen de `SOLVED`, `CLOSED` o `DISCARDED` ni llevan a `SOLVED`, y si la versión del flujo no tiene
la transición el ticket se mueve igual y queda un aviso en el log con ids solamente. El cliente sigue viendo
«En curso» (ADR-0053 §7, ADR-0043). El validador `NO_OPEN_ESCALATIONS` usa el lector real de derivaciones abiertas.

## Tickets relacionados y respuesta común (ADR-0076)

[ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md) agrega dos agregados del contexto `ticketing`, cada uno en
su colección, sin cambiar el agregado `Ticket`.

**`TicketRelation`** (`ticket_relations`). Une dos tickets del mismo producto, y por lo tanto de la misma mesa de ayuda
(ADR-0025), sin derivación, sin estado y sin aviso al cliente: solo agrupa.

- Es simétrica: guarda el par ordenado de ids (un índice único por par), el producto, quién relacionó y cuándo.
- Solo relaciones directas: si A está relacionado con B y B con C, A no lo está con C.
- Relaciona y desrelaciona solo la mesa de ayuda dueña. Ningún ticket en triage, descartado ni `CLOSED`, ni un ticket
  consigo mismo (409 `TICKET_NOT_RELATABLE` con el motivo); un `SOLVED` sí. Como máximo 200 relacionados por ticket
  (`RELATION_LIMIT_REACHED`). Relacionar y desrelacionar son idempotentes.
- Un ticket que después se cierra o se descarta sigue relacionado: se muestra, pero no recibe una respuesta común.
- Desrelacionar no toca las derivaciones a las que el ticket ya se vinculó.
- Si cambia la mesa de ayuda dueña de un ticket, ese ticket se desrelaciona de todos (`UnrelateAllOf`, actor `system`).
  Hoy ningún camino cambia el dueño, así que el caso de uso existe sin conectarse.
- Derivar un ticket vincula a la derivación sus relacionados (los relacionados hasta que se abrió), uno por vez con las
  reglas de ADR-0066 §2. Los que no se vinculan quedan en la derivación con el motivo (`relatedLinkSkips`).
- Eventos `ticketing.tickets-related` y `ticketing.tickets-unrelated`, con ids solamente; el historial de cada uno de
  los dos tickets registra el hecho nombrando al otro.

**`CommonReply`** (`common_replies`). Un texto `PUBLIC` para un grupo de tickets: el ticket de origen y sus relacionados
directos (`RELATED`), los tickets vinculados a una derivación (`ESCALATION`) o los vinculados a un comunicado de Tasuke
Shirase que son del producto del ticket de origen (`BULLETIN`, [ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §5:
una respuesta por producto). Guarda el autor, el texto, los adjuntos, los tickets elegidos (como máximo 200) y el
resultado de cada uno. No envía nada por su cuenta: una tarea llama a `ReplyToCustomer` una vez por ticket (regla de oro 1).

- Estados: `PREPARING → RELEASED`, `PREPARING | RELEASED → CANCELLED` (el «Deshacer» del autor) y `PREPARING → FAILED`
  (la preparación no terminó dentro de la hora de retención). `CANCELLED` y `FAILED` son terminales; deshacer una
  `FAILED` no hace nada.
- Resultado de cada ticket: `PENDING` (aún sin preparar), `PREPARED` (su respuesta está lista), `SKIPPED` (con el
  código del rechazo, por ejemplo `TICKET_NOT_MODIFIABLE` o `NOT_PROCESSED`), `CANCELLED`, `SENT`, `FAILED` o `MISSING`
  (la respuesta ya no existe). Una respuesta liberada sigue `PREPARED` en el registro: dónde está se lee del estado de
  entrega de su mensaje.
- **Respuesta retenida:** la respuesta de cada ticket nace `SCHEDULED` con la marca de su respuesta común
  (`reply.heldBy`) y una retención de una hora. Al liberarse, todas comparten un instante de envío: el fin de la
  preparación más la ventana del producto. Su entrega consulta la respuesta común antes de reclamarla, así que ninguna
  sale fuera del envío conjunto. Desde su ticket no se deshace (409 `REPLY_IN_COMMON_REPLY`) y «Enviar ahora» espera
  el envío conjunto.
- Los adjuntos se suben una vez al ticket de origen del grupo y se copian como adjuntos propios de cada ticket.
- Evento `ticketing.common-reply-requested` (`commonReplyId`, `productId`, cuántos tickets), con ids solamente. Cada
  respuesta emite los eventos de siempre (`ReplyScheduled`, `ReplyDelivered`...).

## Solicitudes internas a otro producto (ADR-0110)

[ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md) permite que, desde un ticket, un agente abra un ticket en otro
producto de la organización (un servicio transversal, como TI) y que el ticket de origen espere a ese ticket.

- **Opción del producto** `receivesInternalRequests` («Recibe solicitudes internas», apagada por defecto): la enciende el
  `PRODUCT_ADMIN`. Solo los productos activos que la tienen encendida son destinos (`GET /v1/internal-request-targets`).
- **Origen `TicketSource.INTERNAL`:** el ticket que abre una solicitud nace en el producto destino como cualquier ticket
  suyo (numeración, mesa de ayuda, estado `NEW`, SLA), con origen `INTERNAL`. Su solicitante es el contacto del agente que
  la abrió, resuelto por su correo verificado (ADR-0032); el panel muestra como solicitante el ticket de origen
  («IMP-214 · Implementaciones») y su interlocutor. Copia el contexto del ticket de origen con el modelo de mover
  ([ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) §1): la conversación pública que vio el cliente,
  las notas internas que el agente marca (`noteIds`, hasta 50, siguen `INTERNAL`), sus adjuntos y los campos
  personalizados compatibles, nunca las etiquetas. Las copias llevan `copiedFrom`, no tienen eventos ni efectos (reglas de
  oro 1, 2 y 4) y van antes de la descripción. El cliente no pasa a ser contacto del ticket nuevo: una copia suya muestra
  su nombre, nunca su correo ni su teléfono, y la pestaña de la dependencia en el ticket de origen no muestra las copias.
  Los agentes ven al **cliente original** en la cabecera y en la bandeja
  ([ADR-0147](adr/0147-cliente-original-en-las-solicitudes-internas.md)): el nombre y la empresa del cliente del ticket de
  origen (`originCustomer`), calculados en cada lectura y sin correo ni teléfono; quien abrió la solicitud queda en
  «Solicitada por». El contacto guardado no cambia: decide la autoría, el SLA, los filtros y las automatizaciones.
  Un ticket `INTERNAL` no aparece en las vistas del cliente (widget y API de clientes), no recibe mensajes por ellas
  (`AddCustomerMessage`) y no recibe encuesta de satisfacción.
- **`TicketDependency`** (`ticket_dependencies`, una por ticket dependiente): los dos tickets y sus productos, quién la
  abrió, cuándo se abrió y cuándo se resolvió. Está abierta mientras el ticket dependiente no está en una categoría
  `SOLVED` o `CLOSED` ni descartado; un ticket en triage cuenta como abierto. Sigue al ticket dependiente leyéndolo como
  está ahora (`TrackTicketDependency`), así que un evento repetido o fuera de orden converge.
- **Bloqueo débil:** pasar el ticket de origen a una categoría `SOLVED`, o a `CLOSED` desde una categoría abierta, con
  dependencias abiertas se rechaza con 409 `TICKET_HAS_OPEN_DEPENDENCIES` (con la lista) salvo que el cambio traiga
  `confirmOpenDependencies: true`; entonces se aplica y `TicketStatusChanged` y el historial guardan
  `openDependencyTicketIds`. **De `SOLVED` a `CLOSED` no se pide** (lo ya resuelto se cierra sin confirmar). La edición
  masiva, las automatizaciones y Slack nunca confirman. Descartar no está bloqueado. No es un validador del flujo ni la
  regla de oro 6.
- **Estado del ticket de origen (ADR-0125 §2-3):** cada dependencia abierta cuenta en la ventana del ticket de origen como
  una derivación (ver «Sincronización con el ticket»): abrir la primera lo pasa a «En revisión interna», que el ticket
  dependiente quede en `WAITING_CUSTOMER` lo pasa a «Información solicitada» y cerrarse la última lo pasa a «Pendiente de
  comunicar» (si el dependiente terminó en `SOLVED` o `CLOSED`) o a «En progreso» (si se descartó). Lo mueve
  `TrackTicketDependency`; el bloqueo débil no cambia.
- **Interlocutor:** el asignado actual del ticket de origen o, si no tiene, quien abrió la solicitud. Se calcula en cada
  momento, nunca se guarda. Solo él escribe al otro producto (`ReplyToInternalRequest`); los demás que leen el ticket de
  origen leen la conversación pública del ticket dependiente, nunca sus notas internas (regla de oro 2).
- **`Message.writtenByAgentId`:** un mensaje del solicitante escrito por un agente desde el ticket de origen guarda su id,
  para firmarlo; el evento `ticketing.customer-message-added` lo lleva opcional. Como cualquier mensaje del solicitante,
  saca al ticket dependiente de la espera del cliente y reabre uno `SOLVED`.
- **Eventos:** `ticketing.internal-request-opened`, `ticketing.ticket-dependency-resolved` y
  `ticketing.ticket-dependency-reopened`, con los dos tickets y sus productos por id; el historial del ticket de origen
  los registra (`INTERNAL_REQUEST_OPENED`, `INTERNAL_REQUEST_RESOLVED`, `INTERNAL_REQUEST_REOPENED`). Avisos
  `INTERNAL_REQUEST_REPLIED` e `INTERNAL_REQUEST_RESOLVED` (ver «Aviso personal»).
- **Métricas (§6):** la proyección `ticket_dependency_facts` del contexto `analytics`, alimentada por esos tres eventos,
  da al producto de origen los tickets que dependieron de otro producto y el tiempo que esperaron, en total y por
  producto destino.

## Grupo de productos (ADR-0116)

[ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md) deja que una organización ofrezca varios productos en **un solo**
widget. El cliente no ve los productos: elige un **alias**, y el ticket se abre en el producto al que apunta.

- **Agregado `ProductGroup`** (contexto `products`, colección `product_groups`), de la organización. Lo administra solo el
  `TENANT_ADMIN`, el mismo rol que crea y elimina productos. Tiene:
  - un **nombre**, que solo ve el panel;
  - sus **miembros**: ids de productos de la organización, hasta 50 (`MAX_GROUP_MEMBERS`). Un producto puede estar en
    varios grupos, y uno inactivo puede ser miembro. La pertenencia es lo único que decide qué ofrece el grupo (§4);
  - su **identidad de cliente**, con la misma forma que la de un producto (`CustomerIdentity`: emisor, URL de JWKS o
    claves públicas, algoritmos y orígenes permitidos). Su emisor es único en toda la instalación, entre productos y
    grupos (ver [09](09-autenticacion.md#clientes));
  - su **apariencia del widget**, que hereda la de la organización opción por opción, como un producto (ADR-0107,
    punto 22), con un logo propio por tema (claro y oscuro);
  - sus **alias** (`ProductGroupAlias`), en el orden que elige el administrador, hasta 50 (`MAX_GROUP_ALIASES`).
- **Alias** (`ProductGroupAlias`: `id`, `productId`, `topicId`, `label`). Apunta a **un** producto miembro y a **un** tema de
  nivel 1 de ese producto. Su etiqueta es por defecto el nombre del tema y se puede cambiar; es única en el grupo sin
  distinguir mayúsculas (409 `ALIAS_LABEL_TAKEN`). Un alias nuevo va último. Los eventos llevan ids, nunca la etiqueta.
- **Disponibilidad (§10).** Un alias cuyo producto está inactivo, o cuyo tema de nivel 1 está archivado o ya no es de
  nivel 1, **no se ofrece** (`offeredAliases`), pero se conserva y vuelve a ofrecerse cuando se reactiva el producto o se
  restaura el tema. El panel lo marca como no disponible.
- **Qué borra un alias.** Quitar un producto del grupo borra sus alias en ese grupo. Eliminar un tema (ADR-0115 §2) borra
  los alias que apuntan a él en todos los grupos, y eliminar un producto (ADR-0115 §3) lo quita de todos sus grupos con sus
  alias, en la misma transacción. Borrar un alias, de cualquiera de estas formas, quita su condición de las reglas de
  automatización y las pausa (ver «Automatizaciones» en [04](04-casos-de-uso.md#grupos-de-productos-adr-0116)).
- **Lo que guarda el ticket (§8).** Un ticket abierto por el widget de un grupo guarda `groupId` (el grupo), `aliasId` (el
  alias) y `aliasLabel` (la etiqueta del alias en ese momento). Los tres son `null` juntos en cualquier otro ticket
  (correo, widget de un producto, API, solicitudes internas) y en los tickets anteriores a ADR-0116, sin migración: un
  campo que falta se lee como `null`. Cambiar la etiqueta de un alias no cambia la que guardó un ticket.
  - `groupId` no se muestra en ninguna interfaz: acota los movimientos, las reglas y los informes. El panel muestra la
    etiqueta en la fila «Alias» del ticket, y el cliente la ve en «Mis consultas».
  - Los eventos (`ticketing.ticket-opened` y los que alimentan `analytics`) llevan `groupId` y `aliasId`, nunca la
    etiqueta, que es texto escrito por un administrador.
  - El ticket nuevo de un movimiento o de una división hacia otro producto, y el ticket de seguimiento que abre un mensaje
    del cliente en un `CLOSED`, heredan los tres campos del ticket de origen (§13).
- **Contacto del grupo (§3).** El contacto sigue siendo de la organización. Su identidad en un grupo es
  `{ groupId, externalUserId }`, en una lista propia (`groupIdentities`) al lado de las identidades por producto; cuenta
  para el mismo máximo de 20 identidades. El resto de la cadena de resolución (correo, dominio de la empresa) no cambia.
- **Actor del cliente.** `ActorRef` de tipo `CONTACT` es de un producto (`productId`) o de un grupo (`groupId`), nunca de los
  dos. Los productos miembros se leen de Tasuke Desk en cada petición, nunca del token (regla de oro 9).

## Resolución de contacto

1. Usuario del sistema identificado por el token firmado del producto (`iss` + `sub`; ADR-0023).
2. Contacto conocido por correo.
3. Dominio del correo → empresa (excluye proveedores gratuitos).
4. Contacto sin empresa, vinculable después.

Modelado (ADR-0032): `Company` y `Contact` son globales (no por producto). Un contacto tiene un
correo normalizado, un nombre y identidades externas `{ productId, externalUserId }` (y `{ groupId, externalUserId }` por
cada grupo de productos, ADR-0116 §3); es único por correo y por
identidad, y una empresa es única por nombre y por dominio (índices únicos parciales). Solo los claims de un
token actualizan un contacto, un token no toma el correo de otro contacto y un claim `company` nunca crea una
empresa. Los eventos llevan solo ids (y el dominio de una empresa). Los datos personales viven aparte, en el
subdocumento `pii` del contacto y en los ids externos, para poder anonimizarlos después (Ley 21.719, Fase 4).

**Dirección rebotada ([ADR-0061](adr/0061-rebotes-del-correo-saliente.md) §8).** Cuando rebota una respuesta, `contacts`
marca el contacto con la fecha y el código del rebote y guarda bajo `pii` la dirección marcada, solo si es el correo
actual del contacto. La marca se borra cuando el contacto se resuelve por un correo entrante autenticado desde esa
dirección y cuando cambia el correo del contacto; un `SENT` no la borra. Ese correo autenticado también deja registrada
la confirmación aunque no haya marca, así un rebote anterior a él que se procesa después no marca el contacto. El panel muestra la fecha y el motivo, nunca la
dirección, y la marca nunca bloquea el envío. Los eventos de marca y de borrado llevan el id del contacto y el código.

## Agentes y claves de API: lectura y administración (slice 8a)

Decisiones donde este documento y los ADR no decían o eran ambiguos. No hay un ADR nuevo: ninguna cambia uno vigente. Las
rutas están en [04](04-casos-de-uso.md).

- **Lo que se lee de un agente.** Su id, su nombre, si está activo, la marca `platformAdmin`, su rol en cada producto y **de qué
  proveedores** tiene identidad. No su correo (se guarda solo para mapear usuarios de Slack, ADR-0017) ni el sujeto de una
  identidad (opaco y posiblemente personal): el almacén ni siquiera los lee, y el esquema de respuesta es una lista blanca que no
  los declara (regla de oro 7). De una clave de API se lee el producto, la etiqueta, los alcances, el prefijo que la identifica,
  quién la creó y cuándo, cuándo se usó por última vez (resolución de un minuto) y cuándo se revocó; nunca el secreto ni su hash
  (regla de oro 10).
- **Orden y páginas.** Los listados de agentes y de claves van por id, el más nuevo primero: el id es UUIDv7 (orden de creación) y
  ninguna escritura lo cambia, así que una página es la misma página pase lo que pase entre dos lecturas. El cursor es opaco y sin
  firmar (solo elige dónde empezar: lo que se ve lo decide la consulta); cada página pide una fila de más para saber si hay
  siguiente. Con filtro de producto, un índice que empieza en el producto (`memberships.productId` en los agentes, `productId` en las claves) y termina en
  `_id` descendente;
  sin filtro, `_id` al revés. Un test lee los planes con datos (no con la colección vacía). Un límite o un cursor que no pueden
  existir son 422 `INVALID_LIST_QUERY`, que nombra el campo y nunca el valor.
- **Quién lee.** Solo `PLATFORM_ADMIN` (ADR-0017 le da la administración de agentes y claves). Que un `PRODUCT_ADMIN` pueda leer
  los agentes de **su** producto (por ejemplo, para añadirlos a un equipo) no lo dice ningún documento: queda rechazado hasta que se
  decida; no se resolvió aquí.
- **Un rol se tiene en un producto que existe.** `GrantProductRole` lo pregunta al contexto de productos por un puerto, igual que
  `CreateApiKey`, y después de la política (así solo un administrador de plataforma averigua qué productos hay). Antes podía
  guardarse un rol de un producto inexistente y, con un id que no es UUID, el almacén fallaba. Revocar encuentra el rol con
  cualquier escritura del id del producto.
- **Los ids llegan como texto.** Un id de agente, de producto o de clave en la ruta se acepta con cualquier combinación de mayúsculas
  (el texto de un UUID no distingue) y un valor que no es un id nunca llega al almacén, cuyos ids son UUID BSON: es «no existe» (o
  el error de datos del caso) sin repetir lo escrito, que puede ser un correo. Es lo que ya hacían `loadCompany` y `loadContact`.

### Roles en Tasuke Dojo ([ADR-0170](adr/0170-academia-para-clientes.md) §9)

- **Un rol por aplicación en cada producto.** `Agent.memberships` guarda el de Desk y `Agent.knowledgeMemberships` el de Dojo
  (`AUTHOR` o `EDITOR`). Son dos listas, no un rol más en la primera: así ninguna regla de Desk puede leer por error un rol de
  Dojo, y quien solo tiene Dojo nunca ve un ticket.
- **Qué puede hacer cada uno en Dojo** (`access`): sin rol en Dojo pero con uno en Desk, lee (`READER`); Autor escribe
  borradores; Editor también publica y archiva; el `PRODUCT_ADMIN` de Desk es `ADMIN` en Dojo sin otro rol.
- **Se otorgan y se quitan aparte.** Quitar el rol de Desk no toca el de Dojo, ni al revés, y borrar un producto quita los dos.
  Cada cambio queda en la auditoría (`identity.knowledge-role-granted`, `identity.knowledge-role-changed`,
  `identity.knowledge-role-revoked`).

### El rol Publicador de Tasuke Shirase ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §9)

- **Es de la organización, no de un producto.** `Agent.bulletinPublisher` es una marca, como la de administrador. No está en
  ninguna de las dos listas de roles, así que ninguna regla de Desk ni de Dojo la lee: no abre tickets, contactos ni
  configuración.
- **La da y la quita el administrador de la organización,** nunca sobre su propia cuenta. Queda en la auditoría
  (`identity.bulletin-publisher-granted`, `identity.bulletin-publisher-revoked`).
- Quien administra la organización ya puede hacer lo mismo sin tenerla (`mayPublishBulletins`). Un token de acceso personal no
  la lleva.

### Componentes y grupos de Tasuke Shirase ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §3)

- **`ServiceCatalog` es uno por organización** y guarda los grupos (`ComponentGroup`) y los componentes (`ServiceComponent`),
  con su orden. Un grupo no es un producto ni un grupo de productos: es un sistema que la organización ofrece.
- **Nombres:** el del grupo es único en la organización; el del componente, dentro de su grupo. No distinguen mayúsculas ni
  acentos. Hasta 20 grupos, 30 componentes por grupo y 30 sin grupo.
- **Dónde se ve** (`visibility`): en todos los widgets (`ALL`, también los que se agreguen después) o en algunos (`SOME`). Lo
  decide el grupo para todos sus componentes; uno sin grupo decide el suyo. Un widget es el de un producto o el de un grupo de
  productos con la identidad de sus clientes configurada.
- **Nunca se elige por descuido:** con más de un widget hay que decirlo al crear (`VISIBILITY_REQUIRED`). Con uno solo se
  guarda ese, no `ALL`. Si se elimina el único widget elegido, no se ve en ninguno.
- **Solo el administrador de la organización los define.** Los ve quien tenga un rol en Desk y el Publicador.
- Un grupo con componentes no se elimina.
- **Un componente que nombra algún comunicado se archiva al eliminarlo**, también si es un borrador, uno descartado o uno cerrado.
  Deja de ofrecerse y de contar para los límites, su nombre queda libre y los comunicados que lo nombran lo siguen mostrando a
  los mismos clientes. Eliminarlo y nombrarlo en un comunicado al mismo tiempo no se cruzan (`findToName`). Un grupo al que solo
  le quedan archivados se archiva con ellos al eliminarlo.
- **Su estado sale de los comunicados abiertos** (`ComponentState`), del más leve al peor: `OPERATIONAL`, `MAINTENANCE` («En
  mantención», mientras su mantención está «En curso»), `DEGRADED` («Con problemas») y `DOWN` («Caído»). Una mantención
  «Programada» no lo cambia. El de un grupo es el peor de los suyos. `OPERATIONAL` significa sin problemas informados, no medido.

### Comunicados de Tasuke Shirase ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §2)

| Tipo (`kind`) | Para qué | Etapas | La que lo cierra |
|---|---|---|---|
| Incidente (`INCIDENT`) | Algo falla ahora | `INVESTIGATING`, `IDENTIFIED`, `MONITORING` | `RESOLVED` |
| Mantención (`MAINTENANCE`) | Un corte previsto, con inicio y fin | `SCHEDULED`, `IN_PROGRESS` | `FINISHED` |

- **`Bulletin`** es un agregado por comunicado, con sus actualizaciones adentro (hasta 200). El tipo se puede cambiar mientras es
  un borrador; una vez publicado, no. Solo un incidente dice «Con problemas» o «Caído» de cada componente.
- **Nace como borrador**, que solo ve el panel. Solo el título es obligatorio, y se puede cambiar o descartar. Una organización
  guarda hasta 100 borradores. Los comunicados abiertos no tienen tope: se leen siempre todos.
- **Un borrador descartado queda en el historial** como estaba, con quién lo descartó y cuándo (`discarded`). No se cambia, no se
  publica ni se descarta de nuevo (`BULLETIN_DISCARDED`), y ningún cliente lo ve. No es un evento: nadie de afuera supo de él.
- **Publicar pide un componente vigente y el primer mensaje,** que queda como primera actualización. Un incidente sin hora de
  inicio toma la de publicación; una futura se rechaza. Una mantención pide además su inicio y su fin, y que no haya terminado.
- **Cada actualización** lleva una etapa y un texto, y se suma a las anteriores. Las etapas van en cualquier orden, también hacia
  atrás. Un borrador no puede empezar en la que cierra, y una mantención nace siempre «Programada».
- **Uno cerrado** no recibe más actualizaciones ni se vuelve a abrir: si vuelve a fallar, es otro incidente. Sus textos se pueden
  corregir. Una mantención que no se va a hacer se cierra con «Terminada» y un texto que lo diga.
- **Nada de lo publicado se borra.** Corregir el texto de una actualización la marca con `editedAt` («Editada»). El título, los
  componentes, las empresas y el horario se pueden cambiar mientras está abierto; de uno cerrado, solo el título. El fin de una
  mantención puede pasar y quedar, pero no se cambia por otro que también pasó. Todo queda en la auditoría.
- **Cada cambio nombra la versión que leyó.** Si otra persona lo cambió antes, no se guarda (`CONCURRENT_MODIFICATION`): dos
  personas no les dicen lo mismo dos veces a los clientes.
- **Cuándo es una mantención** (`schedule`): su inicio (`startsAt`), su fin (`endsAt`, posterior al inicio) y desde cuándo la ven
  los clientes (`visibleFrom`, nunca después del inicio; `null`, desde que se publica). Si empieza antes de ese día, la ven desde
  que está «En curso».
- **Ninguna hora cambia la etapa:** lo dice una persona. Al llegar el inicio de una que sigue «Programada», o el fin de una que
  sigue abierta, el panel se lo recuerda a quien la publicó (`MAINTENANCE_DUE`), nunca a un cliente. Si el horario cambió, el
  recordatorio anterior no dice nada.
- **A quién le llega** (`audience`): a todas las empresas (`ALL`) o solo a algunas (`SOME`, hasta 500). La empresa es la que Tasuke
  tiene hoy del contacto: la cambian el claim `company` que firma su producto y quien lo administra
  ([ADR-0032](adr/0032-contactos-resolucion-y-administracion.md)), nunca la petición. Un contacto sin empresa ve solo los que son
  para todas. Un borrador puede decir «solo algunas» sin elegir ninguna, pero así no se publica.
- **Qué ve un cliente** (`ListCustomerBulletins`): los comunicados publicados que son para su empresa y tienen algún componente
  visible en **el widget de su token**, abiertos o cerrados en las últimas 24 horas. Primero los incidentes abiertos, después los
  resueltos, las mantenciones por su inicio y las terminadas. De cada uno, solo los componentes que ese widget muestra, y el
  nombre del grupo solo si el widget muestra más de un grupo. Nunca quién lo escribió, un borrador, otro widget, un producto, si
  es solo para algunas empresas ni desde cuándo se ve. Una mantención que se cierra antes de su día no se ve nunca.
- **Lo publicado sigue la visibilidad de hoy.** Mover un componente a otro grupo, o sumar un widget, muestra ahí los comunicados
  que ya lo nombran, con el mismo texto. El panel lo avisa antes de guardar.
- **«Me pasa lo mismo»** (`MarkAffected`, §4) lo dice un contacto, una sola vez, de un incidente abierto que su widget le
  muestra: ni de una mantención, ni de uno resuelto, ni de uno que no es para él. No abre un ticket ni promete una respuesta.
  Se guarda en el documento del contacto (`affectedBy`: qué incidente y cuándo), sin cambiar su versión. **No es un evento:** ni
  el outbox ni la auditoría se borran con los datos de una persona.
- **Cuántos son lo sabe quien ve los comunicados; quiénes son, solo la mesa de ayuda** de un producto que conoce a ese contacto
  (`ListAffectedCustomers`): su nombre, su empresa y cuándo lo dijo, nunca su correo. Publicar no lo da, ni ningún rol. El
  cliente no ve cuántos son.
- **A los 90 días del cierre se olvida quiénes eran** (`ForgetAffected`, una tarea que se programa al cerrarlo; §10). Antes se
  escribe en el comunicado cuántos fueron (`affectedTotal`), que es lo único que queda.
- **Un ticket se vincula a un comunicado** (`Ticket.bulletinId`, §5), a uno como máximo: vincularlo a otro lo reemplaza. Lo hace la
  mesa de ayuda dueña del ticket (`ChangeTicketBulletin`), o el ticket nace vinculado cuando el cliente escribe por un comunicado
  que su widget le muestra (§4). Es un vínculo propio, no el de «relacionado», y puede reunir tickets de varios productos. No
  mueve el estado del ticket, sus relojes ni sus mensajes, y el cliente no recibe nada. Al mover el ticket a otro producto, el
  nuevo conserva el vínculo; al dividirlo, no.
- **Cuántos hay vinculados lo sabe quien ve los comunicados; cuáles, solo quien ve esos tickets.** Los descartados no se cuentan.
  El detalle dice también cuántos son de cada producto y cuántos de ellos siguen abiertos (`linkedProducts`), porque cada
  mesa de ayuda responde los suyos. Publicar, actualizar o resolver un comunicado no responde ni cierra ninguno.
- **Los eventos llevan ids, etapas y el horario,** nunca el título ni el texto: `bulletins.bulletin-published`,
  `bulletins.bulletin-updated`, `bulletins.update-corrected`, `bulletins.bulletin-changed` y `bulletins.bulletin-closed`.

### La conexión con el monitoreo ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6 y §7)

- **`MonitoringConnection`** es una por herramienta (`tool`: `NEW_RELIC`, `DATADOG`, `GRAFANA`, `ALERTMANAGER` u `OTHER`) y es de
  la organización. Tiene un nombre y, solo en Grafana y Alertmanager, la etiqueta que nombra al servicio (`serviceLabel`, por
  defecto `service`). Hasta 20 en uso: las revocadas no cuentan.
- **Su clave solo sirve para enviar señales.** Al cambiarla, la anterior sirve 24 horas más, o hasta que alguien la corta; nunca
  sirven más de dos. Quien la cambia dice cuál ve: si alguien la cambió antes, no pasa nada, porque otro cambio dejaría sin clave
  a la herramienta. Revocar la conexión termina con las dos y no se deshace: se conecta otra.
- **La crea, la cambia y la revoca solo el administrador de la organización.** La ve quien publica (`MonitoringPolicy`).
- **`MonitoringSignal`** es lo que envió la herramienta: qué alerta (`alert`: el hash de su identificador, que la distingue de las
  demás, y el identificador recortado), qué pasó, con la palabra de la herramienta (`word`), lo que significa aquí (`kind`:
  `FIRED` o `RECOVERED`) y qué servicios nombra. No es un agregado ni un evento: se guarda 7 días y se borra sola.
- **Ninguna se rechaza por lo que dice.** La que no sirve se guarda con el motivo (`ignored`): `UNKNOWN_WORD` (una palabra que no
  conocemos), `NO_SERVICE` (se disparó y no dice qué servicio falla), `UNREADABLE` (no se entiende el mensaje) o `TOO_LARGE` (pasa
  del tamaño máximo, así que nadie lo leyó). A una que se recuperó no le hace falta un servicio, porque su alerta ya dice cuál es.
- **Es texto de otro, sin confianza, y es interno** (reglas de oro 2 y 7). El panel lo muestra como texto simple a quien publica.
  Nunca va a un cliente, a un evento, a la auditoría ni a los registros.
- **`MonitoredService`** (§7) dice qué nota un cliente cuando falla un servicio del monitoreo: tiene el nombre que le da la
  herramienta y los componentes que afecta (`componentIds`), que pueden ser varios. Es de la organización, que tiene hasta 1000. Dos
  nombres que solo se distinguen por las mayúsculas son el mismo servicio.
- **Una alerta que se dispara agrega los servicios que nadie conocía,** sin componente, y anota en todos los que nombra cuándo
  llegó y por qué conexión. Con los 1000 ocupados, la señal se guarda igual y el servicio nuevo queda fuera.
- **Eso lo hace una tarea aparte** (`ProcessMonitoringSignal`, `bulletins.process-monitoring-signal`), que se programa en la misma
  transacción que guarda la señal: quedan las dos o ninguna. Las de una organización corren de a una, en el orden en que llegaron, y
  repetir una no cambia nada. Se reintenta durante un minuto y medio; una que no se pudo hacer deja pasar a la siguiente.
- **Quien publica dice qué componentes afecta cada uno.** También puede agregarlo antes de su primera alerta, y quitarlo: la próxima
  alerta que lo nombre lo trae de vuelta, sin componente. Si se eliminan o se archivan todos sus componentes, vuelve a esperar uno.
- **Su nombre es interno:** nunca va a un cliente, a un evento, a la auditoría ni a los registros.
- **Una alerta que se dispara prepara, y una persona publica.** Prepara un incidente en borrador (`Bulletin.prepare`): en
  «Investigando», para todos los clientes, desde que llegó la alerta, con los componentes de sus servicios y sin su impacto, que la
  alerta no sabe. El título y el mensaje son prudentes y salen solo de los nombres de esos componentes; si no hay ninguno, quedan
  vacíos. No lo escribió nadie (`createdBy: null`). Ninguna señal publica, cierra ni cambia lo que ven los clientes.
- **Lo que falla junto va en un solo incidente.** La alerta se suma al más nuevo que nombra uno de sus componentes: un borrador, de
  quien sea, o uno publicado que sigue abierto; nunca a una mantención. Si ninguno lo nombra, al más nuevo que ya reúne una alerta
  del mismo servicio, salvo que una persona haya dicho que lo que afecta no es parte de ese incidente.
- **`MonitoringAlert`** es una alerta en su incidente: de qué conexión es, qué servicios nombró, cuándo se disparó por primera y por
  última vez, cuántas veces, y cuándo se recuperó. Su identificador vale en su conexión y mientras el incidente sigue abierto;
  después, el mismo es otra alerta. Queda guardada mientras exista el comunicado.
- **Lo que se sabe de todas** (`IncidentAlerts`: cuántas son, cuántas siguen activas, de qué conexiones y servicios) va en el
  documento del comunicado, pero no en el agregado: no mueve la versión, así que a quien está escribiendo cuando una alerta se
  repite o se recupera no se le pide que empiece de nuevo.
- **Lo lee cualquier rol de Desk, con el comunicado** (`BulletinAlerts`): qué conexiones avisaron, qué servicios, cuántas alertas
  siguen activas y las últimas 100 una por una. Lo que lee un cliente se arma del agregado, así que no puede traer nada de esto.
- **Un componente que trae una alerta y el incidente no nombra, se sugiere** (`suggestions`): mientras esa alerta sigue activa y el
  incidente abierto o en borrador. Una persona lo agrega o lo ignora (`IgnoreSuggestedComponent`). El ignorado no se vuelve a sugerir
  en ese incidente, aunque lo traiga otra alerta, y no cambia lo que dice el comunicado ni su versión. Quitar un componente que una
  alerta activa trae también lo ignora; quitar uno cuya alerta se recuperó no, porque puede volver a fallar. De uno que el incidente
  nombra, o que ninguna de sus alertas trae, no se guarda nada.
- **Varios borradores se juntan en uno, o se suman a un incidente publicado** (`JoinDrafts`), cuando una persona ve que son la misma
  falla. El que queda reúne los componentes y las alertas de todos, y la próxima señal de cualquiera va a él. Lo que escribió una
  persona en él no cambia, y lo que no escribió nadie se rehace. En uno publicado nada cambia para los clientes: se sugieren los
  componentes que traen esas alertas. Lo que nombra o tiene sugerido un borrador que se va se sugiere aunque en el que queda se haya
  ignorado, y lo que se ignoró solo en el que se va se vuelve a sugerir, porque se dijo de otro incidente. Los otros quedan como
  estaban, con el incidente al que fueron (`discarded.into`), y no están en ninguna lista. Ningún evento lo dice.
- **De varios borradores queda el que más trabajó una persona:** el que alguien escribió no entra en uno que preparó el monitoreo,
  ni el que alguien guardó entra en uno que nadie tocó. Se perderían sus palabras, y el que preparó el monitoreo se descarta solo.
- **Mientras nadie guarda ese borrador, sigue al día solo** (`untouched`): suma los componentes de las alertas que llegan y rehace
  el título y el mensaje. Cuando así cambia lo que dice, su versión se mueve: quien lo tenía abierto no guarda, publica ni descarta
  encima de algo que no vio. Desde que una persona lo guarda, ninguna señal cambia lo que escribió.
- **Un borrador con alertas es siempre un incidente,** también el de una persona: una mantención no recibe alertas, así que nadie se
  enteraría de que se recuperó.
- **Quien publica se entera cuando un borrador empieza a tener alertas activas** (`AnnounceDraft`, `INCIDENT_DRAFTED`): cuando una
  alerta lo prepara, cuando la primera se suma al que escribió una persona, y cuando vuelve a fallar después de una hora con todas
  recuperadas. No por cada alerta ni por sus repeticiones, ni por un incidente publicado, que los clientes ya conocen. El aviso dice
  qué falla con el nombre que leen los clientes (hasta cuatro componentes), de qué grupo y desde cuándo; en Slack, solo que hay un
  borrador por revisar.
- **Descartar un borrador calla sus alertas.** No preparan otro hasta que se recuperan y vuelven a fallar, o hasta que pasan 24
  horas sin repetirse.
- **Un borrador recuperado que nadie publicó se descarta solo** 24 horas después de que se recupera la última de sus alertas
  (`DiscardRecoveredDraft`, una tarea que se programa al recuperarse) y queda en el historial, sin nadie que lo haya descartado
  (`discarded.by: null`). Vale también para uno de una alerta que una persona guardó; nunca para uno que escribió una persona. Si
  una alerta vuelve a fallar antes, se queda.
- **Hasta 50 borradores de alertas sin publicar** (`MAX_PREPARED_DRAFTS`), aparte de los 100 de las personas. Cuando no hay lugar,
  la señal lo dice y la próxima vez que se repita la alerta se prueba de nuevo.
- **Con todas sus alertas recuperadas, un incidente publicado sugiere «En observación».** Solo lo sugiere: una persona publica la
  actualización, y una persona lo cierra.
- **Cada señal guarda lo que hizo** (`outcome`): preparó un borrador (`DRAFTED`), se sumó a un incidente (`JOINED`), se repitió en el
  suyo (`REPEATED`), no hizo nada porque su borrador se descartó (`SILENCED`), dijo que la alerta se recuperó y cuántas siguen
  activas (`RECOVERED`), era la última activa de un incidente publicado y sugirió «En observación» (`SUGGESTED_MONITORING`), no
  encontró un incidente abierto (`NOTHING`) o no tuvo lugar (`NO_ROOM`). Una que repite una tarea ya hecha no hace nada: lo que hace
  y que lo hizo se guardan juntos.
- **Los eventos llevan ids y el prefijo de la clave,** nunca un nombre: `bulletins.monitoring-connection-created`,
  `bulletins.monitoring-connection-changed`, `bulletins.monitoring-connection-key-rotated`,
  `bulletins.monitoring-connection-previous-key-ended` y `bulletins.monitoring-connection-revoked`; y, con los ids de los
  componentes, `bulletins.monitored-service-added`, `bulletins.monitored-service-assigned` y `bulletins.monitored-service-removed`.
  Un servicio que llega en una alerta no tiene evento, porque nadie decidió nada.

### Las páginas de estado ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §8)

- **`StatusPages`** es una por organización y tiene todas sus páginas públicas, porque una dirección es de una sola. Cada una es la
  de un grupo de componentes o la general (`groupId: null`), y viene apagada.
- **Se encienden por separado** (`SwitchStatusPage`). La general muestra los grupos que tienen la suya encendida. Los componentes sin
  grupo no tienen página: salen en la general cuando se encienden todos juntos (`showsUngrouped`).
- **Muestra solo lo que se dijo a todos los clientes** (`statusPageContent`). Un comunicado para algunas empresas no aparece, ni
  cambia el estado de un componente. Uno que afecta a otros sistemas nombra solo los componentes de esa página.
- **No mira en qué widgets se ve un componente** (`visibility`): son dos decisiones distintas.
- **Shirase lo dice donde dice quién ve algo.** De un comunicado, qué páginas lo muestran, también antes de publicarlo
  (`statusPagesOf`, con la misma regla de la página). De un componente, si la de su grupo está encendida.
- **Sin componentes en uso, responde como una apagada.** Eliminar o archivar un grupo se lleva su página y libera su dirección.
- **La dirección termina en `slug`,** de 1 a 60 letras minúsculas sin acento, números o guiones, sin un guion en las puntas. Se
  propone a partir del nombre del grupo (la general, `general`), con `-2` si otra ya lo tiene, y se guarda al encender la página o
  cuando alguien lo elige. Desde ahí, renombrar el grupo no lo cambia.
- **Puede tener un dominio (`domain`), de los que agrega quien opera la instalación** (`STATUS_PUBLIC_URLS`): para ella sola
  (`alone`), o con su `slug` al final cuando lo comparte.
  - Se propone el que tiene el nombre del grupo en alguna de sus partes, sin contar la última. Si ninguno lo tiene, el primero de la
    lista: con su final, y sin él para la general.
  - Conserva siempre su `slug`, así que su dirección sin dominio también lleva a ella. Si el dominio deja de estar en la
    instalación, responde en esa hasta que vuelva.
- **Una dirección es de una sola página.** Pedir la de otra que está encendida es un 409. La de una apagada sí se puede tomar, y esa
  otra empieza de nuevo con la que se le proponga.
  - Tampoco dos páginas encendidas muestran el mismo `slug`, aunque estén en dominios distintos. El panel dice cuál lo usa.
  - Una que tiene un dominio para ella sola no muestra su `slug`, así que no lo reserva. Si otra lo pide, se le da, y la primera
    sigue en su dominio y guarda el siguiente libre (`ventas-2`). La dirección sin dominio que terminaba así pasa a abrir la otra, y
    el panel lo dice antes de guardar.
- **Las direcciones anteriores llevan a la nueva** (`ChangeStatusPageAddress`): las últimas 10 con dominio y las últimas 10 sin él,
  mientras la página esté encendida y tenga algo que mostrar. Una página con dominio tiene las dos, así que cambiar su final deja
  dos anteriores. Una propuesta nunca toma una de ellas; un administrador sí puede dársela a otra página, y entonces lleva a esa.
- **Todas dicen la hora en la misma zona** (`timeZone`). La primera que se enciende trae la del navegador de quien lo hace.
- **Todas cuentan igual los últimos 90 días** (`history`): `LIST`, una lista por mes, o `BARS`, que suma un cuadro por día y por
  componente (`daysOf`). El panel recomienda las barras mientras haya una conexión de monitoreo en uso (`monitored`).
  - Son 90 días de calendario en la zona de la página, con hoy incluido (`isStillTold`). La lista muestra lo que terminó en uno de
    ellos, y un cuadro, lo peor que se informó ese día.
  - Un comunicado marca todos los días que duró, con el impacto que dice ahora: no se guarda cuál tenía cada día.
  - Una mantención cuenta desde que empezó de verdad, y una que nunca se hizo no marca ninguno.
- **Solo las cambia la administración de la organización.** Los eventos llevan ids, nunca un nombre ni una dirección:
  `bulletins.status-page-turned-on`, `bulletins.status-page-turned-off` y `bulletins.status-page-address-changed`, con el grupo
  (`null`, la general); y `bulletins.status-pages-configured`, con lo que cambió.

### Artículos de Tasuke Dojo ([ADR-0170](adr/0170-academia-para-clientes.md) §1)

- **`Article`** es de un producto y tiene un contenido (`title`, `summary`, `text` en Markdown, `topicIds`, `language`: `es` o
  `en`) en dos lugares: `draft`, lo que se escribe, y `published`, lo que leen los clientes. `published` existe solo en estado
  `PUBLISHED`; `draft` falta solo en un publicado sin cambios pendientes.
- **Estados.** `DRAFT` → `PUBLISHED` → `ARCHIVED`. Archivar guarda el contenido y los clientes dejan de verlo; restaurar vuelve a
  `DRAFT`, nunca directo a publicado. Un artículo no se elimina: solo se va con su producto.
- **Editar lo publicado crea un borrador al lado.** Los clientes siguen leyendo la versión publicada hasta que un editor publica
  el borrador. Descartarlo deja el artículo como está publicado.
- **Versiones.** Cada publicación guarda su contenido con un número que no se repite, tampoco después de archivar
  (`ArticleVersionRepository`). Se leen con permiso de Autor.
- **Qué hace falta.** Un borrador solo necesita título. Publicar pide resumen, texto y, si el producto tiene temas activos, al
  menos uno. Máximos: título 120 caracteres, resumen 300 en una línea, texto 50.000 (entra la transcripción de un video de 30
  minutos), 20 temas y 1000 artículos por producto.
- **Texto.** El mismo Markdown cerrado de los mensajes, más dos bloques: tablas (hasta 8 columnas, sin alinear, con la primera
  fila como encabezado) y avisos (`> [!NOTE]`, `> [!TIP]` y `> [!WARNING]`: Nota, Consejo y Atención). Los dos van solos, nunca
  dentro de una lista, una cita u otro aviso. Un artículo no lleva archivos.
- **Imágenes (`ArticleImage`).** Son del producto: un artículo las nombra por su id y cada una lleva un texto que dice qué
  muestra. PNG, JPEG, WebP o GIF, hasta 5 MB, y hasta 50 por artículo. Se guarda una copia en WebP, sin los metadatos del
  archivo. Una que se mueve queda como WebP animado, con un botón para pausarla (ADR-0179 §9). Con lectura solo se ve la que muestra un artículo publicado. La que ningún borrador, publicación ni versión
  nombra se borra a los 7 días.
- **Pantalla (`ArticleScreen`, [ADR-0189](adr/0189-de-un-articulo-a-la-pantalla-que-explica.md)).** Cada idioma puede llevar en `screen` la
  pantalla del producto que explica: `name`, una línea de hasta 40 caracteres, y `url`, `https` de hasta 500, sin usuario ni contraseña.
  Van los dos o ninguno. El cliente la ve solo en el portal, en «Hazlo ahora».
- **Video (`ArticleVideo`, [ADR-0179](adr/0179-un-video-por-articulo.md)).** Un artículo lleva uno, opcional, que el cliente ve
  entre el resumen y el texto ([ADR-0181](adr/0181-titulo-sobre-el-video-del-articulo.md)). También es del producto. El artículo lo guarda en `video`, con su portada, que es una imagen como las
  demás. Es del idioma original y vale para todos. Un texto no puede nombrar un video.
  - **Versiones:** de una a tres (`1080p`, `720p` y `480p`), en MP4, que arma el navegador de quien lo sube sin agrandar el
    original. Duran hasta 30 minutos y pesan hasta 2 GB cada una.
  - **Pasos:** se anuncia (`StartArticleVideo`), cada versión se sube con una dirección temporal (`AddressArticleVideoUpload`)
    y queda listo cuando la API comprobó el tamaño y el tipo de todas (`CompleteArticleVideo`). Un artículo solo puede
    llevar uno listo.
  - **Subtítulos (`ArticleCaptions`):** cada idioma puede tener los suyos (`captionsId`): hasta 1200 líneas y 40.000 caracteres,
    solo texto. No cambian: corregirlos guarda otros, así lo publicado queda como estaba.
  - **Audio en otro idioma (`audioId`):** es otro video con la misma imagen (`pictureOf`) y otro sonido. El original usa el de su
    video.
  - **Si cambia el video,** los subtítulos y los audios que tenía dejan de mostrarse.
  - **Subtítulos generados (`CaptionGeneration`):** una persona los pide para un video, y el puerto `CaptionGenerator` se los
    encarga a un servicio. Quedan como un borrador junto al video, que alguien revisa. Si pasan 2 horas sin respuesta, se dan
    por fallidos. Sin un servicio conectado no se ofrecen.
  - **Dónde están:** el puerto `ArticleVideoStore` entrega direcciones, no archivos, y el artículo guarda solo el id. Sin un
    almacén configurado no se suben videos ni se ven los que ya había.
  - Quién lo ve y cuándo se borra es igual que en las imágenes, haya terminado de subirse o no.
- **Temas.** Solo se agregan temas activos del producto; uno que se archiva después se conserva. Eliminar un tema lo quita de los
  artículos, sin publicarlos ni cambiar quién los editó, y el diálogo dice en cuántos está.
- **Vigencia (§3).** Un artículo tiene una persona a cargo (`ownerId`; al crearlo, quien lo escribe) y, mientras está publicado,
  un día de revisión (`reviewOn`, `YYYY-MM-DD` en UTC). Publicar lo fija a 6 meses, y «Sigue vigente» (`RenewArticle`) también,
  sin crear otra versión ni cambiar quién lo editó: lo hace la persona a cargo o un editor. Un editor cambia la persona, entre
  quienes escriben en el producto, y el día, desde mañana y hasta dos años (`ChangeArticleReview`). Archivar quita el día.
- **Estado de la revisión.** `CURRENT`, `DUE` desde 14 días antes y `OVERDUE` pasado el día. Se calcula al leer, igual que «Sin
  responsable»: la persona a cargo se desactivó o ya no escribe en ese producto, y si recupera el rol vuelve a figurar. El panel
  avisa a cada persona lo que tiene por revisar, y a los editores, lo que no tiene responsable. Con lectura no se ve nada de esto.
- **Dos personas a la vez.** Cada cambio lleva la versión que la persona leyó: si el artículo cambió, 409
  `CONCURRENT_MODIFICATION`, y el panel conserva lo escrito y muestra lo guardado. Quién más lo tiene abierto es un aviso que
  dura 60 segundos sin renovarse, nunca un bloqueo. Si solo cambió la vigencia, el panel guarda igual, porque nadie escribió nada.
- **Idiomas ([ADR-0172](adr/0172-articulos-en-varios-idiomas.md)).** Un artículo tiene un idioma original (`language`) y puede
  sumar una versión en el otro (`translations`), con su título, resumen, texto, borrador y publicaciones. Lo demás es uno solo:
  temas, persona a cargo, revisión, estado, cursos, avance, examen e indicadores.
  - **El original va primero.** Una traducción se escribe cuando se quiera, pero se publica solo mientras el original lo está
    (409 `ARTICLE_NOT_PUBLISHED`). El idioma original no cambia mientras haya otra versión. Archivar quita todas, y
    `WithdrawArticleTranslation` retira solo la traducción, que queda como borrador.
  - **«Por actualizar»** (`outdated`): la traducción guarda qué publicación del original dice (`basedOn`), y se queda atrás
    cuando sale otra. Se pone al día al publicarla o con «Sigue al día» (`ConfirmArticleTranslation`). Solo lo ve el equipo, y
    ninguna de las dos cosas renueva la revisión.
  - **Un solo contador de publicaciones.** Cada versión guardada dice de qué idioma es.
  - **Dos personas pueden escribir a la vez**, una en cada idioma: solo choca quien cambia el mismo. El aviso de quién más lo
    tiene abierto también es por idioma.
  - **Qué lee el cliente:** el idioma que pide o, si no está publicado, el original. La respuesta dice en cuál llega y cuáles
    hay. Se busca en todos, y cada artículo aparece una sola vez.
- **Quién lee.** Con lectura (`READER`) solo existen los publicados: un borrador o un archivado es un 404, y nada dice que hay
  cambios pendientes.
- **La academia dentro del producto (`<tasuke-academy>`, §2 y §8).** Muestra a cada cliente lo publicado en su producto, o en
  los productos activos de su grupo, tenga o no encendidas las sugerencias.
  - **Secciones** (`GetAcademy`, `GetAcademySection`): los temas de primer nivel, por nombre, o los alias que el grupo ofrece,
    en su orden, con cuántos artículos tiene cada una; los artículos llegan al abrirla. Una sin artículos no aparece. Un
    artículo está en cada tema que nombra, salvo en el que contiene a otro que también nombra.
  - **Por dónde sigue** (`current` de `GetAcademy`): el primer curso sin terminar, entero, con los empezados antes que los
    demás. El inicio lleva a su primer artículo sin completar o, si solo falta eso, a su examen.
  - **Lo que encuentra el buscador** (`SearchAcademy`) trae un fragmento de cada artículo, de hasta 160 caracteres, que separa
    las palabras buscadas del resto (`excerptOf`). Es el resumen o, si alguna solo está en el texto, la línea que la dice.
    - Si la dice el video, y no el título ni el resumen, trae también esa línea y su segundo (`momentOf`, ADR-0187).
    - Trae además hasta tres cursos que lo dicen de sí mismos (`searchCourses`).
  - **Tema archivado:** sus artículos suben al tema activo más cercano que lo contiene. Si no hay ninguno, van en «Otros
    artículos» (`LOOSE_SECTION`); en un grupo, solo se encuentran buscando.
  - **Nombre de la academia** (`KnowledgeSettings.academyName`): opcional, de hasta 80 caracteres en una línea. Lo cambia el
    administrador del producto. Sin él, y para un grupo, la academia dice «Academia», y sin él no se emite un certificado.
  - **Dirección de la academia** (`KnowledgeSettings.academyUrl`): la página del producto que tiene la etiqueta. Es opcional,
    `https`, sin usuario ni clave y de hasta 500 caracteres. También la guarda el administrador del producto.
- **Cursos (`Course`, §5; ADR-0177 §1).** Un curso es de un producto y tiene título, descripción y una lista ordenada de artículos.
  - **Estados:** `DRAFT` → `PUBLISHED` → `ARCHIVED`, y restaurar vuelve a `DRAFT`. No se elimina: solo se va con su producto.
    Lo arma un editor.
  - **Cambiar uno publicado se ve enseguida:** no hay borrador al lado ni versiones. Debe conservar una descripción y al menos
    un artículo publicado (422 `INVALID_COURSE`, con `NONE_PUBLISHED` si no queda ninguno).
  - **Qué artículos.** Se agregan los del mismo producto que no están archivados, y uno que se archiva después sigue en la
    lista. Los clientes ven solo los publicados, así que un borrador aparece en el curso al publicarse. Un artículo puede estar
    en varios, y el orden guía, no bloquea.
  - **Idiomas (ADR-0172 §5).** El título y la descripción pueden estar también en el otro idioma, sobre la misma lista. Al
    cliente le llegan traducidos solo si están los dos; si no, en el original.
  - **Para quién es (`audience`, ADR-0178 §2).** Una línea opcional, en cada idioma. Solo informa. En un idioma en que falta no se
    muestra, y no hace falta para que el curso se lea traducido. Quien guarda sin mencionarla la deja como está.
  - **Imagen (`CourseImage`, ADR-0182 §2).** Una por curso, la misma en todos los idiomas: un dibujo de la galería (`DRAWING`, con su
    nombre y una de sus dos variantes de color, `FIRST` o `SECOND`; [ADR-0184](adr/0184-galeria-de-imagenes-de-los-cursos-por-categorias.md))
    o una imagen subida del producto (`UPLOADED`, con su id). Las categorías de la galería no son del curso. `null` es el dibujo automático, que no se guarda: lo decide
    `@tasuke/sdk` con el id del curso, y ahí están también los dibujos. Quien guarda sin mencionarla la deja como está. Mientras
    un curso la nombra, aunque sea un borrador o esté archivado, una imagen subida no se borra.
  - **Duración (`minutes`, ADR-0178 §1).** Es la suma de sus artículos publicados. La de un artículo son las palabras de su texto,
    a 200 por minuto, más lo que duran sus videos, y nunca menos de un minuto. No se guarda: se calcula de lo publicado, en el
    idioma en que se lee. El examen y las imágenes no cuentan. Una sección y una ruta suman
    del mismo modo.
  - **Secciones (`CourseSection`, ADR-0177 §2).** Opcionales, de un solo nivel. Cada una es un título, que puede estar también
    en el otro idioma, y una lista de artículos; no tiene id. Si las hay, cada artículo está en una sola y la lista del curso es
    la de las secciones una tras otra; una sección puede estar vacía mientras se escribe. El avance, el examen y el cierre leen
    la lista del curso, así que ordenar secciones no cambia el avance de nadie. Quien guarda sin mencionarlas las deja como
    están; si además cambian los artículos, se rechaza.
  - Máximos: título 120 caracteres (también el de una sección), descripción 300 en una línea, para quién es 120, 20 secciones y 50 artículos por
    curso y 100 cursos por producto, con los archivados.
- **Ruta de cursos (`LearningPath`, ADR-0177 §3).** Una lista ordenada de cursos de un producto, con título, descripción,
  idiomas y la opción de dar un certificado (apagada). No tiene artículos ni examen.
  - **Estados y quién la arma:** los de un curso, con la misma versión optimista y los mismos permisos. No se elimina.
  - Hasta 20 cursos, cada uno una vez, y 50 rutas por producto, con las archivadas. Un curso puede estar en varias, y el orden
    guía, no bloquea.
  - Publicarla, o guardarla publicada, pide una descripción y al menos un curso publicado (422 `INVALID_LEARNING_PATH`).
  - **Qué ve el cliente:** la publicada, con sus cursos publicados que tienen algo que leer; sin ninguno, no está. Archivar un
    curso no revisa las rutas que lo tienen: si era el último que se veía, la ruta sigue publicada y el cliente deja de verla.
  - **Se termina** al terminar todos los cursos que el cliente ve en ella, con el día del último, y queda terminada. Terminar un
    curso, por cualquier vía, termina las rutas en las que era el último; también que la ruta pierda un curso, que se archive
    uno o que se publique después (`SettleCourses`, por evento). Se borra con el avance de la persona.
- **Examen (`Exam`, §6).** Opcional, de un artículo o del final de un curso. Lo escribe un editor y viene apagado; mientras lo
  está, puede quedar a medio escribir.
  - **Preguntas:** de una opción correcta (`ONE`), de una o varias (`SEVERAL`) o de verdadero y falso (`TRUE_FALSE`). Está bien
    la que marca exactamente las correctas. En el de un curso, cada una dice en cuál de sus artículos se repasa; en el de un
    artículo, es ese mismo.
  - **Cómo se pide:** nota mínima (80 %), intentos por día (3) y orden al azar, encendido. «Por día» son las 24 horas que
    siguen a cada intento, así que ninguna zona horaria decide cuándo empieza.
  - **Se corrige en la API** (`AnswerExam`). Las respuestas correctas nunca llegan al navegador: quien no aprueba ve qué
    preguntas falló y dónde repasarlas, no cuál era la correcta.
  - **Lo guardado se ve enseguida.** Si en uno que ya se pedía cambia lo que pregunta o la nota mínima, pasa a ser otro
    (`number`): quien respondía el anterior recibe `EXAM_CHANGED` y no gasta un intento.
  - **Intentos (`ExamAttempt`):** cuándo fue, cuántas acertó, cuántas hacían falta y cuáles falló; nunca qué respondió. De ahí
    sale cuánta gente falla cada pregunta, sin nombres. Esa cuenta empieza de nuevo cuando cambia lo que la pregunta dice.
  - **Idiomas (ADR-0172 §6).** Las reglas y las respuestas correctas se dicen una vez, y cada pregunta puede sumar su texto y el
    de sus opciones en el otro idioma. El cliente lo recibe traducido solo si están todas; si no, entero en el original.
    Cambiar una pregunta deja atrás su traducción hasta que alguien la corrija o marque «Sigue al día». Traducir no crea otro
    `number`: nadie lo rinde de nuevo.
  - Máximos: 40 preguntas de 300 caracteres, de 2 a 6 opciones de 200, y 10 intentos por día.
- **Avance (`LearningProgress`, §5 y §10).** Qué completó cada persona en cada producto: los artículos, con el número de la
  publicación que leyó; los cursos y las rutas, con el día en que los terminó, y los exámenes que aprobó, con su
  número y el día.
  - **Completar** (`CompleteArticle`, «Marcar como leído») cuenta en todos los cursos que tienen el artículo. Repetirlo no
    cambia nada, salvo que haya una publicación más nueva: entonces guarda esa y su día.
  - **Vale para todos los idiomas.** Se guarda en cuál lo completó, y «Actualizado desde que lo leíste» mira ese. Lo que no lo
    dice, porque es anterior a ADR-0172, es del original.
  - **Con examen, completa quien lo aprueba:** «Marcar como leído» responde `EXAM_REQUIRED`, salvo a quien ya lo había
    completado. El de un curso se puede hacer en cualquier momento, y el curso se termina con sus artículos completados y el
    examen aprobado. Apagarlo lo termina para quien ya hizo el resto.
  - **Lo aprobado queda:** cambiar o apagar el examen no se lo quita a nadie.
  - **Un curso se termina** al completar todos sus artículos publicados, y queda terminado. Desde entonces la persona ve en
    él lo que completó, no lo que se suma. Si el curso pierde un artículo porque un editor lo quitó o porque se archivó,
    quien ya completó los demás lo termina (`SettleCourses`, por evento).
  - **«Actualizado desde que lo leíste».** Quien publica dice si el cambio importa (`changeMatters`), y el artículo guarda
    desde qué publicación (`mattersSince`). Lo ve quien completó una anterior, que lo conserva completado.
  - **Quién lo ve:** la persona, lo suyo; y los editores del producto, quién completó cada artículo, quién terminó cada curso y
    cada ruta y quién aprobó cada examen, con su nombre, su empresa, el día y el certificado que abrió
    (`ListArticleCompleters`, `ListCourseCompleters`, `ListLearningPathCompleters`, `ListExamPassers`). Su empresa, si el producto lo enciende («Avance por empresa», abajo).
  - **Queda hasta que se pida borrarlo**, sin vencer. Completar no es un evento, por la misma razón que una lectura.
- **Certificado (`Certificate`, §7).** Opcional: un editor lo pide en el examen de un artículo o en un curso o una ruta, y viene apagado.
  El de una ruta (`PATH`) se gana al terminarla, también antes de encenderlo, dice que la completó y no depende de los de sus
  cursos. Cada persona tiene como máximo uno de cada cosa. Prueba que su cuenta lo aprobó, no quién estaba frente a la pantalla.
  - **Qué dice:** el nombre de la persona, el título (en el idioma en que lo obtuvo), el nombre de la academia, el
    día en que lo aprobó o lo terminó, en la zona horaria del producto, y el número del examen (`examNumber`). Sin examen no hay
    número, y dice «Completó» en vez de «Aprobó». Nunca lleva el correo, la nota ni el nombre del producto; sí su logotipo.
  - **Se emite al abrirlo** (`OpenCertificate`). Antes se ofrece a quien ya hizo lo que lo da, también si lo hizo cuando la
    opción estaba apagada (`earnedCertificates`). Hacen falta la opción encendida y el nombre de la academia.
  - **Queda como se emitió**, aunque cambie el título, se apague la opción o se archive lo que lo dio.
  - **La firma se toma al emitirlo** (`signature`: `name` y `role`, o `null`) y queda, también cuando se corrige el nombre. Uno
    emitido sin firma no la tiene.
  - **El diseño no se copia:** es el de los ajustes del producto (`KnowledgeSettings.certificate`: `header`, `frame`, `medal`,
    `title` en `es` y `en`, y `signature`), así que los ya emitidos toman el nuevo. Mientras nadie lo personalice es `null`, y
    vale el marco clásico, con medalla, los títulos «Certificado» y «Certificate», sin firma y con el encabezado de «Páginas
    públicas». El título tiene hasta 40 caracteres, y el nombre y el cargo de la firma hasta 80, en una línea; un cargo sin
    nombre se rechaza.
  - **Para dibujarlo,** `ListCustomerCertificates` da de cada uno el nombre (antes de emitirlo, el que manda hoy el producto, o
    ninguno), el logotipo, el diseño, la firma (antes de emitirlo, la que tomaría; anulado, ninguna) y el enlace público. La
    respuesta de uno abierto agrega el QR de su dirección (`qr`: lado y trazo SVG), que la capa HTTP calcula.
  - **El nombre lo manda el producto.** Si manda otro, la persona puede volver a emitirlo, y cambia solo eso
    (`CorrectCertificateName`). Sin un nombre, o con un correo en su lugar, no se emite (409 `CERTIFICATE_NAME_MISSING`).
  - **Anularlo (`AnnulCertificate`) es para siempre.** Lo hace un editor, con un motivo de hasta 300 caracteres en una línea que
    solo lee el equipo. La persona ve que se anuló y cuándo, y no puede obtener otro por lo mismo.
  - **Queda hasta que se pida borrarlo**, con el avance de esa persona o con el producto.
  - **Enlace público, con dos llaves apagadas:** «Certificados con enlace público» (`KnowledgeSettings.sharesCertificates`), que
    enciende el administrador del producto, y «Es público», que decide la persona en cada uno
    (`ShareCertificate`; `CertificateLink`: `code` y `shared`). Con las dos encendidas, su página responde a quien tenga el
    enlace, sin cuenta (`GetCertificatePage`).
    - El código se crea la primera vez que lo hace público y no cambia. Apagar cualquiera de las llaves deja el enlace sin
      respuesta; encenderla otra vez lo recupera. Con el producto desactivado tampoco responde, porque su cliente no puede
      entrar a volverlo privado.
    - Un certificado anulado no se puede hacer público. Si ya lo era, su página dice que se anuló y cuándo, sin el nombre, y su
      persona todavía puede volverlo privado.
    - La página dice primero si es auténtico o si fue anulado, y después muestra la hoja del certificado, con el QR de su
      propia dirección mientras está vigente. Al imprimirla sale solo la hoja, apaisada.
    - Un enlace que no responde es siempre la misma página 404, sin el motivo.
- **Avance por empresa (§10).** Quien sigue la capacitación de su empresa ve en la academia, por nombre, qué completó o aprobó
  cada persona de ella, y cuándo (`ListCompanyPeople`, `GetCompanyPerson`). Los mismos hechos se ven por contenido (rutas,
  cursos y artículos): quiénes hicieron cada uno (`ListCompanySubjects`, `GetCompanySubject`).
  - **Hacen falta dos cosas:** que su producto lo diga en el token (`companyScope`, ADR-0023, que solo vale con una empresa) y que
    el administrador del producto encienda «Las empresas ven el avance de su gente» (`KnowledgeSettings.showsCompanyProgress`,
    apagado por defecto). Con el token de un grupo, ve lo de cada producto activo que lo encendió. Si el token nombra una empresa
    que no está registrada en Tasuke Desk, la marca no abre nada, aunque la persona ya tenga otra.
  - **De cada persona, solo los hechos:** la ruta, el curso o el artículo, el día en que lo completó y el día en que aprobó su examen. Nunca
    el correo, la nota, los intentos que no aprobó, qué respondió ni en qué va.
  - **Aparece quien hoy pertenece a esa empresa y completó o aprobó algo** de lo que hoy está publicado, también quien sigue la
    capacitación. A quien no hizo nada no se lo nombra: la lista no dice quién falta.
  - **Cuenta todo lo que hizo esa persona,** también antes de encenderlo o de llegar a esa empresa. Si cambia de empresa, deja de
    verlo la anterior desde que Tasuke Desk tiene la nueva: un token que nombra una que no está registrada no la cambia (ADR-0032).
  - **Por contenido** aparecen las rutas, los cursos y los artículos que alguien de esa empresa completó o aprobó, con cuántas
    personas lo completaron, cuántas aprobaron su examen y el último día. De las rutas, solo las terminadas que hoy se ven. Lo
    que nadie hizo no aparece.
  - Una persona de otra empresa, una que no hizo nada y una que no existe son el mismo 404. También lo son un artículo que nadie
    de esa empresa hizo y uno que no existe.
  - Encenderlo o apagarlo queda en la auditoría; leerlo, no.
- **Dirección para clientes (`CUSTOMER_PUBLIC_URL`, §8).** Opcional, una por instalación, con un nombre distinto del de esta. Ahí
  responden solo las páginas de los certificados y las de estado (ADR-0173 §8), con el logotipo que muestran, y un enlace que
  empieza con la dirección de la instalación lleva a ella. Sin ella, esas páginas responden en la dirección de la instalación.
- **«Insertar artículo» en una respuesta (§4 y §8).** `ListArticleLinks` da hasta 20 artículos publicados, cada uno con la
  dirección que lo abre en la academia del producto.
  - Van primero los del tema del ticket y los de los temas que lo contienen, y al final los que tienen la revisión vencida.
  - Con un texto, son los que encuentra el buscador de la academia. Ese texto se compara y se olvida.
  - Sin la dirección de la academia, o con el producto desactivado, no hay ninguno, y el panel no muestra el botón.
- **Buscador de la academia (§3 y §11).** `SearchAcademy` pregunta al puerto `ArticleSearch`, hoy en la memoria de la API.
  - Encuentra hasta 20 artículos que dicen al menos la mitad de lo buscado. Pesan más el título y las palabras que pocos
    artículos dicen, y la última puede estar a medio escribir.
  - Mira hasta 1000 palabras distintas de cada artículo. Uno con la revisión vencida baja, pero aparece.
  - Mira también lo que dicen los videos, con poco peso (`SpokenWordIndex`, ADR-0187). Las sugerencias no lo miran.
  - Lo que el cliente busca se trata como lo que todavía no envió: se compara y se olvida.
- **Sugerencias en el widget (§4).** Cada producto decide si las ofrece (`KnowledgeSettings.suggestsArticles`, apagado por
  defecto; lo cambia su administrador). Son hasta tres artículos publicados cuya revisión no venció. Van siempre primero los del
  tema elegido y los de los temas que lo contienen; lo que el cliente escribe los ordena, y trae otros del producto solo si el
  título o el resumen dicen una de sus palabras, o el texto dos. Se comparan sin acentos, mayúsculas ni terminaciones, hasta 300
  palabras por artículo y 60 de lo que escribe el cliente, en la memoria de la API y sin IA.
- **Lo que el cliente todavía no envió** no se guarda, ni aparece en un registro, una traza o un evento: viaja en el cuerpo de la
  petición, se compara y se olvida.
- **Qué lee un cliente.** Lo publicado en el producto de su token, o en cualquier producto activo de su grupo, con sus imágenes.
  No depende del ajuste de las sugerencias. Un borrador, un archivado y un artículo de otro producto son el mismo 404.
- **Lo que leyó (`ArticleReading`, §3 y §4).** Abrir un artículo guarda quién, cuál, dónde, cuándo y qué respondió, si lo hizo.
  - **Dónde** (`place`): en la consulta que escribía (`REQUEST`), que pregunta «¿Resolvió tu consulta?», o en la academia
    (`ACADEMY`), que pregunta «¿Te sirvió?».
  - Cerrarlo sin responder no es una respuesta, y una respuesta nueva reemplaza a la anterior.
  - Volver a abrirlo en el mismo lugar dentro de las 24 horas, sin un ticket de por medio, actualiza la misma lectura.
- **Junto al ticket.** Cuando el cliente abre uno, `knowledge` lo sabe por `ticketing.ticket-opened` y lo une a lo que leyó en
  las 24 horas anteriores en ese producto. Vale para cualquier canal y para un ticket de seguimiento, no para una solicitud
  interna ni para el que nace al mover o dividir otro. Lo que leyó en la academia también cuenta, y el ticket dice qué
  respondió con las palabras de cada pregunta. Lo ve quien puede leer el ticket; un rol solo en Dojo, nunca.
- **En la ficha del contacto.** Los últimos diez artículos que abrió en cada producto, cada uno una vez y como lo abrió la
  última vez, con su respuesta y si lo completó. Lo ve quien tiene un rol en Desk en ese producto, también `VIEWER`; un rol
  solo en Dojo, nunca (§10, decidido por el dueño del producto, 2026-12-25).
- **Indicadores (§3 y §4).** Los ve quien publica, desde Editor, por artículo y en total, en un periodo de hasta 366 días:
  - **Mostrado:** cada artículo, una vez por consulta que se escribe. Es una cuenta por artículo y hora
    (`ArticleShowingStore`), que no dice a quién.
  - **Abierto, «Sí» y «No»:** salen de las lecturas. Quien no respondió es la diferencia, y nunca cuenta como un «Sí».
  - **Las dos preguntas no se suman.** Lo abierto en la academia y su «¿Te sirvió?» van aparte (`academy`).
  - **Tickets después de leer:** los que siguieron a un artículo sugerido. Uno abierto después de varios cuenta en cada uno, y
    una sola vez en el total.
  - **Por mejorar** (`improvementSignsOf`, decidido por el dueño del producto, 2026-12-25): la API responde de cada artículo
    las señales que da, en este orden: `ANSWERS` (un tercio o más de las respuestas fueron «No», solicitudes y academia
    juntas), `TICKETS` (al menos 1 de cada 10 lecturas en una solicitud terminó en un ticket) y, sin importar el periodo,
    `REVIEW_DUE` (su revisión está a 14 días o menos) o `REVIEW_OVERDUE` (ya venció). Se comparan en números enteros y no hay
    mínimo de lecturas. Uno sin publicar no tiene revisión.
  - **Temas sin artículo:** los que tienen más tickets y ningún artículo publicado que los nombre. Que lo tenga el tema que
    los contiene no alcanza. Los tickets los cuenta `ticketing`, solo los que esa persona ve en la bandeja, y el panel junta
    las dos cosas: quien no tiene un rol en Desk en ese producto no ve esta parte.
- **Cuánto se guarda (§10).** 12 meses, con un índice TTL, las lecturas, los intentos de examen y la cuenta de lo mostrado.
  Antes, el administrador del producto borra todo lo de una persona, también su avance y sus certificados, desde su ficha en
  Contactos. Quien abre o completa un artículo, o hace un examen, aparece ahí aunque no abra ningún ticket: ese producto pasa a
  conocerlo (`knownInProductIds`, ADR-0057) antes de que se guarde nada. Una lectura no es un evento, porque el outbox y la
  auditoría no se borran con los datos de una persona. El borrado sí deja uno, `knowledge.reader-erased`, con los ids del producto y del contacto.
- **Eventos** (`knowledge.article-created`, `-updated`, `-draft-discarded`, `-published`, `-archived`, `-restored`, `-renewed`,
  `-review-changed`): ids, número de versión, día de revisión y quién actuó. Nunca el título ni el texto. Los de un curso
  (`knowledge.course-created`, `-updated`, `-published`, `-archived`, `-restored`) llevan solo los ids del curso y del
  producto. El de un examen (`knowledge.exam-changed`) lleva los ids del producto y de su artículo o su curso, su número y si
  está encendido, nunca una pregunta; responderlo no es un evento. Los de un certificado (`knowledge.certificate-issued`,
  `-reissued`, `-annulled`, `-shared`, `-unshared`) llevan los ids del certificado, del producto, del contacto y de su artículo o su
  curso, nunca el nombre, el motivo ni el código de su enlace. Los ajustes del producto registran `knowledge.settings-changed`:
  cuáles cambiaron (`keys`, con `certificate` para el diseño de los certificados), si el widget sugiere artículos y si los
  certificados pueden ser públicos, nunca el nombre de la academia ni un texto de sus certificados.
- **Portal de la academia** (`AcademyPortal`, [ADR-0176](adr/0176-portal-de-la-academia.md)): el sitio propio donde los clientes
  leen la academia. Es de un producto o de un grupo, y cada uno tiene uno solo, apagado al principio. Para encenderlo hacen
  falta un dominio de la instalación (`ACADEMY_PUBLIC_URLS` o la dirección para clientes), el nombre de la cuenta, la dirección
  de ingreso y la identidad de los clientes de ese producto o grupo. En un dominio hay un solo portal encendido. Mientras está
  encendido, no se pueden vaciar esos datos. El de un producto se llama como su academia; el de un grupo tiene su propio nombre.
  Lo administra quien administra el producto, o el administrador de la organización si es de un grupo. Su encabezado usa el color
  de la marca, salvo que tenga uno propio (`headerColor`, [ADR-0183](adr/0183-color-propio-del-encabezado-del-portal.md)), que
  solo cambia el portal. Se borra con su producto o con su grupo. Registra `knowledge.academy-portal-changed`: de quién es, qué cambió (`keys`) y si quedó encendido, nunca un
  texto, una dirección ni un dominio.
  - **La visita** va de «Entrar con …» a la vuelta del producto. Dura 15 minutos y termina solo en el navegador que la empezó: su
    número viaja al producto (`nonce`) y vuelve firmado. No se guarda; está en una cookie. El token de la vuelta sirve una vez.
  - **La sesión** (`PortalSession`) es de un contacto en un dominio, y dura 8 horas sin renovarse. Se termina con «Salir», al
    apagar el portal o al cambiar la identidad de los clientes. Guarda el contacto y, si el token lo dijo, la empresa que sigue;
    nunca su nombre ni su correo.

## Solicitudes sobre datos personales ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md))

El contexto `privacy` atiende lo que una persona pide sobre sus datos. Es de la organización, nunca de un producto.

- **`PersonalDataRequest`** es una solicitud, con número propio (`PRI-12`): qué pide (`kind`: `ACCESS`, `PORTABILITY`,
  `RECTIFICATION`, `ERASURE`, `RESTRICTION` u `OBJECTION`), el día en que lo pidió (`askedOn`), hasta cuándo responder
  (`dueOn`), cómo se comprobó la identidad y, si vino en un ticket, cuál.
  - **El plazo** es de 30 días corridos desde `askedOn`, o un mes si es menos; 2 días hábiles para congelar. Se extiende una
    sola vez, 30 días, con un motivo cerrado.
  - **Termina** respondida (`ANSWERED`) o rechazada (`REJECTED`) con un motivo cerrado. Al terminar olvida el nombre y el
    correo de la persona, y no se vuelve a abrir.
  - **Se ejecutan** el borrado (`ERASURE`), el archivo para ver los datos o llevárselos (`ACCESS`, `PORTABILITY`), el
    congelamiento (`RESTRICTION`) y la corrección (`RECTIFICATION`). Oponerse (`OBJECTION`) se registra y lo que pide se hace a mano.
- **El archivo** (`Disclosure`) vive en la solicitud: quién es la persona, lo que el responsable cuenta de los textos internos
  (`extract`) y el último archivo pedido (`DataFile`: `PREPARING`, `READY`, `FAILED` o `DELETED`).
  - **Se escribe en segundo plano** y queda en el almacén de adjuntos 7 días. Cambiar a la persona o el `extract` lo descarta, y
    cerrar la solicitud lo elimina. Después queda solo la prueba: fechas, cantidades y descargas. Desmarcar un
    contacto o una dirección vacía además el `extract`. Uno que en 6 horas nadie terminó queda `FAILED`.
  - **`PersonConversations`** cuenta los tickets como los lee su cliente. De un ticket ajeno va solo lo que escribió la persona,
    sin lo que citaba ni reenviaba, y no cuenta uno donde solo estaba en copia. De cada uno dice qué nombres y
    direcciones de otros hay que quitar de sus textos.
  - **`PersonDataSource`** es el puerto de los demás contextos: `contacts`, `satisfaction`, `knowledge` y `bulletins`.
  - **`InternalTextSource`** da al responsable lo que el equipo escribió (`ticketing` y `escalations`). Nunca llega al archivo, que
    solo dice cuántos textos quedaron fuera (regla de oro 2). Una solicitud interna (ADR-0110) es un texto interno del ticket del
    que nació, nunca un ticket de la persona.
- **El plan del borrado** vive en la solicitud: qué contactos y qué direcciones en copia son de la persona, qué tickets se
  conservan y por qué (`KeepReason`), y qué textos de tickets ajenos también se eliminan. Un ticket abierto lo bloquea,
  aunque se haya elegido conservarlo.
- **La ejecución** (`ErasureRun`) se confirma escribiendo el número. Empieza 24 horas después y hasta entonces se cancela. Es
  una tarea programada con un paso por contexto, que se puede repetir: `ticketing`, `escalations`, `satisfaction`,
  `knowledge`, `notifications` y `contacts`. Al final se busca otra vez a la persona, y no termina mientras quede algo.
- **`PersonalDataHolder`** es el puerto que cada contexto registra: elimina lo que guarda de una persona y dice cuánto le
  queda. `privacy` no conoce las colecciones de nadie.
- **El inventario** (`personal-data-inventory.ts`) declara qué guarda cada colección: nada personal, solo ids, datos de
  agentes o datos de clientes, con cuánto dura y quién la borra. Una prueba falla si falta una.
- **Un ticket borrado** (`Ticket.erasedAt`) conserva solo lo estadístico. No admite cambios, sea cual sea su estado
  (`TICKET_NOT_MODIFIABLE`, `ERASED`), y su contacto es la única «Persona eliminada» (`ERASED_PERSON`), la misma para todos.
- **Congelar** (§5) pone la marca `frozenAt` en el contacto y en cada ticket que abrió, con las solicitudes internas que nacieron de
  él.
  - **No admite cambios**, sea cual sea su estado (`TICKET_NOT_MODIFIABLE`, `FROZEN`). Lo que la persona escribe abre un
    ticket nuevo, como en uno `CLOSED`.
  - **Solo lo lee el responsable**, si su rol ya le dejaba. A los demás la API no les manda el contenido: dice `frozenAt` y
    `contentWithheld`, y de cliente pone a nadie. Tampoco lo encuentran por lo que oculta: contacto, empresa, etiquetas, campos
    ni texto. Un tablero lo cuenta sin su empresa ni sus campos.
  - **El permiso vale solo en el panel** (`outsideThePanel`): en Slack, para un asistente o en una tarea, el responsable es un
    agente más.
  - **El contacto tampoco cambia de empresa** (`CONTACT_FROZEN`), salvo por lo que dice su producto cuando la persona entra.
  - **Uno abierto que la persona aceptó**, o que abre después, lleva `freezesAtEnd`: se congela en el mismo cambio en que termina,
    antes de que lo vea una encuesta o una regla.
  - **`TicketFreezer` y `ContactFreezer`** son los puertos con que `privacy` pone y quita la marca.
- **Corregir** (§5) cambia el nombre, el correo o los dos de un contacto marcado, y la copia de cada uno de sus tickets, también
  los terminados y los congelados (`ContactCorrector`, `TicketCorrector`). Los mensajes no cambian. La solicitud dice en qué
  productos hay que corregirlo también, porque lo que diga el producto en el próximo ingreso reemplaza lo de aquí.
- **Las copias en Slack, Linear y Gmail** son tareas de la solicitud, una por destino, que alguien hace a mano y marca. No se
  puede responder mientras quede una.
- **El registro de eliminaciones** (`ErasureRegister`) permite repetirlas al restaurar un respaldo (`ReapplyErasures`, el rol
  `privacy reapply`). Tiene dos partes: la colección `erasure_register`, con lo que se eliminó en esta base, y un archivo en el
  almacén de adjuntos, con todo lo que se eliminó alguna vez. Lo que tiene el archivo y no la colección es lo que trajo un
  respaldo. Guarda ids y huellas, nunca una dirección. La importación de Zendesk y el correo entrante lo consultan para no
  traer de vuelta un ticket ni un mensaje.
- **Cuánto se guarda** (`DataRetention`, §6) es de la organización: meses de los tickets resueltos o cerrados, con uno propio por
  producto si hace falta, y meses de la auditoría, que nunca son menos que los del ticket que más dura. Los dos van de 1 a 120.
  Lo demás es fijo: tickets descartados y eventos entregados, 90 días; contactos sin tickets, 24 meses.
  - **Nada vence hasta que alguien lo guarda** (`configuredAt`), con la cantidad de tickets que alcanza. Si al guardar son más que
    los confirmados, no se guarda.
  - **`ApplyRetention`** es la tarea diaria. Va por lotes y en orden: tickets, contactos, eventos y auditoría. Uno que falla
    espera al día siguiente y no frena a los demás.
  - **Un ticket vencido** pasa por el mismo borrado que pide una persona, así que queda igual (`erasedAt`). No vencen los que un
    responsable conservó ni los de quien tiene una solicitud abierta.
  - **Un contacto** guarda su última actividad (`lastActivityAt`): escribir, o entrar al widget o a la academia.
- **Los eventos** (`privacy.*`) llevan ids, códigos y cantidades, nunca de quién son.

## Sesión del panel (ADR-0040)

`AgentSession` es un agregado del contexto de identidad que respalda el refresh token del BFF del panel. Guarda solo hashes de los tokens (el vigente y los retirados), la
identidad con la que se abrió (proveedor y sujeto), el vencimiento absoluto y el de inactividad, y si terminó antes de tiempo y por qué (`LOGOUT`, `AGENT_DEACTIVATED`,
`REUSE_DETECTED`, `AGENT_UNAVAILABLE`). No es un dato de negocio de los tickets: decide si un token es el vigente, uno retirado hace un momento (carrera benigna, 30 s) o un
reuso (robo), y emite `identity.agent-session-started` y `identity.agent-session-revoked` con ids y el motivo. Las reglas están en [ADR-0040](adr/0040-sesion-del-panel-con-refresh-en-el-servidor.md).

## Configuración por la API (slice 8b)

Decisiones donde los documentos no decían. Ninguna cambia un ADR vigente, salvo la lectura, que [ADR-0038](adr/0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) amplía respecto de [ADR-0036](adr/0036-lectura-de-agentes-y-empresas-para-product-admin.md). Las rutas están en [04](04-casos-de-uso.md).

- **Quién lee la configuración.** Todo agente con un rol (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`) en el producto lee su configuración: producto, equipos, estados, versiones del flujo,
  temas y los agentes que tienen un rol en él (ADR-0038). Cambiarla sigue siendo del `PRODUCT_ADMIN` del producto, y cómo verifica a sus clientes solo lo leen los administradores. La
  marca de plataforma sin membresía no la lee (ADR-0017) y un rol en otro producto tampoco. Los productos los leen además los administradores de plataforma, que los crean y otorgan sus roles, y el
  registro de empresas lo lee cualquier agente con un rol en algún producto (compartido por todos los productos y sin datos personales) y solo lo escribe el administrador de plataforma. La política responde antes de leer nada, así que un 403
  no dice si el producto existe; un equipo o un tema se leen por su propio id y de ellos sale el producto, así que ahí un ajeno distingue lo que existe de lo que no (dos ids
  imposibles de adivinar).
- **Qué se ve.** Los equipos dicen sus miembros por id de agente, nunca por nombre (los nombres los lee un miembro del producto con `GET /v1/products/:productId/agents`, en una vista reducida de id, nombre y si está activo: ADR-0038; y los administradores, con la vista completa: ADR-0036). Del cliente de un producto se
  ve el emisor, el **host** de las claves y los algoritmos, nunca la URL (su query puede llevar un secreto). Los temas se listan con los archivados, marcados. Los contactos
  no se leen ni se listan: ningún documento dice que un administrador pueda ver su correo o su nombre; solo se vinculan a una empresa (desde la ruta del contacto, o desde un ticket: ADR-0041). Su historial es el listado de tickets filtrado por `contactId` o por `companyId` (la empresa de la instantánea de cada ticket); no hay forma de buscar un cliente por nombre o correo. Desde [ADR-0057](adr/0057-lectura-de-contactos-en-el-panel.md) se listan, buscan y ven contactos en el panel (pendiente de implementar).
- **Los ids llegan como texto**, en cualquier capitalización, también en los cuerpos (un estado, un equipo, un agente, una empresa); un valor que no es un id es «no existe» sin
  repetirlo y sin llegar al almacén. Las aristas de una versión del flujo se normalizan igual antes de validarlas.
- **Versiones del flujo.** Publicar es el caso de uso de siempre: el grafo completo y la versión que se editó; si ya no es la vigente, 409. Los límites del cable son los del
  dominio (mil aristas; 100 caracteres en el nombre de un estado, un tema o un equipo y 200 en el de una empresa) salvo uno que el cable pone y el dominio no: a lo sumo 100 equipos por arista.
- **Nombres.** Los de estados, temas, empresas, equipos y productos son texto libre del administrador: se guardan en NFC y sin blancos en los bordes, su largo se mide en **caracteres** (los puntos de código de esa forma NFC, la misma unidad que cuenta el esquema de la API: un emoji o una letra con tilde escrita en dos partes cuentan uno; decisión de producto del 2026-10-09), y no van a eventos, auditoría ni logs. El asunto de un ticket sigue la misma regla (ADR-0039).
- **Eventos sin agregado.** El intercambio de tokens (ADR-0016) no cambia ningún agregado, así que registra su propio evento con
  un `EventRecorder` (la misma escritura del outbox, versión de agregado 0, con el contrato del evento validado antes de escribir):
  `identity.token-exchanged` (`agentId`, `provider`; actor el agente) cuando entra un agente activo. Ni el token ni el sujeto ni los
  claims van en él. Lo demás **no** se audita: un token que no verifica no prueba a nadie, y una identidad que el proveedor respaldó
  pero que ningún agente activo tiene (por ejemplo una persona dada de baja que intenta volver) es una cuenta del proveedor, no de
  Tasuke: cada intento sería una fila del outbox y otra de la auditoría, que duran meses (ADR-0191 §6), y cualquier cuenta del
  proveedor podría hacerlas crecer. Ambos casos quedan en el log con una razón constante (el segundo, además, con el nombre del proveedor) y limitados por
  tasa. El token se emite primero y el evento se registra después, de modo que la auditoría nunca afirma un token que no existió;
  si no se puede registrar, el fallo se propaga y no se entrega ninguno.

## Glosario español → código

| Español | Código |
|---|---|
| Ticket | `Ticket` |
| Mensaje / respuesta / nota interna | `Message` (`PUBLIC` / `INTERNAL`) |
| Mesa de ayuda | help desk (`Team.level === 1`, `Team.isHelpDesk`; una por producto, ADR-0025) |
| Equipo dueño del ticket | `Ticket.ownerTeamId` (equipo de nivel 1, ADR-0025) |
| Equipo especialista | specialist team (`Team.level >= 2`) |
| Nivel (de equipo) | `Team.level` |
| Rol de producto | `ProductRole` (`AGENT`, `SUPERVISOR`, `PRODUCT_ADMIN`) |
| Membresía (de producto) | `Membership` (`{ productId, role }`) |
| Administrador de la organización (antes «de plataforma», [ADR-0030](adr/0030-workspace-multi-tenant.md)) | `TENANT_ADMIN` (`Agent.tenantAdmin`, `ActorRef.tenantAdmin`; en `/v1` el campo sigue llamándose `platformAdmin`) |
| Derivación | `Escalation` |
| Suscripción (seguir un contacto o una empresa) | `CustomerSubscription` (`FollowCustomer`, `UnfollowCustomer`, aviso `SUBSCRIPTION_TICKET`) |
| Mensaje directo de Slack (de un aviso) | Slack direct message (`SLACK` en las preferencias de aviso, [ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md) §3) |
| Solicitud interna / dependencia | `TicketDependency` (`OpenInternalRequest`, origen `TicketSource.INTERNAL`) |
| Interlocutor (de una solicitud interna) | asignado actual del ticket de origen, o quien la abrió (calculado, ADR-0110 §5) |
| Derivar | `EscalateTicket` |
| Tomar derivación | `TakeEscalation` |
| Asignar derivación (también reasignar, ADR-0071) | `AssignEscalation` (evento `escalations.escalation-assigned`) |
| Soltar derivación (una persona, ADR-0071) | `ReleaseEscalation` (evento `escalations.escalation-released` con `releasedBy`) |
| Liberar derivación (al desactivar a quien la tomó, ADR-0065) | `Escalation.release` (evento `EscalationReleased`) |
| Redirigir derivación | `RedirectEscalation` |
| Devolver a mesa de ayuda | `ReturnEscalation` |
| Solicitar información | `RequestInformation` |
| Responder a la derivación (a una solicitud de información) | `ProvideEscalationInformation` |
| Resolver derivación | `ResolveEscalation` |
| Responder al cliente | `ReplyToCustomer` |
| Ticket relacionado / relacionar / desrelacionar | `TicketRelation` / `RelateTickets` / `UnrelateTickets` (eventos `ticketing.tickets-related`, `ticketing.tickets-unrelated`) |
| Respuesta común / deshacer la respuesta común | `CommonReply` (`SendCommonReply`, evento `ticketing.common-reply-requested`) / `CancelCommonReply` |
| Cancelar envío | `CancelReplyDelivery` |
| Respuesta rápida (de producto, de equipo, personal) | `CannedResponse` (`scope`: `PRODUCT`, `TEAM`, `PERSONAL`; [ADR-0080](adr/0080-respuestas-rapidas-por-producto.md)) |
| Estado / categoría de estado | `Status` / `StatusCategory` |
| Categoría (tema) de ticket | `Topic` (`topicId`; árbol de hasta tres niveles, ADR-0042) |
| Etiqueta (del catálogo del producto; del ticket; de la empresa, por producto) | `Tag` (`TagCatalog`; `Ticket.tagIds`, `ChangeTicketTags`; `company_tags`, `SetCompanyTags`; campo de lectura `companyTagIds`, [ADR-0091](adr/0091-etiquetas-de-tickets-y-empresas.md)) |
| Campo personalizado (definición) | `CustomFieldDefinition` (`key`, `label`, `type`, `fill`, `source`, `trust`, `defaultRule`, `visibleToCustomer`, `sharedWithIntegrations`; [ADR-0118](adr/0118-campos-personalizados-del-ticket.md)) |
| Catálogo de campos | `CustomFieldCatalog` (uno por producto; `AddCustomField`, `ChangeCustomField`, `ReorderCustomFields`, `ArchiveCustomField`, `RestoreCustomField`) |
| Campo de la organización / catálogo de campos de la organización | definición `AdoptableCustomFieldDefinition` / `OrganizationCustomFieldCatalog` (uno por organización; `AddOrganizationCustomField`, `ChangeOrganizationCustomField`, `ArchiveOrganizationCustomField`, `RestoreOrganizationCustomField`; [ADR-0120](adr/0120-catalogo-de-campos-de-la-organizacion.md)) |
| Adoptar un campo de la organización / dejar de usarlo | `AdoptOrganizationCustomField` (entrada con `scope: ORGANIZATION`; en varios productos, `AdoptOrganizationCustomFieldInProducts`) / `StopUsingOrganizationCustomField` |
| Tipo de campo | `type` (`TEXT`, `NUMBER`, `DATE`, `CHECKBOX`, `SELECT`, `MULTI_SELECT`) |
| Selección múltiple | `MULTI_SELECT` (valor: lista de `value` de opciones, `label`: lista de instantáneas) |
| Modo de llenado (manual / sugerido / de contexto) | `fill` (`MANUAL` / `SUGGESTED` / `CONTEXT`) |
| Origen de las opciones (estáticas / del sitio) | `source` (`STATIC` / `HOST`) |
| De dónde viene el valor (página / token firmado) | `trust` (`PAGE` / `TOKEN`, solo en un campo `CONTEXT`) |
| Opciones del producto en el token / contexto firmado | claims `tasuke_fields` / `tasuke_context` del token del cliente (ADR-0118 §7, §8) |
| Contexto del producto (desde la página o la API) | `context` de `OpenTicket`; atributo `context` y método `setContext` del widget |
| Valor sugerido por la página | atributo `field-values` y método `setFieldValues` del widget |
| Condición de campo personalizado (automatización) | condición `CUSTOM_FIELD` (`fieldId`, `operator`: `IS`, `IS_NOT`, `CONTAINS`, `GT`, `LT`) |
| Disparador «Cuando se modifican los campos» | evento de regla `CUSTOM_FIELDS_CHANGED` (de `ticketing.ticket-custom-fields-changed`) |
| Herencia de campos (al mover, dividir o abrir una solicitud interna) | valores compatibles copiados al ticket nuevo por `key`, `type`, `fill`, `trust` y `source` (ADR-0118 §11) |
| Oculto / Opcional / Obligatorio | `HIDDEN` / `OPTIONAL` / `REQUIRED` (regla de un campo) |
| Regla por defecto (de un campo) | `CustomFieldDefinition.defaultRule` |
| Regla por tema (propia, heredada, por defecto) | field rule de un nodo del `TopicTree` (`SetTopicFieldRule`; `ruleSource`: `TOPIC`, `INHERITED`, `DEFAULT`); «Volver a heredar» es `ClearTopicFieldRule` |
| Condición (entre campos) | `CustomFieldCondition` (campo que decide, valores y regla a la que sube; `raisedByCondition` en el formulario resuelto) |
| Formulario (del cliente; la página «Formulario») | customer form (`GET /v1/me/form`, `resolveCustomFieldForm`); página `/product/form` del panel |
| Valores de los campos (del ticket) | `Ticket.customFields` (`{ fieldId, key, type?, fill, trust?, value, label? }`; `ChangeTicketCustomFields` del agente, `ChangeMyTicketCustomFields` del cliente; evento `ticketing.ticket-custom-fields-changed`) |
| Contexto del sistema (página de origen, datos técnicos) | `Ticket.systemContext` (ADR-0118 §8) |
| Prioridad | `priority` (`LOW`, `NORMAL`, `HIGH`, `URGENT`) |
| Transición | `Transition` |
| Flujo | `Workflow` |
| Fuente de ingreso | `TicketSource` (`WEB`, `EMAIL`, `API`) |
| Grupo de productos | `ProductGroup` (colección `product_groups`; `Ticket.groupId`; atributo y cabecera `group-key`, [ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md)) |
| Miembro (de un grupo de productos) | `ProductGroup.members` (`AddProductGroupMember`, `RemoveProductGroupMember`) |
| Alias (de un grupo de productos) | `ProductGroupAlias` (`Ticket.aliasId`, `Ticket.aliasLabel`; `AddGroupAlias`, `RenameGroupAlias`, `ReorderGroupAliases`, `RemoveGroupAlias`; condición `ALIAS` de las reglas) |
| Campos obligatorios del cliente | `missingCustomerFields`: los campos obligatorios sin valor que solo la persona sabe (modo manual, con opciones que no manda el producto; [ADR-0145](adr/0145-pedir-por-correo-los-campos-que-faltan.md)); condición `CUSTOMER_REQUIRED_FIELDS` de las reglas |
| Solicitud de campos | `FieldRequest` (`field_requests`): qué campos se le pidieron por correo al cliente de un ticket, solo con ids, la fecha y hasta cuándo sirve su enlace (ADR-0145 §3, §9); el código del enlace se guarda solo como hash, en `field_request_links` del directorio global; el valor que se contestó desde el enlace recuerda la solicitud (`fieldRequestId`) y se puede reemplazar desde ese mismo enlace hasta que alguien lo cambie por otro medio ([ADR-0163](adr/0163-marca-y-paginas-publicas.md) §8); variables `{{ticket.missingFields}}` (la lista) y `{{ticket.missingFieldsLink}}` (el enlace) del aviso de una regla, o la marca `requestMissingFields` de una respuesta del agente (`ReplyDetails.fieldRequestId`, §8) |
| Alias no disponible | alias que el widget no ofrece: su producto está inactivo o su tema de nivel 1 está archivado (`ProductGroup.offeredAliases`, ADR-0116 §10) |
| Importación / ticket importado (desde otra mesa de ayuda, ADR-0078) | `ImportHistoricalTicket` (`Ticket.import`; `importedFrom` `ZENDESK`, `externalId` `zendesk:<id>`, `source` `EMAIL`; evento `ticketing.ticket-imported`) |
| Autor importado (de un mensaje importado, sin agente en Tasuke) | autor `IMPORTED` de `Message` (solo `displayName`; nunca es un actor) |
| Conexión con Zendesk (de la organización, token sellado, ADR-0079) | `ZendeskImportConnection` (`ConnectZendesk`, `DisconnectZendesk`; eventos `ticketing.zendesk-import-connected`, `-disconnected`) |
| Mapeo de la importación (marcas, grupos, estados y prioridades) | `ZendeskImportSetup` (`SaveZendeskImportSetup`; evento `ticketing.zendesk-import-setup-changed`) |
| Corrida de importación / vista previa / pasada de corte | `ZendeskImportRun` (`StartZendeskImportRun`; `dryRun` en la vista previa, `start` `CURSOR` en la pasada de corte; eventos `ticketing.zendesk-import-run-started`, `-run-finished`) |
| Ítem de una corrida (un ticket de Zendesk y su resultado) | `zendesk_import_items` (resultado `imported`, `updated`, `skipped`, `rejected`, `left_out`, `failed`, `would_import`, `would_update`) |
| Terminar la migración | `FinishZendeskImport` (borra el token; evento `ticketing.zendesk-import-finished`) |
| Envío diferido | delayed delivery (`DeliveryStatus`) |
| Tarea programada | `ScheduledTask` |
| Cola de triage | `PENDING_TRIAGE` (estado de sistema, ticket sin producto) |
| Clasificar ticket de triage | `TriageTicket` (evento `TicketTriaged`) |
| Pasar los tickets a la versión vigente del flujo | `PreviewTicketMigration` / `StartTicketMigration` / `GetTicketMigration` (el agregado `TicketMigration`, colección `ticket_migrations`; la tarea `RunTicketMigration`; eventos `TicketWorkflowVersionChanged`, `TicketMigrationRequested`, `TicketMigrationFinished`) |
| Descartar ticket / restaurar | `DiscardTicket` (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`; evento `TicketDiscarded`) / `RestoreDiscardedTicket` (`TicketRestored`) |
| Cambiar estado | `TransitionTicket` (evento `TicketStatusChanged`) |
| Reabrir ticket (un mensaje del cliente en un `SOLVED`) | `AddCustomerMessage` con el rol de sincronización `REOPEN` (evento `TicketReopened`, actor `SYSTEM`) |
| Ticket de seguimiento (de un `CLOSED`) | ticket con `origin.kind = FOLLOW_UP` |
| Dividir ticket | `SplitTicket` (ticket con `origin.kind = SPLIT`) |
| Mis tickets | `ListMyTickets` (`GET /v1/me/tickets`) |
| Lista de tickets (bandeja, cola) | `ListTickets` |
| Listar / ver agentes | `ListAgents` / `GetAgent` (`GET /v1/agents`, `GET /v1/agents/:id`) |
| Listar claves de API | `ListApiKeys` (`GET /v1/api-keys`) |
| Tasuke Dojo (la academia, en el panel) | `knowledge` (contexto); en el panel, la aplicación `dojo` |
| Autor / Editor (rol en Dojo) | `AUTHOR` / `EDITOR` (`Agent.knowledgeMemberships`; `GrantKnowledgeRole`, `RevokeKnowledgeRole`) |
| Artículo (de Tasuke Dojo) | `Article`; sus versiones publicadas, `ArticleVersion` |
| «Hazlo ahora» (la pantalla que explica un artículo) | `ArticleScreen` (`screen`) |
| Tasuke Shirase (los comunicados, en el panel) | `bulletins` (contexto); en el panel, la aplicación `shirase` |
| Publicador (rol en Shirase) | `Agent.bulletinPublisher`; `mayPublishBulletins` |
| Componente (lo que se puede caer) | `ServiceComponent`, dentro de `ServiceCatalog` |
| Grupo de componentes (un sistema que ofrece la organización) | `ComponentGroup` |
| Comunicado; incidente, mantención | `Bulletin`; `kind: INCIDENT`, `MAINTENANCE` |
| Etapa de un incidente (Investigando, Identificado, En observación, Resuelto) | `IncidentStage` (`INVESTIGATING`, `IDENTIFIED`, `MONITORING`, `RESOLVED`) |
| Etapa de una mantención (Programada, En curso, Terminada) | `MaintenanceStage` (`SCHEDULED`, `IN_PROGRESS`, `FINISHED`) |
| Cuándo es una mantención y desde cuándo se ve | `Bulletin.schedule` (`startsAt`, `endsAt`, `visibleFrom`) |
| A quién le llega un comunicado (todas las empresas, solo algunas) | `Bulletin.audience` (`ALL`, `SOME`) |
| Actualización de un comunicado | `BulletinUpdate`; corregida, `editedAt` |
| Borrador descartado (de un comunicado) | `Bulletin.discarded`; `DiscardBulletinDraft` |
| Juntar borradores en uno, o sumarlos a un incidente publicado | `JoinDrafts`; en el que se fue, `discarded.into` |
| Componente que sugiere una alerta; ignorarlo | `suggestedOf`; `IgnoreSuggestedComponent`, `IncidentAlerts.ignored` |
| «Me pasa lo mismo» (lo dice un cliente de un incidente) | `MarkAffected`; `affectedBy` en el contacto, `affectedTotal` en el comunicado |
| Vincular un ticket a un comunicado | `ChangeTicketBulletin`; `Ticket.bulletinId`, evento `ticketing.ticket-bulletin-changed` |
| Con problemas / Caído (un componente en un incidente) | `ComponentImpact` (`DEGRADED`, `DOWN`) |
| Estado de un componente (Operativo, En mantención, Con problemas, Caído) | `ComponentState` (`OPERATIONAL`, `MAINTENANCE`, `DEGRADED`, `DOWN`) |
| Dónde se ve un componente | `visibility` (`ALL`, `SOME`); el widget, `WidgetDirectory` |
| Página de estado (de un grupo, o la general) | `StatusPages`; la que abre cualquiera, `GetStatusPage` (`GET /v1/public/status/:slug`) |
| Encender o apagar una página de estado | `SwitchStatusPage` (`PUT /v1/status-pages/:page/switch`) |
| Dirección de una página de estado; las anteriores | `domain`, `alone` y `slug`; `formerAddresses`; `ChangeStatusPageAddress` |
| Dominio para las páginas de estado | `StatusDomain`; `STATUS_PUBLIC_URLS` (en el chart, `statusPublicUrls`) |
| Lo que comparten las páginas de estado (hora, forma de los últimos 90 días, componentes sin grupo) | `ConfigureStatusPages`; `timeZone`, `history`, `showsUngrouped` |
| Conexión con el monitoreo (de una herramienta) | `MonitoringConnection`; la herramienta, `tool` |
| Clave de una conexión; cambiarla, cortar la anterior | `tsm_…`, en `X-Monitoring-Key`; `RotateMonitoringKey`, `EndPreviousMonitoringKey` |
| Señal (lo que envía una herramienta de monitoreo) | `MonitoringSignal`; se disparó, `FIRED`; se recuperó, `RECOVERED` |
| Señal ignorada y su motivo | `MonitoringSignal.ignored` (`UNKNOWN_WORD`, `NO_SERVICE`, `UNREADABLE`, `TOO_LARGE`) |
| Qué hizo una señal | `MonitoringSignal.outcome` (`SignalOutcome`) |
| Alerta (en su incidente): activa, recuperada | `MonitoringAlert`; `recoveredAt` vacío, o con su momento |
| Borrador que preparó una alerta | `Bulletin.prepare`, `createdBy: null`; nadie lo guardó aún, `untouched` |
| Servicio (del monitoreo) y los componentes que afecta; sin componente | `MonitoredService`, `componentIds`; la lista vacía |
| Responsable y fecha de revisión de un artículo | `Article.ownerId`, `Article.reviewOn`; su estado, `ArticleReviewState` |
| Sigue vigente (un artículo) | `RenewArticle` |
| Aviso (dentro de un artículo: Nota, Consejo, Atención) | callout (`NOTE`, `TIP`, `WARNING`) |
| Imagen de un artículo | `ArticleImage` |
| Video de un artículo; cada una de sus calidades | `ArticleVideo`; `ArticleVideoVersion` |
| Dirección temporal (para subir o ver un video) | `TemporaryAddress`; la da `ArticleVideoStore` (puerto) |
| Academia (la que ve el cliente) | academy; `<tasuke-academy>`, `GetAcademy` (`GET /v1/me/academy`) |
| Nombre de la academia | `KnowledgeSettings.academyName` |
| Dirección de la academia (la página del producto donde está) | `KnowledgeSettings.academyUrl` |
| Portal de la academia | `AcademyPortal`; `GetAcademyPortal`, `ChangeAcademyPortal` |
| Página de ingreso (la del producto que identifica al cliente) | `AcademyPortal.signInUrl` |
| Visita; sesión en el portal | `BeginPortalVisit`, `ReturnToPortal`, `FinishPortalVisit`; `PortalSession`, `PortalSessions` |
| Insertar artículo (en una respuesta) | `ListArticleLinks` (`POST /v1/knowledge/products/:id/article-links`); `ArticleLink` |
| Sección de la academia (un tema de primer nivel, o un alias en un grupo) | academy section; `GetAcademySection` (`GET /v1/me/academy/sections/:id`). El artículo que abre el cliente dice en cuál está (`section` de `GET /v1/me/articles/:id`) |
| Buscador de la academia | `ArticleSearch` (puerto); `SearchAcademy` (`POST /v1/me/article-search`): cursos y artículos (ADR-0187) |
| Momento (el segundo en que un video dice lo buscado) | `SpokenMoment` (`moment`) |
| Paso (el lugar de un artículo en un curso) | `CourseStep` (`step`) |
| Curso | `Course` (ADR-0177 §1); el que abre el cliente, `GetCustomerCourse` (`GET /v1/me/courses/:id`) |
| Avance (lo que completó una persona) | `LearningProgress` (`learning_progress`) |
| Marcar como leído, completar un artículo | `CompleteArticle` (`PUT /v1/me/articles/:id/completion`) |
| El cambio importa (al publicar) | `changeMatters`; en el artículo, `mattersSince` |
| Quién lo completó | completers (`ListArticleCompleters`, `ListCourseCompleters`, `ListLearningPathCompleters`) |
| Examen (de un artículo o de un curso) | `Exam`; el que hace el cliente, `GetCustomerExam` (`GET /v1/me/exams/:id`) |
| Hacer un examen; un intento | `AnswerExam` (`POST /v1/me/exams/:id/attempts`); `ExamAttempt` |
| Nota mínima; intentos por día | `passMark`; `attemptsPerDay` |
| Quién lo aprobó | `ListExamPassers` (`GET /v1/knowledge/exams/:kind/:id/passes`) |
| Certificado; «Mis certificados» | `Certificate`; `ListCustomerCertificates` (`GET /v1/me/certificates`) |
| Emitir un certificado (al abrirlo); corregir su nombre | `OpenCertificate` (`PUT /v1/me/certificates/:id`); `CorrectCertificateName` |
| Anular un certificado | `AnnulCertificate` (`POST /v1/knowledge/certificates/:id/annulment`) |
| Certificados con enlace público (la llave del producto) | `KnowledgeSettings.sharesCertificates` |
| «Es público», en un certificado (la llave de la persona) | `ShareCertificate` (`PUT /v1/me/certificates/:id/public-link`); `CertificateLink` |
| Diseño de los certificados; encabezado, marco, medalla, título, firma | `KnowledgeSettings.certificate` (`CertificateSettings`); `CertificateDesign`, `CertificateSignature` |
| Logotipo y colores de los certificados (los de «Marca») | `CertificateBrand` |
| Página pública de un certificado | `GetCertificatePage` (`GET /v1/public/certificates/:code`) |
| Avance por empresa; «Avance de tu empresa», «Por persona» | company progress; `ListCompanyPeople`, `GetCompanyPerson` (`GET /v1/me/company-progress/people` y `/people/:id`) |
| «Por contenido» (rutas, cursos y artículos) | `CompletedSubject`; `ListCompanySubjects`, `GetCompanySubject` (`GET /v1/me/company-progress/subjects` y `/subjects/:id`) |
| Las empresas ven el avance de su gente (la llave del producto) | `KnowledgeSettings.showsCompanyProgress` |
| Quien sigue la capacitación de su empresa | `companyScope` en el token del producto (ADR-0023) |
| Dirección para clientes | `CUSTOMER_PUBLIC_URL` (en el chart, `customerPublicUrl`) |
| Sugerir artículos en el widget | `KnowledgeSettings.suggestsArticles`; `SuggestArticles` (`POST /v1/me/article-suggestions`) |
| Lectura (de un artículo, por un cliente) | `ArticleReading`; `RecordArticleReading` (`PUT /v1/me/articles/:id/reading`), `ListTicketReadings`, `EraseReader` |
| Dónde se leyó (en una consulta que se escribía, o en la academia) | `ReadingPlace` (`REQUEST`, `ACADEMY`) |
| Sugerencia mostrada (una cuenta, sin persona) | `ArticleShowingStore`; `CountShownArticles` (`POST /v1/me/article-suggestions/shown`) |
| Indicadores (de los artículos) | `GetArticleIndicators` (`GET /v1/knowledge/products/:productId/indicators`) |
| Artículo por mejorar (sus señales) | `ImprovementSign` (`ANSWERS`, `TICKETS`, `REVIEW_DUE`, `REVIEW_OVERDUE`; `improvementSignsOf`) |
| Tema sin artículo | uncovered topic (`uncoveredTopics`, en el panel, con `GET /v1/tickets/topic-counts`) |
| Quién llama | `GetMe` (`GET /v1/me`) |
| Perfil del agente (la página «Mi perfil», [ADR-0102](adr/0102-perfil-del-agente.md)) | agent profile (`GetOwnProfile`, `GET /v1/me/profile`) |
| Nombre visible (del agente; lo manda el proveedor confiable) | `Agent.displayName` (`SyncAgentDisplayName` al ingresar, `RenameAgent`; evento `identity.agent-renamed`) |
| Imagen del agente | `AgentAvatar` (`Agent.avatar`, puerto `AgentAvatarStore`; `ChangeOwnAvatar`, `RemoveOwnAvatar`, `RemoveAgentAvatar`; eventos `identity.agent-avatar-changed`, `identity.agent-avatar-removed`) |
| Identidad vinculada (proveedor y sujeto) | `LinkedIdentity` (`Agent.identities`; `LinkOwnIdentity`, `UnlinkOwnIdentity`; eventos `identity.identity-linked`, `identity.identity-unlinked`) |
| Aviso de cuenta (un aviso que no es de un ticket) | account notice (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`, `MAINTENANCE_DUE`, `INCIDENT_DRAFTED`, `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE`; `ListMyAccountNotices`, `GET /v1/me/account-notices`) |
| Preferencias del agente | `AgentPreferences` (`Agent.preferences`; `UpdateOwnPreferences`, `PATCH /v1/me/preferences`; evento `identity.agent-preferences-updated`) |
| Intercambio de token, auditado | `identity.token-exchanged` |
| Ticket descartado | `DISCARDED` (estado de sistema terminal) |
| Quién atiende triage | cualquier agente con equipo (`TicketAccessPolicy.canWorkTriage`, ADR-0051) |
| Número de ticket | `TicketNumber` (`{PREFIJO}-{secuencia}`, prefijo reservado `TRI`) |
| Meta interna por nivel (antes "SLA interno de equipo", OLA) | `LevelTarget` (ADR-0019) |
| Política de SLA | `SlaPolicy` (ADR-0060) |
| Marca de entrada a un estado | status-entry mark (una por `aggregateVersion` en `ticket_status_facts`, [ADR-0114](adr/0114-tiempo-en-cada-estado.md) §2) |
| Tramo de estado | status interval (de una marca de entrada a la siguiente; el último queda abierto; se calcula al leer, ADR-0114 §2) |
| Tiempo en cada estado (del ticket; medida de un tablero) | time in status (`GET /v1/tickets/:ticketId/time-in-status`, ADR-0114 §6; medida `TIME_IN_STATUS`, ADR-0192 §2) |
| Tablero (de informes, de un producto) | report dashboard (`ReportDashboard`, colección `report_dashboards`; eventos `analytics.report-dashboard-created`, `-updated` y `-deleted`; [ADR-0192](adr/0192-tableros-de-informes.md)) |
| Tablero de la organización (de varios productos) | organization report dashboard (`OrganizationReportDashboard`, colección `organization_report_dashboards`; eventos `analytics.organization-report-dashboard-created`, `-updated` y `-deleted`; ADR-0192 §8) |
| Tarjeta (de un tablero) | report card (`ReportCard`: una medida, hasta dos agrupaciones, filtros, una forma y su lugar en el tablero, `place`; ADR-0192 §1) |
| Medida, agrupación y filtro (de una tarjeta) | measure, grouping, filter (`ReportMeasure`, `ReportGrouping`, `ReportFilter`; ADR-0192 §2, §3). El producto del ticket es `OWN_PRODUCT` y el otro producto de una solicitud, `PRODUCT` |
| Acumulado (de un tiempo) | total (`totalSeconds`, ADR-0192 §2) |
| Solicitud sobre datos personales | `PersonalDataRequest` (`PRI-{secuencia}`; `OpenPersonalDataRequest`, `/v1/privacy/requests`) |
| Responsable de privacidad | privacy officer (`Agent.privacyOfficer`; `PrivacyPolicy`) |
| Datos congelados | frozen data (`Ticket.frozenAt`, `Contact.frozenAt`; `contentWithheld` para quien no puede leerlos; `FreezePerson`, `UnfreezeContact`) |
| Eliminar los datos de una persona; confirmarlo, cancelarlo, reintentarlo | erasure (`ErasureRun`); `ConfirmErasure`, `CancelErasure`, `RetryErasure`, `RunErasure` |
| Quien borra lo que guarda un contexto | `PersonalDataHolder` |
| Conservar un ticket | `KeepTicket` (`KeepReason`: `LEGAL_DUTY`, `LEGAL_CLAIMS`) |
| Persona eliminada | `ERASED_PERSON` |
| Registro de eliminaciones; volver a eliminar tras restaurar | `ErasureRegister`; `ReapplyErasures` (rol `privacy reapply`) |
