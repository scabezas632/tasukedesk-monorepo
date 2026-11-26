# ADR-0123: Grabación de pantalla desde el widget

- Estado: Aceptada (2026-11-26)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-26. Clips cortos que caben en el límite actual de 10 MB (no videos
  largos), micrófono opcional y apagado por defecto, y webm/mp4 permitidos en todos los canales.
- Fecha: 2026-11-26
- Modifica: [ADR-0049](0049-adjuntos.md) (la lista de tipos permitidos suma webm y mp4, y el panel reproduce video),
  [ADR-0122](0122-captura-de-pantalla-desde-el-widget.md) (el selector suma «Grabar pantalla»)
- Relacionada con: [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (adjuntos del cliente desde el widget),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (retención de adjuntos)

## Contexto

ADR-0122 agregó «Capturar pantalla» al widget y dejó la grabación para otro ADR. Una imagen no alcanza cuando el
problema es una secuencia: un botón que no responde, un error que aparece después de varios pasos, una animación
que se corta.

Hoy un video no puede entrar a Tasuke Desk:

- La lista de tipos permitidos (ADR-0049 §3) no tiene video. El detector por contenido
  (`sniff-attachment.ts`) devuelve `UNKNOWN` para mp4 (una marca `ftyp` que no es HEIF) y para webm (cabecera EBML).
- Cada archivo que se sube se guarda entero en memoria (multer en memoria, un único `PutObject` en S3, el proxy
  del panel lee el formulario completo, con un tope de 11 MB). Un video de 50–100 MB obligaría a rehacer la
  subida y el guardado por partes.
- Un archivo no puede superar el límite de salida por email (18 MB), porque una respuesta puede reenviarlo.
- Las descargas no admiten pedidos parciales (HTTP Range), que un `<video>` usa para adelantar o atrasar.
- El panel solo muestra en línea imágenes raster (`INLINE_ATTACHMENT_TYPES`, `PREVIEWABLE`).

## Decisión

### 1. Clips cortos dentro del límite actual

La grabación dura como máximo 60 segundos y se detiene sola al llegar al límite. Se graba a 720p como máximo,
con un bitrate de video de alrededor de 1 Mbps (y de audio de unos 48 kbps cuando hay micrófono), para que un clip
completo quede por debajo de los 10 MB de un adjunto del cliente. Los límites de ADR-0049 no cambian: un clip que,
aun así, los supere se rechaza como cualquier archivo, con el mismo mensaje.

No cambia cómo se suben ni cómo se guardan los archivos, ni el límite de salida por email.

### 2. Botón «Grabar pantalla» en el widget

El selector de adjuntos suma «Grabar pantalla» junto a «Capturar pantalla». Aparece solo cuando el navegador tiene
`getDisplayMedia` y `MediaRecorder` (no en iOS ni Android). Es un botón de ícono con nombre accesible y tooltip,
como los demás del selector, agrupado visualmente con el micrófono «Incluir mi voz» (part `record-group`), para que
quede claro que el micrófono pertenece a la grabación. Durante la grabación:

- El navegador muestra su propio aviso de que se comparte la pantalla, y el widget muestra el tiempo transcurrido
  y un botón «Detener». El mismo botón se vuelve un cuadrado rojo de detener y el tiempo aparece en la misma fila,
  después del grupo. Dejar de compartir desde el navegador también detiene la grabación.
- El panel del launcher no se oculta (a diferencia de la captura): el cliente necesita el botón «Detener». Se
  recomienda grabar otra pestaña o ventana; el widget no lo impone.
- Al terminar, el clip entra al borrador como cualquier adjunto (`AttachmentDraft.add`): el cliente lo ve, lo
  puede reproducir y lo puede quitar antes de enviar. Nada se sube mientras se graba.
- Cancelar el permiso no muestra error; otro fallo muestra un mensaje por i18n.

El widget graba en el formato que el navegador soporte, en este orden: webm (VP9, luego VP8) y mp4 (H.264).
El nombre del archivo sigue el de la captura: `grabacion-AAAA-MM-DD-HHmm.webm` o `.mp4`, según el idioma.

### 3. Micrófono opcional, apagado por defecto

Antes de empezar, un botón de alternancia «Incluir mi voz» (`aria-pressed`, apagado) permite sumar el micrófono. Solo cuando está encendido
el widget pide el permiso del micrófono; si el cliente lo niega, graba sin audio y lo avisa. Nunca se graba el
audio del sistema ni de la pestaña. La voz es un dato personal: queda en el adjunto, con la misma retención
(ADR-0072) y las mismas reglas que cualquier archivo.

### 4. webm y mp4 en todos los canales

`webm` y `mp4` pasan a la lista de tipos permitidos de cada instalación (ADR-0049 §3), no solo para el widget:
también se aceptan en el email entrante, en el panel y con «Adjuntar archivos», siempre dentro de los mismos
límites. El detector por contenido reconoce:

- **webm:** cabecera EBML (`1A 45 DF A3`) con `DocType` `webm`. Un Matroska que no es webm sigue rechazado.
- **mp4:** caja `ftyp` con una marca de video ISO (`isom`, `iso2`–`iso6`, `mp41`, `mp42`, `avc1`, `dash`).
  Las marcas HEIF siguen siendo HEIC; QuickTime (`qt  `) no se acepta.

Las extensiones permitidas son `webm` y `mp4` (y `m4v` para mp4). Las demás reglas de ADR-0049 se mantienen: tipo
y extensión deben coincidir, y el escáner de malware los revisa como a cualquier archivo.

### 5. Reproducción en el panel y en el widget

webm y mp4 se suman a los tipos que se muestran en línea. El panel y el widget descargan el clip completo (a lo
sumo 10 MB), lo convierten en un blob y lo reproducen con un `<video controls>` sin reproducción automática. Así
no hace falta soportar HTTP Range, y las descargas siguen como hoy (`nosniff`, `CSP: sandbox`, sin URLs firmadas).

### 6. Integraciones sin cambios

Como cualquier adjunto, un video nunca se sube a Slack, Linear ni a los clientes MCP: a lo sumo se nombra el
archivo (regla de oro 7, ADR-0070).

## Consecuencias

- Los clientes pueden mostrar un problema en movimiento, con su voz si quieren, sin instalar nada.
- No hay grabación en celulares, porque sus navegadores no permiten compartir la pantalla.
- Un minuto es poco para algunos casos; subirlo exige rehacer la subida por partes, HTTP Range y un límite de video
  separado del de email (ver «Videos largos»).
- Los videos que llegan por email o desde el panel también se aceptan. Una instalación que no los quiera no puede
  quitarlos de la lista hoy; si hace falta, se agrega como opción en otro ADR.
- El detector de tipos, los límites del SDK y del panel, y el conjunto de tipos en línea cambian juntos y se
  prueban con archivos webm y mp4 reales.

## Alternativas consideradas

- **Videos largos (50–100 MB).** Útiles para casos largos, pero exigen subir y guardar por partes (API, proxy del
  panel, S3 multipart), HTTP Range y separar el límite de video del de email. Descartada por ahora.
- **Sin audio.** Más simple y con menos datos personales, pero el dueño del producto prefirió que el cliente pueda
  narrar, con el micrófono apagado por defecto.
- **Video solo desde el widget.** Necesitaría reglas de tipos por canal que hoy no existen y seguiría rechazando un
  video que llega por email. Descartada.
- **Ocultar el panel durante la grabación**, como en la captura. Deja al cliente sin el botón «Detener» dentro de la
  página. Descartada: el aviso del navegador alcanza para saber que se graba.
