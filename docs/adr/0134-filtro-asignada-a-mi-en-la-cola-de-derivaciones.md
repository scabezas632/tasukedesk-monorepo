# ADR-0134: Filtro «Asignada a mí» en la cola de derivaciones y orden de las personas en los selectores

- Estado: Aceptada (2026-12-02)
- Implementación: Completa
- Modificada por: [ADR-0161](0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) (§1: el selector
  «Asignada a» de la cola pasa a ser el botón «Asignadas a mí»)
- Fecha: 2026-12-02
- Decidida por: el dueño del producto, el 2026-12-02, al preguntar cómo ve solo sus derivaciones un agente de un equipo
  de nivel 2 o superior
- Modifica a: [ADR-0129](0129-tabla-y-kanban-de-las-derivaciones.md) (§2 y §6: la cola suma el filtro «Asignada a»),
  [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§5: la entrada «Mis derivaciones» del menú también la ve quien
  no es de la mesa de ayuda, y lo lleva a su cola filtrada)
- Relacionada con: [ADR-0130](0130-asignar-una-derivacion-no-la-toma.md) (quién tiene una derivación: asignada o
  tomada), [ADR-0062](0062-vistas-de-mis-derivaciones.md) (las vistas de «Mis derivaciones»),
  [ADR-0071](0071-asignar-una-derivacion.md) (asignar una derivación)

## Contexto

«Mis derivaciones» (ADR-0056 §5, ADR-0062) es una página de la mesa de ayuda: lista las derivaciones de los tickets que
el agente trabaja como mesa de ayuda y solo la ve quien es de un equipo de nivel 1. Su vista «Asignadas a mí» se
resuelve por el responsable del **ticket**, no por quién tiene la derivación.

Un agente de un equipo de nivel 2 o superior (Tecnología, Onboarding…) no tiene cómo ver solo las derivaciones que
tiene. La cola `/escalations` filtra por equipo y estado, nada más (`GET /v1/escalations` es estricto: `teamId`,
`productId`, `state`); la cola cuenta quién tiene cada fila («Tomada por», «Asignada a …» según ADR-0130 §6), pero hay
que buscarla a ojo. El Home de Slack marca las filas propias sin filtrarlas, y la herramienta MCP
`list_my_escalations` trae la cola completa en su vista `teams`.

Además, los selectores de personas del panel no siguen un orden común: algunos ponen primero al agente con sesión
(«Yo») y otros lo dejan en su lugar alfabético o ni siquiera ordenan.

## Decisión

### 1. Filtro «Asignada a» en la cola

- `GET /v1/escalations` y `GET /v1/escalations/state-counts` aceptan un parámetro opcional `assignee`, cuyo único valor
  es `me`. Cualquier otro valor es un 422, como cualquier clave desconocida (los esquemas siguen estrictos).
- Con `assignee=me` la cola lista solo las derivaciones cuyo **tramo actual** tiene como responsable al agente que
  pregunta: asignada y sin tomar (ADR-0130) o tomada. Es el `takenBy` del último tramo; que el agente haya tenido un
  tramo anterior no cuenta.
- El alcance de lectura no cambia: un equipo, o todos los que el agente lee en el producto (ADR-0129 §6), con las
  mismas reglas de quién lee qué. Tampoco cambia el orden. El filtro es parte de la consulta, nunca se aplica después de
  leer una página, y vale igual para las abiertas, las cerradas y los conteos por estado del kanban.
- No hace falta un índice nuevo: la consulta usa los índices de la cola (equipo o producto, estado y orden) y el
  responsable es un filtro residual, acotado a la cola que el agente ya lee.
- En el panel, la cola suma un selector **«Asignada a»** junto a «Equipo» y «Estado». Su valor por defecto es
  **«Cualquiera»**, que no se escribe en la dirección; la opción **«Mí»** escribe `assignee=me` en la dirección, como el
  equipo y el estado, para que la vista se pueda compartir y vuelva como estaba. Vale para la tabla, el kanban y sus
  conteos.

### 2. «Mis derivaciones» en el menú para quien no es de la mesa de ayuda

- Un agente con cola de derivaciones (de un equipo de nivel 2 o superior, o supervisor del producto) que no es de
  ningún equipo de mesa de ayuda ve en el menú la entrada **«Mis derivaciones»**, que abre `/escalations?assignee=me`.
- En esa dirección la entrada marcada es «Mis derivaciones»; en la cola sin ese filtro, «Derivaciones».
- Quien es de la mesa de ayuda sigue viendo «Mis derivaciones» en `/my-escalations`, sin cambios. Si además es de un
  equipo de nivel 2, usa el filtro en la cola.

### 3. Las personas en los selectores

- En todos los controles **«Asignar»** y en todos los **filtros de personas** del panel, el agente con sesión va
  primero y después el resto, por orden alfabético del nombre.
- Lo que no es una persona («Sin asignar», la opción «Yo») queda donde está. Donde una opción «Yo» ya representa al
  agente, no se repite con su nombre.
- Aplica al selector de responsable del detalle del ticket, al diálogo «Asignar» de la derivación, a la acción «Asignar»
  y a la condición de agente de las reglas de automatización, al filtro de responsable de la bandeja y al filtro por
  agente de los tokens de acceso personal. Los selectores de la fila, del kanban, del menú contextual y de la acción
  masiva «Asignar» de la bandeja ya lo cumplían.
- No aplica a los avisos a agentes de una regla ni a los candidatos para sumar a un equipo, que no asignan ni filtran.

## Consecuencias

- Un especialista llega a su trabajo con un clic desde el menú, con el orden, el detalle y el kanban de la cola, sin una
  segunda semántica en «Mis derivaciones».
- La API pública suma un parámetro opcional; nada de lo que ya la consume cambia.
- Un agente de mesa de ayuda que también es de un equipo de nivel 2 no tiene una entrada directa a sus derivaciones
  tomadas: las ve con el filtro de la cola.
- El Home de Slack y la herramienta MCP `list_my_escalations` no cambian: siguen marcando o listando la cola completa.

## Alternativas consideradas

- **Abrir «Mis derivaciones» a los demás equipos:** «Asignadas a mí» significaría dos cosas según quién mire (el
  responsable del ticket o quien tiene la derivación); el orden pone primero lo que espera a la mesa de ayuda, que para
  el especialista no es trabajo suyo; las filas abren el ticket, donde el equipo destino solo lee (ADR-0055 §6), y no el
  detalle donde actúa; y el alcance de la página lo fijaron ADR-0056 §5 y ADR-0062. Se descartó.
- **Un filtro por cualquier persona del equipo:** útil para un supervisor, pero nadie lo pidió; el parámetro admite
  sumar valores más adelante sin romper a nadie.
