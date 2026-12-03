# ADR-0137: Tablas del correo entrante en columnas

- Estado: Aceptada (2026-12-03)
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-03 pidió dejarla escrita después de ver en el ticket MA-6592 una
  tabla del cliente con una celda por línea, resolvió una por una las cuatro preguntas (ver «Decisiones ya tomadas») y
  la aceptó ese mismo día.
- Fecha: 2026-12-03
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§6, «Texto»: el cuerpo sale del HTML cuando el correo trae una
  tabla de datos) y [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§1-2: la misma limpieza, sobre ese
  texto)
- Relacionada con: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) («Importaciones»: la
  fidelidad visual quedó para un ADR aparte), [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md)
  (§4: imágenes en línea ubicadas desde el HTML), [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md)
  (§4-6: marcas de los enlaces), [ADR-0049](0049-adjuntos.md) (adjunto derivado `correo-original.html.txt`),
  [ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) y
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (otros destinos del cuerpo)

## Contexto

El 2026-12-01 un cliente escribió por correo pegando dos planillas, la primera de 15 columnas. En el panel cada celda
aparece en su propia línea: primero los 15 encabezados, uno debajo del otro, y después los valores de cada fila. La
tabla no se puede leer, y el agente tiene que descargar el HTML original para entenderla.

No es un error del panel. Outlook y Gmail envían el correo como `multipart/alternative`, con una parte HTML y una parte
`text/plain` que arma el propio programa de correo del cliente. Al armar esa parte de texto, el programa pone cada celda
en su propia línea y pierde las columnas. Tasuke Desk usa esa parte como cuerpo (ADR-0048 §6), así que la tabla ya
llega rota.

### Lo que hay hoy en el código

- **Qué parte es el cuerpo.** `PostalMimeEmailParser` usa `text/plain` cuando existe y convierte el HTML solo si no
  hay texto (`apps/api/src/email/infrastructure/mime/postal-mime-email.parser.ts:22-33`).
- **Conversión del HTML.** `htmlToText` usa `HTML_TEXT_OPTIONS`
  (`apps/api/src/shared/infrastructure/text/html-to-text.ts:8`), que no da a las tablas el formato `dataTable` de
  `html-to-text`. Probado el 2026-12-03 con la versión del catálogo: una tabla con los encabezados «Código» y «Nombre»
  y una fila «1001», «Ana Pérez» sale como `CódigoNombre1001Ana Pérez`, todo pegado. Con
  `{ selector: 'table', format: 'dataTable' }` sale en columnas alineadas. Un correo que trae solo HTML hoy pierde la
  tabla todavía peor que uno con parte de texto.
- **`dataTable`** escribe en mayúsculas los encabezados `<th>` salvo con `uppercaseHeaderCells: false`, y una celda de
  más de 60 caracteres (`maxColumnWidth`) sigue en varias líneas dentro de su columna.
- **Cómo se dibuja.** `.message__body` usa `white-space: pre-wrap` y `max-inline-size: 70ch`
  (`apps/admin/app/components/tickets/TicketMessages.vue:523`): una línea más ancha se corta y las columnas pierden la
  alineación, aunque el texto venga bien.
- **El HTML original.** Se guarda como adjunto derivado `correo-original.html.txt`, solo para agentes
  (`apps/api/src/email/application/process-inbound-email.ts:22`). La API lo entrega como descarga, con `nosniff` y
  `Content-Security-Policy: sandbox` (`apps/api/src/ticketing/infrastructure/http/attachments.controller.ts:70`).

## Decisiones ya tomadas

El dueño del producto las resolvió el 2026-12-03, una por una:

1. (2026-12-03) El cuerpo sale del HTML **solo cuando el correo trae una tabla de datos** (§1), «por ahora». Usar
   siempre el HTML (alternativa E) queda para revisar más adelante, con lo que se aprenda de este cambio.
2. (2026-12-03) Una tabla de datos es la de §2: al menos 2 filas y 2 columnas, celdas solo con texto, sin tablas
   anidadas ni imágenes. Cualquier `<table>` no alcanza: muchas firmas de Outlook son tablas, y casi todo correo de
   Outlook pasaría a armarse desde el HTML, que es la alternativa E.
3. (2026-12-03) Los mensajes ya recibidos **no se tocan** (§8): ni una acción por mensaje para rehacerlos desde el HTML
   ni una migración. Su HTML original sigue como adjunto mientras la retención no lo borre.
4. (2026-12-03) En Slack la tabla va **igual que el resto del mensaje, citada tal cual** (§7), sin bloque de código: no
   se toca el armado de los mensajes de Slack, y la tabla alineada se ve en el panel. Con
   [ADR-0138](0138-descripcion-del-ticket-en-el-hilo-de-slack.md) esto alcanza también a la descripción.
5. (2026-12-03) El panel de triage **también dibuja la tabla en columnas** (§6). Su vista no lleva las otras marcas
   del cuerpo (enlaces con su texto, firma y cita plegadas), pero sí las de las tablas.

## Decisión

### 1. El cuerpo sale del HTML cuando trae una tabla de datos

Si la parte HTML del correo tiene al menos una tabla de datos (§2), el cuerpo se arma desde el HTML aunque haya parte
`text/plain`. En cualquier otro caso nada cambia: el cuerpo sigue siendo la parte de texto, con la limpieza de ADR-0073
que se ajustó sobre ella.

### 2. Qué es una tabla de datos

Una `<table>` con al menos 2 filas y 2 columnas cuyas celdas solo tienen texto (texto, enlaces, `<br>`, párrafos y
formato en línea), sin tablas anidadas ni imágenes. Así quedan fuera las tablas de maquetación: firmas con logo,
boletines y plantillas, que se siguen convirtiendo como hoy. Lo que se pega desde Excel u Outlook cumple esta regla.

### 3. Conversión

- Las tablas de datos se convierten con el formato `dataTable` de `html-to-text`, con `uppercaseHeaderCells: false`
  (el texto del cliente no se cambia) y el ancho de columna por defecto.
- Las demás tablas se convierten con una celda por bloque, como haría la parte de texto, nunca pegadas.
- Las imágenes en línea se ubican con `htmlToTextWithImages` (ADR-0105 §4): una imagen `cid:` queda donde estaba, como
  hoy con las marcas `[image: …]` de Gmail.
- Lo demás de ADR-0048 §6 no cambia: sin scripts, estilos, imágenes remotas ni elementos ocultos; los enlaces quedan
  como texto y URL.

### 4. La limpieza de ADR-0073 corre igual

Sobre ese texto corren, en el mismo orden, los enlaces repetidos (`texto [url]`, que ya reconoce), la cita
(`email-reply-parser`), la firma (la marca del HTML primero) y las marcas de enlaces de ADR-0108. Las pruebas de la
limpieza suman casos con cuerpos que vienen del HTML: Outlook con la cita «De: … Enviado: …» y Gmail con `gmail_quote`.

### 5. Marcas de tabla

El adaptador guarda dónde está cada tabla de datos en el texto (`tables: [{ start, length }]`, desplazamientos UTF-16
como los de `links`, ADR-0108 §4). Es un campo opcional del mensaje: los mensajes sin él se ven como hoy. Una marca que
no cae dentro del texto, o que cruza el comienzo de la firma o de la cita, se descarta; el texto nunca se recorta.

### 6. Cómo la dibuja el panel

Dentro de una marca, el panel usa letra de ancho fijo y `white-space: pre`, sin cortar líneas, con scroll horizontal
dentro del mensaje si la tabla es más ancha que la columna. Lo que está fuera de la marca se ve como hoy. El bloque
tiene un nombre accesible con su propia clave i18n (por ejemplo, «Tabla del correo»). Lo mismo en el panel de triage,
que recibe las marcas de las tablas de cada mensaje («Decisiones ya tomadas», 5).

### 7. Los demás destinos reciben el mismo texto

Slack, los comentarios de Linear (ADR-0124), los clientes MCP (ADR-0104), las notificaciones y la búsqueda reciben el
cuerpo como hoy: texto, ahora con las columnas separadas por espacios. En Slack eso alcanza solo a los mensajes que el
cliente escribe después de abrir el ticket: el padre del hilo nunca lleva la descripción (ADR-0070, tabla de «Contexto»),
así que una tabla del primer correo no llegaba a Slack hasta ADR-0138. Lo que llega va citado como el resto
del mensaje, sin bloque de código («Decisiones ya tomadas», 4). La regla de oro 7 no cambia: solo texto, nunca el
HTML ni los adjuntos. Los espacios alargan el cuerpo; el límite de 20.000 caracteres de ADR-0048 §6 y el adjunto
derivado con el texto completo siguen igual.

### 8. Solo correo nuevo

Aplica a los correos que lleguen después del despliegue. Los mensajes ya guardados no cambian («Decisiones ya
tomadas», 3). Su HTML original sigue en `correo-original.html.txt` mientras la retención de
[ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) no lo borre.

## Alternativas consideradas

### B. Ver el correo original en HTML

Un botón «Ver correo original» que muestre el HTML del cliente, limpio, dentro del mensaje. Es la que más fidelidad da
(tablas, negritas, colores), pero pone en el panel HTML escrito por alguien de afuera. Riesgos y cómo se mitigarían:

| Riesgo | Qué podría pasar | Mitigación |
|---|---|---|
| Ejecución de código (XSS) | Un `<script>`, un `onerror=`, un enlace `javascript:` o un SVG con script corre con la sesión del agente y usa la API como él: responder a clientes, leer lo que el agente puede leer o cambiar la configuración si es administrador. Las páginas del panel no tienen `Content-Security-Policy` (`apps/admin/nuxt.config.ts:104`) | Dos capas: limpiar el HTML con una lista de etiquetas y atributos permitidos (DOMPurify o `sanitize-html`), y mostrarlo en un `<iframe sandbox>` con `srcdoc`, **sin** `allow-scripts` y **sin** `allow-same-origin`, que nunca van juntos. Si la limpieza falla, el `sandbox` impide que el script corra, y el origen opaco le impide usar la sesión |
| Abrirlo fuera del iframe | Si el HTML se sirve como `text/html` desde el dominio del panel, quien abra esa URL en una pestaña lo ejecuta en el origen del panel | No servirlo nunca como documento: llega dentro del JSON y se dibuja solo con `srcdoc`. Por eso hoy se guarda como `.html.txt` y se descarga con `nosniff` y `CSP: sandbox` |
| Rastreo | Imágenes remotas, `background: url()`, `@import`, `@font-face` o `<link>` le avisan al remitente que el correo se abrió, con la IP y la hora. ADR-0048 promete que las imágenes remotas nunca se descargan | Una CSP dentro del `srcdoc` (`default-src 'none'; style-src 'unsafe-inline'; img-src data:`), quitar las URL remotas al limpiar y poner las imágenes `cid:` como `data:` desde los adjuntos ya guardados |
| Suplantación (phishing) | Un correo que imita el panel: «Tu sesión venció, ingresa tu contraseña», o un botón «Aprobar» falso | Sin `allow-forms`, sin `allow-popups` y sin `allow-top-navigation`; un marco y un rótulo fijos («Correo original del cliente»). El iframe no puede tapar el resto del panel |
| Enlaces engañosos | Un texto que nombra un sitio y apunta a otro | Que pasen por la página de redirección de ADR-0108, que muestra el destino real antes de salir, con `rel="noopener noreferrer"` |
| Contenido que hoy no se ve | El HTML trae lo que la conversión quita: elementos ocultos, la cita completa, el correo y el teléfono del cliente | Solo agentes, con los permisos del ticket, como el adjunto de hoy. Nunca va a Slack, Linear, MCP ni al widget (reglas de oro 2 y 7) |
| Limpieza engañada (mXSS) | El limpiador y el navegador interpretan distinto el mismo HTML, y algo prohibido pasa | La capa que manda es el `sandbox`. La biblioteca se mantiene actualizada y entra como dependencia según la política del monorepo |
| Correos enormes | Un HTML de varios MB o con miles de tablas anidadas traba la pestaña | Un límite de tamaño (el de ADR-0049 ya aplica al adjunto) y dibujarlo solo cuando el agente lo pide |

Queda como paso siguiente posible, en otro ADR con su propia revisión de seguridad, si las columnas en texto no
alcanzan.

### C. Tablas en markdown

Guardar las tablas como tablas de markdown. ADR-0087 dejó las tablas fuera del subconjunto de markdown y reservó ese
formato para lo que escriben los agentes; habría que ampliar el lector propio y el editor. Una tabla de 15 columnas
tampoco cabe en el ancho del mensaje.

### D. Rearmar la tabla desde la parte de texto

No se puede: la parte `text/plain` no dice cuántas columnas tenía la tabla, solo trae una celda por línea.

### E. Usar siempre el HTML

Más simple de explicar, pero cambia el cuerpo de todos los correos, y la limpieza de ADR-0073 se ajustó y se probó sobre
la parte de texto de Gmail y Outlook. Descartada por ahora («Decisiones ya tomadas», 1).

## Consecuencias

- Una tabla pegada en un correo se lee en columnas en el panel, sin descargar nada.
- El cuerpo de esos correos cambia de forma: líneas largas con espacios. Slack, Linear y los clientes MCP las muestran
  como texto; en Slack pueden cortarse.
- El mensaje gana un campo opcional (`tables`). No hay migración: los mensajes guardados no lo tienen.
- La limpieza de ADR-0073 suma un camino (el cuerpo desde el HTML) que necesita sus propios casos de prueba.

## Preguntas abiertas

Ninguna.

## Fuera de alcance

- Mostrar el HTML del correo (alternativa B).
- Las tablas de los comentarios importados de Zendesk ([ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md)
  sigue igual).
- La vista del cliente en el widget.
