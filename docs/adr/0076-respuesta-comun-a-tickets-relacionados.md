# ADR-0076: Respuesta común a tickets relacionados y tickets relacionados sin derivación

- Estado: Propuesta
- Fecha: 2026-10-21
- Origen: decisiones del dueño del producto del 2026-10-21 sobre qué agrupa los tickets, el deshacer por ticket y la
  firma y la cita de cada producto (puntos 1, 3 y 4); el resto queda en «Preguntas abiertas».
- Complementaría a: [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (§8 dejó la respuesta común para su
  propio ADR; al derivar un ticket con relacionados, estos se vinculan a la derivación con las reglas de §2 y §3)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0006](0006-scheduler-en-mongo.md) (scheduler), [ADR-0008](0008-envio-diferido.md) (ventana para deshacer),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (una mesa de ayuda por producto),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (tickets resueltos, cerrados y descartados),
  [ADR-0048](0048-canal-de-correo.md) (§8 respuesta por correo y firma), [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (aviso al derivar),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del ticket),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (§5 y §6 retención de adjuntos),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§3 `quoteMode` por producto)

## Contexto
Cuando un producto se cae, decenas de clientes abren un ticket por el mismo problema. Hoy la mesa de ayuda puede agrupar
esos tickets en una derivación ([ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md)), pero al terminar tiene que
escribir la misma respuesta ticket por ticket. Y no tiene forma de agrupar tickets que no necesitan otro equipo: una caída
ya conocida, un aviso de mantenimiento, una duda repetida.

El roadmap ([08](../08-roadmap.md), Fase 3) recoge la «Respuesta común a tickets relacionados»: «se redacta una vez y se
envía como un `ReplyToCustomer` por ticket, cada uno con su autorización, su ventana para deshacer y sus efectos en
`ReplyDelivered` (reglas de oro 1 y 4). Requiere su propio ADR». Los «Vínculos entre tickets: duplicado, relacionado,
padre/hijo, incidente/problema» están en el backlog. En [11](../11-oportunidades-y-paridad.md), la fila «Duplicados al
escalar a ingeniería» está **Parcial**: el vínculo a una derivación existe y falta la sugerencia de derivaciones
similares; la respuesta común no tiene fila propia.

Lo que ya existe y este ADR reutiliza:
- `ReplyToCustomer` (`apps/api/src/ticketing/application/reply-to-customer.ts`) es el único camino de un agente al
  cliente (regla de oro 1): exige ser de la mesa de ayuda dueña del ticket, rechaza un ticket `CLOSED`, descartado o en
  triage, crea la respuesta `PUBLIC` y `SCHEDULED` hasta el fin de la ventana del producto (ADR-0008), resuelve la firma
  del producto al crearla (ADR-0048 §8) y programa su entrega en la misma unidad de trabajo. Los efectos (estado, primera
  respuesta del SLA, avisos) siguen a `ReplyDelivered` (`apply-reply-delivered-effects.ts`, regla de oro 4); un ticket
  `SOLVED` acepta la respuesta y sigue `SOLVED`.
- El deshacer es `CancelReplyDelivery` (`cancel-reply-delivery.ts`): solo el autor, mientras la respuesta está
  `SCHEDULED`; cancelar y enviar compiten por la misma actualización condicional.
- Los ajustes de respuesta son por producto (`ReplySettings` en `apps/api/src/shared/kernel/reply-settings.ts`): ventana,
  remitente, firma, idioma y `quoteMode` (ADR-0073 §3).
- Vincular un ticket a una derivación es `LinkTicketToEscalation`
  (`apps/api/src/escalations/application/link-ticket-to-escalation.ts`), idempotente, con las reglas de ADR-0066 §2 y el
  efecto de §3. Derivar es `EscalateTicket` (`apps/api/src/escalations/application/escalate-ticket.ts`).
- Los adjuntos se suben como **pendientes**, ligados a quien los subió y a un ticket, y el caso de uso que crea el
  mensaje los vincula (ADR-0049 §1); la retención cuenta por ticket (ADR-0072 §6).

## Decisión

### 1. Tickets relacionados, sin derivación
- Un ticket puede marcarse como **relacionado** con otro. El vínculo es **simétrico** (A relacionado con B es B
  relacionado con A) y no implica derivación, estado ni aviso al cliente: solo agrupa.
- **Quién relaciona:** la regla de ADR-0066 §1 aplicada a **los dos tickets**: quien relaciona es de la mesa de ayuda
  dueña de cada uno (`ownerTeamId`). Pueden ser de productos distintos si el agente es de las dos mesas de ayuda
  (ADR-0025). Mismo orden de comprobaciones que derivar: 404 a quien no ve un ticket, 403 a quien lo ve sin ser de su mesa
  de ayuda.
- **Qué tickets:** ninguno en triage, descartado ni `CLOSED` (409 `TICKET_NOT_RELATABLE` *(propuesto)* con el motivo).
  Un `SOLVED` se puede relacionar: no se le envía nada por relacionarlo.
- **Alcance:** los relacionados de un ticket son los **directos**, sin cierre transitivo. Si A está relacionado con B y
  B con C, la respuesta común desde A llega a A y B, no a C. Es predecible y acotado; en una caída, la mesa de ayuda
  relaciona los tickets nuevos con el primero.
- Relacionar dos tickets ya relacionados es **idempotente**, igual que en ADR-0066 §2.
- **Desrelacionar** (`UnrelateTickets` *(propuesto)*): mismas personas, idempotente. No toca las derivaciones: si el
  ticket ya se había vinculado a una derivación por el punto 2, sigue vinculado hasta que alguien lo desvincule con
  `UnlinkTicketFromEscalation` (ADR-0066 §5).
- **Modelo:** una colección propia, `ticket_relations` *(propuesto)*, con el par ordenado de ids, `tenantId`, quién y
  cuándo, y un índice único por par. No cambia el agregado `Ticket` ni hay que escribir dos tickets a la vez.

### 2. Derivar un ticket con relacionados vincula los relacionados
- Cuando se deriva un ticket que tiene relacionados (`EscalateTicket`), **cada relacionado se vincula a esa derivación**
  con `LinkTicketToEscalation`, actuando quien derivó.
- La derivación nace como hoy, en su unidad de trabajo. En esa misma unidad se programa una tarea del scheduler
  (ADR-0006) que llama a `LinkTicketToEscalation` **un ticket por vez**, cada uno en su transacción. Como el vínculo es
  idempotente, reintentar la tarea es seguro.
- **Consecuencia para cada relacionado vinculado** (ADR-0066 §3, sin reglas nuevas): si no tenía derivaciones abiertas,
  abre su ventana y pasa al estado con el rol `INTERNAL_REVIEW`; se programa el **aviso al cliente de ADR-0053** con sus
  condiciones por ticket (solo si abre la ventana, uno por ventana, nunca dos en 24 horas, con la espera de gracia); la
  derivación toma las metas por nivel del ticket que rige, que pueden acortarse; el especialista lee el ticket en solo
  lectura y su asignado recibe los avisos de ADR-0056.
- **Regla de oro 6:** mientras la derivación siga abierta, ningún relacionado vinculado puede pasar a `SOLVED`. Un
  relacionado que no admite el vínculo según ADR-0066 §2 (otro producto, triage, descartado, `SOLVED`, `CLOSED`) **no se
  vincula**: un `SOLVED` no se reabre por esto. Tampoco se vinculan los que pasen el tope de 50 tickets por derivación
  (`ESCALATION_LIMIT_REACHED`). Los que no se vincularon se muestran a quien derivó, con el motivo.
- Una relación creada **después** de derivar no vincula sola: la mesa de ayuda usa la acción de ADR-0066 si quiere.
- El equipo destino sigue sin poder vincular ni relacionar (ADR-0066 §1).

### 3. Respuesta común: a quién va
- La respuesta común toma uno de dos grupos:
  - **Los relacionados de un ticket:** el ticket y sus relacionados directos (punto 1).
  - **Los tickets vinculados a una derivación** (ADR-0066).
- Antes de enviar, el panel muestra la lista de destinatarios con una casilla por ticket. Un ticket `SOLVED` aparece
  **desmarcado por defecto**, con el motivo, y el agente puede marcarlo; un `CLOSED` o descartado aparece sin casilla,
  porque `ReplyToCustomer` lo rechaza (ADR-0035).
- Solo puede enviar quien puede responder: la mesa de ayuda (regla de oro 1). Qué pasa con los tickets de una mesa de
  ayuda a la que el agente no pertenece queda en la pregunta abierta 1.

### 4. Cómo se envía: una respuesta por ticket
- Un comando, `SendCommonReply` *(propuesto)*, guarda el pedido (`common_replies` *(propuesto)*: actor, texto, adjuntos,
  tickets elegidos y el resultado de cada uno) y programa una tarea del scheduler que llama a **`ReplyToCustomer` una vez
  por ticket**, con el mismo actor. Ese caso de uso sigue siendo el único que llega al puerto de salida (regla de oro 1):
  `SendCommonReply` nunca envía nada por su cuenta.
- **Idempotente por ticket:** el resultado de cada ticket (id del mensaje, o el error y su código) se escribe en la misma
  unidad de trabajo que su respuesta. Un reintento de la tarea salta los tickets que ya tienen resultado, así que ningún
  cliente recibe dos copias.
- **Cada respuesta es una respuesta normal de su ticket:** su autorización, su ventana para deshacer, su entrega y sus
  efectos en `ReplyDelivered` (estado, primera respuesta del SLA, avisos), por ticket (reglas de oro 1 y 4). Un ticket
  que `ReplyToCustomer` rechaza (por ejemplo, casilla de solo lectura o un estado que cambió mientras tanto) queda en el
  resultado con su motivo y no frena a los demás.
- **Firma y cita de cada producto:** el texto es el mismo, pero cada respuesta lleva la firma de su producto
  (ADR-0048 §8), su `quoteMode` (ADR-0073 §3), su remitente y la línea con su número de ticket, como si se hubiera
  escrito en ese ticket. Todo lo resuelve `ReplyToCustomer`, como hoy.
- **Solo contenido público:** la respuesta común es `PUBLIC`; no lleva notas internas ni texto de la derivación (regla de
  oro 2). La marca «Esperar respuesta del cliente» (ADR-0058 §3) no se ofrece en la v1.
- **Privacidad:** cada cliente recibe **solo su copia**, al destinatario de su ticket. Nunca se envía un correo con
  varios destinatarios, ni en CC ni en CCO, y nada en el texto compuesto por Tasuke Desk revela los otros tickets ni sus
  clientes (regla de oro 7).
- El tope de tickets por envío queda en la pregunta abierta 3.

### 5. Deshacer: por ticket, y «deshacer todas» como atajo
- Cada respuesta tiene **su propia ventana para deshacer**, la de su producto (ADR-0008). Deshacer una no deshace las
  demás.
- **«Deshacer todas» entra en la v1**, como un atajo que llama a `CancelReplyDelivery` por cada respuesta que siga
  `SCHEDULED` y detiene la tarea si aún quedan tickets sin procesar. No es un deshacer atómico: cada cancelación compite
  con su entrega como hoy, y el panel muestra cuáles se cancelaron y cuáles ya salieron.
- **Razón:** el error que ADR-0008 quiere evitar pesa más cuanto más grande es el envío; pedirle al agente que cancele
  ticket por ticket en una ventana de 10 segundos (el valor por defecto) no sirve. Un bucle de cancelaciones por ticket
  conserva las reglas de oro 1 y 4 sin un deshacer nuevo. Solo el autor deshace, como hoy.
- Si un producto tiene la ventana en 0 (envío inmediato), el panel lo advierte antes de enviar.

### 6. Slack e integraciones
- El reflejo no cambia: cada respuesta se refleja en el hilo de **su** ticket, como cualquier respuesta. No hay un mensaje
  que agrupe el envío ni que mencione los otros tickets.
- Relacionar y desrelacionar no se reflejan en Slack en la v1. Se hacen en el panel (ADR-0037).

### 7. API, eventos y auditoría
- *(propuesto)* `POST /v1/tickets/:id/related-tickets` con `{ ticketId }` y
  `DELETE /v1/tickets/:id/related-tickets/:relatedId`; `POST /v1/common-replies` con el grupo
  (`{ kind: 'RELATED', ticketId }` o `{ kind: 'ESCALATION', escalationId }`), los tickets elegidos, el texto y los
  adjuntos; `GET /v1/common-replies/:id` para el avance y el resultado por ticket; `POST /v1/common-replies/:id/cancel`
  para «deshacer todas». Errores en Problem Details (RFC 9457).
- Eventos con **ids solamente** (regla de oro 7): `tickets.related`, `tickets.unrelated` y
  `tickets.common-reply-requested` *(propuestos)*. Cada respuesta individual emite los eventos de hoy. Auditoría e
  historial de cada ticket por ADR-0021 y ADR-0067.

### 8. Panel
- En «Más acciones» del ticket: «Relacionar con otro ticket» y «Responder a los relacionados». En la página de la
  derivación, para la mesa de ayuda: «Responder a todos los tickets».
- El diálogo muestra la lista del punto 3, la vista previa con la firma de cada producto y, después de enviar, el
  avance por ticket y «Deshacer todas». Textos por claves i18n.

## Preguntas abiertas
1. **Tickets que el agente no puede responder** (de una mesa de ayuda a la que no pertenece: la relación la hizo otro
   agente que era de las dos mesas, o el agente dejó una de ellas). **Recomendación:** enviar a los que puede responder,
   saltar los demás y mostrarle cuáles se saltaron y por qué, sin bloquear el envío. **Alternativa:** rechazar todo el
   envío. Saltar resuelve el caso común (una caída) sin hacer esperar a nadie, pero un cliente puede quedar sin la
   respuesta que sí recibieron los demás; rechazar evita ese olvido a cambio de frenar a todos por un ticket.
2. **Adjuntos.** **Recomendación:** permitidos, con los límites de ADR-0049 §2 por respuesta; el agente sube una vez y
   la tarea **copia** cada archivo como adjunto de cada ticket, para que la retención de ADR-0072 §6 y la purga sigan
   siendo por ticket. El costo es el espacio: 200 tickets por 18 MB son hasta 3,6 GB por envío. **Alternativa:** un
   archivo compartido, referenciado desde cada ticket, que ahorra espacio pero exige contar referencias antes de purgar,
   algo que ADR-0072 no contempla. **Otra:** sin adjuntos en la v1.
3. **Tope de tickets por envío.** **Recomendación:** 200, con el error de los demás topes. El grupo de una derivación ya
   tiene 50 como máximo (ADR-0066 §2); el tope pesa en los relacionados, donde también conviene limitar cuántos tiene un
   ticket (recomendación: el mismo número).

## Consecuencias
- La mesa de ayuda responde una caída una vez, y cada cliente recibe una respuesta normal de su ticket, con su firma,
  su deshacer y sus efectos.
- Las reglas de oro 1, 2, 4, 6 y 7 no cambian: la respuesta común es una tarea que llama a `ReplyToCustomer`, no un canal
  nuevo hacia el cliente.
- Derivar un ticket con relacionados mueve más tickets y puede programar más avisos de ADR-0053: es el efecto buscado
  (ADR-0066 §3), pero la mesa de ayuda debe verlo antes de derivar, así que el diálogo de derivar indica cuántos
  relacionados se vincularán.
- Aparecen dos colecciones, `ticket_relations` y `common_replies`, cuatro casos de uso (`RelateTickets`,
  `UnrelateTickets`, `SendCommonReply`, `CancelCommonReply`), dos tareas del scheduler y tres eventos, todos
  *(propuestos)*.
- Al aceptarse, la Fase 3 de [08](../08-roadmap.md), la fila de [11](../11-oportunidades-y-paridad.md), los casos de uso
  de [04](../04-casos-de-uso.md) y el modelo de [03](../03-modelo-de-dominio.md) apuntarían a este ADR.

## Rollout
- **Aditivo.** Staging tiene datos del piloto: las dos colecciones son nuevas y nada existente cambia de forma, así que
  no hay migración destructiva. Un ticket sin relaciones se comporta como hoy, y derivar sin relacionados no cambia.
- Se puede entregar en dos partes: primero relacionar y la respuesta común; después la vinculación al derivar.

## Fuera de alcance
- Los otros tipos de vínculo del backlog ([08](../08-roadmap.md)): duplicado, padre/hijo, incidente/problema, y la
  fusión de tickets.
- Relacionar desde Slack, la respuesta común desde Slack y el cierre transitivo de las relaciones.
- Un deshacer atómico de todo el envío y editar una respuesta común después de enviada (imposible en correo, ADR-0008).
- La sugerencia de derivaciones o tickets similares ([11](../11-oportunidades-y-paridad.md)).

## Alternativas descartadas
- **Un ticket «incidente» padre dueño de la respuesta:** un ticket sin cliente propio que responde por todos rompe la
  regla de oro 1 (la autorización y los efectos son de cada ticket) o necesita copiar cada respuesta a los hijos, que es
  esta misma decisión con un agregado más. Padre/hijo sigue en el backlog.
- **Macros y respuestas manuales por ticket:** no cambian nada del dominio, pero con decenas de tickets el agente repite
  el trabajo y se le escapan tickets; tampoco ofrece un «deshacer todas».
- **Solo el grupo de la derivación:** muchas caídas no necesitan a otro equipo; obligar a derivar para responder movería
  tickets a revisión interna y avisaría a los clientes sin motivo (ADR-0053).
- **Un correo con todos los clientes en CCO:** rompe la firma y la cita por producto, la ventana por ticket y los efectos
  en `ReplyDelivered`, y un error de configuración expondría las direcciones (regla de oro 7).
- **Relaciones dentro del agregado `Ticket`:** cada relación escribiría dos tickets en una transacción y chocaría con
  cualquier cambio de los dos; una colección aparte no los toca.
