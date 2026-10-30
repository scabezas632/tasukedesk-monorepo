# ADR-0071: Asignar, reasignar y soltar una derivación

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-20: quién puede tener una derivación, «Tomar» en
  Slack, asignar y reasignar desde el panel; soltar una derivación)
- Fecha: 2026-10-20
- Complementa: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§1: quién actúa sobre una derivación; §7: Slack
  en el piloto), [ADR-0065](0065-desasignar-y-liberar-al-desactivar-un-agente.md) (§2: liberar una derivación; este ADR
  deja que también la suelte una persona)
- Relacionada con: [ADR-0019](0019-sla-por-nivel.md) y [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §6 (relojes
  de las metas por nivel), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría desde el outbox),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo),
  [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§2: avisos de la campana), [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md)
  (asignar un ticket), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del ticket),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido en los hilos de Slack)

## Contexto
En el piloto, una observación: «las derivaciones no se pueden asignar». Hoy la única forma de que alguien tenga una
derivación es **tomarla** (`TakeEscalation`, `POST /v1/escalations/:id/take`):

- `Escalation.take` (`apps/api/src/escalations/domain/escalation.ts`) deja como quien la tomó (`takenBy`, `takenAt` del
  tramo actual) **al agente que actúa**, y solo desde `PENDING`, que pasa a `IN_PROGRESS`. Emite
  `escalations.escalation-taken` con `ticketIds`, `teamId`, `level` y `agentId`.
- Puede tomarla cualquier miembro activo del equipo del tramo actual (ADR-0055 §1; `EscalationPolicy.isTargetMember`,
  `escalation.policy.ts`). Los miembros de un equipo son los activos: un agente sale de sus equipos al desactivarse o al
  perder su rol en el producto (`escalation-team.directory.ts`).
- Quien la tomó es quien la resuelve, junto con los `SUPERVISOR` o más del equipo (ADR-0055 §1), y quien recibe los avisos
  de riesgo y vencimiento de las metas por nivel (ADR-0058 §6).
- Nadie puede pasarle a otro una derivación tomada. Solo el sistema la suelta, al desactivar a quien la tenía
  (`Escalation.release`, ADR-0065 §2). Una derivación liberada mientras esperaba información queda en
  `AWAITING_INFORMATION` sin quien la tome, y no se puede tomar hasta que la mesa de ayuda responda (`take` solo acepta
  `PENDING`).
- En Slack, el botón **«Tomar derivación»** del hilo traduce el clic a `TakeEscalation` (ADR-0055 §7). El paso `TAKEN` se
  publica en el hilo del ticket como un hecho, sin nombre ni texto (`mrkdwn-thread-composer.ts`, ADR-0070 §2).
- Un ticket, en cambio, sí se asigna a otro (`AssignTicket`, `PUT /v1/tickets/:id/assignee`, ADR-0063): tomar, reasignar y
  quitar el asignado son la misma acción.

## Decisión
Una derivación se puede **asignar** a un miembro del equipo destino, **reasignar** cuando ya la tiene alguien y
**soltar**, para que vuelva sin nadie a la cola del equipo (punto 9). Los
nombres marcados *(propuesto)* todavía no existen en el código. En este ADR, «asignar una derivación» significa elegir quién
la tiene en el tramo actual (el `takenBy` de hoy): no es el asignado del ticket ni la vista «Asignadas a mí» de
[ADR-0062](0062-vistas-de-mis-derivaciones.md), que habla de los tickets asignados a un agente de la mesa de ayuda.

### 1. Quién puede tener una derivación
- **Decisión:** solo un **miembro activo del equipo del tramo actual**, con un rol en el producto. Vale para tomar, asignar
  y reasignar. Un agente de otro equipo, de la mesa de ayuda o inactivo se rechaza con un error de dominio, 422
  `ASSIGNEE_NOT_IN_TEAM` *(propuesto)*, como `ASSIGNEE_NOT_IN_PRODUCT` de los tickets
  ([04](../04-casos-de-uso.md)). La membresía se lee de Tasuke Desk en el momento del caso de uso, nunca de un token ni de
  Slack (regla de oro 9).
- Al redirigirse, el tramo nuevo empieza sin nadie (ADR-0055 §3): quien la tenía en el equipo anterior no la conserva.
- **Razón:** quien tiene la derivación es quien la trabaja y la resuelve; fuera del equipo destino no puede hacerlo
  (ADR-0055 §1 y §6).

### 2. Asignar y reasignar: `AssignEscalation` *(propuesto)*
- **Quién** (decisión del 2026-10-20), en la política `EscalationPolicy.canAssign` *(propuesto)*:
  - cualquier miembro activo del equipo del tramo actual, la misma regla que tomar (ADR-0055 §1). No hace falta ser quien la
    tiene ni ser `SUPERVISOR`;
  - un **`SUPERVISOR` del producto**, aunque no sea miembro del equipo destino. Es la misma regla con que la política ya deja
    resolver y leer la cola a un supervisor (`supervises`, `escalation.policy.ts`): un agente con rol `SUPERVISOR` **o
    superior** en el producto de la derivación ([ADR-0017](0017-roles-y-permisos.md); `hasAtLeast`, `actor-ref.ts`). Así que
    un `PRODUCT_ADMIN` del producto también puede. Las marcas `TENANT_ADMIN` y `PLATFORM_ADMIN` no suman un rol de producto
    (ADR-0017, ADR-0030): sin un rol `SUPERVISOR` o superior en el producto, no asignan;
  - **la mesa de ayuda dueña del ticket no asigna ni suelta**: un miembro suyo sin rol de supervisor recibe 403. Quien es
    a la vez de la mesa de ayuda y `SUPERVISOR` del producto puede, por su rol.
- Asigne quien asigne, el asignado es siempre un miembro activo del equipo del tramo actual (punto 1): un supervisor que no
  es miembro no puede asignársela a sí mismo.
- **A quién:** cualquier miembro activo del equipo del tramo actual (punto 1), quien actúa incluido si es miembro.
- **Desde qué estados:**

| Estado | Con quién la tiene | Resultado |
|---|---|---|
| `PENDING` | nadie | `IN_PROGRESS`, con el asignado como quien la tomó |
| `IN_PROGRESS` | alguien | sigue en `IN_PROGRESS`, cambia quien la tiene |
| `AWAITING_INFORMATION` | alguien | sigue en `AWAITING_INFORMATION`, cambia quien la tiene |
| `AWAITING_INFORMATION` | nadie (liberada, ADR-0065 §2) | sigue en `AWAITING_INFORMATION`, con el asignado; al responder la mesa de ayuda pasa a `IN_PROGRESS` |
| `RESOLVED`, `RETURNED` | — | se rechaza (409 `INVALID_ESCALATION_TRANSITION`) |

- Siempre en el **mismo tramo**: no crea un tramo nuevo, no cuenta como redirección y no mueve el ticket (sigue en el estado
  con el rol `INTERNAL_REVIEW`, ADR-0055 §5).
- **Sin cambios:** asignar a quien ya la tiene no escribe nada ni emite eventos, como `AssignTicket`.
- **Asignarse a uno mismo** desde `PENDING` es tomarla: misma transición y mismo evento, `escalations.escalation-taken`,
  para que un mismo hecho no tenga dos nombres. Quedarse con una derivación que tiene otro es una reasignación (punto 4).
- `takenAt` sigue siendo el momento en que el tramo se tomó por primera vez (cuando se cumplió el reloj de tomar); una
  reasignación no lo cambia.
- **Razón:** es la lectura más directa de la decisión del 2026-10-20: cualquiera del equipo puede tomar una derivación, así
  que cualquiera del equipo puede repartirla y redistribuirla. Cubre además el hueco de ADR-0065: una derivación liberada
  mientras esperaba información ya tiene quien la trabaje antes de la respuesta.

### 3. Relojes de las metas por nivel
- **Asignar desde `PENDING`** cumple el reloj de tomar del tramo en ese instante, como `TakeEscalation`, en la misma
  transacción (ADR-0058 §6, [03](../03-modelo-de-dominio.md)).
- **Reasignar** no toca los relojes: el de tomar ya se cumplió y queda cumplido; el de resolver sigue corriendo, o sigue en
  pausa en `AWAITING_INFORMATION`. Asignar una derivación liberada en `AWAITING_INFORMATION` tampoco los toca: su reloj de
  tomar ya se cumplió (ADR-0065 §2).
- Los avisos de riesgo y vencimiento que se den **después** van a quien la tiene en ese momento, porque la tarea de aviso
  vuelve a leer la derivación al correr (ADR-0058 §6). Nadie recibe un aviso repetido por la reasignación.
- **Razón:** el tiempo para tomar mide cuánto tardó el equipo en hacerse cargo, no quién lo hizo; cambiar de persona no
  reinicia el trabajo del equipo.

### 4. Evento, auditoría e historial
- **Evento:** `escalations.escalation-assigned` *(propuesto)*, para toda asignación que no es tomarla (punto 2), con ids
  solamente (ADR-0055 §8, regla de oro 7): `escalationId`, `productId`, `ticketIds`, `teamId` y `level` del tramo actual,
  `agentId` (el nuevo) y `previousAgentId` (el anterior, `null` desde `PENDING` o en una liberada). Quien asignó va en el
  actor del sobre del evento, como en todo evento del outbox.
- **Auditoría:** la proyección de auditoría la registra como todo evento del outbox (ADR-0021): quién asignó, a quién y a
  quién se la sacó.
- **Historial del ticket** (ADR-0067): una entrada nueva, `ESCALATION_ASSIGNED` *(propuesto)*, junto a `ESCALATION_TAKEN` y
  `ESCALATION_RELEASED` (`ticket-activity.ts`), con quien asignó, el nuevo y el anterior.
- El contrato de eventos crece de forma aditiva: no hay migración de datos (staging tiene datos, pero ningún documento
  existente cambia de forma).

### 5. Avisos
- **Campana:** el asignado recibe un aviso personal, `ESCALATION_ASSIGNED` *(propuesto)*, con tipo, ticket (id y número) y
  producto, sin texto ni datos del cliente, como todo aviso (ADR-0056 §2, regla de oro 7). Quien actúa no recibe aviso de su
  propio acto: asignarse a uno mismo no avisa; si asigna un supervisor, el asignado sí recibe el aviso.
- **Campana, a quien la tenía** (decisión del 2026-10-20): en una reasignación, quien la tenía recibe un aviso personal,
  `ESCALATION_UNASSIGNED` *(propuesto)*, «Ya no tienes esta derivación», **solo si la reasignó otra persona**, un
  miembro del equipo o un supervisor del producto. Si quien la tenía la reasigna, no recibe nada. Lleva lo mismo que todo aviso: tipo, ticket (id y número) y producto, sin texto, sin
  nombres ni datos del cliente; quién la tiene ahora lo muestra el panel al abrir la derivación. Sale de `previousAgentId`
  del evento (punto 4); una asignación desde `PENDING` o de una liberada no tiene a quién avisar.
- **Slack:** un paso nuevo del hilo del ticket, `ASSIGNED` *(propuesto)*, en el canal del producto, como los demás pasos de
  la derivación (ADR-0070, contexto): «La derivación se asignó a un miembro del equipo especialista», sin nombres, igual que
  `TAKEN`. No tiene texto escrito por personas, así que la configuración de ADR-0070 no lo cambia, y un canal `external` no
  recibe nada (regla de oro 2). Lleva los botones de la mesa de ayuda de un paso abierto (ADR-0056 §4), como `TAKEN`.
- **Razón:** el asignado no eligió la derivación, así que necesita enterarse; el hilo de Slack sigue diciendo hechos sin
  sumar datos.

### 6. Slack: solo «Tomar»
- **Decisión:** Slack no asigna ni reasigna. El botón **«Tomar derivación»** sigue igual: el que hace clic se la toma, solo
  desde `PENDING`. Sobre una derivación que ya tiene alguien, el clic se rechaza como hoy
  (`ESCALATION_ACTION_NOT_ALLOWED`); explicar por qué es el cambio aparte de ADR-0070 §9.
- **Razón:** la decisión del 2026-10-20 deja en Slack la autoasignación; elegir a otra persona necesita la lista de miembros
  del equipo, que el panel ya tiene. El panel tiene todos los casos de uso (ADR-0037).

### 7. Agentes desactivados
- Un agente inactivo no es miembro de ningún equipo (punto 1), así que no se le puede asignar. Entre la desactivación y
  la salida de sus equipos (segundos, ADR-0065 §3), el caso de uso también lo rechaza porque lee el rol del agente en el
  producto (`EscalationAgentAccess.roleIn`), que ya no tiene.
- Una derivación asignada a alguien que se desactiva después se libera como cualquier otra (ADR-0065 §2): la tarea busca
  por quien tiene el tramo actual (`legs.takenBy`), el mismo campo que llena la asignación.

### 8. Superficies *(propuesto)*
- **API:** `PUT /v1/escalations/:id/assignee` con `{ agentId }`, que responde la derivación. Errores: 404 para quien no ve la
  derivación (como el detalle), 403 `ESCALATION_ACTION_NOT_ALLOWED` para quien la ve pero no es del equipo destino ni `SUPERVISOR`
  del producto (la mesa de ayuda dueña), 422
  `ASSIGNEE_NOT_IN_TEAM`, y 409 `INVALID_ESCALATION_TRANSITION` en una cerrada. `POST /v1/escalations/:id/take` no cambia.
- **SDK:** el método sale del OpenAPI regenerado (`pnpm turbo run generate`).
- **Panel:** en la derivación (`apps/admin/app/pages/escalations/[id].vue`), junto a «Tomar», una acción **«Asignar»** con
  la lista de miembros activos del equipo del tramo actual, visible para quienes pueden asignar (los miembros del equipo destino y un supervisor del producto, §2) mientras está abierta. Textos por i18n.

### 9. Soltar una derivación: `ReleaseEscalation` *(propuesto)*
- **Decisión** (del 2026-10-20): una persona puede **soltar** una derivación. Vuelve a la cola del **mismo equipo**, sin
  nadie, en el **mismo tramo**: es la liberación de ADR-0065 §2, hecha por un agente. No es devolverla: no vuelve a la mesa
  de ayuda, no se cierra, no cuenta como redirección y no mueve el ticket (sigue en el estado con el rol `INTERNAL_REVIEW`).
  Después cualquier miembro del equipo la toma (`TakeEscalation`) o se la asigna (punto 2).
- **Desde qué estados**, los mismos de la liberación (`Escalation.isReleasable`):
  - `IN_PROGRESS` con alguien → `PENDING`, sin nadie;
  - `AWAITING_INFORMATION` con alguien → sigue en `AWAITING_INFORMATION`, sin nadie: la pregunta abierta sigue esperando a
    la mesa de ayuda y, al responderse, pasa a `PENDING` (ADR-0065 §2). Mientras tanto se puede asignar (punto 2);
  - `PENDING`, una sin nadie o una cerrada: se rechaza (409 `INVALID_ESCALATION_TRANSITION`).
- **Quién:** los mismos que asignan (punto 2): cualquier miembro activo del equipo del tramo actual, no solo quien la
  tiene, y un `SUPERVISOR` o superior del producto aunque no sea miembro; nunca la mesa de ayuda dueña por serlo. Como
  ellos pueden reasignarla, limitar el soltar a quien la tiene no protegería nada. Lo decide la política,
  `EscalationPolicy.canRelease` *(propuesto)*, igual que `canAssign`.
- **Relojes** *(propuesto)*: el reloj de tomar **no se reinicia** y queda cumplido, como en la liberación de ADR-0065 §2 y
  en la reasignación (punto 3): mide cuánto tardó el equipo en hacerse cargo la primera vez. El de resolver sigue corriendo,
  o sigue en pausa en `AWAITING_INFORMATION`. Mientras nadie la tenga, los avisos de riesgo y de vencimiento van a los
  `SUPERVISOR` o más del equipo, como en toda derivación sin nadie (ADR-0058 §6). En la cola sigue ordenada por el
  vencimiento de resolver.
- **Evento:** el mismo de la liberación, `escalations.escalation-released`, con un campo nuevo, `releasedBy`
  *(propuesto)*: el id del agente que la soltó, o `null` cuando la libera el sistema (ADR-0065). `agentId` sigue siendo quien
  la tenía. Es aditivo: los consumidores de hoy no cambian. Ids solamente (regla de oro 7).
- **Auditoría e historial:** la auditoría la registra como todo evento del outbox (ADR-0021). La entrada `ESCALATION_RELEASED`
  del historial del ticket (`ticket-activity.ts`) gana `releasedBy`: «X soltó la derivación que tenía Y» en lugar de «el
  sistema la liberó».
- **Campana:** un aviso nuevo, `ESCALATION_RELEASED` *(propuesto)*, a los miembros activos del equipo del tramo actual, la
  misma audiencia que `ESCALATION_OPENED` (una derivación nueva para mi equipo), salvo quien la soltó. Si la soltó un supervisor que no es miembro del equipo,
  avisa a todos los miembros, quien la tenía incluido. Con tipo, ticket (id y
  número) y producto, sin texto (ADR-0056 §2, regla de oro 7). La liberación del sistema sigue sin avisar al equipo
  (ADR-0065 §2).
- **Slack:** el paso `RELEASED` toma, cuando lo soltó una persona, un texto de advertencia: «:warning: Se soltó la
  derivación y espera que alguien del equipo la tome», solo el hecho, sin nombres. Va en **dos hilos**:
  - el del ticket en el canal del producto, como todo paso de la derivación (ADR-0070, contexto), con los botones de la mesa
    de ayuda de un paso abierto (ADR-0056 §4);
  - el del canal del equipo destino actual, que es quien tiene que tomarla y cuyo padre ya lleva **«Tomar derivación»**.
    Es un paso sin texto escrito por personas, así que se publica se encienda o no la configuración de ADR-0070, que solo
    gobierna el texto. Un canal `external` no recibe nada (regla de oro 2).

  La liberación del sistema sigue con su línea de hoy, solo en el hilo del producto.
- **API:** `POST /v1/escalations/:id/release` *(propuesto)*, sin cuerpo, como `/take`; responde la derivación. Mismos 404,
  403 `ESCALATION_ACTION_NOT_ALLOWED` y 409 que asignar (punto 8). Slack no suelta (punto 6).
- **Panel** *(propuesto)*: en la derivación, una acción **«Soltar»**, con confirmación, visible para los miembros del equipo
  destino y los `SUPERVISOR` o más del producto mientras alguien la tiene. Textos por i18n.
- **Dominio:** `Escalation.release` acepta, además del sistema, a un agente; quién puede es del caso de uso, como hoy.
- **Razón:** quien no puede seguir con una derivación la devuelve a su equipo sin elegir a otro y sin sacarla del equipo; el
  equipo se entera en la campana y en su canal, porque una derivación soltada vuelve a necesitar que alguien la tome.

## Fuera de alcance
- Asignar o reasignar desde Slack (punto 6).
- Una vista del especialista con «las derivaciones que tengo» (hoy está la cola del equipo).
- Asignar automáticamente al abrir o redirigir (reparto por turnos o por carga).
- Explicar en Slack por qué se rechaza un clic (ADR-0070 §9).

## Consecuencias
- El equipo destino reparte su cola desde el panel sin pedirle a cada uno que tome lo suyo, y redistribuye una derivación
  cuando quien la tiene no puede seguir.
- Quien la tiene puede perderla sin pedirlo: cualquier miembro del equipo puede reasignarla. Lo compensan el aviso a quien la pierde, el aviso al nuevo,
  la auditoría y el historial con el anterior.
- `Escalation` gana `assign` *(propuesto)*; `EscalationPolicy`, `canAssign`; aparecen el evento
  `escalations.escalation-assigned`, los avisos `ESCALATION_ASSIGNED` y `ESCALATION_UNASSIGNED`, la entrada de historial `ESCALATION_ASSIGNED` y el paso
  de Slack `ASSIGNED`. Para soltar (punto 9): `ReleaseEscalation`, `canRelease`, `releasedBy` en
  `escalations.escalation-released` y en su entrada de historial, el aviso `ESCALATION_RELEASED` y el texto de advertencia
  del paso `RELEASED`, que también llega al hilo del equipo destino.
- Al aceptarse se actualizan [03](../03-modelo-de-dominio.md) (reglas de la derivación y glosario: «Asignar derivación» →
  `AssignEscalation`, «Soltar derivación» → `ReleaseEscalation`), [04](../04-casos-de-uso.md) (tabla de casos de uso) y [06](../06-integraciones.md) (pasos del hilo).

## Alternativas consideradas
- **Que la mesa de ayuda asigne o suelte:** descartado por la decisión del 2026-10-20; la mesa de ayuda deriva al
  equipo, y repartir dentro del equipo es del equipo y de sus supervisores.
- **Solo `SUPERVISOR` asigna:** más control, pero el equipo depende de una persona para repartir; tomar ya es de cualquier
  miembro.
- **Solo quien la tiene la pasa a otro:** si quien la tiene no está, nadie puede moverla (el caso que ADR-0065 resuelve solo
  al desactivar).
- **Reasignar crea un tramo nuevo:** reiniciaría las metas del nivel por un cambio de persona, no de equipo.
- **Reutilizar `escalations.escalation-taken` para toda asignación:** el historial no distinguiría quién se la tomó de a
  quién se la asignaron ni a quién se la sacaron.
- **Botón «Asignar» en Slack:** descartado por la decisión del 2026-10-20 (punto 6).
- **Soltar solo quien la tiene:** cualquier miembro puede reasignársela y después soltarla; la restricción no protege nada.
- **Reiniciar el reloj de tomar al soltar:** el equipo ya se hizo cargo una vez; reiniciarlo dejaría que soltar y volver a
  tomar borre un tiempo de toma lento.
- **Un evento nuevo para soltar:** sería el mismo hecho que la liberación de ADR-0065 con otro actor; `releasedBy` lo
  distingue sin duplicar consumidores.
- **Soltar como devolver:** devolver cierra la derivación y la manda a la mesa de ayuda (ADR-0055 §2); soltar la deja en el
  equipo.

## Preguntas abiertas
No quedan preguntas abiertas: el dueño del producto decidió todas el 2026-10-20 (reasignar, soltar, el aviso a quien la
tenía y quién asigna desde fuera del equipo).
