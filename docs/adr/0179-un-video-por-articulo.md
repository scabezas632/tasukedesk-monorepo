# ADR-0179: Un solo video por artículo, arriba del texto

- Estado: Propuesta
- Implementación: Pendiente (espera la aprobación del dueño del producto)
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29:
  - Un artículo lleva un solo video, y se sube fuera del cuadro de texto.
  - El cliente lo ve arriba de todo, con el texto debajo, como en las plataformas de cursos.
  - El diseño es el A de las tres propuestas: el video encabeza la hoja.
- Modificaría a:
  - [ADR-0170](0170-academia-para-clientes.md) (§1: hoy un video es una línea del texto, y entran hasta 10)
  - [ADR-0172](0172-articulos-en-varios-idiomas.md) (§1: hoy los videos son de cada idioma, sin excepción)
- Relacionada con: [ADR-0178](0178-duracion-de-los-cursos-y-para-quien-son.md) (§1)

**En resumen:** el video deja de ser parte del texto y pasa a ser un dato del artículo, como el título.

| | Hoy | Con esta decisión |
|---|---|---|
| Cuántos | Hasta 10 | Uno, opcional |
| Dónde se sube | Con un botón de la barra del texto | En una tarjeta propia, arriba del texto |
| Dónde lo ve el cliente | Donde quedó dentro del texto | Siempre arriba de todo |
| Antes de pulsarlo | Un recuadro con su título | Su portada |

Lo marcado *(propuesto)* espera la aprobación del dueño del producto.

## Contexto

Quien viene de una plataforma de cursos espera encontrar primero el video y después el texto. Hoy cada autor lo pone donde
quiere, así que dos artículos del mismo curso pueden verse muy distintos. Además, varios videos en un artículo hacen difícil
saber cuánto dura y qué falta por ver: un curso ya sirve para dividir un tema en partes (ADR-0177).

## Decisión

### 1. El video del artículo

- **Es opcional y es uno solo.** Quien necesita más divide el artículo y arma un curso.
- **El texto sigue siendo obligatorio** (ADR-0170 §1). Es lo que se busca y lo que lee un lector de pantalla.
- **No tiene un título propio** *(propuesto)*: se llama como el artículo.
- **Lo demás no cambia:** hasta 30 minutos, las tres calidades, la conversión en el navegador, el almacén y las direcciones
  temporales.

### 2. Dónde se ve

El orden es el mismo en la academia, en el panel de ayuda del widget y en «Como lo ve el cliente»: video, título, resumen y texto.

- **No empieza solo.** Hasta que alguien lo pulsa se muestra la portada, y no se pide nada del video.
- **El espacio está reservado**, así que el texto no salta cuando carga la portada.
- **Sin video, el artículo empieza por el título**, como hoy.

### 3. La portada

Hoy no se guarda ninguna.

- **La toma el navegador al convertir el video:** un cuadro de los primeros segundos que no esté en negro *(propuesto)*.
- **Se guarda como una imagen del artículo** (ADR-0170 §1), con sus mismos permisos y su mismo borrado. No cuenta para el límite
  de 50.
- **Si falta, el video se ve igual**, con el botón de reproducir sobre un fondo liso. No impide publicar.

### 4. Cómo se sube en Tasuke Dojo

La tarjeta está arriba del texto, en el mismo lugar donde el cliente verá el video.

| Momento | Qué muestra | Qué se puede hacer |
|---|---|---|
| Sin video | Una franja delgada, «Agrega un video» | Elegirlo o arrastrarlo |
| En camino | El paso y el avance | Escribir el texto, guardar el borrador o cancelar |
| Listo | La portada y cuánto dura | Reemplazarlo o quitarlo |
| Si falla | Qué pasó | Reintentar con el mismo archivo, o descartarlo |

- **Publicar espera a que el video llegue**, como hoy.
- **Reemplazarlo o quitarlo cambia el borrador.** El cliente sigue viendo el publicado hasta que se publica de nuevo.
- **La barra del texto pierde el botón de video.** Las imágenes siguen dentro del texto.

### 5. En otro idioma *(propuesto)*

- **La versión en otro idioma muestra el video del original** hasta que alguien suba uno propio. Dojo lo dice en la tarjeta.
- **La duración cuenta el video que se muestra** (ADR-0178 §1), también si es el del original.
- Las imágenes siguen siendo de cada idioma.

### 6. Los artículos que ya tienen videos en el texto *(propuesto)*

| Videos en el texto | Qué pasa |
|---|---|
| Uno | Sube solo a su lugar nuevo, en el borrador y en lo publicado |
| Varios | Sube el primero. Los demás se siguen viendo donde están, hasta que alguien edite el artículo |

- **Al editar uno con varios**, Dojo pide sacar los que quedaron en el texto antes de guardar.
- **Las versiones guardadas no cambian:** se leen como se publicaron.
- **No se publica otra versión**, así que nadie pierde su avance ni su certificado.
- **Los que suben no tienen portada** hasta que alguien reemplace el video.

### 7. API

- El artículo suma `video`: su id, su duración y su portada, o `null`. Quien guarda sin mencionarlo lo deja como estaba.
- `videos` se mantiene, con todos los que el artículo muestra, para quien ya lo lee.
- **Un cambio no es solo agregar:** guardar un texto que nombra un video responde 422. Hoy lo hace el editor de Dojo, que cambia
  en la misma versión.

## Fuera de alcance

- Elegir otro cuadro como portada, o subir una imagen.
- Que el video siga en pequeño mientras se lee (propuesta C). Se puede sumar después sin cambiar los datos.
- Artículos solo con video, sin texto.
- Recordar en qué segundo quedó cada persona, o exigir que lo vea entero.
- Subtítulos.

## Consecuencias

**Positivas**

- Todos los artículos con video se ven igual, y el autor lo sube en el lugar donde lo verá el cliente.
- La portada dice de qué trata el video antes de pulsarlo.
- Un video sirve para los dos idiomas sin subirlo dos veces.

**Negativas**

- Ya no se puede poner un video corto junto al paso que explica. Para eso queda la imagen.
- Abrir un artículo con video pide una imagen más.
- Hay que cambiar artículos ya guardados. Si después se vuelve a una versión anterior de Tasuke Desk, esos videos no se ven
  hasta actualizar otra vez.
- El título que tenía cada video deja de estar en el buscador.

## Alternativas consideradas

- **B · Video a todo el ancho**, con la subida en el panel derecho. No elegida: en un computador portátil el texto queda fuera de
  la vista, y el autor sube el video lejos de donde se verá.
- **C · El video acompaña mientras se lee.** No elegida por ahora: es la que más trabajo lleva, y puede sumarse a la A.
- **Dejar el video en el texto y solo dibujarlo arriba.** Descartada: el autor lo vería en un lugar y el cliente en otro.
- **Pedir un video por idioma, sin usar el del original.** Es lo de hoy. Se propone cambiarlo porque muchas veces el video es el
  mismo, y sin él la traducción queda peor que el original.
- **No tocar los artículos que ya tienen videos.** Descartada: quedarían dos formas de ver un artículo hasta que alguien edite
  cada uno.
