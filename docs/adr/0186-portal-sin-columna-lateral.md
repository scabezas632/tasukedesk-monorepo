# ADR-0186: El portal de la academia no tiene columna lateral

- Estado: Aceptada (2026-12-31)
- Implementación: Parcial (la lección está completa; falta pasar arriba la portada del inicio, el curso, la ruta, el curso terminado y el examen)
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31: el portal deja la columna del curso. El contenido del curso va en el panel que está
  al lado del video, y es lo que se ve primero.
- Modifica a: [ADR-0176](0176-portal-de-la-academia.md) (§3: la portada ya no queda al costado de cada página) y
  [ADR-0181](0181-titulo-sobre-el-video-del-articulo.md) (el panel junto al video suma el contenido del curso, y «Ampliar» deja de existir)
- Relacionada con: [ADR-0170](0170-academia-para-clientes.md) (el orden guía y no bloquea),
  [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (cursos con secciones)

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

- **Ninguna página del portal tiene columna lateral.** El menú va arriba, a todo el ancho. El inicio, el curso, la ruta, el curso
  terminado y el examen tienen su parte de color debajo del menú, y su contenido sigue debajo de ella.
- **En una lección, el curso es una franja:** su nombre, que lleva a la página del curso, «Paso 2 de 5» y la barra de avance.
- **Al lado del video hay un panel con dos pestañas.** «Contenido del curso» está abierta al entrar a cada lección. «Lo que dice el
  video» es la segunda.
  - Sin subtítulos no hay pestañas: se ve solo el contenido.
  - Fuera de un curso se ve solo lo que dice el video, como hasta ahora.
  - Donde no hay ancho, el panel va debajo del video con una altura limitada, y se desplaza por dentro.
- **El contenido del curso** agrupa los pasos por sección y marca el actual, los terminados y cuánto dura cada uno. Se puede abrir
  cualquiera: el orden guía y no bloquea.
- **«Expandir video»** esconde el panel entero. El navegador recuerda la elección, como hasta ahora.
- **En una lectura,** el contenido del curso va en la columna derecha, arriba del índice del artículo.
- **«Ampliar» y «Reducir» desaparecen:** plegaban una columna que ya no existe.

## Consecuencias

- El video y el texto ganan ancho en todas las páginas.
- Lo que dice el video queda a un clic en las lecciones de un curso.
- La academia incrustada en un producto no cambia: la decisión es solo del portal.
- No cambia la API ni los datos.

## Alternativas

- **Dejar la columna solo en las lecciones.** El video perdería el ancho que hoy ya tiene en disputa con lo que dice.
- **Abrir los pasos con un botón.** Se dibujó y se descartó: queda escondido lo que más orienta.
