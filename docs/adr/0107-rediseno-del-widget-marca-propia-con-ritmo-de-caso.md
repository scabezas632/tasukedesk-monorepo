# ADR-0107: Rediseño y personalización del widget: marca propia con ritmo de caso

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-09
- Aceptada: 2026-11-09 (dueño del producto)
- Modificada por: [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (punto 22: un grupo hereda la apariencia de la organización
  como un producto), [ADR-0119](0119-contraste-del-widget-como-recomendacion.md) (puntos 20 y 22: el contraste se comprueba y
  se avisa, pero no impide guardar),
  [ADR-0163](0163-marca-y-paginas-publicas.md) (puntos 17, 21 y 22: los colores, el radio y el logotipo pasan a la marca, y la
  herencia gana niveles), [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§4: el inicio y la consulta nueva muestran los
  comunicados; pendiente), [ADR-0175](0175-tamano-del-texto-del-widget-y-la-academia.md) (puntos 13 y 21:
  el cliente elige el tamaño del texto, y la marca le cede el lugar en las vistas internas)
- Relacionada con: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (responder a una consulta resuelta o cerrada),
  [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) (los textos de estado no cambian),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (el cuerpo en MARKDOWN se sigue dibujando igual),
  [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (el tema oscuro necesita valores nuevos),
  [ADR-0016](0016-api-first-y-consumidores.md) (la apariencia se configura también por la API),
  [ADR-0044](0044-origenes-permitidos-del-widget.md) (los orígenes permitidos limitan la lectura de la apariencia),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (el logotipo se guarda en el mismo almacén de archivos)

## Contexto

El widget (`packages/widget`) sigue la dirección de `packages/widget/DESIGN.md`, **«Support as correspondence»**: cartas a
ancho completo encabezadas por «Tú» y «Soporte», una lista compacta, estados neutros y un único sello, el hanko 済 de una
consulta resuelta. Para fundirse con el producto anfitrión, el widget no carga ninguna tipografía (*Borrowed Voice Rule*),
usa el acento solo en lo que se puede presionar (*Accent-Is-Pressable Rule*) y no proyecta sombras dentro de las vistas
(*Float-Only-Above-The-Page Rule*).

Esa dirección es accesible y coherente, pero en la revisión de diseño del 2026-11-09 se vio que transmite poca identidad
propia. Además, la consulta que espera una respuesta del cliente no se destaca frente a las demás. Se compararon tres
caminos en maquetas:

- **A · Evolución:** la misma dirección con más carácter (membrete, pliegue entre cartas, lista que prioriza). No
  necesita ADR.
- **B · Mensajero:** marca propia con burbujas, avatar y un campo de texto siempre abierto. Se descartó porque se siente
  como un chat en vivo y promete una inmediatez que la mesa de ayuda no ofrece: el canal es asíncrono.
- **B′ · Marca propia con ritmo de caso:** la identidad visual de B, pero organizada en torno al caso y no a la
  conversación. Es la opción que se propone aquí.

Las maquetas de las once vistas de B′ están en el canvas de diseño «Widget: actual vs propuesta», en la página «Camino B′ ·
Todas las vistas».

## Decisión

### Lo que cambia

1. **Tipografía propia.** El widget usa por defecto Plus Jakarta Sans (SIL OFL 1.1), del 400 al 800, como archivo
   variable con un subconjunto latino. Se incluye en el paquete y se registra con `document.fonts.add`, igual que el sello
   (`@font-face` no funciona dentro de un shadow root). **No se carga desde Google Fonts ni desde otro CDN:** las páginas
   anfitrionas no deben enviarle a un tercero la IP de sus visitantes. `--tasuke-font` y `--tasuke-font-heading` siguen
   siendo públicas y, si el anfitrión las define, ganan. Reemplaza a la *Borrowed Voice Rule*.
2. **Encabezado de marca.** La barra del panel se rellena con el acento y lleva texto en `--tasuke-accent-ink`. En el
   inicio incluye un saludo y una línea que fija la expectativa («Escríbenos cuando quieras; las respuestas quedan
   guardadas aquí.»). La marca (el logotipo del producto, punto 21, o la de Tasuke) aparece **solo** en este encabezado, nunca
   junto a cada mensaje.
3. **El caso como unidad.** Cada consulta abre con una tarjeta del caso: número, fecha de apertura, asunto y un **bloque
   de estado** que dice qué pasa y qué se espera del cliente. «Esperamos tu respuesta» usa un tinte del acento
   (`color-mix` de acento y superficie) y un icono de reloj. Los demás estados son neutros. El texto de cada estado sigue
   siendo el de ADR-0043. Así cambia la *Accent-Is-Pressable Rule*: el acento también marca el único estado que le pide
   algo al cliente, siempre acompañado de texto e icono, nunca por color solo.
4. **Mensajes como tarjetas a ancho completo**, encabezadas por «Tú escribiste» o «Soporte respondió» y con la fecha
   completa a la derecha. **Sin burbujas, sin alternar lados, sin avatar por mensaje, sin separadores «Hoy».**
5. **Responder es una acción.** El hilo muestra un botón «Responder» que abre una vista propia: la pregunta de Soporte
   citada como contexto, un campo amplio con etiqueta visible, los adjuntos y las acciones «Cancelar» y «Enviar
   respuesta». No hay un campo de texto siempre abierto con una flecha de envío.
6. **Inicio y lista.** El inicio destaca primero la consulta que espera respuesta, después «Nueva consulta» y después
   las recientes. La lista completa agrupa en «Esperan tu respuesta», «En curso» y «Resueltas y cerradas». Las cerradas
   llevan borde punteado, como hoy.
7. **Forma y profundidad.** El panel y las tarjetas usan radio 16 y los controles radio 12, ambos derivados de
   `--tasuke-radius`. La tarjeta del caso y la de inicio tienen una sombra suave. Reemplaza a la
   *Float-Only-Above-The-Page Rule* por una escala de dos niveles: tarjeta destacada y tarjeta plana.
8. **Launcher.** El botón flotante pasa a ser una píldora con el texto «Ayuda» y un contador de las consultas en
   `WAITING_CUSTOMER`, que se obtiene de la lista que ya expone la API.
9. **Confirmaciones y estados del sistema.** Al enviar una consulta, una pantalla de confirmación con número y resumen.
   La carga usa un skeleton con la forma de la vista. Tasu aparece en los estados vacío y de error, como hoy.

### Lo que no cambia

10. Las invariantes de producto: el cliente solo ve mensajes `PUBLIC`, sin nombres de agentes, sin «escribiendo…»,
    sin presencia y sin promesas de tiempo de respuesta.
11. El hanko 済 sigue siendo el único sello y el bermellón no se usa en otro lugar.
12. El contrato de theming: las ocho propiedades `--tasuke-*` (se suman dos, punto 15), el atributo `theme` y los `::part` actuales, que se
    mantienen cuando el elemento sigue existiendo. Los que desaparezcan se listan en la nota de la versión.
13. La accesibilidad: objetivos de 44 px, foco visible, campos de 16 px o más (para evitar el zoom de iOS), reflujo a
    320 px y al 200 % de texto, y `prefers-reduced-motion`.
14. El comportamiento de ADR-0035: el botón de la consulta resuelta dice «Volver a escribir sobre esto». En una cerrada,
    el texto avisa que se abrirá una consulta de seguimiento.

### Personalización

Hoy toda la apariencia la decide la página anfitriona con atributos y propiedades CSS; el producto no guarda nada. El
rediseño permite personalizar sin tocar el código del anfitrión.

15. **Qué se puede personalizar.** Cada opción existe a la vez como atributo o propiedad CSS del widget y como campo de
    la apariencia del producto (punto 17):

    | Opción | Valores | Por defecto | Atributo / propiedad |
    |---|---|---|---|
    | Colores | acento, tinta sobre el acento, tinta, superficie y borde, para el tema claro y el oscuro | Paleta Tasuke | Las `--tasuke-*` actuales |
    | Encabezado | fondo y tinta | El acento y su tinta | `--tasuke-header-bg`, `--tasuke-header-ink` (nuevas) |
    | Radio | 0–24 px | 10 px (panel y tarjetas = radio + 6) | `--tasuke-radius` |
    | Tipografía | `brand` (Plus Jakarta Sans) o `host` (la de la página) | `brand` | `font="brand\|host"`; `--tasuke-font` gana si está definida |
    | Variante | `case` o `chat` | `case` | `variant="case\|chat"` |
    | Tasu | sí / no | sí | `tasu="off"` |
    | Sello 済 | sí / no | sí | `seal="off"` |
    | Tema | `light`, `dark`, `auto` | `light` | `theme` (ADR-0097) |

    Un encabezado sin relleno se logra con `--tasuke-header-bg: var(--tasuke-surface)`: no hace falta un modo aparte.
    `brand="off"` sigue existiendo como interruptor general: apaga a Tasu, el sello y la marca del encabezado. `tasu` y
    `seal` permiten apagar cada pieza por separado. Si el sello está apagado, el bloque de estado («Resuelta el 24 oct»)
    sigue diciendo con texto que la consulta está resuelta.
16. **La variante `chat` cambia solo los mensajes y la respuesta.** En `case`, los mensajes son las tarjetas del punto 4
    y responder es la vista del punto 5. En `chat`, los mensajes son burbujas (las del cliente a la derecha) y el campo de
    respuesta queda siempre abierto al pie del hilo. El inicio, la lista, la tarjeta del caso, el formulario, la
    confirmación y los estados son los mismos en las dos variantes. Las invariantes del punto 10 rigen igual en `chat`:
    sin nombres de agentes, sin «escribiendo…», sin presencia y sin avatares de personas. **Junto a las burbujas de
    Soporte no va ninguna marca:** la marca vive solo en el encabezado (punto 2), igual que en `case`. Decisión del dueño
    del producto del 2026-11-12: un logotipo ancho, con el nombre escrito, no se lee a 28 px junto a una
    burbuja.
17. **Apariencia del producto, configurable en el panel.** Cada producto guarda una `WidgetAppearance` con las opciones
    del punto 15. Se edita en el panel, en una sección «Widget» del producto, con vista previa en vivo de las dos
    variantes y de los dos temas. La editan los mismos roles que hoy configuran el producto. Por ADR-0016, también se
    puede leer y cambiar por la API de administración.
18. **El widget lee la apariencia al arrancar**, con un `GET` público en `/v1` por `product-key`. La apariencia no es
    secreta y no lleva datos personales, así que no requiere el token del cliente: así el widget puede pintarse antes de
    autenticar. La lectura responde solo a los orígenes permitidos del producto (ADR-0044) y se puede cachear (`ETag` y
    una vida corta). Para evitar un destello, el widget conserva la última apariencia leída por producto y la aplica
    mientras llega la nueva. Si la lectura falla, usa la paleta Tasuke.
19. **Precedencia:** lo que define el anfitrión (atributos y propiedades CSS) gana sobre la apariencia del producto, y
    esta gana sobre los valores por defecto. El widget escribe la apariencia del producto como propiedades en `:host`, de
    modo que el CSS del anfitrión sobre el elemento la reemplaza sin reglas especiales.
20. **Contraste validado al guardar.** Al guardar, la API rechaza los pares que no lleguen a 4.5:1 (tinta sobre
    superficie, tinta sobre acento, tinta del encabezado sobre su fondo, tinta sobre el tinte de estado) o a 3:1 (borde
    sobre superficie), en cada tema. El panel muestra el error junto al color y sugiere el valor más cercano que cumple.
    Las propiedades que el anfitrión fija por CSS no se pueden validar: siguen bajo su responsabilidad, como hoy.

    > Modificado por [ADR-0119](0119-contraste-del-widget-como-recomendacion.md): la API guarda siempre y devuelve los pares
    > que no cumplen como avisos; se comprueba también la tinta sobre el tinte de las cartas del cliente.
21. **Logotipo propio del producto.** Cada producto puede subir su logotipo para el encabezado del widget, desde la
    misma sección «Widget» del panel o por la API de administración.
    - **Formato:** PNG, WebP o JPEG, de hasta 256 KB y 1024 px en el lado mayor. Se sube un logotipo por tema (claro y
      oscuro); si falta el oscuro, se usa el claro. **No se acepta SVG:** puede llevar scripts y recursos externos, y
      sanearlo no compensa el riesgo para un archivo que se sirve en páginas de terceros. La API comprueba el tipo por
      su contenido, no por la extensión, y vuelve a codificar la imagen al guardarla, lo que descarta los metadatos.
    - **Almacenamiento:** el mismo almacén de archivos de los adjuntos (ADR-0072), aparte de ellos y sin su retención.
      Se sirve en una URL pública con el hash del contenido en el nombre, así que se puede cachear sin límite y un
      cambio de logotipo genera una URL nueva. La apariencia del punto 18 incluye esa URL.
    - **Cómo se muestra:** a 32 px de alto como máximo y 160 px de ancho, sin recortar ni deformar, sobre el fondo del
      encabezado. El texto alternativo es el nombre del producto, que por eso viaja en la apariencia pública
      (`productName`, punto 18). Si falta, el logotipo queda como decoración junto al título. La vista previa del panel lo muestra sobre el fondo
      real del encabezado en los dos temas. El contraste de una imagen no se puede validar de forma automática: queda a
      criterio de quien la sube.
    - **Precedencia de la marca del encabezado:** el logotipo del producto, o el heredado de la organización
      (punto 22), si existe. Si no, la marca Tasuke cuando
      `brand` está encendido. Si no, el nombre del producto como texto (el mismo `productName`). El logotipo del producto **no** se apaga con
      `brand="off"`, porque es la marca del producto y no la de Tasuke. El anfitrión puede ocultarlo con un `::part`.
    - **En la variante `chat`** tampoco acompaña las burbujas de Soporte (punto 16): la marca solo está en el
      encabezado.
22. **Herencia desde la organización.** La organización guarda su propia apariencia del widget, con las mismas
    opciones de los puntos 15 y 21, logotipos incluidos. Cada producto la hereda **opción por opción**: un campo del
    producto vacío significa «heredado», y uno con valor la reemplaza solo para ese producto.
    - **Dónde se edita:** la apariencia de la organización está en Organización › Productos, en una página «Apariencia
      del widget», y la edita el administrador de la organización. La del producto sigue en Producto › Canales ›
      Widget (punto 17). Ahí, cada opción heredada muestra «Heredado de la organización» con el valor actual y la acción
      «Personalizar». Cada opción personalizada muestra «Volver a heredar». La vista previa siempre muestra el resultado
      final.
    - **Resolución:** lo que define el anfitrión, luego el valor propio del producto, luego el de la organización y por
      último el valor por defecto de Tasuke. Esto amplía la precedencia del punto 19. La lectura pública del punto 18
      devuelve la apariencia **ya resuelta**: el widget no sabe de organizaciones, y su `ETag` cambia cuando cambia el
      producto o la organización.
    - **Contraste sobre el resultado:** la validación del punto 20 se hace sobre los pares resueltos, porque un par
      puede mezclar un color de la organización con uno del producto. Si un cambio en la organización deja sin contraste
      a algún producto que hereda, la API rechaza el cambio y lista esos productos. El administrador puede corregir el
      color o personalizar esos productos primero.
    - **Productos nuevos:** un producto recién creado no tiene valores propios, así que hereda todo y se ve con la marca
      de la organización desde el primer día.

    > Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §5: un grupo de productos tiene su propia apariencia y
    > la hereda de la organización opción por opción, como un producto.

    > Modificado por [ADR-0119](0119-contraste-del-widget-como-recomendacion.md): un cambio en la organización se guarda siempre;
    > los productos y grupos que heredan y quedan sin contraste se listan como avisos.

## Consecuencias

- `packages/widget/DESIGN.md` se reescribe con la nueva estrella polar y sus reglas nombradas, y `PRODUCT.md` se ajusta
  donde describe el widget.
- Cambian las pruebas que fijan la dirección actual: la que verifica que no hay tipografía por defecto,
  `colors.spec.ts` y `themes.spec.ts` (pares nuevos, incluido el tinte de estado en ambos temas), las de reflujo y las
  capturas de Playwright.
- El paquete crece con el archivo de la tipografía (variable y en subconjunto, del orden de decenas de KB). Se mide antes
  de aceptar el tamaño.
- Para los anfitriones es un cambio visible y puede romper estilos hechos sobre `::part` que desaparezcan: va en una
  versión que lo anuncie como cambio importante.
- El tema oscuro de ADR-0097 necesita valores para el encabezado relleno, el tinte de estado y las sombras.
- Hay dos variantes de hilo que mantener. Las pruebas de accesibilidad, reflujo y capturas del hilo corren para `case` y
  para `chat`.
- La API suma la `WidgetAppearance` al producto (con su migración hacia adelante, porque staging ya tiene datos), un
  endpoint público de lectura y uno de administración. Ambos van en `openapi.json` y en el SDK, y el panel suma la
  sección «Widget».
- Un anfitrión que hoy personaliza por CSS no nota la diferencia: su CSS sigue ganando.
- La herencia suma una apariencia en la organización (con su migración), su endpoint de administración, la página
  «Apariencia del widget» y la resolución por opción en la lectura pública. Un cambio en la organización invalida la
  caché de la apariencia de todos sus productos.
- El logotipo suma un endpoint de subida (con verificación del tipo y recodificación) y una ruta pública de lectura
  en el almacén de archivos, con su política de caché.

## Fuera de alcance

- **Aviso de respuesta nueva en el launcher** («Soporte respondió tu consulta…»). Requiere saber qué leyó el cliente,
  que hoy la API no registra. Si se quiere, va en otro ADR.
- **Adjuntos del cliente.** Quedaron fuera de este ADR porque la subida de adjuntos de la API era solo para agentes
  (ADR-0049). Los resolvió aparte [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md), ya implementado: la vista
  de responder del punto 5 y el formulario permiten adjuntar archivos; el compositor de la variante chat, todavía no.
- **La marca Tasuke definitiva** que reemplaza a la provisoria (hoy, el icono de globo de diálogo del launcher en un
  cuadro), cuando el producto no subió un logotipo propio.

## Notas de implementación

- La apariencia pública (punto 18) incluye `productName`, el nombre del producto, para el texto alternativo del
  logotipo y para mostrarlo como texto cuando no hay logotipo ni marca Tasuke (punto 21). No es un dato personal.
- La lectura pública responde con un `ETag` fuerte y `Cache-Control: no-cache`: el navegador vuelve a validar cada vez.
  El widget guarda la última apariencia por producto en `localStorage`, la aplica al instante y la revalida una vez por
  página con `If-None-Match`.
- El widget escribe la apariencia del producto con nombres privados (`--_product-*`) que el tema lee entre las
  `--tasuke-*` del anfitrión y los valores por defecto. Así el CSS del anfitrión gana aunque lo defina en un ancestro y
  no en el elemento (punto 19).
- La tipografía Plus Jakarta Sans 2.071 va en el paquete como un woff2 variable de 400 a 800 con un subconjunto latino
  (16 508 bytes), registrado como `Tasuke Sans`, con su procedencia en `packages/widget/src/brand/provenance.json`.
- Los anfitriones con una política de seguridad de contenido (CSP) deben permitir `img-src` para el origen público de
  la API, desde donde se sirven los logotipos.
- La fecha de «Resuelta el …» (puntos 3 y 15), que al principio quedó fuera de alcance, ya está hecha. El ticket guarda
  `solvedAt`, el instante en que entró por última vez en un estado de categoría `SOLVED`. Un cambio entre estados
  `SOLVED` la conserva; salir de `SOLVED` (una reapertura, una vuelta al trabajo, el cierre) la borra, y resolverlo de
  nuevo guarda una fecha nueva. La vista del cliente (`CustomerTicketView`) y cada fila de «Tus consultas»
  (`CustomerTicketListItem`) la traen como campo opcional, solo mientras el cliente lee la consulta como resuelta. El
  bloque de estado y la fila muestran «Resuelta el 24 oct» junto a la etiqueta «Resuelto» de ADR-0043. Si la API no la
  envía (una versión anterior) o el valor no es una fecha, el widget muestra solo la etiqueta. La migración
  `2026-11-12-001-ticket-solved-at` fecha los tickets que ya estaban resueltos con el inicio de la retención de sus
  adjuntos (`retentionStartsAt`), o si no lo tienen, con su último cambio de estado.

## Preguntas resueltas

1. **Encabezado sin relleno:** con `--tasuke-header-bg` y `--tasuke-header-ink` (punto 15), no con un atributo
   `header="plain"`.
2. **Tipografía:** es una opción propia, `font="brand|host"`, con `brand` por defecto. No depende de `brand`.
3. **Tasu y sello:** se apagan por separado (`tasu`, `seal`), y `brand="off"` sigue apagando todo.
4. **Configuración desde el panel:** entra en este rediseño (puntos 17 a 20).

5. **Logotipo:** cada producto puede subir el suyo (punto 21).
6. **Varios productos con la misma marca:** heredan de la organización opción por opción (punto 22), en lugar de
   copiar la configuración de un producto a otro.

## Preguntas abiertas

Ninguna.
