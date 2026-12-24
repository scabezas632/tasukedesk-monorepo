# ADR-0171: Las bandejas cargan más al desplazarse

- Estado: Aceptada (2026-12-24)
- Implementación: Completa
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24: scroll infinito en vez del botón, en la tabla y en el kanban.
- Modifica a: [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (§3: la columna ya no ofrece «Ver más»),
  [ADR-0129](0129-tabla-y-kanban-de-las-derivaciones.md) (§4: tampoco la de derivaciones)
- Relacionada con: [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (tabla y kanban de la
  bandeja), [ADR-0018](0018-triage-y-numeracion.md) (cola de triage)

## Contexto

La tabla de la bandeja, la de derivaciones, la cola de triage y cada columna del kanban mostraban una página y un botón
(«Cargar más» o «Ver más») para la siguiente. Recorrer una lista larga pedía un clic cada 30 filas.

Además, el refresco de cada 30 s releía como máximo cinco páginas y descartaba el resto. Con el botón casi nadie llegaba
ahí; al cargar con el scroll es fácil pasar de 150 filas, y la lista se acortaría sola mientras el agente la lee.

## Decisión

1. La página siguiente se pide sola cuando el final de la lista está cerca, antes de que se vea. En la tabla cuenta el
   scroll de la página; en el kanban, el de cada columna, que carga solo lo suyo.
2. Se pide una página a la vez. Después de cada página y de cada refresco se vuelve a mirar si el final sigue cerca.
3. Mientras carga, el pie dice «Cargando más…», también para lectores de pantalla. Al terminar, la bandeja dice que no hay
   más tickets.
4. Si una página falla, la carga se detiene y muestra el motivo con «Reintentar». Nunca reintenta sola en bucle; un
   refresco que funciona también la reanuda.
5. El refresco relee **todas** las filas que están en pantalla, en páginas de hasta 100 (el máximo de la API), así que
   las filas, la selección y la posición se mantienen.

Vale para la bandeja, las derivaciones (la cola y «Mis derivaciones») y la cola de triage. Las demás listas del panel
(contactos, empresas, historial, configuración) conservan su botón.

## Consecuencias

- La API no cambia: se usan el cursor y el `limit` que ya existían.
- Hasta 500 filas, el refresco hace como mucho las mismas cinco llamadas que antes. Por encima, una más por cada 100 filas,
  una detrás de otra y solo con la pestaña visible.
- Las filas cargadas quedan todas en la página. Si las listas de miles de filas se vuelven habituales, habrá que dibujar
  solo las visibles.
