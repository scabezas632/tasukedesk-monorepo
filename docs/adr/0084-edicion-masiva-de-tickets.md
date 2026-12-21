# ADR-0084: Edición masiva de tickets en la bandeja

- Estado: Aceptada (2026-10-23)
- Implementación: Completa
- Fecha: 2026-10-23
- Decidida por: el dueño del producto (aceptada el 2026-10-23). Decisiones de producto (2026-10-23, una por una): se aplica lo que se pueda y se informa ticket por ticket; entran
  solo los tickets marcados; tope de 100; el estado se elige por categoría; todos los tickets de una acción son del
  mismo producto; la respuesta masiva es relacionar con un ticket principal y responder desde él; los avisos y Slack
  siguen igual que hoy; sin deshacer, con un resumen y la palabra «confirmar»; casillas y barra de selección; descarte
  masivo con un motivo único y restauración masiva; separada de las macros.
- Modificada por: [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (la barra de selección ocupa el lugar de las
  pestañas por estado de la tabla)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (todo lo que hace el panel se puede hacer por la API),
  [ADR-0024](0024-descarte-de-tickets.md) (descarte y restauración),
  [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados, categorías y flujo),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (tema, prioridad y asignado),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (tickets relacionados y respuesta común),
  [ADR-0083](0083-asignado-y-estado-desde-la-lista.md) (asignado y estado desde la lista),
  [08](../08-roadmap.md) (macros, con su propio ADR)

## Contexto
Desde ADR-0081 y ADR-0083 un agente cambia el estado y el asignado de un ticket desde la lista, de a uno. Cuando entran
muchos tickets parecidos (una caída, una ola de spam) hay que repetir lo mismo en cada uno. El backlog pedía
«relacionar tickets en bloque»; la decisión de producto lo amplía a una edición masiva.

Hoy no hay ninguna ruta que cambie varios tickets: cada cambio es un caso de uso sobre un ticket, en su propia unidad
de trabajo, autorizado ticket por ticket. La única escritura sobre muchos tickets es la respuesta común (ADR-0076), que
informa por ticket lo que no pudo hacer.

## Decisión

### 1. Qué se puede hacer en masa
Sobre una selección de tickets del mismo producto:

| Acción | Valor | Reglas de cada ticket (las de hoy) |
|---|---|---|
| Asignar | un agente activo del producto, o nadie | ADR-0063 §3 |
| Prioridad | una prioridad | ADR-0063 §2 |
| Tema | un tema activo del producto | ADR-0063 §2 |
| Estado | una categoría de estado (§3) | ADR-0027, ADR-0064 §4, regla de oro 6 |
| Relacionar | un ticket principal de la selección | ADR-0076 §1: mismo producto y mesa de ayuda, tope de 200 relaciones |
| Descartar | un motivo (`SPAM`, `AUTOMATED`, `NOT_SUPPORT`) | ADR-0024: estado de categoría nueva, sin respuesta pública |
| Restaurar | — | ADR-0024: dentro de los 30 días |

Cada acción masiva hace **una** de estas cosas. Combinar varias (por ejemplo «asignar y resolver») es una macro y
queda para su propio ADR.

**Responder** no es una acción masiva: se relacionan los tickets con uno principal y la respuesta se manda desde ese
ticket con la respuesta común de ADR-0076, que ya tiene una sola ventana para deshacer y respeta las reglas de oro 1 y 4.
Después de relacionar, el panel ofrece ir al ticket principal para responder.

### 2. Selección
- Entran solo los tickets que el agente marca en la lista cargada; nunca «todos los que coinciden con el filtro».
  «Seleccionar todo» marca los tickets cargados.
- Como máximo **100** tickets por acción.
- Todos los tickets de una acción son del **mismo producto**. Si la selección mezcla productos, el panel no ofrece
  acciones y lo dice en palabras; la API rechaza la acción.

### 3. Estado por categoría
El agente elige una categoría (por ejemplo «En espera» o «Resuelto»), no un estado: los tickets de un producto pueden
estar en versiones distintas de su flujo. Para cada ticket, el destino es el estado de esa categoría al que llega
**una** arista de su propia versión del flujo desde su estado actual, hacia un estado no archivado:

- si hay exactamente una, se pide esa transición, con sus condiciones y validadores, como hoy;
- si no hay ninguna, o hay más de una, el ticket se informa como rechazado con su motivo;
- si el ticket ya está en esa categoría, se informa sin cambio.

Las condiciones y los validadores los evalúa solo la API (regla de oro 9).

### 4. Resultado: se aplica lo que se pueda
- Cada ticket se cambia en su propia unidad de trabajo, con el mismo caso de uso que el cambio de a uno. Lo que un
  ticket no permite no impide cambiar los demás.
- El resultado se informa ticket por ticket: **cambiado**, **sin cambio** (ya tenía ese valor) o **rechazado** con el
  código de su motivo.
- Un ticket que el agente no puede ver se informa como no encontrado, igual que hoy: la acción masiva no revela si
  existe ni qué tiene. El orden de las negativas de cada ticket (no encontrado, no permitido, no aplicable) es el de su
  caso de uso.

### 5. Avisos y Slack
Cada ticket avisa como si se cambiara solo: su hilo de Slack se actualiza y quien recibe un ticket recibe su
notificación. No hay resúmenes ni avisos agrupados.

### 6. Confirmación, sin deshacer
- El panel muestra un resumen antes de aplicar («Vas a cambiar 37 tickets: estado → Resuelto») y pide escribir la
  palabra **confirmar** (en inglés, **confirm**: la palabra sigue el idioma del panel).
- No hay deshacer: el cambio se aplica al confirmar, como al cambiar un ticket de a uno.
- La palabra de confirmación es del panel; la API no la pide.

### 7. Panel
- Una casilla por fila de la tabla y por tarjeta del kanban. Al marcar una aparece una barra con «N seleccionados», las
  acciones y «Quitar selección».
- Teclado: `x` marca o desmarca el ticket con el foco; Shift + clic marca un rango; las casillas tienen nombre
  accesible.
- La lista de descartados ofrece solo «Restaurar»; las demás listas, todas las acciones salvo «Restaurar».
- Mientras se aplica, la barra lo dice; al terminar, un resumen con lo cambiado, sin cambio y rechazado, cada rechazo
  con su motivo en palabras. Lo aplicado se anuncia en la región `aria-live` de la bandeja y la lista se vuelve a leer.
  La selección queda solo con los tickets rechazados, para reintentar o revisarlos.
- Las filas de derivaciones no tienen casillas.

### 8. API
- Una ruta pública nueva, `POST /v1/ticket-bulk-actions`, con `ticketIds` (1 a 100, sin repetidos) y `action`, una
  unión discriminada por tipo: `ASSIGN`, `SET_PRIORITY`, `SET_TOPIC`, `SET_STATUS_CATEGORY`, `RELATE`, `DISCARD`,
  `RESTORE`.
- Responde con el resultado de cada ticket (§4). Se ejecuta en el pedido, un ticket tras otro. Si con 100 tickets el
  tiempo de respuesta no es aceptable, se pasa al modelo de la respuesta común (una tarea del programador y un `GET`
  del progreso), sin cambiar el contrato de cada resultado.
- Rechaza la acción entera solo por lo que no depende de cada ticket: más de 100 tickets, repetidos, una acción
  inválida, o tickets visibles de más de un producto.
- Errores con Problem Details (RFC 9457), como el resto de la API; el SDK se regenera.

## Consecuencias
- Ordenar una caída o una ola de spam pasa de decenas de cambios a uno.
- Una acción de 100 tickets dispara hasta 100 actualizaciones de Slack y 100 notificaciones, con sus eventos en el
  outbox. El tope las acota.
- El estado por categoría puede dejar tickets sin cambiar cuando su flujo no tiene un único camino a esa categoría;
  el resumen lo dice ticket por ticket.
- Responder a muchos tickets sigue pidiendo relacionarlos primero: un paso más, sin una segunda forma de responder.

## Fuera de alcance
- Macros (varias acciones juntas, guardadas para reusar): su propio ADR.
- Aplicar una acción a todos los tickets de un filtro.
- Responder en masa sin relacionar.
- Deshacer una acción masiva.

## Alternativas consideradas
- **Todo o nada.** Se descartó: con muchos tickets casi siempre falla uno.
- **Todos los que coinciden con el filtro.** Se descartó por ahora: cambia tickets que el agente no vio.
- **Estado exacto o un selector por grupo.** Se descartaron: el estado exacto no sirve con versiones distintas del
  flujo, y un selector por grupo complica la pantalla.
- **Productos mezclados con reglas por campo.** Se descartó: más simple y predecible exigir un solo producto.
- **Responder a la selección sin relacionar.** Se descartó: sería una segunda forma de la respuesta común, con
  adjuntos sin ticket de origen.
- **Un bucle de pedidos de a uno desde el panel.** Se descartó: la API tiene que ofrecer lo mismo que el panel
  (ADR-0016) y el resultado por ticket se arma en un solo lugar.
