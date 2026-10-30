# ADR-0083: Asignado y estado desde la lista de la bandeja

- Estado: Aceptada (2026-10-23)
- Implementación: Completa
- Fecha: 2026-10-23
- Decidida por: el dueño del producto (pedido del 2026-10-23: cambiar el asignado y el estado directamente en la tabla
  y en el kanban, desde la celda y desde el menú del ticket; la tarjeta del kanban no gana un selector de estado)
- Modifica: [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md) («Fuera de alcance»: cambiar el asignado desde
  la lista deja de estarlo; el menú del ticket gana «Asignar a ›»)
- Relacionada con: [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (quién puede asignar),
  [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (kanban; su §6 no cambia)

## Contexto
Desde ADR-0081 el estado de un ticket se cambia desde la lista con «Cambiar estado ›» del menú del ticket, y en el kanban
también arrastrando la tarjeta. El asignado solo se cambiaba en el detalle. Los agentes ordenan la bandeja desde la
lista: abrir cada ticket para tomarlo o reasignarlo es un paso de más.

ADR-0063 §3 ya permite a cualquier agente con un rol en el producto del ticket asignarlo, a sí mismo o a otro agente
activo del producto, y quitar el asignado. La lista solo muestra tickets de los productos donde quien la mira tiene un
rol, así que la lista no necesita datos nuevos de la API para saber a quién ofrecer el cambio.

## Decisión

### 1. Desde la celda
- En la tabla, el sello de estado y la celda del asignado son botones: abren ahí mismo un selector.
- En la tarjeta del kanban, el asignado es un botón con el mismo selector. La tarjeta **no** gana un selector de estado:
  el estado lo dice la columna (ADR-0064 §6) y se cambia arrastrando o con «Cambiar estado ›» del menú.
- El selector de estado ofrece los mismos destinos que «Cambiar estado ›» (ADR-0081 §3).
- El selector de asignado ofrece «Asignarme» primero (si quien mira es agente activo del producto), después los
  agentes activos del producto y «Sin asignar», con el asignado actual marcado. Un asignado que ya no está activo se
  muestra, pero no se puede elegir. Son las mismas opciones que el selector del detalle.
- Los selectores se manejan con el teclado y no abren el ticket. El clic derecho, el toque largo y Shift+F10 siguen
  abriendo el menú del ticket.

### 2. Desde el menú del ticket
El menú del ticket (ADR-0081) gana «Asignar a ›», junto a «Cambiar estado ›», con las mismas opciones que el selector.
Es el camino del teclado y del celular. Solo un submenú está abierto a la vez.

### 3. Las mismas reglas que el detalle
- Asignar usa la misma ruta y el mismo caso de uso que el detalle (`PUT /v1/tickets/:id/assignee`). Quién puede asignar
  y a quién lo decide solo la API (ADR-0063 §3; reglas de oro 3 y 9).
- Un ticket descartado o cerrado no ofrece el cambio: su estado y su asignado quedan como texto.
- No hay cambios optimistas: la lista espera la respuesta y después se vuelve a leer. El resultado se anuncia en la
  misma región `aria-live` que los movimientos; un rechazo (403, 409, 422) se muestra con el texto de su código, como
  aviso de error en la tabla y en la tarjeta en el kanban.
- Las filas de derivaciones no tienen estos selectores: asignar una derivación sigue otra regla.

## Consecuencias
- Tomar o reasignar un ticket ya no obliga a abrirlo.
- La API, los contratos y el SDK no cambian.
- La fila y la tarjeta tienen más controles; en la tabla angosta, con un ticket abierto al lado, no ganan columnas.
- Un arrastre que empieza sobre el asignado de una tarjeta puede arrastrar la tarjeta, como con el botón «⋯».

## Alternativas consideradas
- **Solo en el menú.** Se descartó: un clic más para la acción más frecuente al ordenar la bandeja.
- **Solo en la celda.** Se descartó: en el celular la celda del asignado es chica, y el menú es el camino del teclado.
- **Selector de estado en la tarjeta del kanban.** Se descartó: repetiría el estado que ya muestra la columna.
- **Permisos por ticket en la lista de la API.** No hacen falta mientras la regla para ver la lista y la regla para
  asignar sean la misma (ADR-0063).
