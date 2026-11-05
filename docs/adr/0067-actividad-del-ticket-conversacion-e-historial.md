# ADR-0067: Actividad del ticket: conversación e historial

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-18)
- Fecha: 2026-10-18
- Modificada por: [ADR-0098](0098-derivaciones-en-el-ticket-como-filas-y-selector-sobre-la-actividad.md) (el selector
  queda directamente sobre la actividad, no al pie de la cabecera)
- Complementa a: [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (la «línea de tiempo del ticket» que nombra y
  nunca se construyó), [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (§6: vincular y desvincular llegan
  hoy solo a la auditoría)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (quién lee un ticket),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (dividir un ticket),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo
  completo), [ADR-0050](0050-acuse-de-recibo-configurable.md) (acuse de recibo),
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (aviso al derivar), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md)
  (SLA en riesgo y vencido)

## Contexto
Varios documentos dan por hecho una «línea de tiempo del ticket»: ADR-0021, [07](../07-requisitos-no-funcionales.md),
ADR-0050 (el acuse «se registra en la línea de tiempo»), ADR-0053 (el aviso enviado «queda en la línea de tiempo») y
ADR-0066 §6. No existe. Lo que hay hoy:

- El detalle del ticket en el panel muestra la conversación (`TicketMessages.vue`: mensajes y notas internas) y, encima,
  el panel de derivaciones con el estado **actual** de cada una (`EscalationCard.vue`).
- Los eventos de dominio llegan a la auditoría (`audit_entries`), que no tiene endpoint HTTP
  (`audit-entry.repository.ts`), se indexa por agregado y descarta los arreglos de los hechos (`factsOf` en
  `audit-entry.ts`): los eventos de una derivación no se encuentran por ticket.
- La actualización de ADR-0066 y las [notas de versión](../17-notas-de-version.md) dicen que vincular y desvincular
  llegan solo a la auditoría.

Quien atiende un ticket no puede responder «¿quién cambió la prioridad?», «¿cuándo se derivó y a quién?» ni «¿se le
avisó al cliente?» sin preguntar a otra persona.

## Decisión

### 1. Un área «Actividad» con tres vistas
- En el detalle del ticket, un área **«Actividad»** reemplaza a la conversación, al estilo de Jira, con un selector de
  tres vistas: **«Conversación»** (mensajes y notas internas, como hoy), **«Historial»** (solo hechos) y **«Todo»**
  (las dos mezcladas por fecha).
- «Conversación» es la vista por omisión para quien nunca eligió. El panel recuerda la última elección de cada agente.
- El panel de derivaciones sigue arriba como resumen del estado actual; el historial cuenta cómo se llegó a él.
- En el teléfono el selector es compacto (un control segmentado o un menú), no pestañas anchas.

### 2. Una línea por hecho, con detalle desplegable
Cada hecho es **una línea**: quién, qué y cuándo («Samuel vinculó el ticket a la derivación a Tecnología · 18 oct
16:40»). Al tocarla se despliega el detalle. El detalle por tipo:

| Hecho | Detalle |
|---|---|
| Creado | canal, contacto (nombre, nunca su dirección), origen si nació de dividir o de un seguimiento (enlace) |
| Cambio de estado | estado anterior → nuevo, con su categoría |
| Asignado / desasignado | asignado anterior → nuevo |
| Prioridad, asunto, empresa | valor anterior → nuevo |
| Descartado / restaurado | motivo del descarte; estado al restaurar |
| Dividido | enlace al ticket nuevo (en el original) o al de origen (en el nuevo) |
| Sale de triage | producto, equipo y estado asignados |
| Derivado, redirigido | equipo (y anterior → nuevo al redirigir), enlace a la derivación |
| Tomada, información pedida/respondida, resuelta, devuelta | equipo, agente, enlace a la derivación |
| Vinculado / desvinculado | equipo actual, enlace a la derivación |
| Acuse (ADR-0050) y aviso al derivar (ADR-0053) enviados | plantilla usada; nunca el texto enviado ni la dirección |
| SLA en riesgo / vencido | reloj (primera respuesta, resolución) y meta |
| Rebote de un correo saliente | qué respuesta rebotó (enlace al mensaje); nunca la dirección |

Una derivación se nombra como en el panel, «la derivación a {equipo}», porque no tiene número ni título.

### 3. Qué hechos entran
- **Ticket:** creado, cambios de estado, asignado, prioridad, cambio de tema, asunto, empresa, descarte y restauración,
  división y salida de triage.
- **Derivaciones:** derivar, tomar, pedir información, responder, redirigir, resolver, devolver, vincular y desvincular.
  Al vincular un ticket, los hechos anteriores de la derivación no se copian a su historial: el ticket muestra el vínculo
  y lo que pasa mientras está vinculado; el pasado de la derivación se ve en su propia página.
- **Sistema:** avisos automáticos al cliente (acuse de ADR-0050, aviso de ADR-0053 y aviso «no es soporte» de ADR-0035),
  SLA en riesgo y vencido, rebotes de correos salientes y la liberación de una derivación al desactivar al agente que la
  había tomado (ADR-0065; decisión del dueño del producto del 2026-10-18).
- **Fuera:** los mensajes y las notas (ya están en «Conversación») y los eventos puramente técnicos (reintentos, tareas
  programadas, lecturas).

### 4. Visibilidad y datos personales
- Los hechos del ticket los ve quien puede leer el ticket (la misma regla de `GetTicket`).
- Los hechos de una derivación siguen la regla de las derivaciones de un ticket (`GET /v1/tickets/:id/escalations`): un
  especialista solo ve los de las derivaciones que puede leer.
- Ningún hecho lleva el correo o el teléfono del cliente ni el texto de un mensaje o una nota (reglas de oro 2 y 7). Los
  hechos llevan ids y códigos; el panel resuelve los nombres.

### 5. Sin carga retroactiva
El historial empieza cuando esto se publica. No hay ningún entorno desplegado, así que no hay historia que reconstruir.

### 6. Fuente: una proyección por ticket
- Una colección `ticket_activity`, proyección alimentada por los eventos del outbox con un manejador idempotente (inbox
  por consumidor y evento, como la auditoría). Una entrada por ticket y por evento, con clave única
  `{ ticketId, eventId }`.
- Los eventos de una derivación se reparten a **cada** ticket vinculado en el momento del evento; vincular y desvincular
  van solo a su ticket. Dividir escribe en los dos tickets.
- Cada entrada guarda `type`, `occurredAt`, `actor`, `eventId`, `escalationId` cuando corresponde y los ids y códigos
  del detalle (§2), ya traducidos del evento a la forma del contrato.
- Orden: `occurredAt` y, a igualdad, `eventId`. `ticketSequence` no alcanza porque no todos los tipos lo llevan (§8).
- Índice `{ ticketId: 1, occurredAt: -1, eventId: -1 }` para paginar con cursor opaco; el índice único de arriba evita
  duplicados en la entrega al menos una vez.
- Retención: la del ticket; se elimina con él cuando exista una regla de purga de tickets.

### 7. API
- `GET /v1/tickets/:id/activity?cursor=&limit=`, solo para agentes (nunca con un token de cliente ni una API key de
  producto). 404 `TICKET_NOT_FOUND` para quien no puede leer el ticket.
- Orden **del más reciente al más antiguo**: lo que se busca casi siempre es lo último que pasó, y la primera página
  basta en la mayoría de los tickets. El panel invierte el orden si lo muestra cronológico.
- Respuesta paginada con `items` como unión discriminada por `type`, cada uno con `occurredAt`, `actor { type, id }` y
  sus ids y códigos; esquema en `packages/contracts`, cliente en `@tasuke/sdk`. Errores en Problem Details (RFC 9457).
- «Conversación» sigue usando los `messages` de la vista del ticket; «Todo» mezcla en el panel las dos fuentes por
  fecha.

### 8. Slack sin cambios
- `escalations.ticket-linked` y `escalations.ticket-unlinked` se suman a `TICKET_THREAD_EVENT_TYPES`, así reciben
  número por ticket (`TicketEventSequencer`) como los demás hechos del ticket.
- El manejador del hilo de Slack los **ignora explícitamente**: reconoce el número y no programa nada, para que el hilo
  no quede esperándolo. Se muestran en Slack cuando llegue el App Home (ADR-0066 §7).
- La lista y el manejador siguen iguales entre sí (`slack-thread-events.spec.ts`).

### 9. Panel
- Componente `TicketActivity` con el selector y las tres vistas; `TicketMessages` queda como la vista «Conversación».
- La elección se guarda en el almacenamiento del navegador, solo como comodidad de cada agente: si no está o falla, se
  usa «Conversación». No es una preferencia de la cuenta y no viaja entre dispositivos.
- Cada línea es un botón con `aria-expanded` y `aria-controls` hacia su detalle (o `details`/`summary` nativos, si el
  estilo lo permite); el selector es un grupo de radio o un `select`, accesible con teclado.
- Textos por claves i18n, una por tipo (`ticket.activity.<type>`), con el actor y el objeto como parámetros.
- En el teléfono cada línea ocupa el ancho completo y el detalle se despliega debajo, sin columnas.

## Actualización (2026-10-18): lo construido
Detalles de la implementación que precisan lo decidido arriba.

- **Selector** (§1, §9): está al pie de la cabecera del ticket, no encima de la conversación, porque la prueba del
  diseño en el teléfono exige que el primer mensaje quede justo debajo de la cabecera.
  > Modificado por [ADR-0098](0098-derivaciones-en-el-ticket-como-filas-y-selector-sobre-la-actividad.md): el selector
  > está directamente sobre la actividad, debajo de la cabecera, sus avisos y las derivaciones.
- **Textos** (§9): las claves son `tickets.activity.<TYPE>.*` (`summary` para la línea y `detail` para lo desplegado),
  con el `type` del contrato en mayúsculas.
- **Vista elegida** (§1, §9): se guarda por agente en este navegador, con la clave
  `tasuke.ticket.activity-view.<agentId>`; dos agentes que comparten navegador conservan cada uno la suya.
- **Detalle** (§2): la salida de triage nombra el producto entre los productos del agente («—» si no es uno de ellos).
  El SLA en riesgo o vencido muestra la meta del reloj vigente cuando se emitió el aviso, en horas y minutos hábiles:
  los eventos `ticketing.sla-at-risk` y `ticketing.sla-breached` la llevan como `targetMinutes`, y un aviso emitido
  antes de que la llevaran no la muestra. Lo que falta respecto de la tabla: el rebote no enlaza al mensaje que
  rebotó.
- **Hechos de una derivación** (§4): siguen `EscalationPolicy.canRead` sobre el tramo actual de la derivación. Un
  equipo del que la derivación fue redirigida deja de ver los hechos de esa derivación.
- **Página** (§7): el campo es `items`, con `nextCursor`.

## Consecuencias
- Quien atiende un ticket ve qué pasó, quién lo hizo y cuándo, sin salir del panel ni pedir la auditoría.
- Aparecen una colección, un manejador de proyección, un endpoint, un contrato y un método del SDK.
- La auditoría sigue siendo el registro completo e interno; el historial es una vista de producto, filtrada por quién
  lee.
- Al aceptarlo se actualizaron ADR-0021 (la línea de tiempo pasa a ser este historial), la actualización de ADR-0066
  (vincular y desvincular llegarán al historial), ADR-0050 y ADR-0053 (dónde queda registrado el aviso),
  [02](../02-arquitectura.md), [04](../04-casos-de-uso.md), [07](../07-requisitos-no-funcionales.md),
  [08](../08-roadmap.md) y [17](../17-notas-de-version.md), todos con la marca de que faltaba construirlo, que se
  quitó al construirlo. Las
  skills `tasuke-architecture` y `frontend-clients` se actualizan al construirlo, porque describen lo que existe.

## Alternativas descartadas
- **Leer la auditoría con un índice nuevo `facts.ticketId`:** evita una colección, pero la auditoría guarda hechos por
  agregado, descarta arreglos (los tickets de una derivación) y no sabe quién puede leer qué; habría que cambiar su
  formato append-only y filtrar en cada lectura. La proyección cuesta una colección y resuelve el reparto y el orden una
  sola vez.
- **Calcular el historial al leer, desde los agregados:** los agregados guardan el estado actual, no los cambios.
- **Una lista aparte para el historial, sin sumar vincular y desvincular a `TICKET_THREAD_EVENT_TYPES`:** deja intacto
  el hilo de Slack, pero esos dos hechos quedarían sin número por ticket y el App Home tendría que añadirlo después; con
  la lista única el manejador solo ignora dos tipos hoy.
- **Orden del más antiguo al más reciente:** natural para leer una historia completa, pero obliga a recorrer todas las
  páginas para ver lo último.
- **Guardar la vista elegida en la cuenta del agente:** viajaría entre dispositivos, pero exige un endpoint de
  preferencias para una comodidad; se puede añadir después sin cambiar este ADR.
- **Pestañas en lugar del área única:** no permiten la vista «Todo».
