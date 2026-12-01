# ADR-0128: Paginación y conteos en el MCP

- Estado: Aceptada (2026-12-01)
- Implementación: Parcial (construidos los filtros por fecha en la lista, la búsqueda, el tablero, `GET /v1/tickets`, el SDK y el panel, con los índices de `solvedAt`; `search_tickets` con `limit`, `cursor`, `nextCursor` y el aviso fijo con texto; y `count_tickets` con `CountTickets`, la agrupación por dimensión y por período en la zona horaria del agente y sus etiquetas, en las dos puertas; falta la medición en staging y la prueba de un informe en Slackbot del paso 1 del Rollout)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-01. Pidió el 2026-12-01 que los asistentes de IA sirvan para encontrar
  tickets puntuales y para analítica, con hasta 100 filas por llamada y 10 por defecto. El mismo día decidió sumar los
  filtros por fecha (creación y resolución), también en la lista del panel, y agrupar por semana o por mes (pregunta
  abierta 1) y darle a Slackbot el mismo máximo que a Claude, para que entregue un informe de los tickets abiertos
  (pregunta abierta 2), con 50 filas como máximo en la búsqueda con texto (pregunta abierta 3). Durante la
  implementación (2026-12-01) bajó el máximo a 50 filas también sin texto, tras medir una página de 100 (punto 1).
- Fecha: 2026-12-01
- Modifica a: [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§2: como máximo 10 filas por
  herramienta), [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (las respuestas acotadas a 10 filas) y
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (§6: el MCP nunca dice si hay más coincidencias)
- Relacionada con: [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (§5: los conteos del tablero con el alcance de la lista),
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (§5: el tope de la búsqueda de texto),
  [ADR-0118](0118-campos-personalizados-del-ticket.md) (los campos personalizados; los informes por campo quedan para
  un ADR de informes propio), [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§15: `solvedAt`,
  cuándo el ticket entró por última vez en una categoría `SOLVED`)

## Contexto

`search_tickets` devuelve como máximo 10 filas y nunca dice si hay más coincidencias; solo da el enlace «ver todo en
el panel». El tope de 10 nació en ADR-0077 como una respuesta acotada para Slackbot, sin un límite de Slack que lo
exigiera (el único documentado es responder en 60 segundos). ADR-0103 lo
heredó para Claude porque queda «muy por debajo de los 25 000 tokens de Claude Code», no porque Claude lo necesite.

Esto tiene dos consecuencias:

- **Tickets puntuales:** si la búsqueda coincide con más de 10 tickets, la IA ve los 10 primeros (en el orden
  `triage`) y no tiene cómo pedir el resto.
- **Analítica:** a preguntas como «¿cuántos tickets de facturación hay abiertos?» o «¿cómo se reparten por
  prioridad?», la IA responde contando una muestra de 10 filas sin saber que es una muestra. La conclusión puede ser
  falsa y la respuesta no lo avisa.

El silencio sobre si hay más coincidencias es deliberado en un caso concreto (ADR-0104 §6): en la búsqueda **con
texto**, el motor de índices de texto lee como máximo 1.000 mensajes candidatos contados en toda la organización,
*antes* de aplicar el alcance del agente, y al llegar a ese tope `SearchTickets` responde `truncated`. Esa señal
revelaría volumen fuera del alcance del agente. Las demás señales no tienen ese problema:

- `ListTickets` (la búsqueda sin texto) ya pagina con un cursor por clave (`nextCursor`), con hasta 100 filas por
  página (`MAX_PAGE_SIZE`), y su consulta aplica el alcance del agente antes de cortar la página.
- `SearchTickets` también da `nextCursor`, sobre los tickets ya filtrados, con hasta 50 por página
  (`MAX_SEARCH_PAGE_SIZE`) y 200 coincidencias en total (`SEARCH_RESULT_CAP`).
- `CountTicketsByStatus` (ADR-0064 §5) cuenta con el mismo alcance y los mismos filtros que la lista, con un tope de
  1.000 por conteo (`STATUS_COUNT_CAP`) y la marca `capped`. Un agente nunca cuenta un ticket que no podría listar.

## Decisión

### 1. `search_tickets`: tamaño de página y cursor

- **Argumento `limit`**: opcional, 10 por defecto. El máximo es el mismo para Claude y Slackbot, con y sin texto: 50
  (`MAX_SEARCH_PAGE_SIZE` con texto). Se decidió primero 100 sin texto; al implementarlo, una página de 100 filas con datos
  realistas midió de 15.000 a 25.000 tokens, que el servidor MCP envía dos veces (como texto y como contenido
  estructurado), así que pasaba el límite de 25.000 de Claude Code y el dueño del producto bajó el máximo a 50
  (2026-12-01). El tope de 10 de ADR-0077 no respondía a un límite de Slackbot: la única
  restricción documentada es responder en 60 segundos, y la salida de una herramienta la lee el modelo de Slackbot, que
  redacta su propio mensaje; no se publica tal cual en el canal. El dueño del producto quiere que Slackbot pueda
  entregar un informe de los tickets abiertos, que pueden ser más de 25. Un `limit` por encima del máximo es un error de
  argumentos, no un recorte silencioso, para que la IA sepa que pidió de más.
- **Argumento `cursor`**: opcional, el valor opaco que devolvió la página anterior. Es el cursor de `ListTickets` o el
  de `SearchTickets` sin cambios. No lleva datos legibles ni ata nada al agente: cada llamada vuelve a aplicar el
  alcance del agente que llama, así que un cursor ajeno solo posiciona dentro de lo que ese agente ya puede ver. Un
  cursor inválido, o de otro orden, es un error de argumentos.
- **Respuesta**: además de `tickets` y `url`, devuelve `nextCursor` (`string | null`). Si es `null`, no hay más
  páginas. El esquema de salida pasa de `.max(MCP_TOOL_ROWS)` a `.max(MCP_SEARCH_MAX_ROWS)`, con
  `MCP_SEARCH_MAX_ROWS = 50` en `@tasuke/contracts`. `MCP_TOOL_ROWS` sigue en 10 y es el valor por defecto.
- **El orden no cambia**: `triage` sin texto y relevancia con texto, así que la primera página sigue coincidiendo con
  lo que abre el enlace del panel.

### 2. Qué dice y qué no dice el cursor (enmienda de ADR-0104 §6)

- **Sin texto**, `nextCursor` sale de `ListTickets` después de aplicar el alcance: si hay otra página, son tickets que
  el agente puede ver. No revela volumen ajeno.
- **Con texto**, `nextCursor` sale de `SearchTickets` sobre los tickets ya filtrados, así que tampoco revela volumen
  ajeno. La señal `truncated` **sigue sin llegar al MCP**, como decidió ADR-0104 §6.
- Como `truncated` no llega, un `nextCursor: null` con texto **no garantiza** que estén todas las coincidencias: el
  motor pudo cortar en sus 1.000 candidatos o en las 200 coincidencias. Por eso toda respuesta con texto lleva un aviso
  fijo, el mismo siempre, que no depende de los datos: *la búsqueda por texto es aproximada; para totales exactos, usar
  filtros o `count_tickets`*. Al ser fijo, no revela nada.
- La descripción de la herramienta deja de decir *«It never says whether more tickets match than the rows it
  returns»* y explica el cursor y el aviso.

### 3. Herramienta nueva: `count_tickets`

Responde preguntas de analítica con conteos exactos, en lugar de que la IA cuente filas.

- **Caso de uso**: un caso de uso nuevo del lado de ticketing, `CountTickets`, que sigue la forma de
  `CountTicketsByStatus`: resuelve el alcance y los filtros con `TicketListFilters`, igual que la lista, y cuenta en
  la consulta. Nunca cuenta un ticket que el agente no podría listar. No escribe nada.
- **Argumentos**: los mismos filtros cerrados que `search_tickets` (producto por su prefijo, categorías de estado,
  `assignedToMe`, prioridades, `breached`, `slaAtRisk`, `company`, `contactEmail`, los rangos de fecha del punto 4 y,
  solo con los datos del ticket permitidos y dentro de un producto, etiquetas y campos personalizados), **sin texto ni
  número**. Además, `groupBy` opcional, con uno de estos valores: `statusCategory`, `status`, `priority`, `topic`,
  `product`, `assignee`, `createdWeek`, `createdMonth`, `solvedWeek` o `solvedMonth` (los cuatro últimos, del punto 4).
- **Respuesta**: el total y, si se pidió `groupBy`, un conteo por grupo, cada uno con su etiqueta legible (el prefijo
  del producto, el nombre del tema, del estado o del agente asignado, como ya aparecen en las filas), más el enlace
  «ver todo en el panel» con los mismos filtros. Cada conteo tiene el tope de 1.000 y la marca `capped`, como el
  tablero. Como el conteo se hace dentro del alcance, `capped` no revela volumen ajeno. El lector recorre solo los campos
  que agrupa, con el mismo filtro de alcance que la lista, y agrupa en la aplicación: la colección con el alcance de la
  organización no ofrece agregaciones. El costo crece con los tickets que coinciden; si llega a pesar, se suma una
  agregación a esa colección sin cambiar el puerto.
- **Sin texto, a propósito**: el motor de texto no da conteos exactos y su tope se cuenta antes del alcance
  (ADR-0104 §6). Contar por texto daría totales falsos o filtraría volumen.
- **Alcance OAuth**: `mcp:tickets`, el base. Un conteo dice menos que las filas que `search_tickets` ya devuelve con ese
  mismo alcance, así que no hace falta un consentimiento nuevo.
- **Clientes**: las dos puertas, Claude y Slackbot, con el límite de ritmo de cada una. En `tools/list` aparece siempre
  que aparece `search_tickets`.

### 4. Filtros por fecha y agrupación por período

Muchas preguntas de analítica son «este mes» o «la semana pasada», y hoy `TicketListFilterQuery` no filtra por fecha.

- **Cuatro filtros nuevos en la lista**, compartidos por `ListTickets`, `SearchTickets`, `CountTicketsByStatus` y
  `CountTickets`, porque todos resuelven los filtros con `TicketListFilters`:
  - `createdFrom` y `createdTo`: la fecha de creación del ticket (`createdAt`). En un ticket importado es la fecha que
    tenía en la otra mesa de ayuda, así que el historial importado entra en los rangos.
  - `solvedFrom` y `solvedTo`: cuándo el ticket entró por última vez en una categoría `SOLVED` (`solvedAt`,
    ADR-0107 §15). Un ticket reabierto pierde su `solvedAt`, así que el rango cuenta los tickets resueltos hoy cuya
    última resolución cayó en el rango, no cada resolución que hubo. Contar cada resolución necesitaría el historial de
    estados y queda fuera de alcance.
  - Cada rango es semiabierto (`from` incluido, `to` excluido), con instantes ISO 8601. Se puede dar un solo extremo.
    Un `from` posterior o igual a `to` es un error de argumentos.
- **El panel también los usa**: la lista de tickets suma los dos rangos de fecha a sus filtros, en la URL como los
  demás, así el enlace «ver todo en el panel» del MCP abre la misma lista. La API HTTP (`GET /v1/tickets`) suma los
  cuatro parámetros como opcionales, un cambio aditivo, y el SDK se regenera.
- **Agrupar por período** (`count_tickets`): `createdWeek` y `createdMonth` agrupan por la fecha de creación, y
  `solvedWeek` y `solvedMonth` por la de resolución. Agrupar por período exige el rango de esa misma fecha, completo
  (los dos extremos), y como máximo 53 semanas o 24 meses de grupos, para que la respuesta sea acotada. Las semanas
  empiezan el lunes (ISO 8601). Cada grupo lleva su inicio, y los períodos sin tickets aparecen con cero, así la IA no
  confunde un hueco con un período que no consultó.
- **Zona horaria**: los períodos se cortan en la zona horaria del agente que llama (su preferencia `timeZone`) y en UTC
  si no tiene una. La respuesta dice qué zona usó. Los rangos `from` y `to` son instantes, así que no dependen de la
  zona.
- **Índice**: `solvedAt` no tiene índice hoy. El Rollout agrega uno compuesto (organización, producto, `solvedAt`) y
  revisa con `explain` las consultas de los rangos; los índices que empiezan por `createdAt` ya existen.

### 5. Lo que no cambia

- `list_my_escalations` y los tickets relacionados de `get_ticket` siguen en 10 filas, sin cursor.
- Los permisos de contenido de ADR-0104 (los cuatro tipos con sus dos llaves) no cambian. `count_tickets` no lee
  mensajes, notas ni diálogo.
- Los límites de ritmo (60 llamadas por minuto por agente) y el tope de 64 KiB del cuerpo de la petición no cambian.

## Consecuencias

- La IA puede recorrer todos los resultados de una búsqueda sin texto y responder preguntas de analítica con números
  exactos, en lugar de extrapolar a partir de una muestra.
- Una página de 50 filas cuesta de 7.500 a 12.500 tokens, enviada dos veces por el servidor (como texto y como contenido
  estructurado). Es una medición local con filas realistas; falta confirmarla en staging (Rollout, paso 1).
- Recorrer muchas páginas consume el límite de ritmo: 60 llamadas por minuto alcanzan para 3.000 filas. Para
  totales, `count_tickets` responde con una sola llamada.
- La búsqueda con texto sigue siendo aproximada. Lo nuevo es que la respuesta lo dice.
- El cambio no se queda en el MCP: la lista del panel, el tablero y `GET /v1/tickets` ganan los filtros por fecha. Para
  la API pública es aditivo (parámetros opcionales).
- «Resueltos en marzo» cuenta los tickets que hoy siguen resueltos y cuya última resolución fue en marzo. Un ticket
  reabierto en abril deja de contar en marzo.
- El esquema de salida de `search_tickets` cambia (más filas y `nextCursor`). Es un cambio aditivo para los clientes
  MCP, pero el máximo del esquema sube.

## Rollout

1. Medir los tokens de una página con datos reales de staging (asuntos largos, todos los campos con valor) y ajustar el
   máximo si no cabe con holgura. Hecho en local el 2026-12-01: 100 filas no cabían y el máximo bajó a 50; falta
   confirmarlo en staging. Probar en Slackbot un informe de los tickets abiertos (con `count_tickets` y una página de 50
   filas): cuánto de la salida usa en su respuesta y si tiene un tope propio para la
   salida de una herramienta, que su documentación no nombra.
2. `search_tickets`: `limit`, `cursor`, `nextCursor` y el aviso fijo con texto, en las dos puertas.
3. Los filtros por fecha en `TicketListFilterQuery`, en `GET /v1/tickets` (y el SDK) y en la lista del panel, con el
   índice de `solvedAt`.
4. `CountTickets` del lado de ticketing, con la agrupación por período, y `count_tickets` en las dos puertas.
5. Actualizar las descripciones de las herramientas, la página «Asistentes de IA» si nombra los límites, y
   [18](../18-roles-y-permisos.md) si corresponde.

## Fuera de alcance

- Contar cada resolución de un ticket reabierto, o cuánto tardó en resolverse: necesita el historial de estados.
- Conteos o informes por campo personalizado: quedan para el ADR de informes propios que dejó pendiente ADR-0118.
- Exponer al MCP las métricas que ya existen en analytics (tiempo en estado, CSAT, solicitudes internas).
- Paginar `list_my_escalations`.

## Alternativas consideradas

- **Subir el tope a 100 sin cursor:** corre el techo, pero la IA sigue sin saber si vio todo. Se descarta como
  solución única, aunque forma parte de esta decisión.
- **Devolver un total en `search_tickets`:** con texto, el total depende del tope del motor contado antes del alcance,
  así que filtraría volumen o sería falso. Sin texto funciona, pero `count_tickets` lo cubre mejor y con agrupación.
- **Que la IA pagine y cuente por su cuenta:** para 2.000 tickets serían 40 llamadas de 50 filas y miles de tokens
  para obtener un número que Mongo calcula en una consulta. Además, los modelos cuentan mal listas largas.
- **Un máximo menor para Slackbot (10 o 25):** se descarta porque su documentación no fija un límite así y el dueño del
  producto quiere que Slackbot entregue informes de más de 25 tickets abiertos.

## Preguntas abiertas

1. ~~¿Se agregan filtros por fecha (creación, resolución) a `search_tickets` y `count_tickets`, y `groupBy` por semana
   o por mes?~~ **Resuelta el 2026-12-01 por el dueño del producto: sí, también en la lista del panel (punto 4).**
2. ~~¿Slackbot conserva el máximo de 10 o sube a un valor intermedio?~~ **Resuelta el 2026-12-01 por el dueño del
   producto: el mismo máximo que Claude, para que Slackbot entregue un informe de los tickets abiertos (punto 1).**
3. ~~Con texto, ¿alcanza un máximo de 50 (`MAX_SEARCH_PAGE_SIZE`), o el MCP debe leer dos páginas de la búsqueda para
   llegar a 100?~~ **Resuelta el 2026-12-01 por el dueño del producto: 50 alcanza (punto 1).**
