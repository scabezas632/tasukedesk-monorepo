# ADR-0186: El portal de la academia no tiene columna lateral

- Estado: Aceptada (2026-12-31)
- Implementación: Completa
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31: el portal deja la columna del curso. El contenido del curso va en el panel que está
  al lado del video, y es lo que se ve primero.
- Modifica a: [ADR-0170](0170-academia-para-clientes.md) (§8: en el portal, «Mis certificados» es parte de «Mi avance»), [ADR-0176](0176-portal-de-la-academia.md) (§3: la portada ya no queda al costado de cada página) y
  [ADR-0181](0181-titulo-sobre-el-video-del-articulo.md) (el panel junto al video suma el contenido del curso, y «Ampliar» deja de existir)
- Relacionada con: [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (cursos con secciones)

**En resumen:** la parte de color del portal pasa del costado a la parte de arriba. En una lección, los pasos del curso están al lado
del video, o al lado del texto si no hay video.

## Contexto

La columna lateral muestra el curso en todas las páginas. En una pantalla de 1440 px ocupa el 29 % del ancho. Tiene sentido en una
lección, pero al buscar o al leer un artículo suelto compite con lo que la persona vino a hacer: tiene el botón más llamativo y marca
un paso que no es el que está en pantalla.

Se compararon tres maneras de mostrar los pasos:

| Manera | Quién la usa | Por qué sí o por qué no |
|---|---|---|
| Lista fija al costado | The Odin Project, web.dev, Open edX | Le quita ancho a todas las páginas |
| Lista que se abre con un botón | Microsoft Learn, Trailhead | Lo escondido se usa menos, y al abrirse tapa el video |
| Un panel con pestañas al lado del video | Udemy, según su ayuda | Usa un lugar que el portal ya tiene |

## Decisión

- **Ninguna página del portal tiene columna lateral.** El menú va arriba, a todo el ancho, y el nombre o el logo de la academia
  lleva al inicio. El inicio, el curso, la ruta, el curso terminado y el examen tienen su parte de color debajo del menú, y su
  contenido sigue debajo de ella.
- **El tamaño del texto y «Salir» van en un menú plegado,** en la esquina superior derecha y a cualquier ancho. El botón son tres puntos sin
  texto a la vista; un lector de pantalla lo anuncia como «Opciones». En el portal esto reemplaza lo que decía el ADR-0175 §4, que dejaba el
  tamaño a la vista. Dentro de un producto no cambia.
- **En una lección, el curso es una franja:** su nombre, que lleva a la página del curso, «Paso 2 de 5» y la barra de avance.
- **Al lado del video hay un panel con dos pestañas.** «Contenido del curso» está abierta al entrar a cada lección. «Lo que dice el
  video» es la segunda.
  - Sin subtítulos no hay pestañas: se ve solo el contenido.
  - Fuera de un curso se ve solo lo que dice el video, como hasta ahora.
  - Donde no hay ancho, el panel va debajo del video con una altura limitada, y se desplaza por dentro.
- **El contenido del curso** agrupa los pasos por sección y marca el actual, los terminados y cuánto dura cada uno. Se puede abrir
  cualquiera: el orden guía y no bloquea.
- **Cada paso dice qué es:** «Lectura», «Video» o examen, con su ícono y cuánto toma. También lo dicen los temas, la búsqueda y la propia
  lección, y un video se marca «como visto». La API lo entrega en cada artículo (`hasVideo`). Dentro de un producto no cambia nada.
- **«Expandir video»** esconde el panel entero. El navegador recuerda la elección, como hasta ahora.
- **En una lectura,** el contenido del curso va en la columna derecha, arriba del índice del artículo.
- **En un teléfono hay una línea arriba y una abajo.** Suman 122 px; antes las barras fijas ocupaban 185 px.
  - Las páginas del menú van al pie de la ventana. Arriba quedan el nombre de la academia y los tres puntos.
  - En una lección esa barra no está. Arriba van la vuelta al curso, «Paso 2 de 5» y «Pasos», que abre el contenido del curso. Abajo va
    solo el botón que sigue.
  - Quién ve lo que se completa se dice arriba del artículo y no al pie, siempre antes de completarlo (ADR-0170 §10).
- **La bienvenida dice qué hay adentro:** respuestas, cursos y certificados. Cursos y certificados se nombran solo si hoy hay alguno
  publicado, y el video, solo si un curso tiene uno. Nunca dice cuáles ni cuántos, porque la lee cualquiera.
  - El botón para entrar usa el color de la marca, o el más parecido donde su texto se lee con un contraste de 4,5:1.
  - En un teléfono, el botón va antes que la lista.
- **«Mi avance» junta lo que cada persona tiene,** en lugar de «Mis certificados». Está en el menú desde que hay un curso, una ruta o un
  certificado, y muestra, en este orden:
  - Los cursos en marcha, cada uno con su avance y «Seguir», que abre el paso que sigue.
  - Las rutas empezadas, con sus cursos y cómo va cada uno. La API entrega qué cursos tiene cada ruta (`courseIds`).
  - Los certificados. Primero los que ya tiene y después los que va a entregar un curso en marcha, con cuántos pasos le faltan.
  - Los cursos completados.
  - Al pie dice quién ve lo que se completa. No hay rachas, puntos ni comparaciones con otras personas (ADR-0170 §8).
- **Un artículo puede terminar en la pantalla que explica,** con «Hazlo ahora» ([ADR-0189](0189-de-un-articulo-a-la-pantalla-que-explica.md)).
- **«Ampliar» y «Reducir» desaparecen:** plegaban una columna que ya no existe.

## Consecuencias

- El video y el texto ganan ancho en todas las páginas.
- Lo que dice el video queda a un clic en las lecciones de un curso.
- La academia incrustada en un producto no cambia: la decisión es solo del portal.
- No cambian los datos. Para la bienvenida, el portal lee qué cursos hay publicados cada vez que alguien abre la página sin sesión.

## Alternativas

- **Dejar la columna solo en las lecciones.** El video perdería el ancho que hoy ya tiene en disputa con lo que dice.
- **Abrir los pasos con un botón.** Se dibujó y se descartó: queda escondido lo que más orienta.
