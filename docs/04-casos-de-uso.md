# 04 — Casos de uso

Nombres en código entre paréntesis. Todos los comandos llevan un actor identificado.

## Ingreso

| Caso de uso | Actor | Reglas clave |
|---|---|---|
| Abrir ticket (`OpenTicket`) | Cliente, sistema externo, agente, adaptador de correo | Idempotente por `{productId, source, externalId}` (ADR-0034); resuelve contacto; asigna número `{PREFIJO}-{secuencia}`; fija `ownerTeamId` con el equipo de nivel 1 del producto (ADR-0025); sin ese equipo se rechaza. Sin producto resoluble: el correo va a triage (número `TRI-`), widget y API se rechazan |
| Agregar mensaje del cliente (`AddCustomerMessage`, `POST /v1/tickets/:id/messages`) | Cliente | Hilado por correo (Fase 2). Según ADR-0035: en un `SOLVED`, el mensaje se agrega y el sistema reabre el ticket, en la misma transacción, hacia el estado con rol `REOPEN` (transición del sistema, sin aristas ni validadores; evento `TicketReopened`); en un `CLOSED`, el mensaje va al último ticket de su cadena de seguimientos (si está abierto, se agrega ahí) o abre un ticket de seguimiento vinculado (`origin.kind = FOLLOW_UP`), y la respuesta (201) dice el ticket que lo recibió (`ticketId`); en un `DISCARDED`, 409 `CONVERSATION_CLOSED`, sin guardar nada y sin revelar el descarte. Por correo (Fase 2) un mensaje a un descartado se guardará sin reabrir, con un único aviso del sistema si el motivo fue `NOT_SUPPORT`: no implementado |
| Clasificar ticket de triage (`TriageTicket`) | Miembros del equipo de triage (`triageTeamId`, al menos `AGENT`) | Recibe el producto y fija `ownerTeamId` con su equipo de nivel 1 (ADR-0025); el SLA corre desde la creación; conserva el número `TRI-`; emite `TicketTriaged` (ADR-0018) |
| Descartar ticket (`DiscardTicket`, `POST /v1/tickets/:id/discard`) | Triage: miembros del equipo de triage. Producto: miembros del `ownerTeamId` del ticket (al menos `AGENT`) | Motivo obligatorio (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`); solo en `PENDING_TRIAGE` o categoría `NEW` sin respuesta pública previa; no se borra ni se avisa al cliente; se excluye del SLA, las métricas y los listados; emite `TicketDiscarded` (ADR-0024). Implementado para el ticket de producto; la rama de triage espera al equipo de triage |
| Restaurar ticket descartado (`RestoreDiscardedTicket`, `POST /v1/tickets/:id/restore`) | Mismos roles | Hasta 30 días después (30 días exactos es dentro); vuelve al estado `NEW` que tenía y a su versión de flujo; si se archivó, al `NEW` por defecto del producto con la versión vigente del flujo; el SLA cuenta desde la creación (ADR-0024) |

## Mesa de ayuda

| Caso de uso | Reglas clave |
|---|---|
| Tomar / asignar ticket (`AssignTicket`, `PUT /v1/tickets/:id/assignee`) | Miembros del `ownerTeamId` del ticket; el asignado debe pertenecer a ese equipo; reasignar a otro agente requiere `SUPERVISOR`. Cambiar `ownerTeamId` no existe hoy (futuro, con varias mesas de ayuda) |
| Responder al cliente (`ReplyToCustomer`) | Solo miembros del `ownerTeamId` del ticket (regla de oro 1); crea mensaje `SCHEDULED` con ventana de deshacer |
| Cancelar envío (`CancelReplyDelivery`) | Solo el autor, solo mientras `SCHEDULED`; reabre el texto para edición |
| Enviar ahora (`SendReplyNow`) | Adelanta `sendAt`; mismo mecanismo de reclamo |
| Agregar nota interna (`AddInternalNote`) | Cualquier agente (`AGENT` o superior) con acceso al ticket |
| Cambiar estado (`TransitionTicket`, `POST /v1/tickets/:id/transitions`) | Según la versión del flujo del ticket: la arista, el estado destino no archivado, las condiciones (rol mínimo, solo el asignado, equipos; todas, sin salto por rol) y los validadores (`NO_OPEN_ESCALATIONS`); las post-acciones no existen todavía. Quien no ve el ticket recibe 404; un `CLOSED`, descartado o en triage no se mueve. La reapertura de un `SOLVED` por un mensaje del cliente es una transición del sistema que no pasa por el flujo (ADR-0035; ver `AddCustomerMessage`) |
| Dividir ticket (`SplitTicket`, `POST /v1/tickets/:id/messages/:messageId/split`) | Quien puede agregar una nota interna al ticket | Copia un mensaje `PUBLIC` del cliente como primer mensaje de un ticket nuevo del mismo producto, contacto y fuente, con el equipo de nivel 1 vigente como dueño y vinculado con `origin.kind = SPLIT`; el original no cambia; dividir dos veces el mismo mensaje responde el primer ticket (201 y luego 200); no aplica a tickets descartados ni en triage; una nota interna o un mensaje que no escribió el cliente se rechaza (422); emite `TicketOpened` con el agente como actor (ADR-0035) |
| Cambiar prioridad / tema | Auditado |
| Derivar ticket (`EscalateTicket`) | Equipo destino del mismo producto y de nivel 2 o superior; motivo y resumen obligatorios |
| Vincular a derivación existente (`LinkTicketToEscalation`) | Misma derivación para varios clientes |
| Comunicar resolución | Responder al cliente desde "Pendiente de comunicar" |
| Usar respuesta rápida | Variables resueltas al enviar |

## Equipo especialista

| Caso de uso | Reglas clave |
|---|---|
| Tomar derivación (`TakeEscalation`) | Miembro del equipo destino |
| Solicitar información (`RequestInformation`) | Llega a la mesa de ayuda, nunca al cliente |
| Resolver derivación (`ResolveEscalation`) | Nota de resolución obligatoria |
| Redirigir derivación (`RedirectEscalation`) | Mismo producto, nivel 2 o superior; motivo; límite de redirecciones; mismo nivel reinicia el reloj del nivel, otro nivel aplica sus metas (ADR-0019) |
| Devolver a mesa de ayuda (`ReturnEscalation`) | Motivo obligatorio |
| Agregar nota a la derivación | Desde panel, Slack o Linear |

## Administración

Requiere `PRODUCT_ADMIN` en el producto (ADR-0017), salvo lo indicado como de plataforma.
Gestionar equipos (incluido su nivel) y miembros (cada producto tiene exactamente un equipo de
nivel 1: crear otro o cambiar el nivel de un equipo a 1 con uno existente se rechaza con
`HelpDeskAlreadyExistsError`, y un equipo de nivel 1 con tickets no puede cambiar de nivel,
`TeamOwnsTicketsError`; ADR-0025); editar flujos (estados, transiciones,
condiciones, validadores, post-acciones) con versionado; temas; políticas SLA del
cliente, metas internas por nivel y prioridad (ADR-0019) y horario laboral/feriados; reglas de notificación a Slack (evento → canal, con
excepciones por prioridad/tema, canales marcados `external`); fuentes de ingreso
(casillas de correo, claves de widget); ventana de envío diferido; respuestas
rápidas de equipo; reglas de automatización; límite de redirecciones.

Administración de plataforma (`PLATFORM_ADMIN`): crear productos, crear y desactivar
agentes y vincular sus identidades, otorgar y revocar roles de producto, gestionar
proveedores de identidad y API keys, y configurar el equipo de triage (`triageTeamId`). No da
acceso a los tickets. También lleva el registro de empresas (`CreateCompany`, `AddCompanyDomain`), que
es compartido por todos los productos (ADR-0032).

Contactos (ADR-0032): `ResolveContact` (interno, la cadena de resolución de docs/03) y
`LinkContactToCompany`, que vincula o desvincula un contacto de una empresa y exige `PRODUCT_ADMIN` de un
producto que conoce al contacto. `PRODUCT_ADMIN` también configura cómo el producto verifica a sus
clientes (`ConfigureCustomerIdentity`: emisor, URL de JWKS y algoritmos; ADR-0023).

## Consultas

Bandeja personal (App Home de Slack y panel), cola por equipo, cola de "pendiente de
comunicar", búsqueda e historial, timeline de auditoría, estadísticas.

`ListTickets` (`GET /v1/tickets`, slice 7b) es la base de las bandejas: filtros por producto,
equipo dueño, categoría de estado y asignado (nunca por nombre de estado: regla de oro 5), orden por creación descendente y paginación por
cursor opaco (25 por página, de 1 a 100). El alcance de visibilidad se aplica en la propia
consulta, con la misma regla que `GetTicket` (un test de paridad lo fija); los tickets
descartados no aparecen. Quien no puede listar recibe 403 y quien no ve un ticket nunca lo
distingue de uno inexistente. La búsqueda de texto y el historial siguen pendientes.

**Mis tickets** (`ListMyTickets`, `GET /v1/me/tickets` con el token del cliente y su `product-key`, ADR-0035 §6): ruta propia del
cliente, para no romper el contrato de `/v1/tickets` (ADR-0016), que sigue siendo solo de agentes. Solo
los tickets del contacto en el producto de su token, con la misma paginación y la vista de cliente de ADR-0034 §6 sin mensajes
(`id`, `number`, cuándo se abrió y su `origin`; sin estado, conflicto C14 abierto). No tiene filtros, que son de los agentes: un cliente
que manda uno recibe 422. Un token de agente, una API key o la falta de credenciales reciben 401.

## Estadísticas

Tiempo de primera respuesta y de resolución, cumplimiento del SLA del cliente y de las
metas internas por nivel, backlog por tema y por categoría de estado, volumen por canal y agente, porcentaje de
tickets resueltos sin derivar, tasa de redirección y devolución por equipo, tiempo entre
resolución de la derivación y comunicación al cliente. Todo filtrable por producto.
