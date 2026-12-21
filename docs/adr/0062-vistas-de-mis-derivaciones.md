# ADR-0062: Vistas de «Mis derivaciones»

- Estado: Aceptada (2026-10-17)
- Implementación: Completa
- Modificada por: [ADR-0161](0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) (las vistas se eligen
  con dos botones que se excluyen, «Asignadas a mí» y «Derivé yo»; la URL no cambia)
- Fecha: 2026-10-17
- Modifica a: [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§5: la vista por defecto pasa a ser la de todos los
  tickets de los equipos de mesa de ayuda del agente, se agrega la vista «Derivé yo» con derivaciones cerradas, y cambia
  el parámetro `scope`)
- Relacionada con: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§1: quién deriva; §8: modelo de la
  derivación), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (equipo dueño del ticket),
  [ADR-0030](0030-workspace-multi-tenant.md) (todo índice empieza por el tenant),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§6: el vencimiento del SLA por nivel que ordena la lista)

## Contexto
«Mis derivaciones» (ADR-0056 §5) lista las derivaciones **abiertas** de los tickets que el agente trabaja como mesa de
ayuda, con dos alcances: los tickets asignados a él (por defecto) y todos los tickets de sus equipos de mesa de ayuda.
En el uso, la mesa de ayuda empieza por la vista de todo el equipo, y quien derivó quiere seguir sus derivaciones aunque
el ticket se haya reasignado y también ver cómo terminaron.

Lo que existe hoy en el código:
- `GET /v1/me/escalations?scope=assigned|team` (`my-escalations.controller.ts:22`), con un esquema estricto
  (`listMyEscalationsQuerySchema`, `packages/contracts/src/escalations.ts:142`). El único consumidor es el panel.
- `ListMyHelpDeskEscalations` (`escalation-queries.ts:209`) calcula en el caso de uso los equipos de mesa de ayuda del
  agente (nivel 1, `EscalationPolicy.isHelpDesk`) y los pasa a la consulta: el alcance está en la consulta, nunca se
  filtra una página ya leída. Con `assigned`, pide a ticketing los tickets abiertos asignados al agente.
- El orden real ya no es el de ADR-0056 §5: dentro de cada grupo (primero `AWAITING_INFORMATION`, después las demás)
  va primero el vencimiento más cercano del SLA por nivel y después la más vieja (decisión del 2026-10-16,
  `HELP_DESK_QUEUE_SORT`, `mongo-escalation.repository.ts:25`).
- La derivación **ya guarda a quien la abrió**: `openedBy`, obligatorio desde la creación (`escalation.ts:219`,
  `escalation.schema.ts:157`). Su `ownerTeamId` se copia del ticket al derivar y no cambia (transferir un ticket entre
  mesas de ayuda es un caso de uso futuro).
- El cierre guarda `closure: { kind, by, at, text }` (`escalation.ts:358` y `:371`); el texto es dato personal.
- Leer una derivación (`EscalationPolicy.canRead`, `escalation.policy.ts:52`) exige ser de la mesa de ayuda dueña, del
  equipo destino actual o supervisor del producto.

## Decisión

### 1. Tres vistas
- **«Todas» (por defecto):** las derivaciones abiertas de todos los tickets de los equipos de mesa de ayuda del agente
  (el `team` de hoy).
- **«Asignadas a mí»:** sin cambios.
- **«Derivé yo»:** las derivaciones con `openedBy` igual al agente, aunque el ticket se haya reasignado después.
- Las tres siguen limitadas a derivaciones cuyo `ownerTeamId` es un equipo de mesa de ayuda **actual** del agente,
  calculado en el caso de uso como hoy. Quien dejó un equipo de mesa de ayuda deja de ver en «Derivé yo» lo que derivó
  para él, igual que deja de poder leerlo como mesa de ayuda; si no queda en ninguno, recibe una página vacía y el panel
  oculta la entrada.

### 2. Estado en «Derivé yo»
- «Derivé yo» acepta un selector de estado: **abiertas** (por defecto) o **cerradas** (`RESOLVED` y `RETURNED`). Las
  otras dos vistas siguen siendo solo de abiertas: la mesa de ayuda las usa como cola de trabajo, y un selector común
  obligaría a índices y órdenes nuevos para alcances que nadie pidió.
- Abiertas: el orden de hoy (grupo de espera primero, vencimiento del SLA, la más vieja). Cerradas: la cerrada más
  recientemente primero (`closure.at` descendente, desempate por id), porque lo que se busca es cómo terminó lo último.

### 3. API
- `GET /v1/me/escalations?scope=all|assigned|opened&state=open|closed`, `all` por defecto. `opened` en lugar de `mine`,
  porque bajo `/v1/me` todo es «mío».
- `team` se renombra a `all` **sin alias**: el panel es el único consumidor y se cambia en el mismo trabajo. `state` solo
  vale con `scope=opened`; con otro alcance es un 422 (esquema estricto). Un cursor de otra vista o estado es un 422
  `cursor`.
- La fila gana `closedAt` (instante, nulo en una abierta, opcional en el cable). Nunca lleva el texto del cierre: la
  proyección lee `closure.at`, no `closure.text`.

### 4. Índices
- Abiertas por creador: `{ tenantId: 1, openedBy: 1, state: 1, levelSlaDueKey: 1, _id: 1 }`.
- Cerradas por creador: `{ tenantId: 1, openedBy: 1, state: 1, 'closure.at': -1, _id: -1 }`.
- El filtro por `ownerTeamId` queda como filtro residual: las derivaciones de un agente son pocas.

### 5. Panel
- La página abre en «Todas». Un selector «Vista» (Todas, Asignadas a mí, Derivé yo) y, solo en «Derivé yo», un selector
  «Estado» (Abiertas, Cerradas). La URL guarda los dos (`?scope=assigned`, `?scope=opened&state=closed`) y omite los
  valores por defecto; un `?scope=team` viejo cae en el defecto, que es lo mismo.
- En cerradas, la columna de antigüedad pasa a «Cerrada». Los textos van por claves i18n nuevas en
  `escalations.mine.*` (es y en), incluida la descripción de la página.

### 6. Reglas de oro
- Regla 2: las derivaciones son internas; el endpoint es solo para agentes y las filas no llevan textos.
- Regla 9: el guard solo autentica; la vista, el estado y los equipos de mesa de ayuda se resuelven en el caso de uso con
  roles y membresías de Tasuke Desk.

## Consecuencias
- No hace falta migrar: toda derivación, también las de datos locales y las sembradas por la API, tiene `openedBy`.
- El cambio de `scope` rompe el contrato a propósito; se regeneran `openapi.json` y el SDK, y el panel cambia a la vez.
- Dos índices nuevos en `escalations` y una variante de cursor para las cerradas.
- Quien deriva sigue sus derivaciones hasta el cierre sin depender de la asignación del ticket.

## Alternativas consideradas
- **Mantener `team` como alias de `all`:** no hay otro consumidor; el alias solo dejaría dos nombres para lo mismo.
- **Selector de estado en las tres vistas:** más índices y órdenes sin un caso de uso; se agrega si hace falta.
- **Mostrar en «Derivé yo» todo lo derivado, aunque el agente ya no sea de la mesa de ayuda:** contradice
  `canRead`; leer derivaciones de un equipo ajeno exige ser supervisor del producto.
- **Ordenar las cerradas por apertura:** esconde lo que acaba de cerrarse, que es lo que el agente busca.
