# ADR-0129: Tabla y kanban de las derivaciones, sin filtros por defecto

- Estado: Aceptada (2026-12-01)
- Implementación: Completa
- Modificada por: [ADR-0134](0134-filtro-asignada-a-mi-en-la-cola-de-derivaciones.md) (§2 y §6: el filtro «Asignada a»
  de la cola, `assignee=me`) y [ADR-0155](0155-tema-y-etiquetas-en-la-tabla-y-el-kanban-de-las-derivaciones.md) (§6 y §7:
  el tema y las etiquetas del ticket en la fila y en la tarjeta). También por
  [ADR-0161](0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) (§2, §3, §4 y §7: las pantallas abren en
  «Abiertas», con una pestaña por estado y orden por columna, y cambian la fila, las columnas plegadas y la tarjeta) y por
  [ADR-0171](0171-las-bandejas-cargan-mas-al-desplazarse.md) (§4: la columna carga más al desplazarse, sin «Ver más»)
- Fecha: 2026-12-01
- Modifica a: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§1: la cola se lee de un equipo o de todos
  los del agente, y en todos los estados por defecto), [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§5) y
  [ADR-0062](0062-vistas-de-mis-derivaciones.md) (el filtro de estado vale para las tres vistas y por defecto no filtra)
- Relacionada con: [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (kanban de la bandeja, que este ADR replica),
  [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md) (mover sin arrastrar),
  [ADR-0071](0071-asignar-una-derivacion.md) y [ADR-0130](0130-asignar-una-derivacion-no-la-toma.md) (tomar, asignar y
  soltar), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes por nivel)

## Contexto

El panel tiene dos pantallas de derivaciones:

- **«Derivaciones»** (`/escalations`, ADR-0055 §1): la cola de un equipo especialista. Se lee **un equipo por
  pedido** (`GET /v1/escalations?teamId=` es obligatorio), por defecto el primero del agente, y solo las derivaciones
  abiertas, salvo que se elija uno de los cinco estados.
- **«Mis derivaciones»** (`/my-escalations`, ADR-0056 §5, ADR-0062): las derivaciones de los tickets de la mesa de
  ayuda, en tres vistas (`all`, `assigned`, `opened`). Solo `opened` tiene filtro de estado (`open` por defecto o
  `closed`); las otras dos muestran solo las abiertas.

Las dos son tablas. La bandeja, en cambio, se ve como tabla o como kanban (ADR-0064). Hay dos problemas:

- Quien trabaja derivaciones no tiene una vista por estado ni puede mover una derivación arrastrándola, como hace con
  los tickets.
- Los filtros arrancan recortando: un solo equipo y solo las abiertas. Un supervisor con varios equipos tiene que
  recorrerlos de a uno, y nadie ve las resueltas o devueltas sin cambiar el filtro.

Las transiciones de una derivación no son como las de un ticket. Los estados son fijos (`PENDING`, `IN_PROGRESS`,
`AWAITING_INFORMATION`, `RESOLVED`, `RETURNED`) y tres de los pasos piden texto: solicitar información pide la
pregunta, resolver pide la resolución y devolver pide el motivo (`packages/contracts/src/escalations.ts`).

## Decisión

### 1. Alternancia tabla/kanban

- Las dos pantallas ganan el selector «Tabla / Kanban» de la bandeja, con las mismas reglas (ADR-0064 §1): la URL lo
  guarda como `layout=kanban` junto a los filtros y omite el valor por defecto; sin el parámetro se usa la última
  elección del agente en ese navegador; si no hay ninguna, se muestra la tabla.
- La elección se guarda aparte de la de la bandeja (`tasuke.escalations.layout`) y la comparten las dos pantallas de
  derivaciones.
- Las dos vistas muestran las mismas derivaciones para los mismos filtros.

### 2. Filtros con «Todos» por defecto

- Cada filtro gana la opción «Todos», que es la opción por defecto y no se escribe en la URL.
- **«Derivaciones»**:
  - Equipo: «Todos» lee las colas de todos los equipos que el agente puede leer en el producto (los suyos, o todos los
    especialistas del producto si es supervisor, `queueTeams`). Elegir un equipo vuelve a la cola de ese equipo.
  - Estado: «Todos» (todos los estados, abiertas y cerradas), «Abiertas» (el comportamiento por defecto de hoy) o uno de
    los cinco estados.
- **«Mis derivaciones»**:
  - Vista: sin cambios, `all` sigue siendo el valor por defecto («Todas»).
  - Estado: vale para las tres vistas, no solo `opened`. «Todos» por defecto, «Abiertas» o «Cerradas».
- En la tabla, con «Todos», las abiertas van primero en el orden de hoy (en la cola, el vencimiento más cercano de un
  reloj de nivel; en «Mis derivaciones», las que esperan a la mesa de ayuda primero y después por urgencia), seguidas de
  las cerradas, de la más reciente a la más antigua.

### 3. Columnas

- Una columna por estado, en el orden del ciclo de vida: `PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`, `RESOLVED`,
  `RETURNED`. Las columnas son fijas: una sin derivaciones igual aparece, porque es un destino posible.
- `RESOLVED` y `RETURNED` empiezan colapsadas, con el encabezado y el conteo, como `SOLVED` y `CLOSED` en la bandeja.
  Si el filtro de estado deja solo columnas cerradas («Cerradas», «Resuelta» o «Devuelta»), empiezan abiertas: el
  agente las pidió (decisión del 2026-12-01). Igual se pueden colapsar a mano.
- El filtro de estado limita las columnas: «Abiertas» deja las tres abiertas, «Cerradas» las dos cerradas y un estado
  deja solo esa columna.
- Dentro de cada columna, el orden es el de la tabla para ese estado.

### 4. Carga por columna

> Modificado por [ADR-0171](0171-las-bandejas-cargan-mas-al-desplazarse.md): «Ver más» ya no existe; la
> página siguiente llega al desplazar la columna.

- Igual que la bandeja (ADR-0064 §3): cada columna pide su propia página de 30 con los filtros más su `state`, con
  «Ver más» por columna, refresco cada 30 s y una columna colapsada que no lee nada hasta que se expande.
- Cada encabezado muestra el total de su columna, con un tope de 1000 («1000+»).

### 5. Arrastrar y soltar

Al arrastrar, solo se resaltan las columnas que son destino desde el estado de esa tarjeta:

| Desde | Hacia | Caso de uso | Pide |
|---|---|---|---|
| `PENDING` | `IN_PROGRESS` | `TakeEscalation` | — |
| `IN_PROGRESS` | `PENDING` | `ReleaseEscalation` | — |
| `IN_PROGRESS` | `AWAITING_INFORMATION` | `RequestEscalationInformation` | la pregunta |
| `AWAITING_INFORMATION` | `IN_PROGRESS` | `ProvideEscalationInformation` | la respuesta |
| `IN_PROGRESS` | `RESOLVED` | `ResolveEscalation` | la resolución |
| `PENDING`, `IN_PROGRESS` | `RETURNED` | `ReturnEscalation` | el motivo |

- Cuando el paso pide texto, al soltar se abre el mismo formulario que en el detalle de la derivación. Si se cancela,
  la tarjeta vuelve a su columna y no se llama a la API.
- Al confirmar, el panel llama a la misma ruta del BFF y al mismo caso de uso que el detalle (regla de oro 9). El
  movimiento no es optimista: la tarjeta queda «en curso» hasta que responde la API.
- El panel no repite reglas de autorización: si la API rechaza (por ejemplo, la mesa de ayuda que arrastra a
  `RESOLVED`, o alguien de otro equipo que intenta tomarla), la tarjeta vuelve y se muestra el mensaje del error. Si la
  acepta, la tarjeta pasa a la columna nueva y se leen de nuevo las dos columnas y los conteos.
- Redirigir y asignar no son movimientos entre columnas (la derivación no cambia de estado): siguen en el detalle y en
  el menú de la tarjeta.
- Mover sin arrastrar, con teclado y en mobile, se hace con «Cambiar estado» del menú de la tarjeta, con los mismos
  destinos, como en la bandeja (ADR-0081). Los atajos de navegación son los de ADR-0064 §7.

### 6. API

- `GET /v1/escalations`: `teamId` pasa a ser opcional. Sin él, lee las colas de todos los equipos que el agente puede
  leer en `productId`, que pasa a ser obligatorio en ese caso (422 si faltan los dos). Con `teamId`, sin cambios. La
  regla de quién lee qué cola la resuelve la política del caso de uso antes de leer, nunca filtrando después.
- `state` en `GET /v1/escalations` acepta además `open` y `closed`. Sin `state`, lista todos los estados. **Esto
  cambia el valor por defecto**: hoy, sin `state`, la API devuelve solo las abiertas. La herramienta del MCP que lista
  derivaciones (`list-my-escalations.tool.ts`, ADR-0077) usa los mismos casos de uso y sigue mostrando solo las
  abiertas, así que pasa a pedir `open` de forma explícita. El cambio se registra en la lista de cambios aceptados de
  `oasdiff`.
- `GET /v1/me/escalations`: `state` acepta, para las tres vistas, `all` (por defecto), `open`, `closed` o uno de los
  cinco estados. Se quita el 422 de `state` con otra vista que no sea `opened`. El default pasa de `open` a todos, con
  la misma nota de compatibilidad.
- Se agrega `GET /v1/escalations/state-counts` y `GET /v1/me/escalations/state-counts`, con los mismos filtros que su
  lista (sin `cursor` ni `limit`) y `states` opcional. Devuelven `{ counts: [{ state, count, capped }] }`, contando con
  `countDocuments` y tope de 1000, como `GET /v1/tickets/status-counts` (ADR-0064 §5).
- Cada combinación nueva de filtro y orden tiene un índice que la cubre, comprobado con tests de plan.
- Se regeneran el OpenAPI y el SDK.

### 7. Tarjeta

- Muestra lo mismo que la fila de la tabla salvo el estado, que lo indica la columna: el ticket (número y asunto), el
  equipo y nivel, quien la tiene, el badge de SLA del nivel y, en «Mis derivaciones», el producto.
- No agrega datos personales: nunca el correo ni el teléfono del cliente (regla de oro 7).

### 8. Reglas de oro

- Regla 3 y 9: arrastrar no es un atajo de autorización; llama a los mismos casos de uso que el detalle.
- Regla 6: no cambia. Resolver una derivación no resuelve el ticket.
- Regla 7: ni la tarjeta ni los conteos llevan datos personales nuevos.

## Consecuencias

- Cambia el valor por defecto de `state` en dos endpoints públicos: un cliente de la API que contaba con recibir solo
  las abiertas sin pedirlas pasa a recibir también las cerradas. Es un cambio de contrato y se anuncia en las notas de
  versión.
- Leer la cola de todos los equipos hace que el orden mezcle equipos. Un supervisor de un producto con muchos equipos
  ve una sola cola larga, paginada.
- Hay dos endpoints de conteo nuevos y un filtro de estado más amplio, con sus índices.
- Las cerradas crecen sin límite, pero solo se leen a pedido en el kanban (columnas colapsadas) y paginadas en la tabla.

## Alternativas consideradas

- **Kanban solo de lectura.** Es más chico, pero no funciona como la bandeja, que es lo que se pidió. Se descarta.
- **Mantener «Abiertas» como valor por defecto y agregar «Todos» como opción.** Se pidió explícitamente que, por
  defecto, no se filtre.
- **Una pestaña por equipo en lugar de «Todos».** No resuelve el problema del supervisor con muchos equipos.
