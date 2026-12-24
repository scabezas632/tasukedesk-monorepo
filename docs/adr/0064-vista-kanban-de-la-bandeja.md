# ADR-0064: Vista kanban de la bandeja

- Estado: Aceptada (2026-10-17)
- Implementación: Completa
- Fecha: 2026-10-17
- Modificada por: [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md) (el botón «Mover a…» pasa a ser
  «Cambiar estado» en el menú del ticket)
- Modificada por: [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (§2 y §6: una columna vacía se pliega y sigue siendo
  destino; la tarjeta pierde el borde de color)
- Modificada por: [ADR-0171](0171-las-bandejas-cargan-mas-al-desplazarse.md) (§3: la columna carga más al
  desplazarse, sin «Ver más»)
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados, flujo y sus versiones),
  [08](../08-roadmap.md) (Fase 2: vista kanban de la bandeja), [11](../11-oportunidades-y-paridad.md) (paridad con
  Zendesk, Freshdesk y JSM)

## Contexto
La bandeja del panel es una tabla: una vista fija (`inbox`, `assigned`, `unassigned`, `discarded`), filtros en la URL y
páginas de 30 tickets con cursor. El roadmap (Fase 2) pide una vista kanban por estado, en la que arrastrar una tarjeta
sea una transición del flujo. Es una vista **alternativa**: la tabla sigue siendo la vista por defecto, sin cambios.

Lo que existe hoy en el código:
- El panel muestra un solo producto a la vez (`useWorkspace`), aunque `GET /v1/tickets` acepta `productId` opcional.
- `GET /v1/tickets` filtra por `statusCategory`, pero no por estado. Ordena por `newest | oldest | priority | triage`,
  pagina con un cursor atado al orden (`limit` de 1 a 100) y no ofrece conteos.
- La fila de la lista (`TicketListItem`) no lleva la versión del flujo del ticket. Esa versión solo está en la vista del
  ticket (`contracts/src/tickets.ts:271`).
- El detalle calcula los estados alcanzables en el cliente (`transitionsFrom`, `apps/admin/app/utils/transitions.ts`):
  lee las aristas que salen del estado actual en la versión del flujo del ticket y descarta los destinos archivados. Las
  condiciones de la arista (rol, solo el asignado, equipos) las evalúa la API al pedir la transición.
- `TransitionTicket` revisa, en este orden, que el agente vea el ticket, que la arista exista, sus condiciones y sus
  validadores. El único validador es `NO_OPEN_ESCALATIONS` (regla de oro 6), y no pide datos al agente.
- Los estados no tienen un orden propio. El panel los ordena por categoría (`NEW`, `OPEN`, `WAITING_CUSTOMER`,
  `ON_HOLD`, `SOLVED`, `CLOSED`) y después por nombre.

## Decisión

### 1. Alternancia tabla/kanban
- La bandeja gana un selector «Tabla / Kanban». La URL lo guarda como `layout=kanban` junto a los filtros, y omite el
  valor por defecto. Sin el parámetro, el panel usa la última elección del agente en ese navegador (`localStorage`); si
  no hay ninguna, muestra la tabla. No hay preferencia guardada en el servidor.
- La vista «Descartados» no tiene kanban: esos tickets no se mueven por el flujo. Allí el selector no aparece y un
  `layout=kanban` se ignora.
- Las dos vistas muestran los mismos tickets para la misma vista y los mismos filtros de URL. El kanban usa el orden
  elegido en la tabla (`sort`, por defecto `triage`) dentro de cada columna.

### 2. Columnas
- Hay una columna por estado activo del producto, ordenadas por categoría y después por nombre, como ya lo hace el
  panel. Un estado sin tickets igual tiene su columna, porque es un destino posible.
- Un estado archivado solo aparece si todavía tiene tickets. Aparece marcado como archivado y nunca es destino.
- Las columnas de las categorías `SOLVED` y `CLOSED` empiezan colapsadas, mostrando solo el encabezado con el conteo, y
  se expanden a pedido.
- El filtro de categoría de la tabla (`status`) limita las columnas a esa categoría.
- Hoy el panel no muestra varios productos a la vez, así que no se decide aquí cómo serían las columnas en ese caso. El
  roadmap sugiere usar las categorías, y se decidirá cuando exista una bandeja de varios productos.

### 3. Carga por columna
> Modificado por [ADR-0171](0171-las-bandejas-cargan-mas-al-desplazarse.md): «Ver más» ya no existe; la
> página siguiente llega al desplazar la columna.

- Cada columna pide su propia página de 30 tarjetas a `GET /v1/tickets`, con los filtros de la tabla más `statusId`, y
  ofrece «Ver más» con el cursor de esa columna.
- Cada encabezado muestra el total de tickets de la columna, que se obtiene con un endpoint de conteos (§5). El conteo
  tiene un tope de 1000; por encima se muestra «1000+».
- Una columna colapsada no pide su conteo hasta que se expande, porque las categorías `SOLVED` y `CLOSED` crecen sin
  límite.
- El kanban refresca páginas y conteos cada 30 s, igual que la tabla. Como en la tabla, deduplica por id las páginas con
  orden `priority` o `triage`.

### 4. Arrastrar y soltar
- Al arrastrar una tarjeta, solo se resaltan las columnas que son destino de una arista que sale del estado actual, en
  la versión del flujo **de ese ticket**. Las demás columnas no aceptan el drop. Los destinos se calculan con la misma
  función que usa el detalle (`transitionsFrom`).
- Al soltar, el panel llama a `POST /api/tickets/:id/transitions`, que es la misma ruta y el mismo caso de uso
  `TransitionTicket` que usa el detalle (regla de oro 9). La tarjeta queda «en curso» hasta que responde la API: el
  movimiento no es optimista.
- Si la API rechaza el movimiento por una condición o por derivaciones abiertas, la tarjeta vuelve a su columna y se
  muestra el mensaje del error. El panel no repite en el cliente ninguna regla de autorización ni ningún validador.
- El rechazo de un validador (`TRANSITION_VALIDATION_FAILED`) lleva en el Problem Details el miembro `reason` con el
  nombre del validador (hoy solo `NO_OPEN_ESCALATIONS`). El tablero y el detalle eligen el mensaje específico por ese
  `reason`, sin deducirlo de la categoría del destino ni de cuántas derivaciones abiertas conoce el cliente.
- Si la API lo acepta, la tarjeta pasa a la columna nueva y se refrescan los conteos de las dos columnas.

### 5. API
- `GET /v1/tickets` acepta `statusId`. Si llega junto con `statusCategory` y el estado no pertenece a esa categoría,
  responde 422.
- `TicketListItem` gana `workflowVersion`, que es nulo en un ticket que todavía no entró al flujo (triage o descartado).
  Con ese dato el panel calcula los destinos de cada tarjeta sin tener que leer cada ticket.
- Se agrega `GET /v1/tickets/status-counts`, que acepta los mismos filtros que la lista (sin `cursor`, `sort` ni
  `limit`), con `productId` obligatorio y `statusIds` opcional para contar solo esos estados. Devuelve
  `{ counts: [{ statusId, count, capped }] }`.
  - Cada estado se cuenta con su propio `countDocuments`, con un tope de 1000; `capped` indica que se llegó al tope. No se
    usa `aggregate`: el punto único de aislamiento por tenant (`TenantScopedCollection`) solo gana un `limit` en
    `countDocuments` y no abre pipelines, cuyas etapas (`$lookup`, `$unionWith`) podrían leer sin el filtro de tenant.
  - El alcance de lectura se resuelve en el caso de uso con el mismo código que usa la lista, nunca filtrando después de
    leer: un agente nunca cuenta tickets que no podría listar. La respuesta no lleva ningún dato del ticket.
- Cada orden de la lista filtrado por `statusId` tiene un índice que lo cubre, y eso se comprueba con tests de plan,
  igual que los índices actuales del listado.

### 6. Tarjeta
- La tarjeta muestra los mismos datos que la fila, salvo el estado, que ya lo indica la columna: la prioridad con el
  tiempo de espera, el número, el badge de SLA, el asunto, la empresa con el nombre del contacto y el asignado.
- No agrega datos personales: nunca muestra el email ni el teléfono del cliente (regla de oro 7).

### 7. Accesibilidad y mobile
> Modificado por [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md): el botón «Mover a…» ya no existe; mover
> sin arrastrar se hace con «Cambiar estado» del menú del ticket («⋯», clic derecho, Shift+F10 o toque largo), con los
> mismos destinos, la misma ruta y el mismo anuncio.

- Cada tarjeta tiene un botón «Mover a…», manejable con teclado. El botón lista solo los estados alcanzables (los
  mismos destinos del §4) y mueve la tarjeta por la misma ruta. El resultado, o el error, se anuncia en una región
  `aria-live`.
- Navegación con teclado, igual que en la tabla (las mismas reglas: sin modificadores y nunca dentro de un campo):
  - j/k y ↑/↓ van a la tarjeta de abajo o de arriba en la misma columna, sin dar la vuelta. Anterior/siguiente del
    detalle siguen el mismo orden y, al llegar a la última tarjeta cargada, piden la página siguiente de esa columna.
  - h/l y ←/→ van a la primera tarjeta de la columna expandida con tarjetas más cercana hacia ese lado; las colapsadas
    y las vacías se saltan.
  - Escape cierra el detalle. La tarjeta activa recibe el foco y queda visible.
- En pantallas angostas, las columnas se desplazan en horizontal y la tarjeta se mueve con el menú, sin arrastrar.
- Todos los textos van por claves i18n nuevas en español e inglés.

### 8. Reglas de oro
- Regla 5: las columnas son estados; el colapso y el orden se basan en sus categorías.
- Regla 6: la API sigue rechazando `SOLVED` con derivaciones abiertas; el panel solo muestra el rechazo.
- Regla 7: ni la tarjeta ni los conteos llevan datos personales nuevos.
- Regla 9: arrastrar una tarjeta no es un atajo de autorización, porque llama a `TransitionTicket` igual que el detalle.

## Consecuencias
- Hay un endpoint nuevo (conteos), un filtro nuevo y un campo nuevo en la fila de la lista, con sus índices. Por eso hay
  que regenerar el OpenAPI y el SDK.
- Una columna con muchas tarjetas carga solo su primera página. El agente ve el total, pero no todas las tarjetas a la
  vez.
- Se pueden ver tarjetas cuyas condiciones de arista el agente no cumple. El rechazo llega al soltarla, igual que en el
  detalle. Evaluar las condiciones en el cliente queda fuera de esta decisión.
- La alternancia se recuerda por navegador; no sigue al agente entre dispositivos.
- Queda abierto cómo sería el kanban de una bandeja de varios productos.
