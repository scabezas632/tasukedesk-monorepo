# ADR-0034: Núcleo de tickets (slice 7a): ingreso idempotente, mensajes, visibilidad y acceso

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-04
- Modificada por: [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (§4: qué se borra de un ticket y qué queda),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (la empresa de la instantánea del contacto sigue un vínculo hecho desde el ticket; el resto de la instantánea no cambia), [ADR-0049](0049-adjuntos.md) (un mensaje con adjuntos puede tener el cuerpo vacío)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0018](0018-triage-y-numeracion.md) (número), [ADR-0020](0020-valores-iniciales-de-un-producto.md) (producto listo, prioridad y tema), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría), [ADR-0024](0024-descarte-de-tickets.md) (estados de sistema), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (equipo dueño), [ADR-0032](0032-contactos-resolucion-y-administracion.md) (contactos)

## Contexto
La slice 7a abre el contexto `ticketing` (hito interno de la Fase 1: todavía no se responde al cliente):
`Ticket`, `Message`, `OpenTicket`, `AddCustomerMessage`, `AddInternalNote`, `AssignTicket`, la consulta
`GetTicket` y cuatro endpoints (`POST /v1/tickets`, `GET /v1/tickets/:id`, `POST /v1/tickets/:id/messages`,
`POST /v1/tickets/:id/notes`). docs/03, docs/04 y los ADR fijan casi todo, pero dejan abiertas o ambiguas
algunas decisiones. Este ADR las recoge; la única que corrige un texto vigente es el alcance de la clave de
idempotencia (docs/04, docs/02, docs/07).

## Decisión

### 1. La clave de ingreso idempotente incluye el producto
La clave es `{ productId, source, externalId }` (índice único parcial sobre los tickets con `externalId`),
no `{ source, externalId }`. Los sistemas de dos productos eligen sus ids por separado (`order-17` de uno no
es `order-17` de otro): con una clave compartida, la petición de un producto recibiría el ticket del otro.
Para el correo el `Message-ID` es único de todas formas, y un ticket en triage (sin producto) usa
`(null, EMAIL, Message-ID)`.

Un reintento responde el ticket que abrió la primera petición (200, sin escribir nada, sin resolver el
contacto y sin gastar un número); la primera responde 201. Si dos peticiones compiten por la clave, el
índice deja ganar a una y la otra, ya revertida, lee al ganador y lo responde. Un **cliente** nunca recibe el
ticket de otro cliente que usó el mismo id: es un conflicto (409), porque el id lo elige quien llama.

### 2. El actor decide el producto y la fuente
`OpenTicket` lo ejecuta un cliente (token de su producto + `product-key`, fuente `WEB`) o el servidor de un
producto con una API key con alcance `tickets:create` (fuente `API`). Cualquier otro actor se rechaza. El
producto sale del actor, nunca del cuerpo: el cuerpo de la petición es estricto y rechaza `productId`,
`source`, `statusId`, el equipo dueño y la prioridad (no se exponen en esta slice). Un servidor indica a quién
abre el ticket con `requester` (correo y, si lo tiene, nombre): es el paso 2 a 4 de la cadena de contactos
(ADR-0032), que encuentra o crea el contacto y nunca lo actualiza (solo los claims de un token lo hacen). El
correo no tiene adaptador todavía (Fase 2).

### 3. El pedido es el primer mensaje
La petición que abre el ticket queda como su primer mensaje `PUBLIC`, escrito por el contacto (no por la API
key). `TicketOpened` lo nombra (`messageId`) y no se emite además `CustomerMessageAdded` para él. `Ticket`
no tiene asunto: docs/03 no lo define.

> Modificado por [ADR-0039](0039-asunto-y-extracto-del-ticket.md): el ticket gana un asunto opcional y un extracto del primer mensaje.

### 4. Mensajes
`Message` es un agregado propio en la colección `messages`; el ticket solo guarda los contadores
(`messageCount`, `lastMessageAt`). Hay tres formas de crearlo y ninguna más: el mensaje del cliente
(`PUBLIC`, autor contacto), el primero del ticket y la nota interna (`INTERNAL`, autor agente). Un mensaje
público de un agente es `ReplyToCustomer` (Fase 2, regla de oro 1). El cuerpo se guarda tal cual lo escribió
la persona (se rechaza solo el vacío, el que pasa de 20.000 caracteres y el NUL) bajo `pii.body`.

> Modificado por [ADR-0049](0049-adjuntos.md): un mensaje con al menos un adjunto puede tener el cuerpo vacío.

### 5. Datos personales
- El ticket guarda una instantánea del contacto al abrirlo: `contact.companyId` y, bajo `contact.pii`,
  nombre y correo (docs/03). Nada de eso sale por la API (la vista del agente muestra nombre y empresa, sin
  correo), los eventos, los logs ni la auditoría. El anonimizador de la Fase 4 vacía `contact.pii` y
  `messages.pii` (ADR-0021).
- Los eventos llevan ids y los conjuntos cerrados (`priority`, `source`, `visibility`, `from`, `to`); el
  `externalId`, el número y el cuerpo no están en ningún contrato de evento. La lista de claves de la
  auditoría gana `source`.

### 6. Qué ve cada uno
El cliente que abrió el ticket ve el ticket y **solo** sus mensajes `PUBLIC` (la consulta los pide filtrados:
el almacén no le entrega una nota interna). No ve estado (las etiquetas visibles para el cliente son una
decisión pendiente, conflicto C14 de docs/11), asignado, equipo, contadores ni hora de la última actividad:
cada uno le diría cuántas notas internas hay o cuándo se añadió una. El agente que ve el ticket lo lee con
sus hechos, la categoría de su estado y todos los mensajes con visibilidad y autor.

### 7. Acceso
- **Ve** un ticket: el contacto que lo abrió, en el producto de su token (el token de un producto no abre
  nada de otro; `companyScope` todavía no amplía la vista); un `AGENT` del equipo dueño (`ownerTeamId`); y
  `SUPERVISOR` o más del producto, que ven todos los equipos (ADR-0017). Un administrador de plataforma sin
  membresía, un especialista, un servicio y un agente de otro producto no ven nada. La política siempre mira
  el `ownerTeamId` del ticket, nunca "la mesa de ayuda del producto" (ADR-0025).
- **Nota interna**: quien ve el ticket como agente.
- **Asignar** (docs/04): los miembros del equipo dueño **toman** un ticket (sin asignado, o ya suyo);
  asignarlo a otro agente, o quitárselo a uno, es una reasignación y exige `SUPERVISOR`. El asignado siempre
  pertenece al `ownerTeamId` (el rol en el producto no basta: lo comprueba el caso de uso, después de
  autorizar al actor, para no revelar quién está en el equipo). Un `SUPERVISOR` fuera del equipo puede
  asignar a un miembro, pero no tomar el ticket para sí.
- Quien no ve el ticket recibe 404 (nadie aprende qué tickets existen); quien lo ve pero no puede hacer la
  acción (el cliente que intenta una nota, un agente que intenta un mensaje de cliente, un `AGENT` que
  reasigna) recibe 403.

### 8. Estados que reciben mensajes
> Sustituida por [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md): un `SOLVED` se reabre, un `CLOSED`
> abre un ticket de seguimiento y un `DISCARDED` responde 409 `CONVERSATION_CLOSED`. Lo que sigue describe la slice 7a.

Un ticket `CLOSED` es inmutable: rechaza mensajes, notas y asignaciones (409). Uno `SOLVED` recibe el
mensaje del cliente y **sigue** `SOLVED`: volver a `OPEN` es una transición (condiciones y validadores del
flujo), que llega con la evaluación del flujo en la slice siguiente. El ticket de seguimiento para un
`CLOSED` tampoco existe todavía. Los estados de sistema `PENDING_TRIAGE` y `DISCARDED` están modelados
(`TicketState`) pero ningún caso de uso llega a ellos.

### 9. Numeración
El número se reserva **antes** de la transacción del ticket (ADR-0018) con un contador por prefijo en
`counters`, fuera de cualquier transacción en curso (`session: null`): ni se revierte con el ticket ni
serializa las peticiones. Se reserva después de resolver el contacto y de comprobar la petición, para que
una petición que no puede abrir un ticket no cree un contacto ni gaste un número.

## Consecuencias
- Reintentar es seguro y barato; un cliente no puede apropiarse del ticket de otro con un id repetido; la
  clave por producto exige actualizar los textos que decían `{source, externalId}` (hecho en esta slice).
- El cliente solo ve lo que escribió y lo que se le envíe: cuando exista `ReplyToCustomer`, la vista del
  cliente mostrará las respuestas `SENT` y el autor `SUPPORT` ya está previsto en el contrato.
- Un `CLOSED` que recibe un mensaje del cliente lo rechaza (409) hasta que exista el ticket de seguimiento;
  un `SOLVED` acumula mensajes sin reabrirse hasta la slice de transiciones.
- La instantánea guarda el correo aunque nada lo lea todavía (docs/03 lo pide): quedará disponible para el
  correo de la Fase 2 y para el anonimizador.
- No hay endpoint de asignación todavía: `AssignTicket` existe como caso de uso (Slack y el panel lo usarán).

## Alternativas consideradas
- **Clave `{source, externalId}` global:** más simple, pero una colisión entre productos devolvería el
  ticket ajeno o rechazaría una petición legítima.
- **Dejar que el cuerpo indique producto o fuente:** una API key podría abrir tickets en otro producto.
- **Un `CustomerMessageAdded` también para el primer mensaje:** el consumidor de Slack publicaría el hilo
  dos veces.
- **Mostrar al cliente el estado, `messageCount` o `lastMessageAt`:** filtraría la existencia y el momento de
  las notas internas.
- **Guardar solo `{ nombre, empresa }` en la instantánea:** más mínimo, pero se aparta de docs/03 (nombre,
  correo, empresa) y ADR-0021 la cuenta entre lo que el anonimizador limpia.
- **Reabrir el `SOLVED` al recibir el mensaje del cliente:** exige decidir a qué estado vuelve y si las
  condiciones del flujo aplican a una transición del sistema; es el trabajo de la slice de transiciones.
