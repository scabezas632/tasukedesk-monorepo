# ADR-0159: Rediseño de la tabla, el kanban y los filtros de la bandeja

- Estado: Aceptada (2026-12-21)
- Implementación: Completa
- Modificada por: [ADR-0161](0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) (§3: todas las
  cabeceras de la tabla ordenan)
- Decidida por: el dueño del producto pidió el 2026-12-21 una mejora visual que permita «ver datos importantes
  más fácilmente, interactuar de manera fácil, mejorar el ui y ux», también en «la sección de filtros». Revisó la maqueta
  en claro y en oscuro, aprobó la dirección y decidió que la bandeja abra en «Activos». El resto son decisiones de diseño
  de este ADR.
- Fecha: 2026-12-21
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§4: lugar de la insignia de SLA y filtros),
  [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (§2 y §6: columnas vacías y tarjeta),
  [ADR-0084](0084-edicion-masiva-de-tickets.md) (lugar de la barra de selección),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (§4: cuántas etiquetas se ven en la fila) y `apps/admin/DESIGN.md`
- Relacionada con: [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (filtro `slaAtRisk`), ADR-0082 (búsqueda por texto),
  [ADR-0102](0102-perfil-del-agente.md) (§5: densidad), ADR-0118 (columnas de campos personalizados) y ADR-0128 (fechas)

## Contexto
Medido en el panel local 0.33.1, a 1440×900:

| Parte | Problema |
|---|---|
| Tabla | La insignia de SLA va antes del asunto, así que el asunto empieza entre los 389 y los 571 px según la fila. Con un vencido le quedan unos 228 px |
| Kanban | Nueve columnas suman unos 2.430 px y se ven 1.208. Una columna vacía ocupa 288 px, igual que una con tickets. La prioridad se dice dos veces (borde y cinta) |
| Filtros | Nueve controles con el mismo peso. Cada valor activo aparece en su botón y en un chip, y la fila de chips empuja la lista 52 px. «Columnas» está entre los filtros y no filtra |
| Selección | La barra aparece sobre la lista y la mueve justo cuando el agente está marcando |

## Decisión
**En una línea:** primero se ve qué necesita atención, cada dato tiene un lugar fijo, y ni filtrar ni seleccionar mueve la
lista.

### 1. Filtros
- Una sola línea: la búsqueda, los botones «Vencidos» y «En riesgo» con su conteo, los filtros Asignado, Prioridad y Tema,
  y «Más filtros» con el resto (Canal, Equipo, Etiqueta, Etiqueta de empresa, Campo personalizado, Creado y Resuelto).
- Un filtro activo muestra su valor dentro de su propio botón, con una × para quitarlo. No hay fila de chips. Uno de «Más
  filtros» se suma a la línea mientras tiene valor. «Limpiar» aparece al final. Si no caben, la línea se parte.
- «En riesgo» no incluye los vencidos, para que los dos conteos no se pisen. La URL sigue guardando los filtros, nunca el
  texto buscado (ADR-0082).
- Las columnas y la densidad pasan a un menú «Vista» en la cabecera. La densidad es la misma preferencia del perfil
  (ADR-0102 §5), no una segunda.

### 2. Pestañas por estado (tabla)
- La cabecera de la lista tiene una pestaña por categoría, con su sello y su conteo, y una primera, «Activos», con las
  cuatro categorías abiertas. Reemplazan al filtro «Estado». «Resuelto» y «Cerrado» no llevan conteo, porque crecen sin
  límite (ADR-0064 §3).
- La bandeja abre en «Activos». Hasta ahora listaba los resueltos y los cerrados mezclados con los demás; ahora quedan a
  un clic, en sus pestañas.
- Una URL guardada con varias categorías sigue funcionando: ninguna pestaña queda marcada y el valor se ve como un filtro.
- Con un texto buscado las pestañas filtran, pero sin conteos: la búsqueda no da totales.
- Al seleccionar tickets, la barra de acciones ocupa el lugar de las pestañas, con la misma altura. Las acciones y sus
  reglas son las de ADR-0084.

### 3. Fila de la tabla

| Columna | Contenido |
|---|---|
| Prioridad | La cinta con el código, sin el tiempo de espera |
| Ticket | Línea 1: el asunto, siempre en el mismo lugar. Línea 2: número, canal, empresa · contacto y etiquetas |
| SLA | La insignia y, debajo, qué reloj es: «Primera respuesta» o «Resolución» |
| Estado | El sello y su nombre, con el selector que ya existe |
| Asignado | La marca y el nombre, o «Asignarme» en un clic |
| Último mensaje | Hace cuánto fue y cuántos mensajes hay. Aquí queda el tiempo de espera |

- El extracto del mensaje sale de la fila, salvo cuando el ticket no tiene asunto.
- Las etiquetas van en una línea: la primera y «+n». Las de la empresa se siguen distinguiendo de las del ticket.
- Las columnas de campos personalizados van después de «Asignado», como opción de «Vista».
- La densidad compacta deja una línea de 36 px con el número y el asunto.

### 4. Kanban
- Una columna vacía se pliega a una franja de 40 px con el sello, el conteo y el nombre. Sigue siendo un destino para
  soltar, que es lo que ADR-0064 §2 quería conservar. El agente puede abrir o plegar cualquiera.
- El encabezado dice cuántos tickets hay y cuántos están vencidos.
- La tarjeta pierde el borde de color y el extracto. Muestra la cinta con la espera, el número, el asunto en dos líneas,
  la empresa, las etiquetas en una línea y un pie con el SLA, el asignado (o «Asignarme») y el menú.
- Al arrastrar, los destinos válidos se marcan con un borde punteado y los demás se atenúan. Las reglas del movimiento no
  cambian (ADR-0064 §4).

### 5. Pantallas angostas
- **Al lado de un ticket abierto:** salen «Último mensaje», el nombre del reloj de SLA, las etiquetas y el nombre del
  asignado (queda su marca, o el «+» para asignarse). El SLA y el estado comparten una columna, uno sobre el otro, y así
  el asunto conserva unos 350 px. Las pestañas pierden el sello y conservan el nombre y el conteo. En la línea de filtros
  quedan la búsqueda, «Vencidos», «En riesgo» y «Filtros», que guarda el resto y dice cuántos hay activos.
- **En el teléfono:** cada ticket es un bloque con los datos de la tarjeta del kanban y su estado. Las pestañas pasan a ser
  un selector nativo «Estado», como en la navegación de una sección. «Filtros» abre una hoja desde abajo con el orden y
  todos los filtros. Los objetivos miden 44 px.
- El kanban no cambia de comportamiento: las columnas se desplazan en horizontal y la tarjeta se mueve con su menú
  (ADR-0064 §7).

### 6. API
- «En riesgo» sin vencidos necesita un filtro opcional nuevo en `GET /v1/tickets`, en la búsqueda y en los conteos.
  `slaAtRisk` no cambia, porque el Inicio de Slack lo usa con los vencidos incluidos (ADR-0074 §1).
- Lo demás usa lo que existe: `statusCategory`, `breached` y `GET /v1/tickets/status-counts`, con su tope de 1000.

## Consecuencias
- La fila cómoda pasa de 53 a 56 px. En la maqueta, el tablero baja de unos 2.430 a 1.416 px y la tarjeta de 191 a entre
  143 y 166 px.
- La tabla pide conteos, que hoy solo pide el kanban: por pestaña, de vencidos y de en riesgo, en cada refresco.
- En la densidad compacta la mayoría de los asuntos se corta a 1440 px.
- `DESIGN.md` cambia en las filas, la insignia de SLA, la barra de filtros y el tablero. Las reglas de color no cambian: la
  cinta es prioridad, el sello es estado y el índigo es lo que se presiona.

## Alternativas descartadas
- **Mover solo la insignia al final del asunto.** Alinea el asunto, pero la insignia queda en un lugar distinto por fila y
  no se puede recorrer la columna de vencimientos.
- **Ocultar las columnas vacías del kanban.** Ahorra más ancho, pero quita destinos para soltar.
- **Un panel lateral de filtros.** Deja todo a la vista, pero le quita ancho a la tabla todo el día para algo ocasional.
- **Mostrar quién escribió último.** Sería útil, pero la lista no trae ese dato. Queda para otra decisión.
- **Vistas guardadas.** Siguen en el backlog de [08](../08-roadmap.md).

## Preguntas abiertas
Ninguna. La única, si la bandeja abre en «Activos», la resolvió el dueño del producto el 2026-12-21: sí.
