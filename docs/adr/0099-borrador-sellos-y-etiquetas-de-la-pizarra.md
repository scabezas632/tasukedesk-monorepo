# ADR-0099: Borrador a la vista, sellos y etiquetas de condición en la pizarra del flujo

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-05
- Aceptada: 2026-11-05 (dueño del producto, propuesta 12 de la revisión de diseño del panel)
- Modifica: [ADR-0088](0088-editor-visual-del-flujo-estilo-pizarra.md) (§2: las etiquetas de las flechas)
- Relacionada con: [ADR-0093](0093-pizarra-del-flujo-en-modal-con-posiciones-guardadas.md) (§1: la lista abre primero; §3: las
  posiciones guardadas), [ADR-0094](0094-anclajes-y-forma-de-las-flechas-de-la-pizarra.md) (anclajes y extremos de las
  flechas), [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (publicar el grafo completo)

## Contexto
ADR-0088 §2 etiqueta cada flecha con un resumen de sus condiciones o, si no tiene, con el nombre del estado de destino.
Con el flujo sembrado de siete estados, a 1440×900, eso daba 11 etiquetas: 5 caían sobre un estado y 3 pares se pisaban.
Las columnas dejaban 64 px para textos de hasta 131 px.

Además, con un cambio en el borrador la pizarra no lo decía ni ofrecía publicar. Mover un estado se guarda al instante y
un paso nuevo espera a la lista, sin que nada lo distinguiera. Los nombres se cortaban («Pendiente de comu…»), la
categoría se veía solo por color, el + medía 18 px y se achicaba con el zoom, y el extremo de una flecha medía 16 px, bajo
el piso de 24 px de `DESIGN.md`. En teléfono, 332 px de ayuda y botones iban antes del lienzo, y el formulario quedaba en
una franja de 112 px al pie.

## Decisión

### 1. El borrador se ve en la barra superior, y publicar sigue en la lista
La barra dice en palabras en qué versión se basa el borrador y cuántos cambios faltan publicar. Un paso añadido o
modificado se marca en su flecha con «Sin publicar», con un trazo más grueso. Un estado movido no cuenta como cambio: la
barra dice «Lugar guardado» hasta el siguiente cambio del borrador o hasta cerrar la pizarra.

«Revisar y publicar» cierra la pizarra y lleva a los cambios pendientes de la lista, sin publicar nada. No hay una segunda
vía para publicar: los problemas y el conflicto de versiones siguen en la lista. Sin cambios, el botón queda desactivado,
igual que «Publicar versión».

### 2. Las flechas solo nombran condiciones
**Esta decisión reemplaza la parte de ADR-0088 §2 que etiqueta una flecha con el estado de destino.** Una etiqueta dice qué
pide el paso. Una flecha sin condición no lleva etiqueta y hay que seguirla con la vista; su nombre accesible sigue
diciendo el origen y el destino. La única otra palabra sobre una flecha es «Sin publicar» (§1), que no nombra un destino.
Ese nombre también dice «sin publicar» y «para revisar» cuando corresponde, los dos si el paso está en ambas situaciones.

Ninguna etiqueta cae sobre un estado ni sobre otra etiqueta. Va en el medio de su flecha si está libre, si no en el primer
punto libre de la flecha, y si no en el lugar libre más cercano a su medio. Esto vale también para los productos con
posiciones guardadas, donde la etiqueta puede quedar un poco separada de su línea.

### 3. El nodo muestra el sello y el nombre entero
Cada estado lleva el sello de su categoría (`StatusSeal`), con su kanji además del color. El nombre nunca se corta: se parte
en líneas y el nodo crece hacia abajo si lo necesita, hasta los 100 caracteres que acepta el catálogo. El nodo mide 168×56 px
en vez de 156×48 px. Los productos con posiciones guardadas mantienen el mismo punto de cada estado, y con estados muy
juntos los recuadros más grandes pueden tocarse hasta que alguien los mueva.

### 4. Los objetivos no se encogen con el zoom
El + se dibuja de 24 px y tiene 44 px de zona activa en pantalla a cualquier zoom. Los extremos de una flecha elegida tienen
24 px de objetivo, también a cualquier zoom. Los anclajes de ADR-0094 no reciben foco y siguen con sus selectores en el
panel, que son la vía de teclado.

### 5. «Ajustar a la vista» solo cambia la vista
Reemplaza a «Tamaño original». Encuadra todo el dibujo con el zoom, sin pasar del 100 % ni bajar del mínimo, y desplaza la
vista para que el dibujo empiece en la esquina. No mueve ningún estado ni guarda nada.
Después de un encuadre, los botones de zoom vuelven a los pasos de 25 %, así que siempre se llega al 100 %.

### 6. El nuevo espaciado solo sirve a estados sin posición
El auto-layout separa más las columnas y las filas (320 px y 136 px de paso), para que quepa una etiqueta habitual entre dos
columnas. Sirve solo a los estados sin posición guardada (ADR-0093 §3): ningún producto cambia una posición guardada.

### 7. En teléfono, el lienzo es lo principal
Bajo los 48rem, antes del lienzo van dos filas de barra y una de herramientas. La versión base no se muestra, y siguen a la
vista los cambios sin publicar y «Revisar». «Añadir» agrupa «Nuevo estado» y «Nuevo paso». Bajo los 64rem, donde no cabe el
panel lateral, el formulario es una hoja que sube desde abajo sobre el lienzo.

### 8. La ayuda es un `UiFieldHelp`
El párrafo de ayuda pasa a «Cómo se usa», que se abre al presionarlo y nunca al pasar el puntero. En teléfono se ve solo el
ícono, con el mismo nombre accesible.

## Relación con otras decisiones
- **ADR-0088:** se modifica solo la etiqueta de §2. La lista sigue siendo la vía accesible y la que abre primero.
- **ADR-0093 y ADR-0094:** no se modifican. El lienzo sigue liso (Plain Canvas), sin cuadrícula ni puntos.

## Consecuencias
- Con el flujo sembrado, las etiquetas bajan de 11 a 2 sin cambios en el borrador, y ninguna cae sobre un estado.
- Hay que seguir con la vista una flecha sin condición para saber adónde llega.
- Con mucho zoom afuera el texto deja de leerse, y el + y su zona activa ocupan más parte del nodo.
- El ancho de los textos se estima sin navegador. Un nombre más ancho que su estimación se desborda de su recuadro, pero no
  se corta.

## Alternativas descartadas
- **Mantener el destino en las flechas sin condición:** con 64 px entre columnas no caben, y separar más las columnas no
  arregla los productos con posiciones guardadas.
- **Un botón de publicar en la pizarra:** obligaría a repetir allí los problemas y el conflicto de versiones.
