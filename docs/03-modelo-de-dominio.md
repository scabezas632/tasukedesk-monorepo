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
| Contacto / Empresa | contacts | Solicitante y su empresa |
| Respuesta rápida | canned-responses | Plantilla con variables, personal o de equipo, filtrable por tema |
| Regla de automatización | automations | Evento o tiempo → condición → acción |
| Tarea programada | scheduling | Trabajo con fecha de ejecución (`runAt`) |

## Ticket

Campos principales: `id`, `number`, `productId` (vacío = ticket en triage), `ownerTeamId`
(vacío = ticket en triage), `assigneeId`, `statusId`, `workflowVersion`, `priority`, `topicId` (opcional), `source`,
`contactSnapshot` (nombre, correo, empresa al momento de crear), `slackThreadTs`,
`firstResponseAt`, `lastMessageAt`, `messageCount`, `version`.

### Equipo dueño (ADR-0025)

- `ownerTeamId`: equipo de nivel 1 (mesa de ayuda) dueño de la relación con el cliente. Se fija
  en `OpenTicket` (equipo de nivel 1 del producto) o en `TriageTicket`, y no cambia durante la
  vida del ticket. Reemplaza al antiguo `teamId`; los especialistas no son un equipo del ticket,
  trabajan en derivaciones.
- `assigneeId`: agente asignado; pertenece a `ownerTeamId`.
- Las políticas (responder al cliente, descartar, ver tickets) usan la pertenencia al `ownerTeamId`
  del ticket, nunca la búsqueda de "la mesa de ayuda del producto".

### Prioridad y tema (ADR-0020)

- `priority`: enumeración fija `LOW`, `NORMAL` (por defecto), `HIGH`, `URGENT`; no es configurable
  por producto, porque las metas de SLA se definen por prioridad (ADR-0019).
- `topicId`: **tema** (`Topic`) del ticket, una lista plana por producto (ej. "Facturación",
  "Acceso"), opcional al crear. Lo administra `PRODUCT_ADMIN` y un tema en uso se archiva, no se
  borra. No es la categoría de estado (`StatusCategory`).

### Ingreso, mensajes y acceso (ADR-0034)

Decisiones de la slice 7a donde este documento no decía o era ambiguo (ADR en estado Propuesta):

- Ingreso idempotente por `{ productId, source, externalId }`: un reintento responde el mismo ticket; un
  cliente nunca recibe el ticket de otro. El producto y la fuente salen del actor, no del cuerpo.
- La petición que abre el ticket es su primer mensaje `PUBLIC`, escrito por el contacto. `Ticket` no tiene
  asunto. La instantánea del contacto guarda `companyId` y, bajo `pii`, nombre y correo; no sale por la API.
- El cliente ve su ticket y solo los mensajes `PUBLIC`; el agente ve todo, sin el correo del contacto.
- Ve el ticket: el contacto que lo abrió, un `AGENT` del `ownerTeamId` y `SUPERVISOR` o más del producto. Quien
  no lo ve recibe 404; quien lo ve pero no puede la acción, 403.
- Un ticket `CLOSED` rechaza mensajes; uno `SOLVED` los recibe y no se reabre hasta que existan las transiciones.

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
- Lo atienden los miembros del equipo indicado por el ajuste de plataforma `triageTeamId`.
  `PLATFORM_ADMIN` configura el ajuste pero no lee contenido sin ser miembro.
- Sin respuesta pública hasta clasificar; las notas internas están permitidas para el equipo
  de triage.

### Descarte (ADR-0024)

- `DISCARDED` es un estado de sistema terminal, fuera de cualquier flujo (como `PENDING_TRIAGE`),
  sin categoría de estado: el SLA, las estadísticas y las automatizaciones lo excluyen.
- `DiscardTicket` exige un motivo (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`) y solo aplica a un ticket en
  `PENDING_TRIAGE` (equipo de triage) o a un ticket de producto en categoría `NEW` sin respuesta
  pública de agente alguna (equipo dueño `ownerTeamId`, rol `AGENT` o superior).
- El ticket nunca se borra y el cliente no recibe aviso. Se emite `TicketDiscarded` (auditado).
- `RestoreDiscardedTicket`: mismos roles, hasta 30 días después; vuelve al estado anterior. El SLA
  sigue contando desde la creación. La purga del contenido sigue la retención de la Fase 4.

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

Se implementa en la Fase 4; `Team.level` y la instantánea de nivel de la derivación existen desde
antes.

| Nivel | Meta | Corre desde | Pausa |
|---|---|---|---|
| N1 | SLA del cliente: primera respuesta y resolución del ticket | Creación del ticket (ADR-0018) | `WAITING_CUSTOMER`; `ON_HOLD` configurable |
| N2 o superior | Meta interna (`LevelTarget`) por producto × nivel × prioridad: tiempo para tomar la derivación y para resolverla | Llegada de la derivación a ese nivel | `AWAITING_INFORMATION` |

- Todos los relojes usan el horario laboral y los feriados del producto.
- Redirigir a un equipo del mismo nivel reinicia el reloj de ese nivel; a un equipo de otro nivel
  aplican las metas del nuevo nivel desde ese momento. El tiempo total se conserva siempre.
- No hay metas por equipo. Posible mejora futura: un ajuste opcional por equipo que sobrescriba
  la meta del nivel.

## Estados custom y categorías

Cada producto define sus estados, pero cada uno pertenece a una categoría fija:

| Categoría | Significado | Reloj SLA |
|---|---|---|
| `NEW` | Recién creado | Corre |
| `OPEN` | En trabajo | Corre |
| `WAITING_CUSTOMER` | Esperando al cliente | Pausado |
| `ON_HOLD` | Esperando terceros / interno | Pausado (configurable) |
| `SOLVED` | Resuelto, reabrible | Detenido |
| `CLOSED` | Terminal, inmutable | Detenido |

SLA, estadísticas y automatizaciones operan sobre la categoría, no sobre el nombre.
Reglas: al menos un estado por categoría y producto; un estado por defecto para `NEW`;
los estados en uso no se borran, se archivan (con migración de tickets).

Estados de sincronización que cada producto debe tener configurados: **"En revisión interna"**
(categoría `ON_HOLD`, al abrir una derivación) y **"Pendiente de comunicar"** (categoría `OPEN`,
al resolverse la derivación; el reloj del SLA corre porque la mesa de ayuda debe actuar).

Modelado (ADR-0027): el catálogo de estados de un producto es un solo agregado (`StatusCatalog`); un
estado no se archiva si es el `NEW` por defecto, tiene un rol de sincronización o es el último activo de
su categoría. Cada versión del flujo es un documento inmutable; publicar una versión nueva exige indicar
sobre cuál se editó. Los temas son únicos por nombre entre los activos de un producto.

### Valores iniciales de un producto (ADR-0020)

`CreateProduct` siembra siete estados editables en nombre: Nuevo (`NEW`, por defecto), En
progreso y Pendiente de comunicar (`OPEN`), Esperando cliente (`WAITING_CUSTOMER`), En revisión
interna (`ON_HOLD`), Resuelto (`SOLVED`) y Cerrado (`CLOSED`), y un flujo simple (versión 1):

```
Nuevo → En progreso ⇄ Esperando cliente
En progreso ⇄ En revisión interna → Pendiente de comunicar → En progreso | Resuelto
En progreso → Resuelto            (validador: sin derivaciones abiertas)
Resuelto → En progreso            (el cliente vuelve a escribir, o reapertura)
Resuelto → Cerrado                (manual en la Fase 1)
```

Crear un producto exige además un prefijo único e inmutable (ADR-0018). Solo admite tickets
cuando tiene su equipo de nivel 1.

## Transiciones

Cada transición tiene:

- **Condiciones**: quién puede ejecutarla (rol de producto, asignado, equipo).
- **Validadores**: qué debe cumplirse (ej. nota de resolución, tema definido, sin
  derivaciones abiertas para pasar a `SOLVED`).
- **Post-acciones**: asignar, notificar, cambiar prioridad, enviar encuesta.

Los flujos se versionan; el ticket guarda la versión con la que opera.

## Mensajes y visibilidad

- `PUBLIC`: visible para el cliente. Solo la mesa de ayuda dueña del ticket (`ownerTeamId`) puede crearlos.
- `INTERNAL`: nota interna; nunca sale por un canal de cliente.
- Estado de entrega de respuestas públicas:
  `SCHEDULED → SENDING → SENT | FAILED`, o `SCHEDULED → CANCELLED`.

## Derivación

Estados: `PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`, `RESOLVED`, `RETURNED`.

- La crea un agente de mesa de ayuda con equipo destino (nivel 2 o superior), motivo y
  resumen obligatorio. Guarda una instantánea del nivel en que está.
- El equipo destino puede **tomarla**, **solicitar información** (a través de la mesa de
  ayuda), **resolverla** (nota obligatoria), **redirigirla** a otro equipo del mismo
  producto (nivel 2 o superior) o **devolverla** a la mesa de ayuda.
- Redirigir mantiene la misma derivación e historial. Si el destino es del mismo nivel, el
  reloj de las metas de ese nivel se reinicia; si es de otro nivel, rigen las metas del nuevo
  nivel. El tiempo total se conserva (ADR-0019). Máximo de redirecciones configurable (por
  defecto 2).
- Puede vincularse a varios tickets (mismo problema afectando a varios clientes).

## Resolución de contacto

1. Usuario del sistema identificado por el token firmado del producto (`iss` + `sub`; ADR-0023).
2. Contacto conocido por correo.
3. Dominio del correo → empresa (excluye proveedores gratuitos).
4. Contacto sin empresa, vinculable después.

Modelado (ADR-0032): `Company` y `Contact` son globales (no por producto). Un contacto tiene un
correo normalizado, un nombre y identidades externas `{ productId, externalUserId }`; es único por correo y por
identidad, y una empresa es única por nombre y por dominio (índices únicos parciales). Solo los claims de un
token actualizan un contacto, un token no toma el correo de otro contacto y un claim `company` nunca crea una
empresa. Los eventos llevan solo ids (y el dominio de una empresa). Los datos personales viven aparte, en el
subdocumento `pii` del contacto y en los ids externos, para poder anonimizarlos después (Ley 21.719, Fase 4).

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
| Administrador de plataforma | `PLATFORM_ADMIN` (`Agent.platformAdmin`) |
| Derivación | `Escalation` |
| Derivar | `EscalateTicket` |
| Tomar derivación | `TakeEscalation` |
| Redirigir derivación | `RedirectEscalation` |
| Devolver a mesa de ayuda | `ReturnEscalation` |
| Solicitar información | `RequestInformation` |
| Responder al cliente | `ReplyToCustomer` |
| Cancelar envío | `CancelReplyDelivery` |
| Respuesta rápida | `CannedResponse` |
| Estado / categoría de estado | `Status` / `StatusCategory` |
| Categoría (tema) de ticket | `Topic` (`topicId`) |
| Prioridad | `priority` (`LOW`, `NORMAL`, `HIGH`, `URGENT`) |
| Transición | `Transition` |
| Flujo | `Workflow` |
| Fuente de ingreso | `TicketSource` (`WEB`, `EMAIL`, `API`) |
| Envío diferido | delayed delivery (`DeliveryStatus`) |
| Tarea programada | `ScheduledTask` |
| Cola de triage | `PENDING_TRIAGE` (estado de sistema, ticket sin producto) |
| Clasificar ticket de triage | `TriageTicket` (evento `TicketTriaged`) |
| Descartar ticket / restaurar | `DiscardTicket` (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`; evento `TicketDiscarded`) / `RestoreDiscardedTicket` (`TicketRestored`) |
| Ticket descartado | `DISCARDED` (estado de sistema terminal) |
| Equipo de triage | `triageTeamId` (ajuste de plataforma) |
| Número de ticket | `TicketNumber` (`{PREFIJO}-{secuencia}`, prefijo reservado `TRI`) |
| Meta interna por nivel (antes "SLA interno de equipo", OLA) | `LevelTarget` (ADR-0019) |
