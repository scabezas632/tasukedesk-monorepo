# ADR-0100: Paleta oscura «Sumi y añil» del panel

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-05
- Aceptada: 2026-11-05 (dueño del producto, elegida entre tres maquetas del tema oscuro)
- Modifica: [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (§8: los valores oscuros del panel y la acción)
- Modificada por: [ADR-0160](0160-colores-del-panel-que-se-distinguen.md) (los valores oscuros del panel del ticket, lo que flota, la línea, dos cintas, los sellos nuevo y resuelto, la nota y el aviso)

## Contexto
El tema oscuro de ADR-0097 tradujo los colores del tema claro, pero no su metáfora. El tema claro es una agenda de trabajo:
papel, cinta washi y sellos hanko. El oscuro quedó con fondos azul marino (`#12172b`, `#1c2340`) y una acción lavanda pastel
(`#a5b4fc`, el indigo-300 de Tailwind). El lavanda se repetía también en el foco, los bordes, dos sellos y la tinta atenuada.
El dueño del producto lo encontró genérico, con el aspecto típico de una interfaz hecha por IA.

Además, `--color-action` servía a la vez de relleno de lo que se puede presionar y de color de enlaces y líneas. Un solo
valor no puede cumplir las dos cosas en oscuro: un relleno que lleve texto blanco a 4.5:1 es demasiado oscuro para leerse
como texto sobre una superficie oscura.

## Decisión

### 1. Un escritorio de noche
Los fondos son tinta sumi cálida en lugar de azul marino, y la tinta es un blanco washi. El índigo (*ai*) queda solo para el
riel, la fila elegida y lo que se puede presionar. El riel se distingue del lienzo por su tono, un índigo detrás de fondos
cálidos, y ya no por ser el escalón más oscuro. Las capas siguen siendo superficies más claras de la misma tinta, del lienzo
a lo que flota sobre la página.

**El lienzo oscuro ya no se tiñe hacia el índigo.** Ese tinte pertenece solo al tema claro. Las sombras oscuras pasan a un
casi negro cálido de la misma tinta (`rgb(8 6 4 / …)`), nunca negro puro.

### 2. Valores
| Papel | Antes | Ahora |
|---|---|---|
| Lienzo (`--color-ground`) | `#12172b` | `#161412` |
| Superficie (`--color-surface`) | `#1c2340` | `#201d1a` |
| Panel del ticket (`--color-surface-pane`) | `#222a4b` | `#26221e` |
| Lo que flota (`--color-surface-pop`) | `#293257` | `#2e2a25` |
| Hundido (`--color-surface-sunken`) | `#171d36` | `#1b1916` |
| Fila elegida (`--color-selected`) | `#2c3768` | `#2b2c3a` |
| Línea (`--color-line`) | `#2f3759` | `#3b362f` |
| Borde tenue (`--color-line-tint`) | `rgb(180 191 253 / 0.1)` | `rgb(236 230 220 / 0.08)` |
| Borde de control (`--color-line-strong`) | `#8591b6` | `#8c8376` |
| Tinta (`--color-ink`) | `#e8eaf4` | `#ece6dc` |
| Tinta atenuada (`--color-ink-muted`) | `#b3bbd2` | `#b9b0a3` |
| Riel (`--color-rail`) | `#0c1130` | `#101a3d` |
| Tinta del riel (`--color-rail-ink`) | `#f1f3fb` | `#eef1fb` |
| Tinta atenuada del riel (`--color-rail-muted`) | `#b4bffd` | `#aab6e8` |
| Acción (`--color-action`) | `#a5b4fc` | `#4a5bd8` |
| Acción bajo el puntero (`--color-action-hover`) | `#c0cbfd` | `#3f4fc4` |
| Tinta sobre la acción (`--color-action-ink`) | `#12172b` | `#ffffff` |
| Texto de acción (`--color-action-text`, nuevo) | — | `#9aa8ff` |
| Foco (`--color-focus`) | `#c0cbfd` | `#9aa8ff` |
| Sello abierto (`--seal-open`) | `#b4bffd` | `#9aa8ff` |
| Sello en espera (`--seal-hold`) | `#b4bccb` | `#c4b79c` |
| Sello cerrado (`--seal-closed`) | `#b7bfdc` | `#9c958a` |

Se derivan de estos valores: el riel bajo el puntero, la página actual, los divisores y bordes del riel (el lavanda pasa a
`rgb(170 182 232 / …)`), el velo de los diálogos (`rgb(8 7 6 / 0.66)`), el gris de lo bloqueado (`#2a2723`), las sombras y
el trazo del chevrón (`#b9b0a3` y `#eef1fb` en el riel).

### 3. Un token para el texto de acción
`--color-action-text` es el color de acción cuando es texto o una línea fina sobre una superficie: un enlace, una pestaña,
un botón discreto o de enlace, el borde de un botón secundario, el cursor de escritura, las flechas y anclajes de la pizarra.
`--color-action` queda para las áreas llenas: el botón de acción, la selección de texto, las casillas marcadas, el enlace de
salto y el punto de un extremo de la pizarra. En claro, `--color-action-text` es `var(--color-action)`, así que el tema
claro no cambia. La regla del índigo presionable sigue igual: los dos tokens marcan solo lo que se puede presionar.

La acción llena tiene texto blanco a 5.56:1. Bajo el puntero se oscurece (`#3f4fc4`, 6.72:1) en lugar de aclararse, porque
un relleno más claro perdería el contraste del texto blanco.

### 4. Lo que no cambia
- La cinta de prioridad (`--triage-*`), la nota interna (papel y cinta), el borde coral de la página actual y los sellos
  nuevo, en espera y resuelto.
- Los fondos de error, aviso y hecho, y las marcas de etiqueta.
- **El tema oscuro del widget no cambia en esta decisión.** Sigue con los valores de ADR-0097.
- El tema claro del panel.

## Contrastes
Lo fijan `contrast.spec.ts`, `layers.spec.ts` y `dark-theme.spec.ts`. Los pares más ajustados de la paleta nueva:

- La acción llena mide 3.02:1 sobre la superficie y **2.56:1 sobre la capa que flota** (diálogos y menús). Se acepta porque su
  texto blanco (5.56:1) la identifica.
- El anillo de foco (`#9aa8ff`) mide 2.49:1 contra la acción llena, pero se dibuja a `--focus-offset` del control y queda
  sobre la capa, donde mide 6.18:1 o más (fila elegida). Dos pruebas lo sostienen. `contrast.spec.ts` lee todas las hojas
  de estilo del panel: ninguna regla de foco cuyo sujeto nombre una clase de una regla con relleno de acción (o el bloque BEM
  de su modificador), bajo cualquier ancestro, o no nombre ninguna clase, acerca el anillo con un desplazamiento nulo o
  negativo ni con una sombra interior. No ve una clase que una plantilla agregue junto a la del relleno; para eso,
  `design.spec.ts` lee en el navegador el anillo calculado de cada control con relleno de acción del catálogo.
- El texto de acción mide 6.18:1 o más en todas las capas.
- La palabra del sello cerrado mide 4.65:1 sobre la fila elegida, y el borde de control 3.69:1.
- Las palabras de un aviso (toast) pasan a ser la superficie base sobre la tinta (13.51:1), porque la tinta sobre la acción
  ahora es blanca. Las lleva `--color-toast-ink`, un alias de la superficie escrito en `:root`: se resuelve allí, así que una
  capa que cambia `--color-surface` para sí misma (un diálogo, el panel del ticket) no lo alcanza.
- El foco fuera del riel es `--color-focus-on-surface`. La lista de la campana, que vive en el riel y flota sobre la página,
  vuelve a ese foco en lugar de usar el color de acción.

## Consecuencias
- Cada uso de la acción como texto o línea tiene que elegir `--color-action-text`. Un uso nuevo que se quede con
  `--color-action` se lee a 3:1 en oscuro.
- La nota interna, sobre fondos cálidos, se separa de un mensaje público por su borde, su cinta y su rótulo, más que por el
  color de su papel (1.22:1 contra el panel del ticket).
- El widget y el panel tienen paletas oscuras distintas hasta que una decisión lleve esta al widget.

## Alternativas descartadas
- **Kokuban (pizarra verde) y Aizome (índigo teñido):** maquetas de la misma revisión. El dueño del producto eligió Sumi y añil.
- **Un solo índigo claro para relleno y texto:** es la paleta anterior, que deja la acción pastel y repite el lavanda.
- **Aclarar la acción bajo el puntero:** `#5566e0` deja el texto blanco en 4.81:1, demasiado cerca del límite.
