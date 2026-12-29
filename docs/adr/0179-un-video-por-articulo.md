# ADR-0179: Un solo video por artículo, con subtítulos y audio en cada idioma

- Estado: Aceptada (2026-12-29)
- Implementación: Completa
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29:
  - Un artículo lleva un solo video, y se sube fuera del cuadro de texto.
  - El cliente lo ve arriba de todo, con el texto debajo, como en las plataformas de cursos.
  - El diseño es el A de las tres propuestas: el video encabeza la hoja.
  - El video es el mismo en todos los idiomas. Cada idioma puede tener sus subtítulos y su audio, y las dos cosas entran ahora.
  - Los subtítulos se pueden generar solos con AWS. Es una configuración opcional, detrás de un adaptador.
  - AWS no usa los audios para mejorar su servicio (§7).
  - Los artículos de hoy no llevan videos, así que no se migra nada (§8).
- Modifica a:
  - [ADR-0170](0170-academia-para-clientes.md) (§1: hoy un video es una línea del texto, y entran hasta 10)
  - [ADR-0172](0172-articulos-en-varios-idiomas.md) (§1: hoy cada idioma tiene sus propios videos)
- Modificada por: [ADR-0181](0181-titulo-sobre-el-video-del-articulo.md) (§2 y §4: el título y el resumen van arriba del video)
- Relacionada con: [ADR-0178](0178-duracion-de-los-cursos-y-para-quien-son.md) (§1)

**En resumen:** el video deja de ser parte del texto y pasa a ser un dato del artículo, como sus temas.

| | Hoy | Con esta decisión |
|---|---|---|
| Cuántos | Hasta 10, y otros tantos en cada idioma | Uno, opcional, para todos los idiomas |
| Dónde se sube | Con un botón de la barra del texto | En una tarjeta propia, arriba del texto |
| Dónde lo ve el cliente | Donde quedó dentro del texto | Siempre arriba de todo |
| Antes de pulsarlo | Un recuadro con su título | Su portada |
| En otro idioma | Se sube otro video | El mismo, con subtítulos y audio en ese idioma |

## Contexto

Quien viene de una plataforma de cursos espera encontrar primero el video y después el texto. Hoy cada autor lo pone donde
quiere, así que dos artículos del mismo curso pueden verse muy distintos. Además, varios videos en un artículo hacen difícil
saber cuánto dura y qué falta por ver: un curso ya sirve para dividir un tema en partes (ADR-0177).

Un video por idioma obliga a grabar todo dos veces, y casi siempre la imagen es la misma. Los subtítulos también hacen falta sin
traducir nada: son un [requisito básico de accesibilidad](https://www.w3.org/WAI/WCAG21/Understanding/captions-prerecorded.html)
de los videos con sonido.

## Decisión

### 1. El video del artículo

- **Es opcional y es uno solo.** Quien necesita más divide el artículo y arma un curso.
- **El texto sigue siendo obligatorio** (ADR-0170 §1). Es lo que se busca y lo que lee un lector de pantalla.
- **No tiene un título propio:** se llama como el artículo.
- **Es del idioma original.** Desde otro idioma se ve, pero no se cambia.
- **Lo demás no cambia:** hasta 30 minutos, las tres calidades, la conversión en el navegador, el almacén y las direcciones
  temporales.

### 2. Dónde se ve

El orden es el mismo en la academia, en el panel de ayuda del widget y en «Como lo ve el cliente»: video, título, resumen y texto.

- **No empieza solo.** Hasta que alguien lo pulsa se muestra la portada, y no se pide nada del video.
- **El espacio está reservado**, así que el texto no salta cuando carga la portada.
- **Sin video, el artículo empieza por el título**, como hoy.

### 3. La portada

Hoy no se guarda ninguna.

- **La toma el navegador al convertir el video:** un cuadro de los primeros segundos que no esté en negro.
- **Se guarda como una imagen del artículo** (ADR-0170 §1), con sus mismos permisos y su mismo borrado. No cuenta para el límite
  de 50.
- **Si falta, el video se ve igual**, con el botón de reproducir sobre un fondo liso. No impide publicar.

### 4. Cómo se sube en Tasuke Dojo

La tarjeta está arriba del texto, en el mismo lugar donde el cliente verá el video.

| Momento | Qué muestra | Qué se puede hacer |
|---|---|---|
| Sin video | Una franja delgada, «Agrega un video» | Elegirlo o arrastrarlo |
| En camino | El paso y el avance | Escribir el texto, guardar el borrador o cancelar |
| Listo | La portada, cuánto dura y sus subtítulos | Reemplazarlo o quitarlo |
| Si falla | Qué pasó | Reintentar con el mismo archivo, o descartarlo |

- **Publicar espera a que el video llegue**, como hoy.
- **Reemplazarlo o quitarlo cambia el borrador.** El cliente sigue viendo el publicado hasta que se publica de nuevo.
- **La barra del texto pierde el botón de video.** Las imágenes siguen dentro del texto.

### 5. Subtítulos

- **Cada idioma tiene los suyos,** y son opcionales. Se guardan y se publican con lo escrito en ese idioma.
- **Se sube un archivo `.vtt` o `.srt`,** o se generan (§7).
- **Se corrigen en Dojo:** una lista con el segundo y el texto de cada línea, al lado del video. Pulsar un segundo lleva el video
  ahí. Se cambia el texto, no los tiempos.
- **Se descargan en `.vtt`,** por ejemplo para traducirlos en otro lado.
- **Son solo texto:** los estilos y las posiciones del archivo se descartan.

### 6. Audio en otro idioma

- **Se sube solo el audio.** El navegador de quien lo sube lo une a la imagen ya convertida, sin convertirla de nuevo.
- **Se guarda una copia del video por idioma.** Chrome y Firefox
  [no dejan elegir una pista](https://caniuse.com/mdn-api_htmlmediaelement_audiotracks) dentro de un mismo archivo.
- **Tiene que durar lo mismo que el video.** Si es más largo, Dojo dice por cuánto y no lo sube. Si es más corto, el final queda
  en silencio.
- **El sonido sigue la regla de hoy** (ADR-0170 §1): si ya es AAC se copia, y si no, lo convierte el navegador, si puede.

**Qué escucha y qué lee el cliente**

| Lo que hay en su idioma | Al empezar |
|---|---|
| Audio propio | Suena en su idioma, sin subtítulos |
| Solo subtítulos | Suena el original, con los subtítulos encendidos |
| Ninguno | Suena el original |

- Lo elige en el engranaje del video, junto con la calidad y la velocidad. Solo aparece lo que hay para elegir.
- Cambiar de audio sigue en el mismo segundo, con una pausa corta, como cambiar de calidad.

**Los controles del video** son propios, iguales en el widget, la academia y Dojo (decidido por el dueño del producto, 2026-12-29).
Los del navegador no dejan agregar un engranaje, y uno puesto encima desaparece a pantalla completa.

- **La barra va sobre la imagen:** reproducir, avance, tiempo, volumen, subtítulos, engranaje y pantalla completa. Se esconde sola
  mientras el video corre, y vuelve con el mouse, con el dedo o con el teclado.
- **Un botón enciende y apaga los subtítulos.** Los dibuja Tasuke Desk por encima de la barra, porque el navegador los taparía.
- **En un teléfono** el menú se abre debajo de la imagen, donde hay lugar, y el volumen se cambia con las teclas del teléfono.
- **En un iPhone**, a pantalla completa se ve el reproductor de Apple, sin el engranaje: la calidad y el audio se eligen antes. Los
  subtítulos encendidos se ven igual.

**Si cambia el video**, los subtítulos y los audios que tenía dejan de mostrarse, porque ya no coinciden con la imagen. Dojo lo
avisa antes de reemplazarlo y en cada idioma.

### 7. Generar los subtítulos

- **Un puerto, `CaptionGenerator`**, y un adaptador por servicio. El primero es
  [Amazon Transcribe](https://docs.aws.amazon.com/transcribe/latest/dg/subtitles.html).
- **Lo conecta quien instala Tasuke Desk,** como el almacén de videos. Sin configurarlo no aparece «Generar», y lo demás funciona
  igual.
- **Lo pide una persona, video por video.** Nunca se genera solo.
- **El resultado es un borrador que alguien revisa.** Queda esperando junto al video, aunque se cierre la página, y no cambia lo
  que otra persona esté escribiendo.
- **Escribe en el idioma que se habla.** Traducir los subtítulos va con el botón de traducir (ADR-0172 §8), que no está aprobado.

| Para usar Amazon Transcribe | Por qué |
|---|---|
| Los videos en S3 de AWS, en la misma región | [El servicio lo exige](https://docs.aws.amazon.com/transcribe/latest/dg/API_Media.html). Con otro almacén compatible no se puede |
| Permiso para crear, leer y borrar trabajos de transcripción | La API los pide con su mismo rol y borra cada uno, también si falla o si alguien lo cancela |
| Una política de AWS Organizations que le impida usar los audios | [Los usa para mejorar el servicio si no se le dice que no](https://docs.aws.amazon.com/transcribe/latest/dg/opt-out.html) |

**La política va primero.** Tasuke Desk no puede ponerla ni comprobarla: se activa en la cuenta que administra la organización de AWS,
y la guía de instalación la pide antes de conectar el servicio.

Cuesta [USD 0,006 por minuto](https://aws.amazon.com/transcribe/pricing/) (consultado el 2026-12-29): unos 4 centavos por un video de
6 minutos.

### 8. Los artículos que ya existen

- **No hay migración.** El dueño del producto confirmó que ninguno lleva videos.
- **Un texto deja de poder nombrar un video**, y guardarlo así se rechaza.
- **Si una instalación tuviera uno de la versión 0.40 a la 0.46**, el artículo se sigue leyendo, sin ese video, y la línea se
  va sola la próxima vez que alguien lo guarda en Dojo.

### 9. Imágenes animadas

Sin videos dentro del texto, un GIF corto sirve para mostrar un paso. Antes de esta decisión se rechazaban.

- **Se sube como cualquier imagen,** en GIF o WebP animado, y con el mismo límite de 5 MB. Se guarda como WebP animado, de hasta
  1400 px, que se repite sin parar.
- **Todos sus cuadros juntos suman hasta 100 millones de píxeles,** unos 100 cuadros de 1280 por 720. Así, un archivo chico no ocupa
  el servidor por mucho tiempo. Se convierten de a una, y se rechaza la que convertida pese más de 5 MB.
- **Tiene un botón para pausarla,** para el cliente y para quien escribe. Al pausarla queda en su primer cuadro.
- **A quien pidió menos movimiento en su equipo se le muestra quieta,** hasta que la reproduce. Si su navegador no sabe dejarla quieta,
  ve el texto que dice qué muestra.

### 10. API

- El artículo suma `video`: su id, su duración, su portada y, por idioma, si hay audio y subtítulos. Es `null` si no lleva.
- Los subtítulos se piden aparte, al encenderlos.
- Quien guarda sin mencionar el video, los subtítulos o el audio los deja como estaban.
- `videos` se mantiene, con el que el artículo muestra, para quien ya lo lee.
- **Un cambio no es solo agregar:** guardar un texto que nombra un video responde 422. Hoy lo hace el editor de Dojo, que cambia
  en la misma versión.

### 11. Qué cambia en una instalación

- **La regla CORS del bucket suma `GET`** para la dirección del panel. Sin eso no se puede sumar un audio a un video ya subido.
  Todo lo demás funciona.
- **`doctor` comprueba las dos cosas:** la regla nueva y, si está configurado, el servicio de subtítulos.

### 12. Etapas

| Etapa | Qué incluye |
|---|---|
| 1. El video | Una tarjeta en Dojo, la portada y el video arriba para el cliente |
| 2. Subtítulos | Subirlos, corregirlos y verlos |
| 3. Audio | Subirlo por idioma y elegirlo en el reproductor |
| 4. Generación | El puerto, el adaptador de Amazon Transcribe y su configuración |
| 5. Imágenes animadas | GIF y WebP animado, con su pausa |

## Fuera de alcance

- Elegir otro cuadro como portada, o subir una imagen.
- Que el video siga en pequeño mientras se lee (propuesta C). Se puede sumar después sin cambiar los datos.
- Traducir los subtítulos o doblar el audio automáticamente.
- Cambiar los tiempos de los subtítulos en Dojo.
- Que el buscador lea los subtítulos.
- Artículos solo con video, sin texto.
- Recordar en qué segundo quedó cada persona, o exigir que lo vea entero.

## Consecuencias

**Positivas**

- Todos los artículos con video se ven igual, y el autor lo sube en el lugar donde lo verá el cliente.
- La portada dice de qué trata el video antes de pulsarlo.
- Un video sirve para todos los idiomas, y quien no puede escucharlo lo puede leer.

**Negativas**

- Ya no se puede poner un video corto junto al paso que explica.
- La imagen es una sola: si muestra la aplicación en español, se ve igual en inglés.
- Cada audio ocupa y se sube como otro video entero, y hay que grabarlo al ritmo del original.
- El audio de los videos pasa por AWS si se generan los subtítulos.
- Si se vuelve a una versión anterior de Tasuke Desk, los videos subidos con esta no se ven hasta actualizar otra vez.

**Comprobado el 2026-12-29:** en Chrome, unir otro audio a un clip ya convertido de 2 segundos tardó 9 ms, dejó la imagen idéntica y
se reprodujo con un subtítulo. **Falta probar** un video de 30 minutos, Safari en el teléfono a pantalla completa y qué tan bien
entiende Amazon Transcribe las palabras propias de cada producto.

## Alternativas consideradas

- **B · Video a todo el ancho**, con la subida en el panel derecho. No elegida: en un computador portátil el texto queda fuera de
  la vista, y el autor sube el video lejos de donde se verá.
- **C · El video acompaña mientras se lee.** No elegida por ahora: es la que más trabajo lleva, y puede sumarse a la A.
- **Dejar el video en el texto y solo dibujarlo arriba.** Descartada: el autor lo vería en un lugar y el cliente en otro.
- **Un video distinto por idioma.** Descartada por el dueño del producto: con subtítulos y audio no hace falta grabar otra imagen.
- **Reproducir el audio aparte, junto al video en silencio.** Descartada: la subida pesaría menos, pero los dos se pueden
  desfasar cuando la conexión se corta.
- **Generar los subtítulos en el navegador**, sin costo y sin terceros. Descartada para empezar: hay
  [fallas reportadas](https://github.com/huggingface/transformers.js/issues/1358) con los tiempos de cada palabra. Puede ser otro
  adaptador más adelante.
- **Mover los videos de los textos a su lugar nuevo.** Descartada: no hay ninguno que mover.
