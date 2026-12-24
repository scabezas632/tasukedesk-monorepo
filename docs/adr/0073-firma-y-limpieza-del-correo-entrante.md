# ADR-0073: Firma y limpieza del correo entrante, y cita configurable en la respuesta

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) (§1: la marca de un archivo expirado sale del cuerpo),
  [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md) (§1: el correo entrante registra dónde está cada
  enlace, para que el panel lo muestre con su texto), [ADR-0137](0137-tablas-del-correo-entrante-en-columnas.md)
  (§1-2: la misma limpieza corre sobre el texto que sale del HTML cuando el correo trae una tabla de datos, y la marca
  de una tabla nunca cruza el inicio de la cita ni de la firma), [ADR-0166](0166-imagenes-estandar-por-su-contenido.md) (§1:
  la marca `[cid:…]` de Outlook se escribe como `[image: X]`), [ADR-0167](0167-historial-del-correo-como-conversacion.md) (§2:
  la firma se busca antes del historial del correo, y Slack omite el historial de una respuesta)
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§6: el cuerpo se limpia de artefactos de Gmail y se marca dónde
  empieza la firma; §8: la cita del último mensaje del cliente pasa a ser configurable por producto, por defecto sin
  cita)
- Complementa: [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (§7: el reflejo en Slack de un correo
  del cliente omite la firma detectada; §6, correo y teléfono del contacto, sin cambios)
- Relacionada con: [ADR-0034](0034-nucleo-de-tickets.md) (§4: normalización del cuerpo),
  [ADR-0049](0049-adjuntos.md) (§4: descarga autorizada y vista previa de imágenes raster),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (la retención borra los adjuntos derivados, también el
  HTML original)
- Origen: retroalimentación del piloto del 2026-10-19 (el correo del cliente se lee con ruido: firmas, imágenes y
  enlaces repetidos)
- Decidida por: el dueño del producto (decisión de producto del 2026-10-20, puntos 1 a 4: cuerpo limpio, firma
  plegada, cita configurable por producto y sin backfill; aceptada el 2026-10-20; ver
  [Preguntas abiertas](#preguntas-abiertas))
- Fecha: 2026-10-20

## Resumen
Tres cambios sobre el correo, solo para mensajes nuevos:

1. **Cuerpo limpio.** Al ingresar, se quitan del cuerpo los artefactos que Gmail genera en la parte `text/plain` de la
   firma y el texto repetido de los enlaces (`texto <url>`, `+56 9 … <+569…>`). Un `[image: X]` que corresponde a una
   imagen en línea (`cid:`) que Tasuke guardó se muestra en su lugar en el panel. Las imágenes remotas nunca se
   descargan. El HTML original sigue guardado como adjunto derivado.
2. **Firma plegada.** El adaptador marca dónde empieza la firma (`signatureStart`), antes de la cita. El cuerpo guarda
   el texto completo; el panel pliega la firma tras «Firma», igual que la cita.
3. **Cita configurable.** La respuesta por correo cita el último mensaje del cliente solo si el producto lo pide, y
   nunca con su firma. **Por defecto, sin cita**: cambia el comportamiento actual.

Los nombres marcados *(propuesto)* todavía no existen en el código.

## Contexto

### El cuerpo hoy
- **Texto.** `PostalMimeEmailParser` usa la parte `text/plain` cuando existe; el HTML se convierte con `html-to-text`
  solo si no hay parte de texto (ADR-0048 §6; `apps/api/src/email/infrastructure/mime/postal-mime-email.parser.ts:39-41`).
- **Cita.** `quoteStartOf` (mismo archivo, líneas 15-22) usa `email-reply-parser` 2.3.9 (MIT) y guarda el desplazamiento
  `email.quoteStart`. El cuerpo conserva el texto completo (`apps/api/src/ticketing/domain/message.ts:211`,
  `message.schema.ts:82`).
- **HTML original.** Se guarda como adjunto derivado `correo-original.html.txt`
  (`apps/api/src/email/application/process-inbound-email.ts:22,192`), solo para agentes. Con ADR-0072, la retención
  también lo borra.
- **Imágenes en línea.** Las `cid:` se guardan como adjuntos (parser, línea 57; puerto
  `apps/api/src/email/application/ports/inbound-email-parser.ts:32`), pero no se ubican en el texto. Las imágenes
  remotas nunca se descargan.

### El panel hoy
`TicketMessages.vue` (`apps/admin`, líneas 133-140) muestra el cuerpo como texto plano escapado y pliega lo que sigue a
`quoteStart` tras «Mostrar texto citado». La firma no tiene tratamiento: se ve completa, con su ruido.

### La respuesta hoy
`replyTextOf` (`apps/api/src/email/infrastructure/outbound/compose-email.ts:110-118`) cita siempre el último mensaje
`PUBLIC` del cliente, cortado en `quoteStart` (`apps/api/src/ticketing/application/deliver-reply.ts:255`). La firma del
cliente queda dentro de la cita y se le reenvía en cada respuesta.

### De dónde viene el ruido
- **Artefactos de la parte `text/plain` de Gmail:** `[image: Logo]` por cada imagen, `texto <https://…>` por cada
  enlace, y teléfonos repetidos (`+56 9 1234 5678 <+56912345678>`).
- **Firmas que no se detectan.** `email-reply-parser` reconoce una firma solo después de `--` o de «Enviado desde…».
  Las firmas reales casi nunca usan ese separador.
- **Marcas en el HTML.** Los clientes de correo sí marcan la firma y la cita en el HTML: Gmail con `div.gmail_signature`
  y `div.gmail_quote`; Outlook con `#Signature` y `#divRplyFwdMsg`; Apple Mail con `blockquote[type=cite]`.

## Decisión

### 1. Cuerpo: limpieza determinista al ingresar
- **Decisión:** el adaptador de correo limpia el texto antes de guardarlo, con reglas fijas y sin modelos:
  - **Enlace repetido:** `texto <url>` queda como `texto` cuando `texto` ya es esa URL (sin esquema ni barra final) o el
    mismo teléfono (mismos dígitos). Si el texto visible es otro, la URL se conserva: ADR-0048 §6 exige que un enlace
    quede como texto visible con su URL.
  - **`[image: X]` con imagen guardada:** se conserva en el texto y se registra su posición junto al id del adjunto
    `cid:` que le corresponde (`email.inlineImages` *(propuesto)*: desplazamiento, largo e id). La correspondencia sale
    del HTML (el `alt` o el nombre de la imagen `cid:` en ese orden de aparición).
  - **`[image: X]` sin imagen guardada, dentro de la firma** (una imagen remota, que nunca se descarga): se quita.
    Fuera de la firma se conserva en el cuerpo, porque su texto alternativo puede decir algo (confirmado por el dueño
    del producto el 2026-10-20).
  - La limpieza ocurre antes de calcular `quoteStart` y `signatureStart`, que se miden sobre el texto final. Después se
    aplica la normalización de siempre (NFC, sin NUL; ADR-0034 §4) y el límite de largo de ADR-0048 §6.
- **Panel:** cada `[image: X]` registrado se reemplaza en su lugar por la imagen, **solo si es raster**, descargada por
  la ruta autorizada existente (BFF y `GET /v1/tickets/:id/attachments/:attachmentId`, ADR-0049 §4). Si el adjunto se
  rechazó o falta, se muestra el texto `[image: X]`.
- **Al expirar** ([ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §8,
  [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §2): la marca registrada sale del cuerpo, con
  `quoteStart` y `signatureStart` corridos, y también cualquier otra que lea como su etiqueta o como el nombre exacto del
  archivo. **Límite abierto:** queda una marca no registrada con otro texto, porque nada la ata a ese archivo.
- **HTML original:** sigue guardándose como adjunto derivado, sin cambios. Es la referencia si la limpieza se equivoca.
- **Razón:** el ruido repetido no aporta información y la regla exacta no tiene falsos positivos; el cliente nunca ve
  este cuerpo como correo, así que limpiarlo no cambia lo que escribió. Medir los desplazamientos al ingresar evita
  depender del HTML, que la retención puede borrar.
- **Alternativas descartadas:**
  - *Mostrar el HTML sanitizado en el panel:* reabre el riesgo de contenido activo y de rastreo que ADR-0048 evitó, y
    choca con ADR-0049 (`html` está bloqueado y se descarga como `attachment`).
  - *Limpiar al mostrar, sin tocar lo guardado:* repite la lógica en cada cliente (panel, widget, Slack) y en la cita
    saliente.
  - *Descargar las imágenes remotas:* revela al remitente que el correo se abrió y desde dónde (píxeles de rastreo).

### 2. Firma: dónde empieza, plegada en el panel
- **Decisión:** el adaptador guarda `email.signatureStart` *(propuesto)*, un desplazamiento en el cuerpo anterior a
  `quoteStart` (o `null`). Fuentes, en este orden; la primera que encuentra una firma gana:
  1. **`html`:** las marcas del HTML (`div.gmail_signature`, `#Signature` de Outlook). Se convierte a texto el inicio
     del bloque marcado y se busca en el texto, antes de la cita, como ya hace `quoteStartOf` con la cita.
  2. **`delimiter`:** el fragmento de firma de `email-reply-parser` (`--`, «Enviado desde…»).
  3. **`heuristic`:** un bloque de cierre de líneas cortas, al final del texto propio, con teléfonos, enlaces o
     `[image: …]`.
- **Cuerpo:** guarda el texto completo, también la firma. El panel la pliega tras **«Firma»** (desplegable), como la
  cita; el orden es texto, firma, cita.
- **Respuesta:** la firma del cliente nunca entra en una cita saliente (punto 3).
- **Slack:** cuando el texto de un correo del cliente se refleja en un hilo interno (ADR-0070 §7, mensajes del ticket
  en los hilos internos), se omite lo que va desde `signatureStart`: Slack muestra solo lo que escribió el cliente. Un
  mensaje sin firma detectada se refleja como hoy. El corte se hace del lado de ticketing, antes de que el texto llegue
  al contexto de Slack, igual que el reemplazo de ADR-0070 §6, que se sigue aplicando al texto que queda.
- **Razón:** el HTML es la señal más fiable cuando existe; las otras dos cubren el correo sin marcas. Plegar en vez de
  borrar mantiene la regla de ADR-0048 §6: un recorte equivocado se corrige mirando lo plegado. Dejar la firma fuera de
  Slack sirve a la regla de oro 7: la firma suele traer el teléfono, el cargo y la dirección del cliente, y las
  integraciones reciben menos datos personales.
- **Alternativas descartadas:**
  - *Borrar la firma del cuerpo:* un falso positivo perdería texto del cliente sin vuelta atrás.
  - *Un modelo de lenguaje:* no es determinista, cuesta por mensaje y enviaría el texto del cliente a un tercero.
  - *Otra biblioteca de recorte:* las conocidas usan las mismas señales de texto que `email-reply-parser`; las marcas del
    HTML aportan más.

### 3. Respuesta: cita configurable por producto, por defecto sin cita
- **Decisión:** los ajustes de respuesta del producto (`ReplySettings`, `apps/api/src/shared/kernel/reply-settings.ts`)
  suman `quoteMode` *(propuesto)*, que configura el `PRODUCT_ADMIN`:
  - `NONE`, «Sin cita» (**por defecto**): la respuesta lleva el cuerpo del agente, la firma del producto y la línea con
    el número del ticket, sin cita ni su encabezado.
  - `LAST_CUSTOMER_MESSAGE`, «Último mensaje del cliente, sin firma»: la cita de hoy, cortada en el primero de
    `signatureStart` y `quoteStart`. Si no queda texto, no se cita.
- **Almacenamiento aditivo:** un producto sin el campo (todos los de hoy) se lee como `NONE`. No hay migración.
- **Cambia el comportamiento actual.** Hoy toda respuesta cita el último mensaje. Desde este cambio, ningún producto
  cita, **también el producto existente de staging**, hasta que alguien cambie el ajuste.
- El hilado no cambia: depende del `Message-ID`, `In-Reply-To`, `References` y la subdirección (ADR-0048 §4 y §8), no de
  la cita.
- **Razón:** el programa de correo del cliente ya muestra su propio historial; repetirlo alarga cada respuesta y reenvía
  su firma. Un producto que quiere la cita la enciende.
- **Alternativas descartadas:**
  - *Una sola opción para toda la organización:* los productos tienen clientes y costumbres distintas, y los ajustes de
    respuesta ya son por producto (ADR-0048 §8).
  - *Mantener la cita por defecto:* conserva el ruido que motivó este ADR.
  - *Citar todo el historial:* repite lo que el cliente ya tiene.

### 4. Solo mensajes nuevos
- **Decisión:** la limpieza, `signatureStart` e `inlineImages` se calculan solo al ingresar. No se recalculan mensajes
  guardados.
- **Razón:** el HTML original de un mensaje viejo puede haber expirado (ADR-0072), y reescribir cuerpos guardados exige
  una migración hacia adelante sobre los datos del piloto.
- **Efecto:** un mensaje anterior se ve como hoy. Si un producto elige `LAST_CUSTOMER_MESSAGE` y el último mensaje del
  cliente es anterior a este cambio, la cita se corta solo en `quoteStart` y puede llevar la firma.

### 5. Privacidad y observabilidad (regla de oro 7)
- Los logs y métricas llevan solo contadores y etiquetas, nunca texto: `signature_detected` con `source`
  `html | delimiter | heuristic`, y contadores de enlaces e imágenes limpiados. Nunca la firma, una URL ni un teléfono.
- La red de seguridad de ADR-0070 §6 (reemplazo exacto del correo y teléfono del contacto antes de Slack) no cambia.
- Las pruebas usan correos sintéticos de Gmail, Outlook y Apple Mail (con y sin HTML, con y sin firma, con imágenes
  `cid:` y remotas), nunca correos reales.

## Consecuencias
- El agente lee el mensaje del cliente sin firma ni ruido, y la abre si la necesita.
- Los hilos internos de Slack ya no muestran la firma de un correo del cliente con firma detectada.
- El cliente recibe respuestas más cortas, sin su propia firma citada.
- **Cambio visible en staging:** las respuestas dejan de citar hasta que el `PRODUCT_ADMIN` elija la cita.
- El cuerpo guardado de un correo nuevo ya no es idéntico a la parte `text/plain`; el original exacto queda en el HTML
  derivado mientras no expire.
- Una detección heurística puede plegar texto que no es firma; queda a un clic, y la cita saliente puede perder ese
  texto.
- El contrato del mensaje suma `email.signatureStart` y `email.inlineImages` (aditivos): cambian `packages/contracts`,
  `openapi.json` y el SDK generado.
- Sin backfill, conviven mensajes con y sin firma marcada.

## Rollout
1. **API:** limpieza, `signatureStart`, `inlineImages` y el log `signature_detected`, con pruebas sobre los correos
   sintéticos. El cuerpo y el contrato cambian solo para correo nuevo. El reflejo en Slack corta en `signatureStart`.
2. **Respuesta:** `quoteMode` en `ReplySettings`, lectura de un producto sin el campo como `NONE`, y el corte por firma
   en `deliver-reply.ts`. Se avisa al piloto antes de desplegar, porque las respuestas dejan de citar.
3. **Panel:** la firma plegada, las imágenes en línea y el selector de cita en los ajustes del producto **esperan al
   rediseño del panel de administración**. Hasta entonces el panel ignora los campos nuevos y muestra el cuerpo limpio
   con la cita plegada, como hoy. El selector no existe todavía en el panel: el ajuste solo se cambia por la API.

   > **Nota de implementación (2026-10-21):** el rediseño del panel llegó antes que este ADR, así que el paso 3 se
   > entregó junto con los pasos 1 y 2: la firma plegada, las imágenes en línea y el selector «Cita en la respuesta»
   > existen en el panel desde la misma versión.

## Fuera de alcance
- Recalcular mensajes guardados (punto 4).
- Mostrar el HTML del correo en el panel.
- Descargar imágenes remotas.
- Firmas personales de los agentes o cambios en la firma del producto (ADR-0048 §8).
- Limpiar el texto que escriben los agentes o los mensajes de otros canales (widget, API).
- Detectar firmas en otros idiomas que los que ya reconoce `email-reply-parser`, salvo por las marcas del HTML y la
  heurística.

## Preguntas abiertas
Ninguna. El dueño del producto las respondió el **2026-10-20**:

1. **`[image: X]` sin imagen guardada:** se quita solo dentro de la firma; fuera de ella se conserva en el cuerpo
   (punto 1).
2. **Firma en las integraciones:** el reflejo en Slack de un correo del cliente omite la firma detectada; un mensaje sin
   firma detectada se refleja como hoy (punto 2).
