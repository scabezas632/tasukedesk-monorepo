# ADR-0187: El buscador de la academia encuentra cursos y lo que dicen los videos

- Estado: Aceptada (2026-12-31)
- Implementación: Completa
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31, al aprobar el rediseño del portal
- Modifica a: [ADR-0170](0170-academia-para-clientes.md) (§8: el buscador encuentra también cursos y lo que dice un video)
- Relacionada con: [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (cursos),
  [ADR-0179](0179-un-video-por-articulo.md) (§5: los subtítulos) y [ADR-0186](0186-portal-sin-columna-lateral.md) (el rediseño del portal)

**En resumen:** quien busca «presupuesto» encuentra el curso de presupuestos, los artículos que lo nombran y el segundo exacto en que un
video lo dice.

## Contexto

El buscador leía solo el título, el resumen y el texto de los artículos. Quedaban afuera dos cosas:

- **Los cursos.** Buscar el nombre exacto de un curso no lo encontraba.
- **Lo que dicen los videos.** Los subtítulos ya están guardados, con la hora de cada línea, y nadie los buscaba.

## Decisión

- **La respuesta trae hasta tres cursos y hasta veinte artículos**, cada lista con lo mejor primero.
- **Un curso se encuentra** por su título, su descripción, los títulos de sus secciones y para quién es, en ese orden de importancia. Uno
  que hoy no tiene nada para leer no aparece.
- **Un artículo se encuentra también por lo que dice su video.** Esas palabras valen poco: quien habla dice mucho más que el tema del
  artículo. Un artículo que lo tiene escrito va antes que uno que solo lo dice en el video.
  - `moment` dice en qué segundo empieza la línea y qué dice. Va solo si ni el título ni el resumen dicen ya lo buscado.
  - Cuentan solo los subtítulos del video que el artículo tiene hoy, en el idioma en que se ofrece.
- **Cada artículo dice dónde está:** su tema, o el alias en un grupo, y qué paso es de un curso. Si está en varios cursos, se dice el que la
  persona tiene en marcha.
- **El inicio de la academia nombra los tres primeros artículos de cada tema**, por título, además de cuántos hay.
- **El portal muestra todo eso; la academia dentro de un producto, solo el momento del video.** En las dos, abrir un artículo que se encontró por
  su video lo empieza en ese segundo.
- **Lo que dicen los videos cuenta solo en el buscador.** Las sugerencias antes de un ticket y la lista de «Insertar artículo»,
  que usan los agentes, siguen leyendo solo lo escrito.

## Privacidad

No cambia nada de lo que ya valía (ADR-0170 §11). Lo que se busca viaja en el cuerpo de la petición, se compara en la memoria de la API y
no llega a la base de datos, a un registro ni a la dirección de la página. A la base de datos se le piden subtítulos por su id.

## Consecuencias

- La API guarda en memoria los subtítulos publicados, hasta cinco millones de caracteres. Son unos 500 videos de diez minutos y unos 60 MB.
  Lo que pase de ahí se vuelve a leer en cada búsqueda.
- Con mil artículos y mil videos de diez minutos, comparar tardó entre 12 y 19 ms, medido el 2026-12-31. La primera búsqueda después de
  arrancar la API tarda más, porque lee los subtítulos.
- Unos subtítulos nunca cambian: corregirlos crea otros. Por eso no hay nada que avisar ni que borrar de esa memoria.
- Los campos se agregan a `POST /v1/me/article-search` y a `GET /v1/me/academy`. Quien ya los usa no tiene que cambiar nada.
- La academia dentro de un producto muestra solo artículos, como antes. Encuentra más, porque ahora cuentan los videos, y bajo el título
  de esos dice en qué momento lo dice el video.

## Alternativas

- **Guardar las palabras de los videos en la base de datos y buscar allí.** Lo que un cliente busca llegaría a la base, que puede dejarlo en
  su registro de consultas lentas.
- **Dar a las palabras del video el mismo valor que a las del texto.** Un video de diez minutos nombra muchas cosas de paso, y taparía al
  artículo que trata de eso.
