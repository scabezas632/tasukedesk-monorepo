# ADR-0081: Menú contextual del ticket en la bandeja

- Estado: Aceptada (2026-10-23)
- Implementación: Completa
- Fecha: 2026-10-23
- Decidida por: el dueño del producto (pedido del 2026-10-23: un menú por ticket en la tabla y en el kanban, con las
  tres formas de abrirlo)
- Modificada por: [ADR-0083](0083-asignado-y-estado-desde-la-lista.md) (el menú gana «Asignar a ›»; asignado y estado
  desde la celda)
- Modifica: [ADR-0064](0064-vista-kanban-de-la-bandeja.md) §7 (el botón «Mover a…» de cada tarjeta pasa a ser
  «Cambiar estado» dentro del menú del ticket)
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados, flujo y sus versiones),
  [11](../11-oportunidades-y-paridad.md)

## Contexto
Las filas de la tabla de la bandeja y las tarjetas del kanban son enlaces al ticket. El panel no tenía ningún menú
contextual: el clic derecho mostraba el del navegador, y cambiar el estado de un ticket desde la lista solo era posible
en el kanban, arrastrando la tarjeta o con su botón «Mover a…» (ADR-0064 §7). En la tabla había que abrir el detalle.

## Decisión

### 1. Un menú por ticket, igual en la tabla y en el kanban
Cada fila de la tabla y cada tarjeta del kanban tienen el mismo menú, con estas acciones:

- **Abrir** y **Abrir en otra pestaña**.
- **Copiar URL** (la URL absoluta del ticket en el panel) y **Copiar número** (por ejemplo `OBRRR-12`). El copiado
  avisa si salió bien o si falló.
- **Cambiar estado ›**, un submenú con los estados a los que el ticket puede pasar.

Como el menú reemplaza al del navegador, conserva las dos acciones que un enlace ofrecía ahí: abrir en otra pestaña y
copiar la URL.

### 2. Tres formas de abrirlo, el mismo menú
- **Clic derecho** sobre la fila o la tarjeta, en el punto del puntero. **Shift + clic derecho** deja el menú del
  navegador.
- **Botón «⋯»** en la fila o la tarjeta, alcanzable con el teclado; también **Shift+F10** o la **tecla de menú** con la
  fila o la tarjeta enfocada (WCAG 2.2 AA). El foco entra al menú, las flechas, Inicio, Fin y Escape funcionan como en
  todos los menús del panel, y al cerrarse el foco vuelve al enlace del ticket.
- **Toque largo** en pantallas táctiles (medio segundo). Si el dedo se mueve, no es un toque largo y la lista sigue
  desplazándose; el toque que lo termina no abre el ticket.

Con un ticket abierto al lado de la lista, la tabla es angosta: el botón «⋯» no ocupa columna, se superpone al final de
la fila y aparece al pasar el puntero, con el foco o mientras su menú está abierto.

### 3. Cambiar estado: las mismas reglas que el kanban
«Cambiar estado» es una transición del flujo, como arrastrar una tarjeta (ADR-0064 §4):

- Lista solo los destinos de la versión del flujo del ticket que salen de su estado, hacia estados no archivados.
- Mueve por la misma ruta y el mismo caso de uso que el detalle (`POST /api/tickets/:id/transitions`). Las condiciones
  y los validadores los evalúa solo la API (regla de oro 9).
- No hay movimientos optimistas: el ticket espera la respuesta de la API. El resultado se anuncia en una región
  `aria-live`; un rechazo se muestra con el texto de su motivo. En el kanban el rechazo queda en la tarjeta, como
  antes; en la tabla, como aviso de error, porque una fila no tiene dónde mostrarlo.
- Un ticket descartado o cerrado (`CLOSED`) no se mueve: el submenú lo dice en palabras, y su tarjeta no se puede
  arrastrar.

### 4. Cambio a ADR-0064 §7
El botón «Mover a…» de cada tarjeta deja de existir. Su función, mover sin arrastrar con el teclado o en el celular, la
cumple «Cambiar estado» del menú del ticket, con los mismos destinos, la misma ruta y el mismo anuncio. Arrastrar una
tarjeta sigue igual. El resto del §7 (navegación con teclado, mobile) no cambia.

## Consecuencias
- La tabla gana el cambio de estado sin abrir el detalle, con las mismas garantías que el kanban.
- Mover una tarjeta sin arrastrar pide un paso más que antes: abrir el menú y entrar a «Cambiar estado».
- El clic derecho sobre un ticket ya no muestra el menú del navegador, salvo con Shift.
- En Android, una tarjeta arrastrable puede empezar un arrastre en lugar del toque largo; queda por probar en un
  dispositivo real.

## Fuera de alcance
- Cambiar el asignado desde la lista. (Modificado por [ADR-0083](0083-asignado-y-estado-desde-la-lista.md): el menú gana
  «Asignar a ›», y la fila y la tarjeta tienen selectores de asignado y estado.)
- La búsqueda de texto en los tickets.

## Alternativas consideradas
- **Mantener «Mover a…» junto al menú.** Se descartó: serían dos botones por tarjeta para lo mismo.
- **Solo clic derecho.** Se descartó: no es accesible con teclado ni existe en pantallas táctiles.
