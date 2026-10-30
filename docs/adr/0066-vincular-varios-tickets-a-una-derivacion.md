# ADR-0066: Vincular varios tickets a una derivación

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-18)
- Fecha: 2026-10-18
- Complementada por: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (§6: vincular y desvincular se
  muestran en el historial de cada ticket), [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (§8: la
  respuesta común a los tickets vinculados; derivar un ticket con relacionados los vincula con las reglas de §2 y §3)
- Modifica a: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§8 y §9: `LinkTicketToEscalation` quedaba
  fuera del piloto; pasa a regirse por este ADR y entra en el piloto, desde el panel; complementa §1 quién actúa, §5
  el ticket con derivaciones abiertas y §6 qué ve el especialista)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (derivación vinculable a varios tickets),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)
  (una mesa de ayuda por producto), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel
  es el espacio de trabajo completo), [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (§4 ventana de derivación y aviso),
  [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (notas y avisos), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md)
  (§3 pausas; prioridad de una derivación), [ADR-0062](0062-vistas-de-mis-derivaciones.md) («Mis derivaciones»)

## Contexto
Un mismo problema (una caída, un error de un producto) llega en tickets de varios clientes. Hoy la mesa de ayuda tiene que
derivar cada ticket por separado, y el equipo destino recibe varias derivaciones que son una sola.

El modelo ya está preparado, pero ningún caso de uso lo usa:
- El agregado guarda los tickets vinculados como `tickets: EscalationTicketLink[]`, cada uno con su `windowKey`, la clave
  de la ventana de derivación de ese ticket (`apps/api/src/escalations/domain/escalation.ts`). Toda derivación nace hoy
  con un solo ticket (`Escalation.open` recibe un `ticketId`) y no hay caso de uso, endpoint ni pantalla para sumar otro.
- Cerrar una derivación ya sincroniza **cada** ticket vinculado, con su propia ventana
  (`apps/api/src/escalations/application/escalation-actions.ts`: recorre `ticketIds`, calcula `closesWindow` y
  `anyResolved` por ticket y llama a `escalationClosed`).
- ADR-0053 §4 ya cuenta que una ventana se abre también «porque se lo vincula a una derivación abierta».
- La lectura del ticket por el especialista sale de los equipos de todos los tramos de las derivaciones del ticket
  (`ticket-access.policy.ts`, `readerOf`), y la vista «Asignadas a mí» filtra por `ticketIds` con `$in`
  (`mongo-escalation.repository.ts`): las dos funcionan con varios tickets sin cambios.
- Lo que hoy supone un solo ticket: la prioridad y la empresa con que arrancan las metas por nivel salen «del ticket de la
  derivación» (`escalation-sla-keeper.ts`; ADR-0058, «Prioridad de una derivación»), y el cliente de la derivación
  (`customer`, ids de contacto y empresa) es uno solo.

La respuesta común a tickets relacionados ([08](../08-roadmap.md), Fase 3) «va junto a vincular varios tickets», pero
necesita su propio ADR (reglas de oro 1 y 4). Este ADR solo decide el vínculo.

## Decisión

### 1. Quién vincula
- **Solo la mesa de ayuda dueña del ticket** (`ownerTeamId`): la misma
  regla que derivar (`EscalationPolicy.isHelpDesk`, ADR-0055 §1). Vincular mueve el ticket de estado y puede avisar al cliente: es una decisión de quien es dueño del
  cliente (ADR-0003, regla de oro 1).
- El equipo destino no vincula. Si reconoce un ticket que es el mismo problema, lo dice en una nota de la derivación
  (ADR-0056 §1) y la mesa de ayuda decide.
- Orden de las comprobaciones, como en `EscalateTicket`: quien no ve el ticket o la derivación recibe 404
  (`TICKET_NOT_FOUND`, `ESCALATION_NOT_FOUND`); quien los ve pero no es de la mesa de ayuda, 403
  `ESCALATION_ACTION_NOT_ALLOWED`.

### 2. Qué tickets y qué derivaciones
- La derivación está **abierta** (`PENDING`, `IN_PROGRESS` o `AWAITING_INFORMATION`). Una cerrada responde 409
  `INVALID_ESCALATION_TRANSITION`: su historia no cambia.
- El ticket es **del mismo producto** que la derivación; con una mesa de ayuda por producto (ADR-0025) eso implica el
  mismo `ownerTeamId`, y se comprueban los dos. Si no, 409 `TICKET_NOT_LINKABLE` con motivo `OTHER_PRODUCT`.
- El ticket admite derivaciones: no está en triage, descartado, `SOLVED` ni `CLOSED`, las mismas razones que
  `TICKET_NOT_ESCALATABLE` (ADR-0055 §8; un `SOLVED` se reabre primero, regla de oro 6). Error 409 `TICKET_NOT_LINKABLE`
  con el motivo (`PENDING_TRIAGE`, `DISCARDED`, `SOLVED`, `CLOSED`).
- El ticket puede tener otras derivaciones abiertas: se suma a su ventana actual, como una derivación más.
- Vincular un ticket que ya está vinculado a esa derivación es **idempotente**: responde éxito sin evento ni cambios.
- Tope de tickets por derivación, con el error de los demás topes (`ESCALATION_LIMIT_REACHED`, `what: 'tickets'`). Es de
  50.

### 3. Efecto en el ticket vinculado
Vincular es, para ese ticket, lo mismo que derivarlo a esa derivación (ADR-0055 §5), en la misma unidad de trabajo:
- **Ventana y estado:** si el ticket no tenía derivaciones abiertas, abre su ventana con la clave igual al id de esta
  derivación y pasa al estado con el rol `INTERNAL_REVIEW` (transición del sistema); si tenía, se une a su ventana
  (`windowKey` de la que ya está abierta) y no se mueve. Es la llamada `escalationOpened` que ya hace `EscalateTicket`.
- **Aviso al cliente (ADR-0053):** se programa con las mismas condiciones de ADR-0053 §4, por ticket: solo si el vínculo
  abre la ventana, a lo sumo uno por ventana, nunca dos en 24 horas, con la espera de gracia de 5 minutos y el límite por
  dirección. No revela nada de la derivación ni de los otros tickets.
- **SLA del cliente (ADR-0058 §3):** el reloj de cada ticket sigue sus propias reglas; la marca «Esperar respuesta del
  cliente» es de cada respuesta y de cada ticket. Al salir de la ventana se termina su pausa, como hoy.
- **Metas por nivel: rige el SLA más exigente.** La derivación cuenta con
  la prioridad y la empresa del **ticket que rige**: entre sus tickets vinculados, el que da la meta de resolución más
  corta para el nivel actual (prioridad del ticket y política de SLA de su empresa, ADR-0060); a igual meta, el ticket
  de origen y luego el vinculado primero. Se recalcula al vincular, al desvincular y cuando cambia la prioridad o la
  empresa de cualquier ticket vinculado, con la regla del cambio de prioridad de ADR-0059 §2 (`EscalationSlaKeeper`):
  los relojes abiertos del tramo actual toman las metas vigentes de ese ticket desde su inicio, sin cambiar el tiempo
  transcurrido; si una meta menor ya está superada, vence en el instante del cambio. Desvincular el ticket que rige
  puede alargar las metas. Una redirección arranca sus relojes con el ticket que rige en ese momento.
- **Al cerrarse la derivación** (resolver o devolver) cada ticket vinculado sale o no de su ventana según sus otras
  derivaciones, a `PENDING_COMMUNICATION` o a `REOPEN` (ADR-0055 §5). Redirigir, tomar o pedir información no mueven
  ningún ticket. Ya funciona así para N tickets.
- **Lectura del especialista (ADR-0055 §6):** los equipos de los tramos de la derivación leen cada ticket vinculado en
  solo lectura y sin el correo ni el teléfono del cliente (regla de oro 7), por la misma regla de hoy.
- **Avisos y notas (ADR-0056):** el asignado de **cada** ticket vinculado recibe los avisos personales de §2 (uno por
  destinatario y evento), y una nota se refleja en el hilo de Slack de cada ticket vinculado.
- **Cliente de la derivación:** el vínculo guarda los ids de contacto y empresa del ticket (`customer` pasa a cada
  `EscalationTicketLink`), para que el historial de cada cliente encuentre la derivación. Solo ids.

### 4. Regla de oro 6 en cada ticket
Ningún ticket vinculado pasa a `SOLVED` con la derivación abierta: el validador `NO_OPEN_ESCALATIONS` busca las
derivaciones por `ticketIds`, así que ve el vínculo. El vínculo **guarda el ticket** dentro de la misma unidad de trabajo
(como toda llamada de sincronización), por lo que vincular y resolver el ticket a la vez chocan por su versión y uno de
los dos se repite y vuelve a comprobar.

### 5. Desvincular
- Se permite, para corregir un vínculo hecho por error, con `UnlinkTicketFromEscalation`: mismas personas que vincular
  (§1) y solo con la derivación abierta.
- El **ticket de origen no se desvincula**: así la derivación tiene siempre al menos un ticket, y su motivo, su resumen y
  sus metas por nivel siguen refiriéndose al ticket para el que se escribieron. Error 409 `TICKET_NOT_UNLINKABLE`, motivo
  `ORIGIN`. Desvincular un ticket que no está vinculado es idempotente.
- Para el ticket desvinculado es como si esta derivación se cerrara sin resolverse: si no le quedan derivaciones
  abiertas, sale de su ventana al estado con el rol `REOPEN` (o a `PENDING_COMMUNICATION` si otra derivación de esa
  ventana se resolvió), con la llamada `escalationClosed` de hoy. Si el aviso de ADR-0053 todavía estaba en su espera de
  gracia, no sale (ADR-0053 §4.5).
- El equipo destino deja de leer el ticket como especialista a través de esta derivación (puede seguir leyéndolo como
  agente del producto si tiene un rol en él, ADR-0063 §1).

### 6. API, eventos, auditoría y concurrencia
- `POST /v1/escalations/:id/tickets` con `{ ticketId }` (`LinkTicketToEscalation`) y
  `DELETE /v1/escalations/:id/tickets/:ticketId` (`UnlinkTicketFromEscalation`). Errores en Problem Details (RFC 9457).
- Eventos nuevos, con **ids solamente** (regla de oro 7): `escalations.ticket-linked` y `escalations.ticket-unlinked`,
  con `escalationId`, `productId`, `ticketId`, `windowKey` y el equipo actual. La auditoría y la línea de tiempo de los
  dos tickets salen de ellos (ADR-0021).
- La derivación y el ticket se guardan en **una sola transacción**, cada uno con su versión: dos vínculos simultáneos a
  la misma derivación, o un vínculo y un cierre, chocan y el perdedor se repite.
- Desvincular no cancela el aviso programado: lo resuelve la regla de la ventana cerrada al correr (ADR-0053 §4.5).

### 7. Panel y Slack
- **Panel:** en el panel de derivaciones del ticket, «Vincular a una derivación abierta», con un selector de las
  derivaciones abiertas que la mesa de ayuda ya ve en «Mis derivaciones» («Todas», ADR-0062). La página de la derivación
  lista sus tickets (las tablas ya muestran «+N») y, para la mesa de ayuda, la acción de desvincular. Textos por claves
  i18n.
- **Slack:** vincular y desvincular llegan a Slack junto con el App Home
  ([ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md), que lo trae al piloto antes del widget); hasta entonces se hacen en el panel (ADR-0037). Lo que ya existe sigue funcionando
  por ticket vinculado (reflejo de notas, botones de ADR-0056 §4 en el hilo de cada ticket).

### 8. Fuera de este ADR
- La **respuesta común** a los tickets vinculados: necesita su propio ADR y siempre será un `ReplyToCustomer` por
  ticket, cada uno con su autorización, su ventana para deshacer y sus efectos en `ReplyDelivered` (reglas de oro 1 y 4).

  > Decidida por [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (2026-10-21), que entra en el piloto.

- La **sugerencia de derivaciones abiertas similares** al derivar ([11](../11-oportunidades-y-paridad.md)).
- Vincular desde Slack (llega con el App Home, §7), vincular tickets de otro producto y fusionar tickets.

## Actualización (2026-10-18): lo construido
Detalles de la implementación que precisan lo decidido arriba sin cambiarlo.

- **El equipo destino recibe 404, no 403** (§1): el ticket se busca con la misma regla de quién lo ve que al derivar, que
  no incluye la lectura del especialista (ADR-0055 §6), así que para él el ticket no existe (`TICKET_NOT_FOUND`). El 403
  `ESCALATION_ACTION_NOT_ALLOWED` queda para quien ve el ticket por su rol en el producto sin ser de la mesa de ayuda.
- **Respuesta** (§6): los dos endpoints responden 200 con `{ escalationId, ticketId, linked }` o
  `{ escalationId, ticketId, unlinked }`; el valor es `false` cuando la llamada no cambió nada (idempotente).
- **Auditoría e historial** (§6): `escalations.ticket-linked` y `escalations.ticket-unlinked` llegan a la auditoría y,
  por [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md), al «Historial» del área «Actividad» de cada
  ticket (solo en el suyo, sin copiar los hechos anteriores de la derivación). El hilo de Slack los ignora hasta el App
  Home.
- **Volver a vincular** un ticket en la misma ventana no programa un segundo aviso de ADR-0053: el aviso es uno por
  ventana (ADR-0053 §4).
- **Dónde se vincula** (§7): «Vincular a una derivación abierta» está en «Más acciones» del ticket, no en el panel de
  derivaciones, que se oculta mientras el ticket no tiene ninguna; así funciona también para un ticket sin derivaciones
  y la barra del ticket entra en una fila en el teléfono.

## Consecuencias
- La mesa de ayuda agrupa los tickets de un mismo problema en una derivación; el equipo destino trabaja una sola.
- Cada ticket vinculado se comporta como derivado: estado, aviso, SLA del cliente y regla de oro 6, sin reglas nuevas en
  la sincronización.
- Cambia el modelo: `customer` pasa al vínculo de cada ticket, y la derivación distingue su ticket de origen (el primero).
- Aparecen dos casos de uso, dos endpoints, dos eventos y dos errores (`TICKET_NOT_LINKABLE`, `TICKET_NOT_UNLINKABLE`).
- ADR-0055 §8 y §9 quedan modificados, y la fila de `LinkTicketToEscalation` en [04](../04-casos-de-uso.md), el modelo
  de [03](../03-modelo-de-dominio.md) y la Fase 3 de [08](../08-roadmap.md) apuntan a este ADR.
- Abre el camino a la respuesta común, que sigue pendiente de su ADR.

## Alternativas descartadas
- **Que el equipo destino también vincule:** es quien reconoce el problema repetido, pero movería tickets de la mesa de
  ayuda y dispararía avisos al cliente sin su decisión (ADR-0003). Una nota de la derivación alcanza.
- **Vincular tickets de otro producto:** el agregado tiene un solo `productId` y `ownerTeamId`; las metas por nivel y
  los equipos son del producto. Se necesitaría otra derivación en cada producto.
- **Vincular a una derivación cerrada:** reabriría una historia terminada; con la derivación resuelta, la mesa de ayuda
  ya puede comunicar la solución en cada ticket.
- **No avisar al cliente al vincular:** el cliente del ticket vinculado espera igual que el del ticket de origen; ADR-0053
  ya cuenta el vínculo como apertura de ventana.
- **Mantener las metas por nivel del ticket de origen:** más simple y sin mover los relojes del equipo destino al
  vincular, pero un ticket urgente vinculado a una derivación de prioridad baja quedaría con metas que no reflejan su
  urgencia. El dueño del producto eligió el SLA más exigente (§3).
- **Prohibir desvincular:** más simple, pero un error de la mesa de ayuda dejaría un ticket derivado sin motivo hasta que
  se cierre la derivación.
- **Rechazar con 409 un vínculo repetido:** obliga a los reintentos (de red o de un doble clic) a tratar un error que no
  lo es.
