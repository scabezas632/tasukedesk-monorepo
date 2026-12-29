# ADR-0172: Artículos de la academia en varios idiomas

- Estado: Aceptada (2026-12-26)
- Implementación: Parcial (completas las etapas 1, artículos, y 2, exámenes y rutas; falta la 3, el botón para traducir, que
  pide su propia aprobación)
- Modificada por: [ADR-0179](0179-un-video-por-articulo.md) (§1: el video es uno para todos los idiomas, y cada uno tiene sus subtítulos
  y su audio)
- Fecha: 2026-12-26
- Decidido por el dueño del producto, 2026-12-26:
  - Un artículo tiene una versión por idioma, y no hay un artículo suelto por cada uno (§1).
  - Un artículo sin versión en el idioma del cliente se muestra en español, con la marca «En español». No se oculta (§2).
  - Cada artículo lleva un selector de idioma con la bandera: España para «Español» y Estados Unidos para «English» (§3).
  - Ese selector es una lista que se abre, y no un botón por idioma, para que sirva igual cuando haya más (§3).
  - El idioma se preselecciona en este orden: lo que eligió el cliente, el que pasa el producto y el del navegador (§2).
  - Cada idioma se publica por separado, y el panel marca «Por actualizar» el que quedó atrás (§4).
  - Hay un solo examen, con sus textos en cada idioma. Se muestra en inglés cuando está todo traducido (§6).
  - Queda lugar para un botón que traduzca con un servicio conectado: una IA, DeepL o Google Translate (§8).
  - Los nombres de los temas y de la academia se resuelven en otro ADR (ver «Fuera de alcance»).
  - Al aceptarlo confirmó también el resto, con lo marcado *(propuesto)*.
- Modifica a:
  - [ADR-0170](0170-academia-para-clientes.md): §1 (el idioma del artículo), §4 (sugerencias), §5 (rutas y avance),
    §6 (examen), §7 (título del certificado) y «Fuera de alcance» (traducciones)
- Al implementar cada etapa se actualizan: [03](../03-modelo-de-dominio.md) (artículos de Tasuke Dojo),
  [06](../06-integraciones.md) (qué pasa sin `lang`) y el registro de terceros de
  [07](../07-requisitos-no-funcionales.md), solo con el servicio de traducción (§8)
- Modificada por: [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (2026-12-28; §5: la ruta de este ADR se llama curso, y
  también tienen textos por idioma sus secciones y las rutas que agrupan cursos)
- Relacionada con: [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (diseño del widget),
  [ADR-0113](0113-distribuir-el-widget-desde-la-api.md) (cómo llega el widget a los productos),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos),
  [ADR-0169](0169-asistente-con-ia-en-el-widget.md) (proveedor de IA detrás de un puerto)

**En resumen:** un artículo sigue siendo uno solo, con un avance y un examen, y suma una versión en inglés cuando alguien
la escribe. El cliente lo lee en su idioma y puede cambiarlo con un selector. Lo que todavía no está traducido se ve en
español, con una marca.

| Tema | Decisión |
|---|---|
| Modelo | Un artículo con un idioma original y versiones en otros (§1) |
| Idioma que se muestra | Elección del cliente, `lang` del producto, navegador; si falta, el original con la marca (§2) |
| Selector | Bandera y nombre, solo cuando hay más de una versión (§3) |
| Publicación | Cada idioma por separado, con «Por actualizar» (§4) |
| Avance | Uno solo: completarlo en un idioma lo completa en todos (§5) |
| Examen | Uno solo, con textos por idioma; entero en uno o entero en el otro (§6) |
| Traducción automática | Un puerto para después. Escribe el borrador y nunca publica (§8) |

## Contexto

Hay un producto con clientes que necesitan español e inglés. Hoy cada artículo tiene un solo idioma, `es` o `en`, y
ADR-0170 dejó las traducciones fuera de alcance. Para ofrecer los dos hay que escribir dos artículos sin relación entre sí:

- Los dos aparecen juntos en el mismo tema.
- El avance, el examen y los indicadores se reparten: completar uno no completa el otro.
- Si se corrige uno, nada avisa que el otro quedó atrás.

Además, el idioma del cliente pesa poco. El widget lo toma solo del atributo `lang`: `en` o `en-*` es inglés, y cualquier
otro valor, o ninguno, es español. En las sugerencias y en el buscador solo desempata entre artículos que coinciden igual.

Cuatro dashboards de iBuilder revisados el 2026-12-26 (producción, administración, planificación y appwork) pasan en `lang`
el idioma de su propia interfaz, con `es` si no hay ninguno.

## Decisión

Lo marcado *(propuesto)* es de la etapa 3 y no existe en el código. Los nombres pueden cambiar al implementarse.

### 1. Un artículo, varias versiones

Un artículo tiene un **idioma original**, el que hoy se elige en el editor, y puede sumar una versión en el otro.

| De cada idioma | Del artículo, para todos |
|---|---|
| Título, resumen y texto, con sus imágenes y videos | Temas, responsable y fecha de revisión |
| Borrador, publicación y versiones guardadas | Estado (`DRAFT`, `PUBLISHED`, `ARCHIVED`) |
| Aviso «Por actualizar» | Rutas donde está, avance, examen e indicadores |

- **Las imágenes y los videos son de cada idioma**, porque una captura de pantalla también se traduce. Los límites de un
  texto (ADR-0170 §1) valen para cada uno.
- **El original se publica primero.** La versión en otro idioma puede escribirse antes, pero no publicarse sola.
- **El idioma original no cambia** mientras el artículo tenga otra versión.
- **Archivar el artículo archiva todos sus idiomas.** También se puede retirar solo la versión traducida: el cliente vuelve
  a ver el original, con la marca.
- **Los idiomas siguen siendo dos**, los del widget. El modelo admite más, pero sumar uno pide también traducir la interfaz.

### 2. Qué idioma ve el cliente

El primero de esta lista que exista:

1. **El que eligió en el selector.** Vale para todos los artículos y se recuerda en ese navegador, por producto o por grupo,
   como el tamaño del panel. Si el navegador no deja guardarlo, dura lo que dura la página.
2. **El que pasa el producto** en `lang`.
3. **El del navegador**, solo si el producto no pasa ninguno. Se mira su primer idioma, como en las páginas públicas.

- **Si el artículo no tiene ese idioma, se muestra el original con la marca** que ya existe: «En español» o «En inglés».
  Vale en las listas, las rutas, las sugerencias, el buscador y el artículo abierto.
- **El navegador no le gana al producto.** Mucha gente tiene el navegador en inglés sin haberlo elegido, y vería artículos
  en inglés en medio de una pantalla en español.
- **El selector no cambia la interfaz del widget.** Esa sigue a `lang` y, sin `lang`, al navegador, para que los botones y los
  artículos no queden en idiomas distintos. Hasta la versión 0.40.0, sin `lang` era siempre español (ver «Consecuencias»).

### 3. El selector

- Está en el artículo abierto, en el widget y en la academia, **solo si tiene más de una versión publicada**. Si tiene una
  sola, queda la marca.
- Muestra **la bandera junto al nombre**, cada uno en su propio idioma: «Español» y «English». Una bandera representa a un
  país y no a un idioma, así que nunca va sola. Para un lector de pantalla es decorativa: lee el nombre.
- Las banderas son íconos propios en SVG. Windows no dibuja las banderas emoji.
- Es **un solo botón con el idioma que se lee, que abre la lista de los demás**. Así ocupa lo mismo con dos idiomas que con
  diez. La marca «En inglés» de las listas lleva la misma bandera.
- Cambiar de idioma no cuenta como otra lectura ni borra el «¿Te sirvió?» respondido.
- En el panel, el editor pasa de un idioma al otro con pestañas, cada una con su bandera, su nombre y cómo está. La barra
  dice cuál está en pantalla: «Borrador en inglés», «Publicar en inglés».

### 4. Escribir y publicar

- **Cada idioma tiene su borrador y se publica por separado.** Una corrección en español sale enseguida, y el cliente sigue
  leyendo en inglés lo que ya estaba publicado.
- **«Por actualizar»:** cada versión traducida recuerda qué publicación del original tradujo. Cuando el original publica
  otra, queda marcada en la lista de artículos, en el editor y entre lo pendiente del responsable. Solo lo ve el equipo.
- **La marca se quita** al publicar la traducción, o con **«Sigue al día»** si el cambio no la afecta, como una falta de
  ortografía.
- **La fecha de revisión sigue al original.** Publicar una traducción no la renueva, porque nadie revisó si lo que dice
  sigue vigente.
- **Los roles no cambian** (ADR-0170 §9): el autor escribe borradores en cualquier idioma, y el editor los publica.
- **El aviso «Ana está editando este artículo» pasa a ser por idioma**, así que dos personas pueden trabajar a la vez, una
  en cada versión.

### 5. Avance y rutas

- **Completar el artículo en un idioma lo completa en todos**, y cuenta en todas sus rutas.
- **Publicar una traducción por primera vez no le pide nada a quien ya lo completó.**
- **«Actualizado desde que lo leíste» mira el idioma en que lo completó.** Si un cambio importante sale solo en español,
  quien lo completó en inglés no ve el aviso hasta que ese cambio llegue al inglés. Por eso cada avance guarda su idioma; los
  que ya existen son del idioma original.
- **Una ruta tiene título y descripción por idioma**, con un solo orden de artículos. Si falta la traducción se muestra el
  original, con la marca. Sus cambios se ven enseguida, como hoy.
- **El certificado** lleva el título en el idioma en que la persona lo obtuvo y, como hoy, no cambia después.

### 6. Examen

- **Las reglas son una sola vez:** respuestas correctas, nota mínima, intentos por día, orden al azar y certificado. Cada
  idioma agrega solo el texto de las preguntas y de sus opciones.
- **Aprobar en un idioma es aprobar.** Los intentos del día son los mismos para todos los idiomas.
- **Se muestra en el idioma del artículo solo si está traducido entero.** Si falta una pregunta o una opción, se muestra
  todo en el original, con la marca. Nunca se mezclan idiomas dentro de un examen.
- **Cambiar el texto de una pregunta deja su traducción «Por actualizar»**, y el examen vuelve a verse en el original hasta
  que alguien la corrija o marque «Sigue al día». Es más estricto que con el artículo a propósito: una traducción vieja
  podría preguntar algo distinto de lo que se corrige.
- **Traducirlo no crea una versión nueva del examen.** Nadie lo rinde otra vez ni pierde un intento.
- El examen de una ruta sigue la regla de §2.

### 7. Sugerencias, buscador y respuestas del agente

- **Un artículo aparece una sola vez**, aunque coincida en sus dos idiomas, y con el título que va a leer el cliente.
- **Se busca en todas sus versiones publicadas** y vale la que mejor coincide. Quien escribe en inglés dentro de un producto
  en español igual lo encuentra.
- **Entre dos que coinciden igual, va primero el que está en el idioma del cliente**, como hoy.
- **«Insertar artículo» pone el mismo enlace** para todos los idiomas, y cada cliente lo abre en el suyo. El agente elige en
  qué idioma va el título.
- **Los indicadores siguen siendo por artículo.** Cada lectura guarda su idioma, para poder saber si una traducción sirve
  menos que el original.

### 8. Botón para traducir, más adelante

No es parte de la primera versión, que funciona con traducciones escritas a mano. Se fija ahora para no cerrarle el paso:

- **Un puerto, `ArticleTranslator`** *(propuesto)*, y un adaptador por servicio: una IA, DeepL o Google Translate.
- **El botón aparece solo si la organización conectó uno.** Sin servicio, nada cambia en el editor.
- **Escribe el borrador y nunca publica.** Una persona lo revisa, porque ese texto le llega al cliente.
- **El formato tiene que sobrevivir.** Antes de guardar se comprueba que las tablas, los avisos, los enlaces, las imágenes y
  los videos sean los mismos. Si no coinciden, no se guarda y se avisa.
- **Al servicio van solo los textos del artículo, de la ruta o del examen.** Nunca tickets ni datos de clientes. Pueden ser
  borradores sin publicar, y la pantalla para conectarlo lo dice.

### 9. Datos y API

- **No hace falta migrar.** Lo guardado hoy es el idioma original, y las traducciones son un campo nuevo y opcional. Un
  artículo sin ese campo se comporta como ahora.
- **Un solo contador de publicaciones por artículo.** Cada una dice de qué idioma es, y las versiones guardadas no cambian.
- **La API suma campos y no quita ninguno.** El cliente pide un idioma, y la respuesta dice en cuál llega y qué otros hay.
  Sin pedir ninguno recibe el original, así que un widget que todavía no se actualizó sigue funcionando.
- **El índice de palabras en memoria** (ADR-0170 §4) guarda una entrada por publicación de cada idioma, con el mismo tope.

### 10. Etapas

1. **Artículos:** versiones por idioma, publicación por separado, «Por actualizar», selector, preselección, sugerencias y
   buscador.
2. **Exámenes y rutas:** sus textos por idioma. Hasta entonces se ven en el original, con la marca.
3. **Botón para traducir**, con el primer servicio que se elija. Pide su propia aprobación.

## Consecuencias

**A favor**
- El cliente lee en su idioma sin que el avance, el examen ni los indicadores se dividan.
- El equipo ve qué traducciones quedaron atrás, y una corrección urgente no espera a nadie.
- Los artículos que se escriban ahora en español sirven tal cual: después solo suman su versión en inglés.

**En contra**
- **Por un tiempo, el inglés puede decir algo viejo.** Es el costo de publicar por separado, y «Por actualizar» lo muestra
  al equipo, no al cliente.
- **Mantener dos idiomas es más trabajo editorial**, sobre todo en los exámenes: cada cambio en una pregunta pide otro.
- **Cambia el valor por defecto del widget.** Un producto que no pasa `lang` hoy se ve siempre en español; con §2, alguien
  con el navegador en inglés lo vería en inglés. Se avisa en las notas de la versión, y `lang="es"` conserva lo de hoy.
- El editor, la lista y el buscador suman un caso más que probar.

## Alternativas consideradas

- **Dos artículos vinculados.** Descartada: el avance, el examen y los indicadores seguirían siendo dos, y habría que
  unirlos en cada pantalla.
- **Publicar los dos idiomas siempre juntos.** Descartada: nunca dirían cosas distintas, pero una corrección en español
  quedaría esperando la traducción.
- **Ocultar lo que no está traducido.** Descartada: el cliente no se enteraría de que la respuesta existe, y las rutas
  quedarían con pasos faltantes.
- **Que el navegador le gane al producto.** Descartada (§2).
- **La bandera de Chile para «Español».** Descartada: un cliente de otro país podría leerla como «contenido para Chile».
- **Traducir al vuelo cuando el cliente abre el artículo.** Descartada: nadie habría revisado lo que lee, y cada lectura
  dependería de un servicio externo.

## Fuera de alcance

- Más idiomas que español e inglés.
- **Los nombres de los temas y de la academia**, que siguen con un solo texto: un cliente que lee en inglés ve artículos en
  inglés bajo un tema en español. Van en otro ADR, porque los temas son del producto y también los usan el formulario del
  ticket y Desk.
- Traducir los tickets, las respuestas del agente o los formularios.
- Direcciones por idioma para buscadores: corresponden a la academia pública (ADR-0170 §13, etapa 4).

## Preguntas abiertas

Ninguna. El dueño del producto las resolvió el 2026-12-26; sus respuestas están en el encabezado.
