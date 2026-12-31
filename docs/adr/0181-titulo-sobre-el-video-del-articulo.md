# ADR-0181: El título de un artículo va arriba de su video

- Estado: Aceptada (2026-12-29)
- Implementación: Completa
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29: el título va arriba del video en todos los lugares donde se lee el artículo.
- Ampliada el 2026-12-30, también por decisión suya: el video puede ocupar el lugar de lo que dice («Expandir video»).
- Modifica a: [ADR-0179](0179-un-video-por-articulo.md) (§2 y §4: hoy el video va arriba de todo)
- Modificada por: [ADR-0186](0186-portal-sin-columna-lateral.md) (el panel junto al video suma el contenido del curso, y «Ampliar» deja de existir)
- Relacionada con: [ADR-0176](0176-portal-de-la-academia.md)

**En resumen:** el orden de un artículo pasa a ser **título, resumen, video y texto**.

## Contexto

Con el video arriba de todo hay que mirar debajo para saber de qué trata. Quien usa un teclado o un lector de pantalla empieza en
el título, así que el video dibujado encima quedaba antes en la pantalla y después en la lectura.

## Decisión

- **El orden es el mismo en todas partes:** la academia, su portal, el panel de ayuda del widget, «Como lo ve el cliente», las
  versiones publicadas y la página de quien solo lee en Dojo.
- **En Dojo el video se agrega y se cambia en ese lugar,** sobre la misma hoja, entre el resumen y el texto. Es una sola tarjeta
  para todos los idiomas: al pasar de uno a otro va con quien escribe.
- **En el portal de la academia, lo que dice el video va a su lado** (debajo, donde no hay ancho): las líneas de sus subtítulos con
  su momento. Presionar una reproduce el video desde ahí, y la que se está diciendo queda marcada. Está en el idioma de los
  subtítulos activados o, si no hay, en el de quien lee. Se pide al abrir el artículo, para poder leerla antes de ver el video; el
  video se sigue pidiendo solo al reproducirlo. Sin subtítulos no hay lista.
- **«Expandir video»,** en la barra del video del portal, esconde esa lista y el video ocupa su lugar; «Reducir video» la devuelve.
  El curso sigue a la vista en su columna. El video crece hasta donde sus controles caben en la ventana, y la página se mueve lo
  justo para que se vean. El navegador recuerda la elección. El botón está solo cuando la lista va al costado: debajo del video no
  hay lugar que ganar, así que ahí la lista se ve siempre.
- **«Ampliar»** pliega el curso que está al costado y deja la página entera al artículo; «Reducir» lo devuelve. Se puede usar
  junto con «Expandir video».
- **Lo demás del ADR-0179 sigue igual:** el video es opcional y uno solo, no empieza solo, se ve de borde a borde de la hoja y su
  espacio está reservado.

## Consecuencias

- Lo que se ve y lo que se lee en voz alta quedan en el mismo orden.
- Con un título largo, en un teléfono el video empieza más abajo.
- No cambia la API ni los datos: los artículos publicados se ven con el orden nuevo sin volver a publicarlos.

## Alternativas

- **Cambiarlo solo en el portal.** Habría dos órdenes para el mismo artículo, y Dojo mostraría uno solo.
- **Dejar el video primero,** como en el ADR-0179.
