# ADR-0076: Respuesta común a tickets relacionados y tickets relacionados sin derivación

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§5: la respuesta común alcanza también a los tickets
  vinculados a un comunicado; pendiente)
- Decidida por: el dueño del producto (decisión de producto del 2026-10-21: qué agrupa los tickets, la firma y la cita de
  cada producto, las preguntas abiertas y la aceptación del ADR, que entra en el piloto; ver «Preguntas abiertas»)
- Fecha: 2026-10-21
- Complementa a: [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (§8 dejó la respuesta común para su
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
Los nombres marcados *(propuesto)* todavía no existen en el código.

### 1. Tickets relacionados, sin derivación
- Un ticket puede marcarse como **relacionado** con otro. El vínculo es **simétrico** (A relacionado con B es B
  relacionado con A) y no implica derivación, estado ni aviso al cliente: solo agrupa.
- **Solo tickets del mismo producto**, y por lo tanto de la misma mesa de ayuda (ADR-0025): los dos tienen el mismo
  `productId` y el mismo `ownerTeamId`, y se comprueban los dos. Si no, 409 `TICKET_NOT_RELATABLE` *(propuesto)* con
  motivo `OTHER_PRODUCT`.
- **Quién relaciona:** la regla de ADR-0066 §1: solo un miembro de la mesa de ayuda dueña de los tickets. Mismo orden de
  comprobaciones que derivar: 404 a quien no ve un ticket, 403 a quien lo ve sin ser de su mesa de ayuda.
- **Qué tickets:** ninguno en triage, descartado ni `CLOSED` (409 `TICKET_NOT_RELATABLE` con el motivo). Un `SOLVED` se
  puede relacionar: no se le envía nada por relacionarlo.
- **Alcance: solo relaciones directas.** Si A está relacionado con B y B con C, A no queda relacionado con C, y la
  respuesta común desde A llega a A y B, no a C. Es predecible y acotado. En una caída, la mesa de ayuda relaciona todos
  los tickets afectados con **un ticket principal** (por ejemplo, el primer reporte) y envía la respuesta común desde
  ese ticket; el panel lo explica (punto 8).
- **Tope:** un ticket tiene como máximo **200** relacionados, con el error de los demás topes
  (`RELATION_LIMIT_REACHED` *(propuesto)*, `what: 'relatedTickets'`).
- Relacionar dos tickets ya relacionados es **idempotente**, igual que en ADR-0066 §2.
- **Si cambia la mesa de ayuda dueña de un ticket, ese ticket se desrelaciona solo** de todos sus relacionados. Hoy
  ningún camino cambia el `ownerTeamId` de un ticket después del triage: `Ticket.triage` lo fija «para siempre»
  (`apps/api/src/ticketing/domain/ticket.ts`) y ADR-0025 impide reclasificar la mesa de ayuda de un producto mientras
  tenga tickets. La regla deja la invariante a salvo ante cualquier cambio de dueño futuro (otro equipo de nivel 1 del
  producto, mover un ticket de producto): el mismo caso de uso que cambie el dueño quita sus relaciones en su unidad de
  trabajo, y cada una se registra como un desrelacionar manual, con su evento de auditoría y actor `system`. Así una
  relación siempre une dos tickets de la misma mesa de ayuda.
- **Desrelacionar** (`UnrelateTickets` *(propuesto)*): mismas personas, idempotente. No toca las derivaciones: si el
  ticket ya se había vinculado a una derivación por el punto 2, sigue vinculado hasta que alguien lo desvincule con
  `UnlinkTicketFromEscalation` (ADR-0066 §5).
- **Modelo:** una colección propia, `ticket_relations` *(propuesto)*, con el par ordenado de ids, `tenantId`, quién y
  cuándo, y un índice único por par. No cambia el agregado `Ticket` ni hay que escribir dos tickets a la vez.

> **Nota de implementación (2026-10-21):** a los motivos de `TICKET_NOT_RELATABLE` se suma `SAME_TICKET` (un ticket
> consigo mismo). La regla del cambio de dueño existe como el caso de uso `UnrelateAllOf` (actor `system`, con sus
> pruebas), pero **no está conectado a nada**: ningún camino del código cambia hoy la mesa de ayuda dueña de un ticket.
> El caso de uso que la cambie en el futuro tiene que llamarlo en su unidad de trabajo.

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
  relacionado que no admite el vínculo según ADR-0066 §2 (triage, descartado, `SOLVED`, `CLOSED`) **no se
  vincula**: un `SOLVED` no se reabre por esto. Tampoco se vinculan los que pasen el tope de 50 tickets por derivación
  (`ESCALATION_LIMIT_REACHED`). Los que no se vincularon se muestran a quien derivó, con el motivo.
- Una relación creada **después** de derivar no vincula sola: la mesa de ayuda usa la acción de ADR-0066 si quiere.
- El equipo destino sigue sin poder vincular ni relacionar (ADR-0066 §1).

> **Nota de implementación (2026-10-21):** la vinculación es la tarea `escalations.link-related-tickets` (una por
> derivación). Solo cuentan las relaciones creadas hasta que la derivación se abrió. Los relacionados que no se
> vincularon quedan en la derivación (`relatedLinkSkips`, solo ids y el motivo, visibles para la mesa de ayuda dueña)
> con los motivos de ADR-0066 §2 (`PENDING_TRIAGE`, `DISCARDED`, `SOLVED`, `CLOSED`, `OTHER_PRODUCT`), el tope
> (`ESCALATION_LIMIT_REACHED`) y tres motivos más de la implementación: quien derivó ya no puede vincular
> (`NOT_ALLOWED`), el ticket ya no existe (`NOT_FOUND`) o la derivación se cerró antes (`ESCALATION_CLOSED`).

### 3. Respuesta común: a quién va
- La respuesta común toma uno de dos grupos:
  - **Los relacionados de un ticket:** el ticket y sus relacionados directos (punto 1).
  - **Los tickets vinculados a una derivación** (ADR-0066).
- Antes de enviar, el panel muestra **exactamente** qué tickets recibirán la respuesta, con una casilla por ticket. Un
  ticket `SOLVED` aparece **desmarcado por defecto**, con el motivo, y el agente puede marcarlo; un `CLOSED` o descartado
  aparece sin casilla, porque `ReplyToCustomer` lo rechaza (ADR-0035).
- Solo envía la mesa de ayuda dueña de los tickets (regla de oro 1). Los dos grupos son de un solo producto (la relación
  por el punto 1, la derivación por ADR-0066 §2), así que una respuesta común nunca apunta a un ticket que la mesa de
  ayuda del agente no sea dueña.
- **Tope:** como máximo **200** tickets por respuesta común. El grupo de una derivación ya tiene 50 como máximo
  (ADR-0066 §2).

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
- **Red de seguridad:** `ReplyToCustomer` sigue comprobando, ticket por ticket, que el actor sea de la mesa de ayuda
  dueña (regla de oro 1). Por el punto 3 esto no debería fallar nunca; si falla (una membresía que cambió entre el
  pedido y la tarea), ese ticket se salta y se informa con su motivo. No es un camino del producto.
- **Adjuntos permitidos**, con los límites de ADR-0049 §2 por respuesta. El agente los sube una vez a la respuesta común
  y la tarea **copia** cada archivo como un adjunto propio de cada ticket, que `ReplyToCustomer` vincula como hoy. La
  retención y la purga de ADR-0072 §5 a §8 siguen siendo por ticket.
- **Firma y cita de cada producto:** el texto es el mismo, pero cada respuesta lleva la firma de su producto
  (ADR-0048 §8), su `quoteMode` (ADR-0073 §3), su remitente y la línea con su número de ticket, como si se hubiera
  escrito en ese ticket. Todo lo resuelve `ReplyToCustomer`, como hoy.
- **Solo contenido público:** la respuesta común es `PUBLIC`; no lleva notas internas ni texto de la derivación (regla de
  oro 2). La marca «Esperar respuesta del cliente» (ADR-0058 §3) no se ofrece en la v1.
- **Privacidad:** cada cliente recibe **solo su copia**, al destinatario de su ticket. Nunca se envía un correo con
  varios destinatarios, ni en CC ni en CCO, y nada en el texto compuesto por Tasuke Desk revela los otros tickets ni sus
  clientes (regla de oro 7).
> **Nota de implementación (2026-10-21):**
> - **Adjuntos:** el agente los sube al **ticket de origen del grupo**: el ticket desde el que responde, o el primer
>   ticket vinculado a la derivación (`ticketIds[0]`). La tarea los copia como adjuntos propios de cada ticket.
> - **La tarea** es `ticketing.send-common-reply`: hasta tres corridas que escriben las respuestas (separadas 10 s y
>   30 s) y una corrida de cierre que no escribe más, deja fuera los tickets pendientes (`NOT_PROCESSED`) y libera las
>   respuestas escritas. Cada ticket queda en el registro como `PREPARED`
>   (su respuesta está lista), `SKIPPED` (con el código del rechazo), `CANCELLED`, `SENT`, `FAILED` o `MISSING` (la
>   respuesta ya no existe). Una respuesta liberada sigue `PREPARED` en el registro: su resultado se lee del estado de
>   entrega de su mensaje, que la lectura del avance (`GET /v1/common-replies/:id`) incluye.

### 5. Deshacer: uno solo para toda la respuesta común
- El panel ofrece **un solo «Deshacer»** para la respuesta común. En la v1 no hay deshacer por ticket de una respuesta
  común.
- Por dentro, deshacer detiene la tarea si aún quedan tickets sin procesar y llama a `CancelReplyDelivery` por cada
  respuesta que siga `SCHEDULED`, dentro de la ventana de su producto (ADR-0008). Cada cancelación compite con su entrega
  como hoy; los efectos siguen ocurriendo solo en `ReplyDelivered` (regla de oro 4), así que una respuesta cancelada no
  dejó nada que revertir.
- **Si algunas respuestas ya salieron** al pulsar «Deshacer» (su ventana terminó, o el producto la tiene en 0), esas
  **no se recuperan**: el correo no se puede retirar (ADR-0008). El panel muestra cuáles se cancelaron y cuáles ya se
  enviaron.
- **Razón:** el error que ADR-0008 quiere evitar pesa más cuanto más grande es el envío, y cancelar ticket por ticket en
  una ventana de 10 segundos (el valor por defecto) no sirve. Solo el autor deshace, como hoy.
- Si algún producto del grupo tiene la ventana en 0 (envío inmediato), el panel lo advierte antes de enviar.
- Desrelacionar tickets es otra acción y no depende del deshacer.

> **Nota de implementación (2026-10-21):** decisiones del dueño del producto del 2026-10-21 sobre cómo sale el envío.
> - **Salen todas juntas.** La tarea prepara primero la respuesta de cada ticket, retenida (`SCHEDULED` con una
>   retención de una hora). Al terminar la preparación, la respuesta común pasa a `RELEASED` y todas las respuestas
>   comparten un solo instante de envío: el fin de la preparación más la ventana para deshacer del producto. El único
>   «Deshacer» vale mientras se preparan y hasta ese instante. Costo aceptado: la primera respuesta tarda unos
>   segundos más en salir.
> - **Una retención que vence sin liberarse cancela.** Si la preparación no termina dentro de la hora, las respuestas
>   retenidas se cancelan (ninguna sale sola) y la respuesta común queda `FAILED`, para que el agente la envíe de nuevo.
>   La entrega de cada respuesta consulta la respuesta común antes de reclamarla, así que ninguna sale fuera del envío
>   conjunto.
> - **Deshacer** por HTTP solo marca la respuesta común `CANCELLED`, detiene la preparación y programa la tarea
>   `ticketing.settle-common-reply`, que retira cada respuesta que no salió y registra el resultado de cada ticket.
>   Deshacer una respuesta común `FAILED` no hace nada.
> - **Por ticket:** deshacer una respuesta retenida desde su ticket se rechaza con 409 `REPLY_IN_COMMON_REPLY`, y
>   «Enviar ahora» sobre ella responde bien pero no adelanta nada: espera el envío conjunto.

### 6. Slack e integraciones
- El reflejo no cambia: cada respuesta se refleja en el hilo de **su** ticket, como cualquier respuesta. No hay un mensaje
  que agrupe el envío ni que mencione los otros tickets.
- Relacionar y desrelacionar no se reflejan en Slack en la v1. Se hacen en el panel (ADR-0037).

> **Nota de implementación (2026-10-21):** Slack no tiene texto para `REPLY_IN_COMMON_REPLY`: su «Deshacer» solo
> aparece en las respuestas enviadas desde Slack, y una respuesta común nunca se envía desde Slack.

### 7. API, eventos y auditoría
- *(propuesto)* `POST /v1/tickets/:id/related-tickets` con `{ ticketId }` y
  `DELETE /v1/tickets/:id/related-tickets/:relatedId`; `POST /v1/common-replies` con el grupo
  (`{ kind: 'RELATED', ticketId }` o `{ kind: 'ESCALATION', escalationId }`), los tickets elegidos, el texto y los
  adjuntos; `GET /v1/common-replies/:id` para el avance y el resultado por ticket; `POST /v1/common-replies/:id/cancel`
  para el «Deshacer» de toda la respuesta común. Errores en Problem Details (RFC 9457).
- Eventos con **ids solamente** (regla de oro 7): `tickets.related`, `tickets.unrelated` y
  `tickets.common-reply-requested` *(propuestos)*. `tickets.unrelated` lleva el actor: un agente, o `system` cuando la
  relación se quitó por un cambio de dueño (punto 1). Cada respuesta individual emite los eventos de hoy. Auditoría e
  historial de cada ticket por ADR-0021 y ADR-0067.

> **Nota de implementación (2026-10-21):** relacionar recibe `{ relatedTicketId }` (no `{ ticketId }`) y desrelacionar
> es `DELETE /v1/tickets/:id/related-tickets/:relatedTicketId`. Los eventos siguen la convención del código:
> `ticketing.tickets-related`, `ticketing.tickets-unrelated` y `ticketing.common-reply-requested`, con ids solamente.

### 8. Panel
- En «Más acciones» del ticket: «Relacionar con otro ticket» y «Responder a los relacionados». En la página de la
  derivación, para la mesa de ayuda: «Responder a todos los tickets».
- **Relaciones directas, explicadas:** donde se relacionan tickets y en la respuesta común, el panel explica que solo
  cuentan las relaciones directas y recomienda relacionar todos los tickets afectados con un ticket principal y
  responder desde él. Por ejemplo: «Solo reciben la respuesta los tickets relacionados directamente con este. Relaciona
  los tickets de una misma caída con un ticket principal». Es un ejemplo; el texto final va por claves i18n.
- El diálogo de la respuesta común lista **exactamente** qué tickets la recibirán antes de enviar (punto 3), con la
  vista previa de la firma de cada producto, y después de enviar muestra el avance por ticket y el único «Deshacer».
  Textos por claves i18n.

## Preguntas abiertas
Ninguna. El dueño del producto decidió todas el **2026-10-21**: quién relaciona y los tickets que el agente no puede
responder (punto 1 y punto 4, red de seguridad), los adjuntos (punto 4), el tope (puntos 1 y 3), el deshacer (punto 5)
y el alcance de la relación (puntos 1 y 8).

## Consecuencias
- La mesa de ayuda responde una caída una vez, y cada cliente recibe una respuesta normal de su ticket, con su firma,
  su deshacer y sus efectos.
- Las reglas de oro 1, 2, 4, 6 y 7 no cambian: la respuesta común es una tarea que llama a `ReplyToCustomer`, no un canal
  nuevo hacia el cliente.
- Derivar un ticket con relacionados mueve más tickets y puede programar más avisos de ADR-0053: es el efecto buscado
  (ADR-0066 §3), pero la mesa de ayuda debe verlo antes de derivar, así que el diálogo de derivar indica cuántos
  relacionados se vincularán.
- **Costo de espacio aceptado:** copiar los adjuntos a cada ticket multiplica el almacenamiento; una respuesta común a
  200 tickets con 18 MB de adjuntos ocupa hasta 3,6 GB. A cambio, la retención y la purga de ADR-0072 no cambian. Un
  archivo compartido entre tickets exigiría contar referencias antes de purgar, algo que ADR-0072 no contempla.
- Un cambio futuro del dueño de un ticket tendrá que quitar sus relaciones (punto 1).
- Aparecen dos colecciones, `ticket_relations` y `common_replies`, cuatro casos de uso (`RelateTickets`,
  `UnrelateTickets`, `SendCommonReply`, `CancelCommonReply`), dos tareas del scheduler y tres eventos, todos
  *(propuestos)*.
- La Fase 3 de [08](../08-roadmap.md) y la fila de [11](../11-oportunidades-y-paridad.md) apuntan a este ADR, y la
  respuesta común entra en el piloto. Los casos de uso de [04](../04-casos-de-uso.md) y el modelo de
  [03](../03-modelo-de-dominio.md) lo describen con la implementación.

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
  el trabajo y se le escapan tickets; tampoco ofrece un deshacer para todo el envío.
- **Solo el grupo de la derivación:** muchas caídas no necesitan a otro equipo; obligar a derivar para responder movería
  tickets a revisión interna y avisaría a los clientes sin motivo (ADR-0053).
- **Un correo con todos los clientes en CCO:** rompe la firma y la cita por producto, la ventana por ticket y los efectos
  en `ReplyDelivered`, y un error de configuración expondría las direcciones (regla de oro 7).
- **Relaciones dentro del agregado `Ticket`:** cada relación escribiría dos tickets en una transacción y chocaría con
  cualquier cambio de los dos; una colección aparte no los toca.
