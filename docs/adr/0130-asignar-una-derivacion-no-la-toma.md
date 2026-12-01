# ADR-0130: Asignar una derivación no la toma

- Estado: Aceptada (2026-12-01)
- Implementación: Pendiente (en curso en feat/escalations-layout)
- Fecha: 2026-12-01
- Modifica a: [ADR-0071](0071-asignar-una-derivacion.md) (§2: asignar desde `PENDING` ya no la pasa a
  `IN_PROGRESS`, tampoco cuando alguien se la asigna a sí mismo; §3: asignar no cumple el reloj de tomar; §9: también
  se suelta una derivación pendiente asignada), [ADR-0065](0065-desasignar-y-liberar-al-desactivar-un-agente.md) (§2:
  al desactivar un agente también se sueltan las pendientes asignadas a él)
- Relacionada con: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (estados y quién toma),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes por nivel), [ADR-0129](0129-tabla-y-kanban-de-las-derivaciones.md)
  (la columna `PENDING` del kanban muestra a quién está asignada)

## Contexto

Hoy, asignar una derivación `PENDING` la pasa a `IN_PROGRESS` y registra que el tramo se tomó en ese instante
(ADR-0071 §2 y §3, `Escalation.assign` en `apps/api/src/escalations/domain/escalation.ts`). Eso cumple el reloj de
tomar del nivel.

En la práctica, un supervisor o un compañero deja una derivación asignada a quien la va a trabajar, pero esa persona
todavía no puede empezar porque está con otros tickets. La derivación aparece «En curso» sin que nadie la esté
trabajando, y el tiempo para tomar queda cumplido cuando en realidad nadie se hizo cargo. Las métricas de tiempo de
toma y de resolución por nivel dejan de medir lo que deben.

## Decisión

### 1. Asignar no cambia el estado

- Asignar una derivación `PENDING` la deja en `PENDING`, con el asignado como quien la tiene en el tramo actual.
  **Vale también cuando alguien se la asigna a sí mismo** (decisión del 2026-12-01): ya no equivale a tomarla.
- El paso a `IN_PROGRESS` es siempre manual, con «Tomar» (`TakeEscalation`) o arrastrando la tarjeta a «En curso»
  (ADR-0129 §5).
- La tabla de ADR-0071 §2 queda así:

| Estado | Con quién la tiene | Resultado |
|---|---|---|
| `PENDING` | nadie | sigue en `PENDING`, asignada |
| `PENDING` | alguien (asignada) | sigue en `PENDING`, cambia el asignado |
| `IN_PROGRESS` | alguien | sin cambios respecto de ADR-0071 |
| `AWAITING_INFORMATION` | alguien o nadie | sin cambios respecto de ADR-0071 |
| `RESOLVED`, `RETURNED` | — | se rechaza (409 `INVALID_ESCALATION_TRANSITION`) |

- Quién puede asignar y a quién no cambia (ADR-0071 §1 y §2).

### 2. Tomar una derivación asignada

- **Cualquier miembro activo del equipo del tramo actual puede tomarla**, sea o no el asignado (decisión del
  2026-12-01). La asignación funciona como reserva y no bloquea: si el asignado está ocupado y otro miembro del equipo
  se libera antes, la toma.
- Al tomarla, quien la toma pasa a tenerla, la derivación pasa a `IN_PROGRESS` y se cumple el reloj de tomar en ese
  instante.
- El evento `escalations.escalation-taken` gana `previousAgentId` (el asignado que tenía, o `null`), de forma aditiva,
  para que la auditoría y el historial digan a quién se la sacó.

### 3. Relojes

- Asignar nunca toca los relojes. El reloj de tomar se cumple solo al tomarla (ADR-0058 §6). Mientras está pendiente y
  asignada, sigue corriendo y genera sus avisos de riesgo y vencimiento como cualquier pendiente.
- Los avisos de riesgo y vencimiento de una pendiente asignada van también a su asignado, porque la tarea de aviso
  vuelve a leer la derivación al correr.

### 4. Soltar y agentes desactivados

- «Soltar» (`ReleaseEscalation`, ADR-0071 §9) también vale para una derivación `PENDING` asignada: le quita el
  asignado y la deja `PENDING` sin nadie, con el mismo evento `escalations.escalation-released`. Quién puede soltarla no
  cambia.
- Al desactivar un agente (ADR-0065 §2), las derivaciones pendientes asignadas a él también se sueltan.

### 5. Modelo y datos

- El tramo guarda lo mismo que hoy: `takenBy` (quien la tiene) y `takenAt` (cuándo se tomó). Una derivación pendiente
  asignada tiene `takenBy` con el asignado y `takenAt` en `null`. Antes de este ADR esa combinación no existía; ahora
  significa «asignada, sin tomar». En el código, el getter `takerId` pasa a llamarse `holderId`, para que el nombre no
  sugiera que la tomó.
- **No hay migración:** ningún documento existente cambia de forma. Las derivaciones que ya pasaron a `IN_PROGRESS` por
  una asignación anterior quedan como están.
- Se revisa cada lector que suponía que una `PENDING` no tiene `takenBy` (la cola, los avisos, Slack, el MCP, la
  analítica por nivel) y se cubre con tests.

### 6. Superficies

- La cola, el kanban y el detalle muestran a quién está asignada una pendiente, con el texto «Asignada a …» en lugar de
  «Tomada por …».
- «Tomar» sigue disponible en una pendiente asignada, para el asignado y para cualquier otro miembro del equipo, en el
  panel y en Slack (ADR-0071 §6).

## Consecuencias

- El tiempo para tomar vuelve a medir cuándo alguien se hizo cargo de verdad, no cuándo se repartió el trabajo.
- Una derivación puede quedar asignada y sin tomar por mucho tiempo. Los avisos de riesgo y vencimiento del reloj de
  tomar son la red de seguridad.
- Quien se asignaba a sí mismo para tomarla ahora tiene que usar «Tomar». Es un paso más, pero deja una única forma de
  pasarla a «En curso».
- Cambia el comportamiento observable de `POST /v1/escalations/:id/assignee` (la respuesta trae `PENDING` en lugar de
  `IN_PROGRESS`). Se anuncia en las notas de versión.

## Alternativas consideradas

- **Que asignarse a uno mismo siga siendo tomarla.** Es más corto, pero deja dos formas de pasar a «En curso» y
  vuelve a mezclar repartir con trabajar. Se descarta por decisión del 2026-12-01.
- **Que solo el asignado pueda tomarla.** Bloquea la derivación si el asignado está ocupado. Se descarta.
- **Un campo `assignedTo` aparte de `takenBy`.** Separa mejor los conceptos, pero obliga a cambiar el formato guardado
  y los índices (`legs.takenBy`) sin ganar nada que el par `takenBy`/`takenAt` no exprese.
