# ADR-0065: Desasignar los tickets y liberar las derivaciones de un agente desactivado

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-17)
- Fecha: 2026-10-17
- Complementa a: [ADR-0017](0017-roles-y-permisos.md) («Alta y baja de agentes»: «se desasignan sus tickets», que hasta ahora
  no se hacía), [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) («desactivar al agente sigue
  desasignando sus tickets»; quitar un rol de producto sigue sin desasignar)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (tareas programadas), [ADR-0007](0007-rabbitmq.md) y
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría), [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md)
  (§1 quién actúa, §4 solicitar información, §5 el ticket con derivaciones abiertas), [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md)
  (avisos), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §6 y [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md)
  (relojes de las metas por nivel)

## Contexto
ADR-0017 dice que al desactivar a un agente «se desasignan sus tickets», y ADR-0063 lo repite, pero `DeactivateAgent` solo corta el
acceso, revoca las sesiones del panel (ADR-0040) y, al procesarse `identity.agent-deactivated`, saca al agente de sus equipos. Sus
tickets siguen asignados a alguien que ya no puede trabajarlos, y las derivaciones que tomó siguen tomadas: nadie más que un
`SUPERVISOR` del equipo puede resolverlas (ADR-0055 §1) y la cola del equipo no las muestra como pendientes de tomar.

## Decisión

### 1. Tickets: se desasignan
- Todo ticket asignado al agente desactivado que no esté `CLOSED` ni descartado (`DISCARDED`) queda sin asignado, con el evento de
  siempre, `ticketing.ticket-unassigned` (ADR-0063 §3), que nombra por id a quien lo tenía. Un ticket `SOLVED` también se desasigna.
  Los tickets cerrados y descartados no cambian: son inmutables.
- Nada más del ticket cambia: estado, equipo dueño, prioridad, tema y relojes del SLA siguen como estaban.

### 2. Derivaciones: se liberan
«Liberar» (`Escalation.release`, evento `escalations.escalation-released`) devuelve la derivación a la cola de su equipo actual, sin
tomar. Es la primera transición de la derivación que hace el sistema y no una persona.

- **`IN_PROGRESS` → `PENDING`**, en el **mismo tramo**: se borran quién la tomó y cuándo. No se crea un tramo nuevo y el número de
  redirecciones no cambia. Cualquier miembro activo del equipo la toma de nuevo (`TakeEscalation`).
- **`AWAITING_INFORMATION`** sigue en `AWAITING_INFORMATION`, sin quien la tomó: la pregunta abierta sigue esperando a la mesa de
  ayuda. Cuando la mesa de ayuda responde (`ProvideEscalationInformation`), una derivación sin quien la tome pasa a **`PENDING`**
  en lugar de `IN_PROGRESS`, y el equipo la toma de nuevo. Una derivación tomada sigue volviendo a `IN_PROGRESS`, como hasta ahora.
- **Cualquier otro estado** no se libera: `PENDING` no tiene quien la tomó en su tramo actual, y `RESOLVED` y `RETURNED` son
  terminales. Se rechaza (`ESCALATION_TRANSITION_NOT_ALLOWED`) y el proceso de fondo la salta.
- Solo se libera si quien la tomó en el **tramo actual** es el agente desactivado: un tramo anterior tomado por él no cuenta.
- **Relojes de las metas por nivel (ADR-0058 §6):** el de tomar del tramo ya se cumplió cuando se tomó y queda cumplido; volver a
  tomarla no lo cambia. El de resolver sigue corriendo, y en `AWAITING_INFORMATION` sigue en pausa hasta la respuesta, como hoy.
  Mientras nadie la tenga, los avisos de riesgo y de vencimiento van a los `SUPERVISOR` o más del equipo, como en toda derivación
  sin tomar.
- **El ticket no se mueve:** la derivación sigue abierta, así que el ticket sigue en el estado con el rol `INTERNAL_REVIEW`
  (ADR-0055 §5).
- **Avisos:** no hay aviso al equipo (a diferencia de abrir o redirigir) ni a nadie más por cada derivación liberada. La liberación
  queda en la auditoría, en el historial de la derivación y en el hilo del ticket en Slack (una línea, como las demás etapas).
- **Evento:** `escalations.escalation-released` con ids solamente: `escalationId`, `productId`, `ticketIds`, `teamId` y `level`
  del tramo actual, y `agentId`, el agente que la tenía (regla de oro 7).

### 3. Cómo se ejecuta
- Lo hace el sistema, después y por el evento: un consumidor de `identity.agent-deactivated` en `ticketing` y otro en `escalations`,
  cada uno con su nombre fijo en la bandeja de entrada (inbox) e idempotente. Cada uno programa, en la misma transacción que su
  inbox, una tarea por agente (clave por agente; si ya hay una pendiente o corriendo, una tarea de seguimiento, que la reemplaza
  cuando termina, cubre el evento nuevo). La tarea recorre los tickets asignados al agente, o las derivaciones que tomó, de a 100,
  y vuelve a programarse si no terminó.
- Cada ticket y cada derivación es su propia unidad de trabajo y emite su propio evento (regla de oro 4: los efectos ocurren por
  eventos). Un conflicto de concurrencia (otra escritura ganó) se reintenta leyéndolo de nuevo.
- El actor es el sistema (`SYSTEM`, motivo `agent-deactivated`) y la causa (`causationId`) es el evento de la desactivación, en la
  misma cadena de correlación: la auditoría muestra que lo hizo el sistema y por qué.
- **Decide el estado actual**, como al sacarlo de los equipos: si al llegar a un ticket o a una derivación el agente vuelve a tener un
  rol en su producto (fue reactivado antes de que corriera), ese ticket o esa derivación no cambia.

### 4. Lo que no cambia
- **Reactivar no restaura** asignaciones ni derivaciones tomadas: el agente vuelve sin tickets ni derivaciones, como vuelve sin
  equipos.
- **Quitar un rol de producto no desasigna** ni libera (ADR-0063 «Consecuencias»): solo la desactivación.
- No hay avisos por ítem más allá de los que ya producen los consumidores existentes de esos eventos.

## Consecuencias
- `ticketing` y `escalations` consumen `identity.agent-deactivated` (inboxes `ticketing-deactivated-agent-unassignment` y
  `escalations-deactivated-agent-release`) y tienen sus tareas `ticketing.unassign-deactivated-agent` y
  `escalations.release-deactivated-agent`, cada una con su tarea de seguimiento.
- Las tareas leen por índices: los tickets por `tenantId + assigneeId` (el índice de la bandeja personal), las derivaciones por un
  índice nuevo `tenantId + legs.takenBy + _id`. Una prueba lee el plan de cada consulta.
- El contrato de eventos suma `escalations.escalation-released` (aditivo); el hilo de Slack suma la etapa `RELEASED`.
- `ProvideEscalationInformation` tiene dos destinos posibles: `IN_PROGRESS` si alguien la tiene, `PENDING` si fue liberada.
- Entre la desactivación y la corrida de la tarea (segundos) los tickets siguen asignados al agente inactivo.

## Alternativas consideradas
- **Desasignar en la misma transacción de `DeactivateAgent`:** un agente con muchos tickets haría una transacción grande, y la
  desactivación tocaría agregados de otros dos contextos (lo que el resto del sistema hace por eventos).
- **Liberar una derivación en `AWAITING_INFORMATION` pasándola a `PENDING` de inmediato:** la pregunta abierta quedaría sin forma de
  responderse (`ProvideEscalationInformation` solo acepta `AWAITING_INFORMATION`).
- **Dejar quieta una derivación en `AWAITING_INFORMATION`:** al responderse quedaría `IN_PROGRESS` con un agente inactivo, y solo un
  `SUPERVISOR` podría resolverla.
- **Avisar al equipo de cada derivación liberada, como al redirigir:** descartado por el dueño del producto; el equipo la ve sin
  tomar en su cola.
