# ADR-0068: Vista ampliada del ticket

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-18)
- Fecha: 2026-10-18
- Modificada por: [ADR-0146](0146-ancho-de-los-paneles-laterales.md) (el separador arrastrable que aquí se descartó)
- Relacionada con: [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio
  de trabajo completo), [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (§1: la disposición de la bandeja en la
  dirección y en la memoria del navegador; §7: el teclado), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md)
  (el área «Actividad» y la vista recordada por agente)

## Contexto
En una pantalla ancha (desde 80rem) el detalle del ticket se abre en un panel de 28,75rem al lado de la lista; por
debajo de ese ancho el detalle reemplaza a la lista. El panel lateral sirve para recorrer la bandeja (la lista sigue a
la vista y ▲ ▼, `j` y `k` pasan al ticket vecino), pero es estrecho para trabajar un ticket largo:

- La cabecera (número, asunto, cliente y los datos del ticket: tema, equipo, prioridad, asignado y estado), los avisos
  y el panel de derivaciones ocupan buena parte de la altura antes del primer mensaje.
- El área «Actividad» (ADR-0067), con mensajes, notas y hechos, y los redactores de respuesta y nota comparten esas
  28,75rem: un mensaje largo o una tabla pegada por el cliente se leen en líneas muy cortas.
- En una pantalla ancha el resto del espacio lo ocupa la lista, que mientras se trabaja un ticket no se mira.

## Decisión

### 1. «Ampliar» y «Reducir» en la misma ruta
- En una pantalla ancha, la barra del detalle ofrece **«Ampliar»**: el detalle toma todo el espacio de trabajo y la
  lista se oculta. En la vista ampliada el mismo control dice **«Reducir»** y devuelve el detalle al panel lateral.
- Es la misma ruta (`/:vista/:id`), no una página nueva. La dirección lleva **`full=1`** junto a los filtros y a la
  disposición de la bandeja, así que un enlace o un marcador abre el ticket ampliado.
- El panel recuerda la última elección de **cada agente en ese navegador**, como la vista de «Actividad»
  (ADR-0067 §1): es una comodidad, no una preferencia de la cuenta. Si el navegador no deja guardarla, el panel se abre
  como siempre.
- **La dirección manda**: con `full=1` el ticket se abre ampliado aunque el agente haya elegido el panel lateral; sin
  `full` en la dirección vale la memoria y, si no hay, el panel lateral. «Reducir» quita `full` de la dirección.

### 2. Dos columnas
Ampliado, el detalle se reparte en dos columnas bajo la barra:

- **Izquierda, la más ancha:** el selector de «Actividad», el área «Actividad» (conversación, historial o todo) y los
  redactores de respuesta y nota, que es donde se lee y se escribe.
- **Derecha:** la cabecera (número, asunto, cliente y los datos del ticket cambiados en su sitio), los avisos (datos
  desactualizados, solo lectura, dirección rebotada) y el panel de derivaciones. La columna queda fija mientras la
  izquierda se desplaza, y se desplaza sola si no cabe.
- La barra no cambia: la salida, «Derivar», «Más acciones», ▲ ▼, «Reducir» y cerrar.

### 3. Por debajo de 80rem nada cambia
El detalle ya reemplaza a la lista y usa todo el ancho: no se ofrece «Ampliar» ni se añade nada a la barra, que en el
teléfono debe seguir en una sola fila. Un `full=1` en la dirección no tiene efecto ahí; vuelve a valer al ensanchar la
ventana.

### 4. Navegación
- ▲ ▼, `j` y `k` y el gesto de deslizar pasan al ticket vecino **sin salir de la vista ampliada**: la dirección del
  ticket siguiente conserva `full=1` y los filtros.
- La lista oculta sigue cargada para saber cuál es el ticket vecino, en la tabla y en el tablero (ADR-0064 §7).
- Cerrar (la X o `Escape`) vuelve a la lista. La elección queda: el siguiente ticket que se abra se abre ampliado
  hasta que el agente pulse «Reducir».

## Consecuencias
- Quien trabaja un ticket largo lo lee a todo el ancho y ve sus datos y sus derivaciones al lado, sin perder la
  navegación de la bandeja.
- Solo cambia el panel: no hay endpoint, contrato ni dato nuevo; la memoria vive en el navegador con una clave por
  agente.
- El detalle tiene dos disposiciones (panel y dos columnas) con los mismos componentes; un componente nuevo del detalle
  debe decidir en qué columna va.
- Se actualizaron [08](../08-roadmap.md) y [17](../17-notas-de-version.md) y la skill `frontend-clients`.

## Alternativas descartadas
- **Una página propia `/tickets/:id`:** daría una dirección estable del ticket fuera de la bandeja, pero pierde la
  lista que da ▲ ▼ y duplica el detalle en otra ruta. Puede llegar después (por ejemplo, para enlaces desde avisos o
  desde otra herramienta), y entonces abriría esta misma vista ampliada.
- **Un separador arrastrable entre la lista y el detalle:** da cualquier ancho, pero exige guardar un número por
  agente, manejarlo con teclado y probar cada ancho intermedio; no resuelve que la cabecera y las derivaciones empujen
  la conversación hacia abajo, que es lo que arreglan las dos columnas.
