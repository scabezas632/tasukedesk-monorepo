# ADR-0095: Mover un ticket a otro producto

- Estado: Aceptada (2026-11-14)
- Implementación: Parcial (la API mueve y divide hacia otro producto, con sus disparadores, la variable
  `{{ticket.previousNumber}}`, las reglas precreadas «Aviso al mover» y «Aviso al dividir», los mensajes que llegan
  tarde al ticket de origen, los enlaces en las vistas y el historial de cada ticket y la lista de destinos
  `GET /v1/ticket-move-targets`; el panel mueve y divide hacia otro producto con esa lista; el widget muestra su texto
  fijo cuando la consulta pasó a otro producto; faltan la documentación funcional y las pruebas de Playwright)
- Fecha: 2026-10-29
- Modifica: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) §5 (dividir
  con un producto destino), [ADR-0024](0024-descarte-de-tickets.md) (motivo de descarte `MOVED`, que no se restaura),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) §3 y [ADR-0048](0048-canal-de-correo.md)
  (un correo a un ticket movido llega al ticket nuevo) y [ADR-0085](0085-automatizaciones-de-tickets.md) (§1: disparadores
  «ticket creado por un movimiento» y «ticket creado por una división desde otro producto»; §9: dos reglas precreadas
  más; una variable más para sus avisos). La regla de oro 1 de `CLAUDE.md` suma estos dos avisos a sus excepciones
  (puntos 6 y 10)
- Decisiones de producto (2026-10-29): mover **no cambia** el producto ni la mesa de ayuda de ningún ticket. El ticket
  de origen se descarta y se abre uno nuevo en el producto destino, enlazados entre sí. El cliente recibe un aviso del
  sistema desde el producto destino. (2026-11-14): el agente elige qué notas internas del origen se copian al ticket
  nuevo (§4), y dividir un ticket puede abrir el ticket nuevo directamente en otro producto (§10).
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0018](0018-triage-y-numeracion.md) (números),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (una mesa de ayuda por producto, sin cambios),
  [ADR-0049](0049-adjuntos.md) y [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (adjuntos),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) y [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (avisos que ya son
  reglas precreadas), [ADR-0051](0051-triage-para-todos-los-agentes.md) (triage),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) y
  [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (SLA),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (tema y prioridad),
  [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (derivaciones),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (tickets relacionados y copia de adjuntos),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (un ticket que no dispara «ticket creado»),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (etiquetas)

## Contexto
Un ticket llega a veces al producto equivocado: el cliente elige otro producto en el widget, escribe al buzón de
soporte de otro producto, o un servicio abre el ticket con la clave de API de otro producto. Hoy la mesa de ayuda no
puede corregirlo. Solo puede descartarlo (ADR-0024, y solo mientras sigue en `NEW` sin respuestas públicas) o pedirle al
cliente que escriba de nuevo en el lugar correcto: el cliente repite su caso y el historial queda partido.

Lo que hay hoy y este ADR reutiliza:
- **El producto y el dueño de un ticket son fijos:** `ownerTeamId` «no cambia durante la vida del ticket» (ADR-0025),
  y `Ticket.triage` (`apps/api/src/ticketing/domain/ticket.ts:963`) es el único camino que da un producto a un ticket.
  Casi todo lo del ticket depende del producto: el flujo y su versión, los estados, el tema, el asignado, los relojes de
  SLA, las relaciones (ADR-0076 §1, mismo producto y mesa de ayuda) y las derivaciones (ADR-0066 §2, un solo producto).
- **El descarte** (`Ticket.discard`, `ticket.ts:985`) acepta un ticket en triage o en un estado de categoría `NEW`
  (`NOT_NEW` en otro caso, `ticket.ts:989`), con un motivo de un conjunto cerrado (`DiscardReason`,
  `apps/api/src/ticketing/domain/ticket-vocabulary.ts:77`: `SPAM`, `AUTOMATED`, `NOT_SUPPORT`), que el contrato del
  evento replica (una prueba falla si divergen). Un ticket descartado no entra en ninguna lista del cliente
  (`list-my-tickets.ts:32`), no se cuenta en el SLA ni en las métricas de soporte y se cuenta aparte por motivo
  (ADR-0024). `RestoreDiscardedTicket` lo devuelve a un estado `NEW` dentro de 30 días. Descartar no quita sus
  relaciones (ADR-0076): `RelateTickets` solo impide crear otras nuevas (`relate-tickets.ts:71`).
- **Mensajes a un ticket descartado** (ADR-0035 §3): el widget y la API reciben 409 `CONVERSATION_CLOSED` y no se
  guarda nada. Un correo se hila al ticket descartado solo si el remitente está autenticado (ADR-0048 §3,
  `ReceiveEmail`, `apps/api/src/ticketing/application/receive-email.ts`). Se guarda en el ticket sin moverlo
  (`AddCustomerMessage.storeOnDiscarded`), y solo un descarte `NOT_SUPPORT` envía el aviso fijo «escribe un mensaje
  nuevo» de ADR-0035.
- **Un ticket que nace de otro:** `SplitTicket` (ADR-0035) ya abre un ticket nuevo con una copia de un mensaje y
  `origin: SPLIT` con los ids del original (`TicketOriginKind`, `ticket-vocabulary.ts:91`). La respuesta común copia
  cada adjunto como un adjunto propio de cada ticket, y la retención sigue siendo por ticket (ADR-0076 §4,
  ADR-0072 §6).
- **Avisos al cliente:** el acuse (ADR-0050) y el aviso al derivar (ADR-0053) son reglas precreadas de ADR-0085 §9,
  sembradas por `noticeRulesOf` (`apps/api/src/automations/domain/automation-notice-rules.ts`) al crear un producto y,
  en los productos que ya existían, por una migración con marca (`automation_notice_rule_seeds`). Sus variables son
  `{{ticket.number}}`, `{{product.name}}` y `{{contact.firstName}}` (`AUTOMATION_NOTICE_FIELDS`,
  `apps/api/src/shared/kernel/automation-notice-template.ts:12`), más `{{ticket.subject}}` en «ticket creado». Todo
  aviso, salvo el de `NOT_SUPPORT`, lleva el número del ticket (`send-system-notice.ts:382`), y sale del buzón del
  producto del ticket (`email-system-notice.channel.ts:30-32`). Solo los tickets de correo reciben avisos
  (`NOT_EMAIL`, `system-notice.policy.ts:102`).

## Decisión
Los nombres marcados *(propuesto)* todavía no existen en el código.

### 1. El caso de uso
`MoveTicketToProduct` *(propuesto)* hace, en **una sola unidad de trabajo**:
1. descarta el ticket de origen con el motivo `MOVED` (punto 3);
2. abre un ticket nuevo en el producto destino (punto 4);
3. enlaza los dos (punto 5) y guarda el motivo como nota interna en los dos.

Ningún ticket cambia su `productId` ni su `ownerTeamId`: ADR-0025 queda intacto, y cada ticket conserva su flujo, sus
estados, sus relojes y sus relaciones de un solo producto. El número del ticket nuevo se reserva antes de la
transacción, como en `OpenTicket` (un intento que falla deja un hueco, ADR-0018).

### 2. Quién mueve y qué tickets
- **Quién:** un miembro de la **mesa de ayuda dueña del ticket de origen** con al menos `AGENT` en su producto, los
  mismos que responden y descartan (ADR-0024, regla de oro 1). No necesita un rol en el destino: las mesas de ayuda de
  dos productos suelen ser personas distintas. El `SUPERVISOR` o `PRODUCT_ADMIN` que no es de la mesa de ayuda, el
  `PLATFORM_ADMIN` por su marca y las reglas de automatización no mueven. La autorización está en la política del caso
  de uso (regla de oro 9). Orden: 404 a quien no ve el ticket, 403 `TICKET_MOVE_NOT_ALLOWED` *(propuesto)* a quien lo ve
  sin ser de su mesa de ayuda. Un producto destino que no es de la organización es 404.
- **Destino:** otro producto de la organización que recibe tickets (409 `PRODUCT_NOT_ACCEPTING_TICKETS`, como
  `OpenTicket`).
- **Qué tickets:** los de las categorías `NEW`, `OPEN`, `WAITING_CUSTOMER` y `ON_HOLD`. Si no, 409
  `TICKET_NOT_MOVABLE` *(propuesto)* con el motivo en `reason`:
  - `PENDING_TRIAGE`: un ticket en triage se clasifica en el producto correcto (ADR-0051).
  - `DISCARDED`: ya está fuera del trabajo; uno ya movido responde por la idempotencia (punto 9).
  - `SOLVED` y `CLOSED`: el caso está terminado, y descartarlo lo sacaría de las métricas de resolución y de la CSAT
    (ADR-0086). Si el cliente vuelve a escribir, el seguimiento de ADR-0035 se mueve como cualquier ticket abierto.
  - `SAME_PRODUCT`: el destino es el producto del ticket.
  - `OPEN_ESCALATIONS`: tiene una derivación abierta, como origen o vinculado (ADR-0066). Un ticket descartado no tiene
    derivaciones abiertas (ADR-0024), y la derivación no puede pasar al ticket nuevo porque es de un solo producto. La
    mesa de ayuda la cierra o desvincula el ticket antes.
  - `REPLY_PENDING`: tiene una respuesta pública `SCHEDULED` o `SENDING`. Saldría desde un ticket descartado y sus
    efectos de `ReplyDelivered` caerían en él (regla de oro 4). No se cancela sola: el agente espera el fin de la
    ventana o la deshace (ADR-0008). Una respuesta común en preparación cuenta (ADR-0076 §4).
  - `DESTINATION_HAS_NO_MAILBOX`: un ticket de correo y un destino sin buzón conectado; ni el aviso ni las respuestas
    podrían salir. Un buzón conectado en modo solo lectura (`READ_ONLY`) cuenta como ninguno, porque nunca envía al
    cliente (decisión de producto, 2026-11-14).

### 3. El ticket de origen: descartado con `MOVED`
- `DiscardReason` suma `MOVED` *(propuesto)*, y el contrato del evento lo replica. No se usa `NOT_SUPPORT`: ese motivo
  dispara el aviso de ADR-0035 («escribe un mensaje nuevo»), que aquí sería falso.
- **Un método propio del agregado,** `Ticket.markMovedTo(ticketId)` *(propuesto)*, descarta con `MOVED` desde
  cualquiera de las cuatro categorías del punto 2 y guarda el id del ticket nuevo en el registro del descarte
  (`discard.movedToTicketId` *(propuesto)*). `Ticket.discard` y `DiscardTicket` no cambian: siguen aceptando solo `NEW`
  sin respuestas públicas y no aceptan `MOVED` desde la API (422). La regla de `NEW` existe para que un ticket con
  trabajo no desaparezca de las métricas sin dejar rastro. Un movimiento no pierde nada: la conversación sigue en el
  ticket nuevo y el enlace lleva de uno al otro.
- **No se restaura:** `RestoreDiscardedTicket` lo rechaza (409 `TICKET_NOT_RESTORABLE`, motivo `MOVED`
  *(propuesto)*). Así nunca hay dos tickets vivos para el mismo caso.
- Lo demás es el descarte de siempre: el ticket conserva su número, sus mensajes, sus notas, su asignado y sus
  relaciones (ADR-0076, como cualquier descarte), los relojes de SLA se pausan (ADR-0059 §3), sale de la bandeja y de
  las listas del cliente.
- **Analytics:** como todo descarte, queda fuera del SLA y de las métricas de soporte, contado aparte por motivo
  (ADR-0024). `MOVED` se muestra como «Movidos», separado de los motivos de rechazo (spam, automático, no es soporte),
  con el producto destino: sirve para ver qué entrada confunde a los clientes. Hoy `analytics` solo tiene la CSAT
  (`apps/api/src/analytics`); el informe de volumen que se construya cuenta el caso una vez, en el ticket nuevo.

### 4. El ticket nuevo, en el destino
- Lo abre el caso de uso con `Ticket.open`, como `SplitTicket`: **número del destino**, dueño del destino resuelto por
  `HelpDeskResolver` (ADR-0025), estado `NEW` por defecto y versión vigente del flujo del destino. Origen
  `{ kind: 'MOVE', ticketId }` (`TicketOriginKind.MOVE` *(propuesto)*), ids solamente.
- **El mismo contacto, la misma empresa y el mismo canal** (`source`): el contacto y la empresa son de la organización
  (ADR-0032), y un ticket de correo sigue respondiéndose por correo. Se copian la instantánea del contacto, el asunto
  original y el de trabajo y el extracto (ADR-0039, ADR-0043). No hay `externalId`: la clave de ingreso idempotente es
  del origen.
- **Prioridad:** se copia (es fija, no del producto). **Tema:** solo si el comando trae un `topicId` activo del
  destino; si no, sin tema. **Etiquetas** (ADR-0091): no se copian, son del catálogo del origen.
  **Asignado:** ninguno.
- **SLA:** los relojes empiezan en el instante del movimiento, con la política y el calendario del destino y si su SLA
  está activo (ADR-0058, ADR-0060). Es un caso nuevo para la mesa de ayuda destino.
- **Mensajes (decisión de producto, 2026-10-29):** se copia la **conversación pública** en su orden y con su instante
  original: los mensajes `PUBLIC` del cliente y las respuestas públicas de los agentes del origen que **ya salieron**
  (`deliveryStatus` `SENT`). No se copian las respuestas `SCHEDULED`, `SENDING`, `FAILED` ni `CANCELLED`, que el cliente
  no recibió.
  - **Notas internas elegidas por el agente (decisión de producto, 2026-11-14):** el comando trae `noteIds` opcional,
    las notas internas del origen que el agente decide llevar; sin `noteIds` no se copia ninguna. Solo se aceptan notas
    `INTERNAL` del ticket de origen escritas por un agente (no la nota del motivo de este movimiento); cualquier otro id
    es 422 `VALIDATION_FAILED`, sin repetir el id. Hasta 50. La copia sigue siendo `INTERNAL` (regla de oro 2: nunca
    llega al cliente ni a un canal `external`), con su instante y su autor originales, y se intercala en el orden de la
    conversación. No se copian todas por defecto porque la mesa de ayuda destino no tiene rol en el origen (ADR-0017):
    una nota puede nombrar derivaciones o equipos de otro producto que allí no se pueden abrir. Que cruce cada nota es
    una decisión de quien mueve, que conoce el caso; el diálogo lo advierte.
  - Cada copia lleva `copiedFrom: { ticketId, messageId }` *(propuesto)*, y el panel la muestra como «copiado de
    ABC-77». Conserva su autor: el contacto, o el agente del origen (`author: { type: 'AGENT', id }`, `message.ts:40`).
    El agente es de la organización y el panel lo muestra por su nombre aunque no sea de la mesa de ayuda destino, como
    un comentario importado de un agente (ADR-0078 §4).
  - **Una copia no es un mensaje nuevo ni una entrega.** La crea un método propio, como `Message.import`
    (`message.ts:417-422`), que no registra eventos: ningún manejador de mensaje nuevo reacciona, nada se programa ni se
    envía (reglas de oro 1 y 4) y no llega a Slack, al correo ni a otra integración. Una respuesta copiada no tiene
    estado de entrega propio, no pasa por `ReplyDelivered` y no fija `firstResponseAt`, que solo fija una entrega real
    (`ticket.ts:695`). La primera respuesta del SLA del destino es la primera que su mesa de ayuda entregue. Un mensaje
    del cliente copiado tampoco cuenta como mensaje nuevo: no reabre, no dispara «el cliente respondió» (ADR-0085 §1) ni
    avisa a nadie.
  - Las copias no conservan el `Message-ID` de correo, que identifica un solo mensaje; los participantes del correo sí
    se copian, para que las reglas de ADR-0048 §4 sigan valiendo.
- **Adjuntos:** cada adjunto de esos mensajes y de las notas elegidas se copia como un adjunto propio del ticket nuevo, como en la respuesta
  común (ADR-0076 §4). La copia de los archivos la hace una tarea del scheduler (`ticketing.copy-moved-attachments`
  *(propuesto)*), idempotente por adjunto y programada en la misma unidad de trabajo. Hasta que termina, el panel
  muestra el adjunto como «copiando». Cada copia tiene la retención de su ticket (ADR-0072 §6).
- **Motivo:** el comando exige un motivo (1 a 2000 caracteres), que se guarda como **nota interna** en los dos
  tickets, autor el agente. Es texto de una persona: nunca va en un evento, un log ni la auditoría.

### 5. El enlace entre los dos
- El ticket nuevo apunta al de origen por su `origin` (`MOVE`) y el de origen al nuevo por `discard.movedToTicketId`.
  Es un enlace propio, uno a uno: **no** es una relación de ADR-0076, que exige la misma mesa de ayuda, ni un vínculo de
  ADR-0066, que rechaza otro producto.
- El panel muestra en cada ticket el número del otro: «Movido a IBU-1042» y «Movido desde ABC-77». Abrirlo sigue la
  política de acceso de siempre (ADR-0017): un agente del origen sin rol en el destino ve el número, pero no puede abrir
  el ticket nuevo (404), y al revés.

### 6. El aviso al cliente
- **Regla precreada del destino:** cada producto recibe «Aviso al mover» *(propuesto)*: «Ticket creado por un
  movimiento → aviso al cliente», **encendida**, con un texto sugerido en el idioma del cliente del producto, que el
  `PRODUCT_ADMIN` edita, apaga o borra como cualquier regla (ADR-0085 §7). Se siembra como las otras dos: con
  `SeedExampleRules` al crear un producto, y en los productos existentes por una migración hacia adelante (staging tiene
  datos). La marca de la siembra gana el id de la tercera regla.
- **Disparador nuevo** de ADR-0085 §1: `TICKET_CREATED_BY_MOVE` *(propuesto)*, que evalúan las reglas del producto
  destino. Las reglas de «ticket creado» del destino (el acuse de recibo entre ellas) **no** se disparan para un ticket
  movido, como no se disparan para uno importado (ADR-0078 §2): el cliente no escribió nada nuevo.
- **Variables:** las de todo aviso de regla (`{{ticket.number}}`, el número nuevo; `{{product.name}}`, el destino;
  `{{contact.firstName}}`) y una más, solo para este disparador: `{{ticket.previousNumber}}` *(propuesto)*, el número
  del ticket de origen, que el cliente puede conocer. Nada más: ni el motivo, ni el equipo, ni la nota (regla de oro 1).
  Texto sugerido (ejemplo): «Hola {{contact.firstName}}: tu consulta {{ticket.previousNumber}} ahora la atiende el
  equipo de {{product.name}} con el número {{ticket.number}}. Si quieres agregar algo, responde a este correo.»
- **Desde el buzón del destino,** con el número nuevo en el `Message-ID` y el `Reply-To` del buzón, como todo aviso
  con número (`send-system-notice.ts:382`). «Responder en el hilo» significa responder a este aviso: la respuesta llega
  al buzón del destino y se une al ticket nuevo por su número.
- Es un aviso del sistema: sale por el puerto de avisos del sistema, nunca por `ReplyToCustomer`. La lista de avisos de la
  regla de oro 1 en `CLAUDE.md` nombra también este.
- **Solo tickets de correo** (límite conocido): `systemNoticeRefusal` devuelve `NOT_EMAIL` para los demás canales. Un
  ticket de widget o de API no recibe aviso aunque el contacto tenga correo. Es el pendiente de los avisos de regla en
  otros canales ([11](../11-oportunidades-y-paridad.md), fila de automatizaciones), que necesita su propia decisión.

### 7. Mensajes que llegan tarde al ticket de origen
- **Widget y API:** como hoy, 409 `CONVERSATION_CLOSED` y no se guarda nada (ADR-0035 §3). Para un ticket movido el
  Problem lleva `reason: 'MOVED'` *(propuesto)*, un código fijo y sin valores. El widget muestra un texto fijo por i18n:
  la consulta pasó a otro equipo de soporte y conviene abrirla desde el producto correspondiente. No muestra el número
  nuevo ni el producto, porque el Problem nunca lleva valores. El widget del origen tampoco podría abrir el ticket del
  destino.
- **Correo al hilo viejo:** `ReceiveEmail` encuentra el ticket de origen como hoy (por `Message-ID`, número o
  subdirección, en el producto del buzón). Si está descartado con `MOVED` **y el remitente está autenticado**, el filtro
  de ADR-0048 §3, sigue `movedToTicketId` **un salto** y agrega el mensaje al ticket nuevo con `AddCustomerMessage`, en
  lugar de guardarlo en el descartado. Si el ticket nuevo ya no recibe mensajes (descartado o movido otra vez), se
  aplican sus reglas de siempre, sin otro salto. Lo mismo vale para un correo a un ticket cerrado cuya cadena de
  seguimientos (ADR-0035 §2) termina en un ticket movido: sigue ese único salto hasta el ticket nuevo, con las mismas
  condiciones. Un remitente sin autenticar abre un ticket nuevo, como hoy. Solo cambia
  el caso `MOVED`: los demás descartes siguen guardando el correo en el ticket descartado.

### 8. Eventos e historial
Ids y códigos solamente (regla de oro 7):
- `ticketing.ticket-discarded` del origen, con `reason: 'MOVED'`;
- `ticketing.ticket-opened` del nuevo, con su origen `MOVE`;
- `ticketing.ticket-moved-to-product` *(propuesto)*: `fromTicketId`, `toTicketId`, `fromProductId`, `toProductId` y
  los ids de las dos notas. Es el que dispara la regla del punto 6 y une los dos tickets en la auditoría (ADR-0021) y en
  el historial de cada uno (ADR-0067 §3).

No se emiten eventos por cada mensaje copiado: el historial del ticket nuevo empieza con «Movido desde ABC-77».

### 9. Concurrencia, idempotencia, API y errores
- `expectedVersion` opcional sobre el ticket de origen: una versión distinta es 409 `CONCURRENT_MODIFICATION`. Dos
  movimientos a la vez compiten por la misma actualización del origen y solo uno escribe.
- **Idempotente:** mover de nuevo un ticket ya movido **al mismo producto** responde el ticket nuevo que ya existe, sin
  escribir. A otro producto es 409 `TICKET_NOT_MOVABLE` (`DISCARDED`).
- API *(propuesto)*: `POST /v1/tickets/:id/product-move` con `{ productId, reason, topicId?, noteIds?, expectedVersion? }`; 200
  con los dos ids y el número nuevo. Errores en Problem Details (RFC 9457): 404 `TICKET_NOT_FOUND`, 403
  `TICKET_MOVE_NOT_ALLOWED`, 409 `TICKET_NOT_MOVABLE` (`reason`), 409 `PRODUCT_NOT_ACCEPTING_TICKETS`, 409
  `CONCURRENT_MODIFICATION`, 422 `VALIDATION_FAILED` (motivo vacío o largo) y el error de tema existente para un tema que
  no es activo del destino. Ningún error repite valores de la entrada.
- Panel: «Mover a otro producto» en «Más acciones», con el producto, el tema opcional, el motivo y la lista de notas
  internas del origen para marcar las que se llevan (ninguna marcada al abrir), y el aviso de lo que
  pasa: el ticket se descarta, se abre otro con número nuevo y quizá el agente no pueda abrirlo. Después muestra el
  número nuevo. Textos por claves i18n.

### 10. Dividir con un producto destino
Un cliente escribe en su ticket «y además pasa esto otro», y lo otro es de otro producto. Hoy `SplitTicket` (ADR-0035
§5) siempre abre el ticket nuevo en el producto del original (`split-ticket.ts`, `original.productId`). Para llevarlo a
otro producto habría que dividir y después mover, con tres tickets para dos casos y el mensaje copiado dos veces. En
cambio, `SplitTicket` acepta un **`productId` opcional**:
- **Sin `productId`, o con el del original:** la división de siempre, sin cambios.
- **Con otro producto de la organización:** el ticket nuevo se abre **directamente en el destino**, con las mismas reglas
  que el ticket nuevo de un movimiento (§4): número, dueño, flujo, estado `NEW` y SLA del destino; mismo contacto,
  empresa y canal; tema solo si el comando trae un `topicId` activo del destino; sin etiquetas ni asignado. Su único
  mensaje es la copia del mensaje elegido, como en la división de siempre, con sus adjuntos copiados por la tarea de §4.
  Origen `{ kind: 'SPLIT', ticketId, messageId }` como hoy: el producto del ticket nuevo ya dice que salió de otro.
- **El original no cambia:** sigue vivo en su producto, con el mensaje en su lugar, y no se descarta. No es un
  movimiento: no hay `MOVED`, ni `movedToTicketId`, ni `ticket-moved-to-product`.
- **Quién:** los mismos que mueven (§2), un miembro de la mesa de ayuda dueña del original con al menos `AGENT`. La
  división en el mismo producto sigue abierta a quien puede agregar una nota (ADR-0035 §5); abrir trabajo en otro
  producto es una decisión de la mesa de ayuda, como mover. 403 `SPLIT_NOT_ALLOWED` a quien ve el ticket sin serlo.
- **Destino:** 409 `PRODUCT_NOT_ACCEPTING_TICKETS` si no recibe tickets, 404 si no es de la organización, y 409
  `TICKET_NOT_MOVABLE` con `DESTINATION_HAS_NO_MAILBOX` para un ticket de correo y un destino sin buzón. Los demás
  motivos de §2 no aplican: el original no se descarta, así que puede tener derivaciones abiertas, respuestas pendientes
  o estar resuelto, como en la división de siempre. Un ticket cerrado (`CLOSED`) no recibe la nota del motivo, así que
  dividirlo hacia otro producto se rechaza con 409 `TICKET_NOT_MODIFIABLE`; la división en el mismo producto sigue igual.
- **Motivo:** obligatorio con otro producto (1 a 2000 caracteres), como nota interna en los dos tickets, autor el
  agente. No se copian otras notas: el ticket nuevo es un caso nuevo con un solo mensaje.
- **Aviso al cliente (decisión de producto, 2026-11-14):** sí, solo cuando el destino es otro producto. Cada producto
  recibe una regla precreada más, «Aviso al dividir» *(propuesto)*: «Ticket creado por una división desde otro producto
  → aviso al cliente», **encendida**, editable como cualquier regla y sembrada junto a «Aviso al mover» (§6, con
  `SeedExampleRules` y la misma migración hacia adelante; la marca de la siembra gana también el id de esta cuarta
  regla). Disparador nuevo `TICKET_CREATED_BY_SPLIT_TO_PRODUCT` *(propuesto)*, que evalúan las reglas del destino; las
  reglas de «ticket creado» del destino no se disparan, como en toda división (el acuse ya excluye `SPLIT`). Variables:
  las de todo aviso de regla y `{{ticket.previousNumber}}`, el número del original, que el cliente conoce. Texto
  sugerido (ejemplo): «Hola {{contact.firstName}}: lo que nos contaste en tu consulta {{ticket.previousNumber}} lo
  atiende ahora el equipo de {{product.name}} con el número {{ticket.number}}. Tu consulta {{ticket.previousNumber}}
  sigue abierta.» Sale del buzón del destino con el número nuevo, por el puerto de avisos del sistema, y solo a tickets
  de correo, con los mismos límites de §6. Nada más: ni el motivo, ni el equipo, ni la nota (regla de oro 1). Una
  división en el mismo producto sigue sin aviso.
- **Enlace:** el ticket nuevo apunta al original por su `origin`, como hoy; el panel lo muestra como «Dividido desde
  ABC-77» y, en el original, «Dividido a IBU-1043». El acceso sigue ADR-0017, como en §5.
- **Idempotente** por ticket y mensaje, como hoy: dividir de nuevo el mismo mensaje responde el ticket que ya existe,
  esté en el producto que esté, sin escribir.
- **Evento:** `ticketing.ticket-opened` del nuevo con su origen `SPLIT`, como hoy, que ya lleva el `productId` del
  destino. Ids solamente.
- **API:** el cuerpo de la división es opcional: sin cuerpo, o con `{}`, es la división de siempre. Suma `productId?`,
  `topicId?` y `reason?` (obligatorio si `productId` es otro producto; si falta, 422 `INVALID_TICKET_DATA` con
  `field: reason`, porque solo el caso de uso sabe el producto del ticket). **Panel:** la acción «Dividir» del mensaje suma el producto destino
  (por defecto, el del ticket), y al elegir otro pide el tema opcional y el motivo.

## Consecuencias
- Un mensaje del cliente que pide algo de otro producto se divide directamente hacia él: dos tickets para dos casos,
  sin descartar el original, y el cliente de correo recibe «Aviso al dividir» con el número nuevo.
- La mesa de ayuda corrige un ticket en el producto equivocado sin pedirle al cliente que escriba de nuevo, y el
  cliente de correo recibe un aviso con el número nuevo.
- ADR-0025, ADR-0076 y ADR-0066 no cambian: ningún agregado vivo cambia de producto, así que no hay que remapear
  estados, flujos, relojes ni asignados, ni desrelacionar.
- El caso tiene dos números. El cliente ve el nuevo en el aviso; el panel muestra el enlace en los dos tickets.
- La mesa de ayuda destino ve toda la conversación pública, con las respuestas del origen marcadas como copias, el
  motivo y las notas internas que eligió el agente; las demás notas del origen solo las ve quien tenga un rol allí.
- Las copias necesitan un método de mensaje sin eventos y la marca `copiedFrom`; ninguna proyección de primera
  respuesta, Slack ni regla puede tratarlas como mensajes nuevos.
- Un cliente de widget o de API no recibe aviso, y el widget del origen solo le dice que la consulta pasó a otro equipo.
- `ReceiveEmail` sigue un salto para `MOVED`; el resto del correo entrante no cambia.
- Copiar los adjuntos multiplica su almacenamiento, como en la respuesta común; la retención sigue siendo por ticket.
- ADR-0024 suma un motivo que no se restaura y un método de descarte propio; ADR-0085 suma dos disparadores, una variable y
  dos reglas precreadas (la tercera y la cuarta), con una migración hacia adelante.
- Las reglas de oro se mantienen: los dos avisos nuevos son avisos del sistema de regla con variables permitidas (1,
  y su lista en `CLAUDE.md`), las notas internas copiadas siguen siendo `INTERNAL` y solo
  cruzan las que elige el agente (2), las respuestas pendientes y las derivaciones
  abiertas bloquean (4 y 6), los eventos llevan solo ids (7).

## Alternativas consideradas
- **Cambiar `productId` y `ownerTeamId` del ticket** (la versión anterior de esta propuesta): conservaba un solo número,
  pero un agregado vivo tenía que remapear su flujo y su estado a otro catálogo, recalcular sus relojes con otra
  política, perder o validar el asignado y el tema y desrelacionarse de todo (ADR-0076 §1). Además rompía ADR-0025
  («`ownerTeamId` no cambia») y dejaba un ticket con historia de dos productos para el acceso del cliente y el correo.
- **Cerrar el ticket y pedirle al cliente que abra otro:** es lo de hoy; el cliente repite su caso.
- **Descartar con `NOT_SUPPORT`:** dispara el aviso de ADR-0035 («escribe un mensaje nuevo»), que contradice al aviso
  del movimiento, y el ticket se podría restaurar.
- **Ampliar `Ticket.discard` a todas las categorías:** quitaría la protección de ADR-0024 al descarte manual de un
  ticket trabajado; un método propio limita la excepción al movimiento.
- **Enlazarlos con una relación de ADR-0076 o un vínculo de ADR-0066:** los dos exigen el mismo producto y la misma mesa
  de ayuda.
- **Copiar todas las notas internas:** pueden nombrar equipos y derivaciones de otro producto, que la mesa de ayuda
  destino no puede abrir, y cruzarían la frontera entre productos sin que nadie lo decida. Se descartó por la elección
  del agente (§4).
- **No copiar ninguna nota** (la versión del 2026-10-29): todo el contexto dependía del motivo. Se descartó el
  2026-11-14.
- **Copiar solo los mensajes del cliente:** la mesa de ayuda destino no sabría qué se le respondió ya al cliente.
- **Fusionar con un ticket del destino:** sirve para duplicados; la fusión sigue en el backlog
  ([08](../08-roadmap.md)).
- **Un aviso fijo, fuera de las automatizaciones:** el producto no podría editarlo ni apagarlo, y sería otro aviso suelto
  en la regla de oro 1, justo lo que ADR-0085 §6 reemplazó por reglas.
- **El aviso como regla del producto de origen:** saldría del buzón de origen y la respuesta del cliente volvería al
  ticket descartado.

- **Dividir y después mover el ticket dividido** (sin §10): funciona con lo demás de este ADR, pero deja tres tickets
  para dos casos, uno de ellos descartado como `MOVED`, y copia el mensaje dos veces. Se descartó el 2026-11-14.

## Preguntas abiertas
1. **Mover en lote** (edición masiva, ADR-0084) y mover desde Slack: fuera de esta versión.
2. **Varias mesas de ayuda por producto** (ADR-0025, futuro): un traspaso entre equipos de nivel 1 del mismo producto
   no necesitaría un ticket nuevo; no se decide aquí.
