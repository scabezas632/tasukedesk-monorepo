# ADR-0161: Las derivaciones con el diseño de la bandeja, y orden por columna en las dos

- Estado: Aceptada (2026-12-21)
- Implementación: Completa
- Fecha: 2026-12-21
- Decidida por: el dueño del producto, 2026-12-21: «la bandeja de derivaciones no tiene el nuevo diseño de la bandeja
  normal». Pidió incluir los filtros de vencidas y en riesgo y, al ver la maqueta, «que se pueda ordenar cualquier columna
  de la tabla», también «en la bandeja principal». Decidió que las pantallas abran en «Abiertas».
- Modifica a: [ADR-0129](0129-tabla-y-kanban-de-las-derivaciones.md) (§2: el estado por defecto y el orden; §3, §4 y §7:
  columnas plegadas, sus conteos y la tarjeta), [ADR-0134](0134-filtro-asignada-a-mi-en-la-cola-de-derivaciones.md) (§1: el
  selector «Asignada a» pasa a ser un botón),
  [ADR-0155](0155-tema-y-etiquetas-en-la-tabla-y-el-kanban-de-las-derivaciones.md) (§2: lugar del tema y las etiquetas),
  [ADR-0062](0062-vistas-de-mis-derivaciones.md) (cómo se eligen las vistas),
  [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (§3: las cabeceras de la tabla ordenan) y
  `apps/admin/DESIGN.md`
- Relacionada con: [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (una búsqueda ordena por relevancia),
  [ADR-0118](0118-campos-personalizados-del-ticket.md) (§10: columnas de campos personalizados),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§6: relojes por nivel),
  [ADR-0130](0130-asignar-una-derivacion-no-la-toma.md) y
  [ADR-0136](0136-tiempo-para-tomar-opcional-por-equipo-derivado.md)

## Contexto
El ADR-0159 rediseñó la bandeja de tickets y dejó afuera «Derivaciones» y «Mis derivaciones». Hoy conviven dos diseños para
el mismo tipo de pantalla:

| Parte | Bandeja | Derivaciones |
|---|---|---|
| SLA | Columna propia | Dentro de «Estado» |
| Estado | Pestañas con conteo | Un selector |
| Filtros | Botones con el valor adentro, «Vencidos» y «En riesgo» | Selectores, sin filtro de SLA |
| Kanban | Tarjeta sin borde de color, columna vacía plegada | Borde de color, extracto y columna vacía de ancho completo |
| Densidad | La preferencia del agente | No la sigue |
| Orden | Un selector con cuatro opciones; solo ordena la cabecera «Prioridad» | Fijo |

Además, con «Todos los equipos», que es el valor por defecto, la fila no dice de qué equipo es cada derivación.

## Decisión
**En una línea:** las dos pantallas de derivaciones usan el diseño y las piezas de la bandeja, con los datos propios de una
derivación, y en las dos se puede ordenar por cualquier columna.

### 1. Qué se comparte
- Se comparten las piezas, no la tabla entera: `QueueFrame`, `QueueTable`, `QueueRow`, `KanbanColumn`, las pestañas, los
  botones de filtro, el menú «Vista», la primera etiqueta y la insignia breve de SLA. Las que hoy solo entienden tickets
  (`StatusTabs`, `ViewMenu`, la franja de `KanbanColumn`) se generalizan, sin cambiar la bandeja.
- `InboxTable` y `TicketRow` siguen siendo de tickets. Una derivación tiene otros datos, otras acciones y no muestra nada
  del cliente (regla de oro 7).

### 2. Fila de la tabla

| Columna | Contenido |
|---|---|
| Prioridad | La cinta con el código, sin el tiempo de espera |
| Ticket | Línea 1: el asunto. Línea 2: número, «+N», tema y etiquetas (la primera y «+n»). En «Mis derivaciones», también el producto |
| SLA | La insignia y, debajo, qué reloj es: «Tomar» o «Resolver» |
| Estado | El estado y, debajo, hace cuánto se abrió o se cerró |
| Equipo | El nombre y, debajo, el nivel |
| Responsable | La marca y el nombre. Asignada y sin tomar, lo dice debajo. Sin responsable: «Tomar» en un clic, o «Sin tomar» en «Mis derivaciones» |
| Acciones | El menú `⋯`, con las mismas acciones que ya tiene la tarjeta del kanban |

- El extracto sale de la fila, salvo cuando el ticket no tiene asunto.
- El estado de una derivación sigue siendo texto en una caja, sin sello: el sello es el estado del ticket.
- «Tomar» y el menú llaman a los casos de uso que ya existen. Si la API rechaza, se muestra el motivo (ADR-0129 §5).
- La densidad es la del perfil (ADR-0102 §5). La compacta deja una línea, con el número y el asunto.

### 3. Pestañas por estado
- «Abiertas» primero, con los tres estados abiertos, y después una por estado: Pendiente, En curso, Esperando información,
  Resuelta y Devuelta. Reemplazan al selector «Estado» en la tabla. «Resuelta» y «Devuelta» no llevan conteo, porque
  crecen sin límite.
- Las pantallas abren en «Abiertas». Las cerradas quedan a un clic, en sus pestañas.
- `state=closed` en una URL guardada sigue funcionando: ninguna pestaña queda marcada y el valor se ve como un filtro.

### 4. Filtros
- «Derivaciones»: «Vencidas» y «En riesgo» con su conteo, «Asignadas a mí» y Equipo.
- «Mis derivaciones»: «Vencidas» y «En riesgo» con su conteo, «Asignadas a mí» y «Derivé yo». Estos dos se excluyen entre
  sí; sin ninguno se ven todas. Son las tres vistas de ADR-0062, con los mismos valores en la URL.
- «En riesgo» no incluye las vencidas. Un filtro activo muestra su valor en su botón, y «Limpiar» aparece al final.

### 5. Orden por columna
Vale para «Derivaciones», «Mis derivaciones» y las vistas de la bandeja, salvo «Triage», que tiene su propia lista con un
orden fijo.

| Columna | Ordena por | Primer clic |
|---|---|---|
| Prioridad | La prioridad del ticket | Urgente primero |
| Ticket | El asunto, sin distinguir mayúsculas ni acentos | De la A a la Z |
| SLA | El próximo vencimiento de un reloj que corre | Vence antes |
| Estado | Bandeja: el orden de las columnas del kanban (la categoría y, dentro, el nombre). Derivaciones: el ciclo de vida | Del primero al último |
| Equipo | El nombre (solo derivaciones) | De la A a la Z |
| Asignado o Responsable | El nombre | De la A a la Z |
| Último mensaje | La fecha (solo bandeja) | Recientes primero |
| Campo personalizado | El número, la fecha, el texto o el lugar de la opción en su lista (solo bandeja) | De menor a mayor |

- El primer clic ordena, el segundo invierte y el tercero vuelve al orden por defecto. Una flecha y `aria-sort` marcan la
  columna activa. El orden queda en la URL, como los filtros.
- Lo que no tiene valor (sin asignar, sin reloj, campo vacío) va al final en los dos sentidos. A igual valor, decide el
  orden por defecto de la pantalla.
- Los órdenes por defecto no cambian.
- El selector «Orden» ofrece lo mismo que las cabeceras, más «Creación» (bandeja) o «Apertura» (derivaciones), que no tienen
  columna. Las derivaciones ganan ese selector. En el teléfono y en el kanban, que no tienen cabeceras, se ordena desde ahí.
  En el kanban el orden vale dentro de cada columna y no se ofrece «Estado».
- Una cabecera que no puede cambiar nada no es un botón: «SLA» en las pestañas cerradas y «Estado» en la pestaña de un solo
  estado de derivación. Con un texto buscado manda la relevancia y ninguna cabecera ordena (ADR-0082).

### 6. Kanban
- Una columna vacía se pliega a una franja de 40 px con el conteo y el nombre, y sigue siendo un destino para soltar.
  «Resuelta» y «Devuelta» empiezan plegadas, como hoy, y dejan de mostrar su conteo, igual que sus pestañas.
- El encabezado dice cuántas derivaciones hay y cuántas están vencidas.
- La tarjeta pierde el borde de color y el extracto. Muestra la cinta con la espera, el número, el asunto en dos líneas, el
  equipo con su nivel, el tema con la primera etiqueta y un pie con el SLA, el responsable (o «Tomar») y el menú.
- El kanban no tiene pestañas ni filtro de estado: sus columnas son los estados. Los movimientos, y los que piden texto, no
  cambian (ADR-0129 §5).

### 7. Pantallas angostas
- Con menos ancho sale primero el nombre del responsable (queda su marca, o el botón para tomarla) y después el equipo.
  El asunto, el SLA y el estado no salen nunca.
- En el teléfono, cada derivación es un bloque con los datos de la tarjeta y su estado. Las pestañas pasan a ser un selector
  «Estado» y el resto de los filtros va en la hoja «Filtros». Los objetivos miden 44 px.

### 8. API y datos: filtros
- `GET /v1/escalations`, `GET /v1/me/escalations` y sus `state-counts` aceptan dos filtros opcionales, con los nombres de
  `GET /v1/tickets`: `breached` y `slaAtRiskOnly`. Los valores por defecto no cambian: el panel pide `state=open`.
- **Vencida:** un reloj del tramo actual que corre y pasó su vencimiento, o uno en pausa que ya había vencido. Es la
  regla de los tickets (ADR-0058 §4).
- **En riesgo:** a un reloj del tramo actual que corre le queda un cuarto del objetivo o menos, y la derivación no está
  vencida.
- No cuentan un reloj cumplido o detenido, el de tomar cuando el equipo no lo mide (ADR-0136), una derivación cerrada ni un
  producto con el SLA apagado.
- El instante en que un reloj entra en riesgo depende del calendario laboral, así que Mongo no puede calcularlo al
  consultar, y hoy no se guarda. Cada derivación guarda dos datos derivados nuevos: cuándo vence y cuándo entra en
  riesgo. Se escriben donde hoy se escribe la clave de orden de la cola (al guardar y al recalcular los relojes).
- Una migración hacia adelante completa esos datos en las derivaciones existentes.
- El filtro es parte de la consulta, nunca se aplica después de leer una página, y no cambia quién lee qué. Los índices se
  deciden con pruebas de plan.

### 9. API y datos: orden
- `GET /v1/tickets` suma valores a `sort` (asunto, estado, asignado, último mensaje y campo personalizado). Las dos listas de
  derivaciones ganan `sort`. Todas aceptan `direction` (`asc` o `desc`). Los valores de hoy conservan su significado, y sin
  `sort` cada lista responde como hoy.
- **Prioridad, estado y asignado** de un ticket se leen grupo por grupo, en el orden pedido y con los índices que ya existen.
  No se guarda nada nuevo: los nombres se piden al consultar, así que un cambio de nombre se ve enseguida.
- **Las derivaciones** son muchas menos que los tickets: la base ordena de una vez las que pasan los filtros, en cualquier
  columna, sin índices nuevos para el orden. Los nombres de equipos y responsables también se piden al consultar. Se mide con
  una cola grande de cerradas antes de publicarlo.
- **Asunto, SLA y último mensaje** de un ticket ya están guardados. Necesitan índices nuevos por producto; el del asunto, con
  las reglas del español.
- **Campo personalizado:** la base ordena los tickets que pasan los filtros, sin un índice propio, porque los campos los
  define cada organización. Se mide con un producto grande antes de publicarlo.
- **Prioridad y asunto de una derivación** son datos de su primer ticket, que vive en otro contexto. La derivación guarda una
  copia para ordenar; la del asunto va en `pii`, como los demás textos. Se actualiza con los eventos que ya existen
  (`ticket-priority-changed` y `ticket-subject-changed`) y al vincular o desvincular tickets. La migración del §8 también
  las completa, en abiertas y cerradas.
- El cursor de una página nunca lleva el asunto, un nombre ni el valor de un campo, porque viaja en la URL: en esos casos
  lleva el id de la última fila, y la API vuelve a leer su valor.
- Como hoy, las páginas no son una foto: si un valor cambia mientras se pagina, una fila puede repetirse o saltarse. El panel
  muestra cada una una sola vez.

### 10. Datos existentes y actualización
- La migración `2026-12-21-001-escalation-queue-order` completa los dos instantes y la copia del primer ticket, por lotes.
  Se puede repetir sin efecto y no cambia la versión de ninguna derivación.
- Mientras convive una réplica de la versión anterior, lo que ella guarde queda sin esos datos. Por eso la migración deja en
  cada organización la tarea `escalations.repair-queue-order`: revisa las derivaciones abiertas y las que no tienen la
  copia, cada hora durante un día, corrige solo lo que difiere y termina. Es el mismo recurso que usó ADR-0104 §6.
- Medido el 2026-12-21 en una máquina de desarrollo, con los datos en memoria, para una página de 25 filas:

| Lista | Orden | Tiempo |
|---|---|---|
| 20.000 derivaciones cerradas | Cualquier columna | 41 a 60 ms |
| 300 derivaciones abiertas, entre esas 20.000 | Cualquier columna | 2 a 14 ms |
| 58.500 tickets cerrados de un producto | Campo personalizado | 167 a 186 ms |
| 1.500 tickets abiertos, entre esos 58.500 | Campo personalizado | 7 a 52 ms |
| 58.500 tickets cerrados de un producto | Asunto | 1 ms |

## Consecuencias
- Un agente que trabaja en la bandeja y en derivaciones aprende una sola pantalla.
- La tabla de derivaciones gana dos acciones que hoy solo están en el kanban y en el detalle: tomar y el menú.
- La cola pide más conteos en cada refresco: por estado, de vencidas y de en riesgo.
- La API pública suma parámetros y valores opcionales; nada de lo que ya la consume cambia. Se regeneran el OpenAPI y el SDK.
- Hay datos nuevos guardados en las derivaciones y una migración, que corre también en staging y en producción.
- Los índices nuevos de tickets cuestan espacio y algo de tiempo en cada escritura. Hoy hay 35 declarados y MongoDB admite 64
  por colección.
- La copia en la derivación llega unos segundos después de cambiar el ticket. La fila siempre muestra el valor actual,
  así que en ese rato puede estar en su lugar anterior.
- Ordenar por un campo personalizado en una pestaña con muchos tickets, como «Cerrado», es lo más lento de esta decisión.
- La fila de derivaciones pasa a medir 56 px, como la de la bandeja.

## Alternativas descartadas
- **Usar `InboxTable` también para las derivaciones.** Son 1.038 líneas pensadas para tickets: selección masiva, campos
  personalizados, empresa y contacto. Cada diferencia sería una condición más, y un error podría mostrar datos del cliente
  donde no van.
- **Dar un sello a cada estado de derivación.** En el ticket se verían juntos dos sellos que significan cosas distintas.
- **Calcular «En riesgo» en el panel.** Solo miraría la página cargada: el conteo sería falso y faltarían filas.
- **Ordenar en el panel las filas cargadas.** Con páginas, «lo primero» sería solo lo primero de lo que ya se leyó.
- **Pedir a los tickets el orden de las derivaciones en cada consulta.** Obliga a leer la cola entera en cada página, y las
  cerradas crecen sin límite.
- **Agregar búsqueda, prioridad o tema como filtros.** La API de derivaciones no los tiene y no se pidieron.

## Preguntas abiertas
Ninguna. La única, si las pantallas abren en «Abiertas», la resolvió el dueño del producto el 2026-12-21: sí.
