# ADR-0063: Tema, prioridad y asignado del ticket para todos los agentes del producto

- Estado: Aceptada (modifica ADR-0017, ADR-0025 y ADR-0042)
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-17)
- Fecha: 2026-10-17
- Modifica a: [ADR-0017](0017-roles-y-permisos.md) («Roles de producto»: ver los tickets y reasignar dejan de depender del
  equipo y de `SUPERVISOR`), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) («Equipo dueño explícito en el ticket»: el
  asignado ya no tiene que pertenecer a `ownerTeamId`; «Políticas»: la lectura de tickets para `AGENT` ya no pregunta por el
  equipo), [ADR-0042](0042-temas-jerarquicos.md) («Casos de uso y API»: `ChangeTicketTopic` deja de ser solo de los miembros
  del equipo dueño)
- Relacionada con: [ADR-0024](0024-descarte-de-tickets.md) (descarte), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)
  (el panel es el espacio de trabajo completo), [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md)
  (§3: los agentes del producto), [ADR-0039](0039-asunto-y-extracto-del-ticket.md) (asunto), [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md)
  (§6: lectura por una derivación)

## Contexto
Hoy un ticket de producto lo ve un `AGENT` que pertenece a su equipo dueño (`ownerTeamId`) o un `SUPERVISOR` o más del producto
(ADR-0017, ADR-0025 «Políticas»; `TicketAccessPolicy.viewerOf` y `listScopeOf` en
`apps/api/src/ticketing/application/ticket-access.policy.ts`). Sobre lo que ve, cada acción pide más:

- Tema, prioridad, asunto y descarte (`canChangeTopic`, `canChangePriority`, `canChangeSubject`, `canDiscard`): solo los miembros
  del equipo dueño con al menos `AGENT`; un `SUPERVISOR` ajeno al equipo recibe 403 (ADR-0042 «Casos de uso y API», ADR-0024,
  ADR-0039, docs/04).
- Asignar (`canAssign`): un miembro del equipo dueño se toma un ticket sin asignado o ya suyo; ponerlo en otro agente o
  quitárselo es reasignar y exige `SUPERVISOR` (ADR-0017 «Roles de producto»). Además el asignado debe pertenecer al equipo
  dueño (ADR-0025 «Equipo dueño explícito en el ticket»; `ASSIGNEE_NOT_IN_TEAM`, 422). No hay forma de dejar un ticket sin
  asignado.

En la operación real, los agentes de un producto se reparten la clasificación de los tickets sin que importe a qué equipo
pertenecen: quien ve que un ticket tiene el tema o la prioridad equivocados, o que debe atenderlo otra persona, tiene que pedírselo
a un miembro de la mesa de ayuda o a un supervisor. El panel muestra hoy «Tomar ticket» como único control de asignación. El dueño
del producto decidió (2026-10-17) que todo agente con un rol en el producto del ticket vea el ticket y cambie su tema, su prioridad
y su asignado, y que un ticket pueda quedar sin asignado. El alcance son esos tres campos: todo lo demás que se hace sobre el
ticket sigue como hasta ahora.

## Decisión

### 1. Ver el ticket: todo agente con un rol en su producto
- Un agente ve un ticket de producto (detalle y listas) cuando tiene un rol en su producto (`roleIn(actor, productId)` es `Some`:
  `AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`). La pertenencia al equipo dueño deja de contar para **ver**; `SUPERVISOR` ya no es el
  único camino para ver los tickets de otros equipos.
- Ver y trabajar se separan en la política. `viewerOf` conserva su significado de hoy y sigue siendo la regla de quien **trabaja**
  el ticket (los miembros del equipo dueño y `SUPERVISOR` o más del producto): la usan todas las escrituras de §5. La lectura pasa
  por `readerOf`, que además de `viewerOf` y del especialista de ADR-0055 §6 responde por el agente del producto que no está en
  ninguno de esos casos. `listScopeOf` (con `canSeeInScope` y el lector de Mongo) aplica la regla de la lectura en la propia
  consulta: un ticket es visible cuando su producto está entre los productos donde el agente tiene un rol. El test de paridad
  entre la política y el alcance de la lista fija que ambas digan lo mismo. Los avisos de la campana siguen la visibilidad del
  ticket (`visibleTo`), como hasta ahora.
- El agente del producto que no trabaja el ticket lo lee como lo lee un especialista (ADR-0055 §6): el ticket, su conversación
  (públicos y notas internas, entre agentes: la regla de oro 2 no cambia) y sus adjuntos, sin el correo ni el teléfono del cliente.
  `GET /v1/tickets/:id` lo marca con `productAccess` (aditivo), como marca con `escalationAccess` al especialista, para que el panel
  muestre solo lo que puede hacer.
- No cambia: el contacto ve solo sus tickets en el producto de su token; la marca de administrador de plataforma sin rol no ve
  nada (ADR-0017); un rol en otro producto no da nada; la cola de triage tiene su propia regla (ADR-0051).
- **Especialistas:** un miembro de un equipo de nivel 2 o superior tiene un rol en el producto (ADR-0017 «Dónde viven los datos»).
  Conserva la lectura de ADR-0055 §6 (`readerOf`, marcada con `escalationAccess`) y la solo lectura para todo lo demás; por tener
  ese rol, cambia además el tema, la prioridad y el asignado (§2, §3), como cualquier agente del producto, y trabaja el ticket mientras sea su asignado actual (§7).

### 2. Cambiar el tema y la prioridad: todo agente que ve el ticket
- `ChangeTicketTopic` y `ChangeTicketPriority` los puede ejecutar todo agente con un rol en el producto del ticket (§1), trabaje el
  ticket o solo lo lea. El resto de sus reglas no cambia (cuerpo, estados `CLOSED` y descartado, temas disponibles, eventos con ids).
- Quien no ve el ticket recibe 404; `TOPIC_CHANGE_NOT_ALLOWED` y `PRIORITY_CHANGE_NOT_ALLOWED` (403) se conservan para quien lo ve
  sin poder la acción (un actor que no es agente).

### 3. Asignar: todo agente que ve el ticket, a cualquier agente activo del producto
- `AssignTicket` lo puede ejecutar todo agente con un rol en el producto del ticket (§1): tomarlo, pasarlo a otro agente o quitárselo a quien lo
  tiene son la misma acción y ninguna exige `SUPERVISOR`.
- El asignado puede ser **cualquier agente activo con un rol en el producto del ticket**, quien actúa incluido. Se elimina la
  regla de que el asignado pertenezca a `ownerTeamId`. El caso de uso lo comprueba en el contexto de identidad (los agentes que
  tienen un rol en el producto, con su marca de activo: la misma vista de ADR-0038 §3), y solo después de saber que el actor puede
  asignar, para que quien no puede no aprenda quién trabaja en el producto. Un asignado que no cumple se rechaza con 422 y un
  código nuevo, `ASSIGNEE_NOT_IN_PRODUCT`; `ASSIGNEE_NOT_IN_TEAM` deja de emitirse.
- **Sin asignar:** un ticket puede quedar sin asignado de forma explícita. El contrato de `PUT /v1/tickets/:id/assignee` acepta
  `agentId: null` (cambio aditivo en `/v1`) y responde `assigneeId: null`. Quitar el asignado a un ticket que no tiene no escribe nada. El evento es nuevo,
  `ticketing.ticket-unassigned` (`ticketId`, `productId`, `from`), para no cambiar la forma de `ticketing.ticket-assigned`, cuyo
  `to` sigue siendo siempre un id. Quitar el asignado no da aviso `TICKET_ASSIGNED`.
- `CLOSED` y descartado no cambian de asignado (409), como hoy.

### 4. Lo que no cambia
- **Asunto y descarte** siguen siendo de los miembros del equipo dueño con al menos `AGENT` (`canChangeSubject`, `canDiscard`,
  `RestoreDiscardedTicket`; ADR-0024, ADR-0039). Se dejan fuera a propósito para acotar el cambio a lo que el dueño del producto
  pidió: el asunto es la redacción de la mesa de ayuda y descartar saca el ticket de la operación.
- **Responder al cliente** sigue siendo solo de los miembros de la mesa de ayuda dueña del ticket, sea cual sea su rol (regla de
  oro 1); ver el ticket nunca alcanza para escribirle al cliente. Los avisos del sistema (ADR-0035, ADR-0050, ADR-0053) no cambian.
- **Visibilidad de los mensajes** (regla de oro 2): un mensaje `INTERNAL` nunca sale por un canal del cliente ni por un canal
  `external` de Slack. Que más agentes lean el ticket no cambia por dónde sale cada mensaje.
- **Derivaciones:** las abre y las atiende quien hoy (la mesa de ayuda dueña escala; ADR-0055, ADR-0056).
- **Vincular empresa** desde el ticket sigue siendo del `PRODUCT_ADMIN` (ADR-0041).
- **Transiciones:** las condiciones del flujo (rol mínimo, solo el asignado, equipos) se siguen evaluando todas, sin salto por rol.
- **De dónde salen los permisos:** roles y equipos vienen de Tasuke Desk, nunca de un token externo (regla de oro 9), y la
  autorización se decide en las políticas de los casos de uso; el panel solo muestra u oculta controles según lo que la API
  permite.

### 5. Las demás escrituras no se amplían
Las notas internas (y sus adjuntos: subir un archivo), dividir un ticket (`SplitTicket`), las transiciones, el asunto, el descarte
y su restauración, responder al cliente, vincular empresa y las derivaciones siguen preguntando a `viewerOf` y a sus reglas
propias, exactamente como hoy: las hacen los miembros del equipo dueño y, donde hoy alcanza, `SUPERVISOR` o más del producto.
Ampliar la lectura no las amplía: cada caso de uso lo comprueba con `viewerOf`, nunca con `readerOf`, y sus pruebas lo fijan.
Para el agente del producto que solo lee el ticket, como para el especialista (ADR-0055 §6), esas escrituras responden 404, igual
que hoy. La única excepción es el asignado actual del ticket (§7).

### 7. El asignado actual trabaja el ticket
Decisión del dueño del producto del 2026-10-17, tras una revisión: como §3 permite asignar el ticket a un agente de otro equipo del
producto, ese asignado recibía 404 en todo lo que el ticket le pide hacer. Ser el asignado actual da los permisos de trabajo del
equipo dueño:

- **Lo que se gana:** notas internas, adjuntos (subirlos y abrir los propios pendientes), transiciones y dividir el ticket. Las
  transiciones siguen sujetas a todas las condiciones del flujo (rol mínimo, solo el asignado, equipos), sin salto.
- **Lo que no se gana:** responder al cliente (regla de oro 1: solo la mesa de ayuda dueña, comprobado en `ReplyToCustomer`), el
  asunto, el descarte y su restauración, vincular empresa y las derivaciones siguen exactamente como en §4 y §5. Tampoco cambia lo
  que lee: como agente del producto, sin el correo ni el teléfono del cliente.
- **Quién cuenta como asignado:** el agente con un rol en el producto del ticket cuyo id es hoy el `assigneeId` del ticket. El
  permiso se deriva del ticket en cada solicitud y nunca se guarda: reasignar o quitar el asignado lo quita en el acto.
- **Política:** `workerOf` es `viewerOf` más el asignado actual con un rol en el producto. Solo lo usan las escrituras de esta
  lista (`AddInternalNote`, `UploadAttachment`, la descarga del propio adjunto pendiente en `OpenAttachment`, `TransitionTicket` y
  `canTransition`, `SplitTicket`); todas las demás siguen con `viewerOf`.
- **Panel:** `GET /v1/tickets/:id` marca a ese asignado con `assigneeAccess` (aditivo) en lugar de `productAccess` (un especialista asignado conserva además `escalationAccess` para su derivación), para que el panel
  ofrezca notas, adjuntos, transiciones y dividir, y siga ocultando responder, asunto, descarte y vincular empresa.

### 6. Panel
- El estado del ticket es un selector con los movimientos que el flujo permite, en lugar de un botón por transición; los
  movimientos no permitidos muestran su motivo.
- «Asignado a» es un selector con todos los agentes activos del producto (el agente actual incluido) y la opción «Sin asignar».
- Tema, prioridad y asignado se muestran editables a todo agente del producto; con `productAccess` o `escalationAccess` el panel
  oculta las demás acciones. Textos por claves de i18n.

## Consecuencias
- Un agente de cualquier equipo del producto clasifica y reparte los tickets sin intermediarios; desaparece la diferencia entre
  «tomar» y «reasignar».
- Se amplía la lectura: todo agente del producto lee la conversación completa (públicos y notas internas) de todos los tickets del
  producto, como hoy la lee un especialista por una derivación. La escritura se amplía solo en tema, prioridad y asignado. Lo
  compensa la trazabilidad: cada cambio produce su evento con el actor y los ids (`ticketing.ticket-topic-changed`,
  `ticketing.ticket-priority-changed`, `ticketing.ticket-assigned`, `ticketing.ticket-unassigned`) y queda en el historial del
  ticket y en la auditoría. Ningún evento lleva datos personales (regla de oro 7).
- La política distingue leer (`readerOf`, `listScopeOf`) de trabajar (`viewerOf`) y de trabajar como asignado (`workerOf`, §7).
  Cada escritura nueva debe elegir una de las tres a propósito; por defecto, `viewerOf`.
- Asignar un ticket a un agente de otro equipo del producto le da, mientras siga asignado, las notas, los adjuntos, las
  transiciones y dividir (§7); nunca responder al cliente, el asunto, el descarte ni vincular empresa.
- Los especialistas conservan la lectura de solo lectura de ADR-0055 §6 para todo menos los tres campos, que cambian por tener un
  rol en el producto. Lo que ya les estaba vedado (responder, notas, transiciones, dividir, descartar) sigue vedado, salvo las notas, los adjuntos, las transiciones y dividir mientras sean el asignado actual (§7).
- Un `SUPERVISOR` conserva lo que le da su rol (trabajar los tickets de todos los equipos del producto, estadísticas, avisos de SLA
  sin asignado, escalamientos); para ver tickets y reasignar ya no hace falta.
- La condición «solo el asignado» de una transición pierde fuerza como control para quien trabaja el ticket: cualquier agente del
  producto puede asignárselo a un miembro del equipo dueño, que luego la ejecuta. Un producto que necesite restringir una
  transición debe usar rol mínimo o equipos.
- Un agente que pierde su rol en el producto sigue como asignado hasta que alguien cambie el asignado; desactivar al agente sigue
  desasignando sus tickets (ADR-0017).
- Se actualizan docs/03, docs/04 y las políticas de `ticketing` con sus pruebas; `listScopeOf`, `canSeeInScope` y el lector de
  Mongo cambian juntos. Los índices por producto ya cubren el alcance nuevo.
- Contrato: `agentId: null` en la asignación (y `assigneeId: null` en su respuesta), el código `ASSIGNEE_NOT_IN_PRODUCT`, la marca
  `productAccess` del detalle y el evento `ticketing.ticket-unassigned` son aditivos; se regeneran OpenAPI y el SDK.

## Alternativas consideradas
- **Mantener el permiso en el equipo dueño (lo anterior):** obliga a pedir cada cambio a la mesa de ayuda o a un supervisor, que es
  lo que el dueño del producto quiere evitar.
- **Ampliar solo la escritura y no la lectura:** un agente tendría que cambiar el tema o el asignado de un ticket que no puede
  abrir; la API respondería 404 a una acción permitida.
- **Que ver el ticket alcance para notas, transiciones y dividir** (una versión anterior de esta decisión): más uniforme con lo
  que hoy hace un `SUPERVISOR`, pero amplía la escritura más allá de los tres campos que se pidieron; el dueño del producto lo
  descartó el 2026-10-17.
- **Ampliar también el asunto y el descarte:** más uniforme, pero el descarte saca tickets de la operación y el asunto es redacción
  de la mesa de ayuda; no se pidió y se deja para una decisión propia.
- **Un permiso nuevo configurable por producto** («quién clasifica»): más flexible, pero agrega configuración sin un caso que la pida.
- **Hacer `to` nulo en `ticketing.ticket-assigned` para quitar el asignado:** cambia la forma de un evento publicado y obliga a
  sus consumidores a tratar un caso nuevo; un evento propio es aditivo.
