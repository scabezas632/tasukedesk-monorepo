# 04 — Casos de uso

Nombres en código entre paréntesis. Todos los comandos llevan un actor identificado.

## Ingreso

| Caso de uso | Actor | Reglas clave |
|---|---|---|
| Abrir ticket (`OpenTicket`) | Cliente, sistema externo, agente, adaptador de correo | Idempotente por `{productId, source, externalId}` (ADR-0034); resuelve contacto; asigna número `{PREFIJO}-{secuencia}`; fija `ownerTeamId` con el equipo de nivel 1 del producto (ADR-0025); sin ese equipo se rechaza. Sin producto resoluble: el correo va a triage (número `TRI-`), widget y API se rechazan |
| Agregar mensaje del cliente (`AddCustomerMessage`) | Cliente | Hilado por correo; si el ticket está `CLOSED`, abre ticket de seguimiento (mientras ese ticket no exista, un `CLOSED` rechaza el mensaje con 409, ADR-0034) |
| Clasificar ticket de triage (`TriageTicket`) | Miembros del equipo de triage (`triageTeamId`, al menos `AGENT`) | Recibe el producto y fija `ownerTeamId` con su equipo de nivel 1 (ADR-0025); el SLA corre desde la creación; conserva el número `TRI-`; emite `TicketTriaged` (ADR-0018) |
| Descartar ticket (`DiscardTicket`) | Triage: miembros del equipo de triage. Producto: miembros del `ownerTeamId` del ticket (al menos `AGENT`) | Motivo obligatorio (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`); solo en `PENDING_TRIAGE` o categoría `NEW` sin respuesta pública previa; no se borra ni se avisa al cliente; se excluye del SLA y las métricas; emite `TicketDiscarded` (ADR-0024) |
| Restaurar ticket descartado (`RestoreDiscardedTicket`) | Mismos roles | Hasta 30 días después; vuelve al estado anterior; el SLA cuenta desde la creación (ADR-0024) |

## Mesa de ayuda

| Caso de uso | Reglas clave |
|---|---|
| Tomar / asignar ticket (`AssignTicket`) | Miembros del `ownerTeamId` del ticket; el asignado debe pertenecer a ese equipo; reasignar a otro agente requiere `SUPERVISOR`. Cambiar `ownerTeamId` no existe hoy (futuro, con varias mesas de ayuda) |
| Responder al cliente (`ReplyToCustomer`) | Solo miembros del `ownerTeamId` del ticket (regla de oro 1); crea mensaje `SCHEDULED` con ventana de deshacer |
| Cancelar envío (`CancelReplyDelivery`) | Solo el autor, solo mientras `SCHEDULED`; reabre el texto para edición |
| Enviar ahora (`SendReplyNow`) | Adelanta `sendAt`; mismo mecanismo de reclamo |
| Agregar nota interna (`AddInternalNote`) | Cualquier agente (`AGENT` o superior) con acceso al ticket |
| Cambiar estado (`TransitionTicket`) | Según flujo: condiciones, validadores, post-acciones |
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

## Estadísticas

Tiempo de primera respuesta y de resolución, cumplimiento del SLA del cliente y de las
metas internas por nivel, backlog por tema y por categoría de estado, volumen por canal y agente, porcentaje de
tickets resueltos sin derivar, tasa de redirección y devolución por equipo, tiempo entre
resolución de la derivación y comunicación al cliente. Todo filtrable por producto.
