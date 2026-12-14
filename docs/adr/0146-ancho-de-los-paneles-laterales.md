# ADR-0146: Ancho de los paneles laterales

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-14 pidió poder cambiar el ancho del panel lateral del ticket y de
  los demás paneles laterales. Los límites, el teclado y dónde se recuerda el ancho (§2 a §4) son decisiones técnicas de
  la implementación.
- Fecha: 2026-12-14
- Modifica: [ADR-0068](0068-vista-ampliada-del-ticket.md) (descartaba un separador arrastrable entre la lista y el
  detalle)
- Relacionada con: [ADR-0088](0088-editor-visual-del-flujo-estilo-pizarra.md) y
  [ADR-0099](0099-borrador-sellos-y-etiquetas-de-la-pizarra.md) (el panel lateral de la pizarra del flujo),
  [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (preferencias de cada navegador),
  [ADR-0117](0117-tamano-del-panel-del-widget.md) (el mismo gesto en el widget)

## Contexto
El ticket abierto junto a la lista mide siempre 28,75rem. La ADR-0068 agregó «Ampliar», que le da todo el espacio y
oculta la lista, y descartó un separador arrastrable: había que guardar un número, manejarlo con teclado y probar los
anchos intermedios, y no resolvía por sí solo que la cabecera empujara la conversación.

«Ampliar» resolvió ese problema, pero no hay término medio: quien quiere leer mejor un ticket sin perder de vista la
lista no puede. Las razones del descarte eran de costo, y hoy es menor: la lista ya se adapta a su propio ancho
(consultas de contenedor) y el widget ya tiene un gesto igual (ADR-0117).

## Decisión

### 1. Qué paneles
Se cambia el ancho de los paneles que se abren al lado de un contenido, desde el borde que los separa:

- el ticket abierto junto a la lista o el tablero (desde 80rem);
- la columna lateral del ticket ampliado (ADR-0068 §2);
- el panel lateral de la pizarra del flujo (desde 64rem).

Donde el panel no está al lado (el teléfono, el ticket en lugar de la lista, la hoja inferior de la pizarra) no hay borde
que arrastrar y nada cambia. Las columnas fijas de una página, como las vistas previas del formulario y del widget, no
son paneles que se abren y conservan su ancho.

### 2. Límites
- Cada panel tiene un mínimo: 24rem el ticket junto a la lista, 22rem la columna del ticket ampliado y 18rem el panel de la
  pizarra.
- El contenido de al lado conserva siempre 30rem, así la lista se sigue leyendo como lista.
- El ancho elegido no se pierde en una ventana más chica: se recorta al mostrarlo y vuelve al agrandarla.
- Mientras nadie elige un ancho, cada panel abre con el de siempre.

### 3. Puntero y teclado
- El borde es un separador (`role="separator"`) enfocable, con nombre, valor y límites. A diferencia de la manija del
  widget, que cambia dos ejes, aquí hay un solo eje y el patrón corresponde.
- Se arrastra con mouse, lápiz o dedo. Un clic sin mover no cambia nada. `Escape`, o un gesto que el navegador cancela,
  devuelve el ancho anterior sin cerrar el ticket ni la pizarra.
- Izquierda y derecha lo mueven 1rem (4rem con Mayús), Inicio y Fin lo llevan a sus límites, y un doble clic o Intro lo
  devuelven al ancho inicial. Inicio no es «ancho inicial», como en el widget, porque en un separador lleva al mínimo.

### 4. Este navegador lo recuerda
El ancho se guarda al soltar, en `localStorage`, con una clave por panel (`tasuke.panel-width.<panel>`) y en rem. Depende
de la pantalla y no de la persona: por eso es por navegador, no por agente, y no viaja a la API. Si el navegador niega el
almacenamiento, el panel abre con su ancho inicial la próxima vez.

## Consecuencias
- Un componente nuevo, `UiResizeHandle`, resuelve los tres paneles; un panel lateral nuevo lo usa sin escribir lógica.
- Solo cambia el panel de agentes: no hay endpoint, contrato ni dato nuevo.
- «Ampliar» y «Reducir» siguen igual, y cada disposición recuerda su propio ancho.

## Alternativas descartadas
- **Anchos fijos (angosto, normal, ancho):** más simples de probar, pero agregan un control a una barra que ya está llena
  y no es lo que se pidió.
- **Guardar el ancho en las preferencias de la cuenta (ADR-0102):** seguiría al agente entre equipos, pero un ancho
  elegido en un monitor grande no le sirve en una notebook.
- **`resize: horizontal` de CSS:** no necesita código, pero la manija queda en la esquina inferior derecha del panel, no
  funciona con teclado y no recuerda el ancho.
