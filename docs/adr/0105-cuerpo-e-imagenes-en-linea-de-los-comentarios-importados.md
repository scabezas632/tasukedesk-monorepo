# ADR-0105: Cuerpo e imágenes en línea de los comentarios importados desde Zendesk

- Estado: Aceptada (2026-11-09)
- Implementación: Parcial (falta: confirmar la correspondencia de §4 con un comentario real)
- Decidida por: el dueño del producto, el 2026-11-09, al pedir que se corrijan los espacios de más y la imagen que no se
  ve en un ticket importado (puntos 1 a 3). El mismo día decidió que la imagen se muestre en su lugar dentro del texto y
  aceptó que esos comentarios se guarden como `MARKDOWN` (punto 4). La pregunta abierta la resuelve ADR-0106.
- Fecha: 2026-11-09
- Modifica a: [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (el cuerpo de los comentarios, que se tomaba
  de `plain_body` tal cual; §8: los adjuntos de un comentario incluyen sus imágenes en línea),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§3: un comentario importado que conserva imágenes
  en línea se guarda como `MARKDOWN`; el resto de la importación sigue siendo `PLAIN`)
- Modificada por: [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md) (§5: el importador registra también
  los enlaces de `html_body`)
- Relacionada con: [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) (§3: el mismo escapado del texto que
  las respuestas escritas en Slack), [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§5: la copia
  de un mensaje al dividir un ticket), [ADR-0049](0049-adjuntos.md) y [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (límites y
  retención de los adjuntos)

## Contexto

En un ticket importado desde Zendesk, el correo de un cliente se ve en Tasuke con bloques de líneas vacías que Zendesk no
muestra, y le falta la captura de pantalla que el cliente pegó dentro del texto.

### Lo que hace el importador (2026-11-09)
- **Cuerpo:** `zendeskCommentBody` (`zendesk-ticket.source.ts`) toma `plain_body` sin cambios, solo con las entidades
  decodificadas. Si falta, pasa `body` por la conversión de HTML a texto.
- **Comentarios:** `GET /api/v2/tickets/{id}/comments.json` solo con `page[size]` (`zendesk.client.ts`). El esquema no
  lee `html_body` ni `attachments[].inline`.
- **Nuevas pasadas:** un ticket ya importado solo suma los comentarios que no tiene. Los mensajes existentes nunca se
  reescriben (`ImportHistoricalTicket.refresh`), así que volver a importar no corrige lo ya importado.

### Lo verificado de Zendesk (documentación oficial, 2026-11-09)
- [Ticket Comments](https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_comments/):
  - `body` es «the comment string»: texto con markdown, no HTML («if you include HTML in the `body`, the HTML will be
    stripped out»).
  - `html_body` es «the comment formatted as HTML».
  - `plain_body` es «the comment presented as plain text», la versión más saneada.
- La misma página documenta `include_inline_images`: «Default is false. When true, inline images are also listed as
  attachments in the response». **Es la causa de la imagen que falta:** el importador nunca la pide, así que nunca la
  descarga.
- [Attachments](https://developer.zendesk.com/api-reference/ticketing/tickets/ticket-attachments/): `inline` es «If
  true, the attachment is excluded from the attachment list and the attachment's URL can be referenced within the
  comment».
- No documentado: cómo arma Zendesk `plain_body` a partir del HTML del correo. En el caso real, `plain_body` trae líneas
  con un solo espacio o con espacios al final, y el panel las muestra tal cual porque un cuerpo `PLAIN` conserva cada
  salto de línea.

## Decisión

### 1. El espacio en blanco del cuerpo importado se normaliza
Sobre el texto elegido (punto 2), después de decodificar las entidades:
- los finales de línea `\r\n` y `\r` pasan a `\n`;
- se quitan los espacios al final de cada línea, incluidos el espacio duro (` `) y los demás espacios Unicode. Una
  línea que solo tenía espacios queda vacía;
- varias líneas vacías seguidas quedan en una sola;
- se quitan las líneas vacías del principio y del final.

No se toca nada más: ni la sangría al inicio de una línea, ni los espacios entre palabras, ni lo que el cliente escribió
(un `<script>` o un `Array<string>` siguen siendo contenido).

### 2. El texto sale de `plain_body`, después de `html_body` y por último de `body`
- `plain_body` sigue siendo la fuente preferida.
- Si falta o está vacío, se usa `html_body` con la conversión de HTML a texto que ya existe.
- Si también falta, se usa `body` como texto: no es HTML, así que no pasa por esa conversión.

### 3. Las imágenes en línea se importan como adjuntos del mensaje
- La lectura de comentarios pide `include_inline_images=true`. Cada imagen en línea llega como un adjunto más, con
  `inline: true`, y sigue el mismo camino de ADR-0078 §8: se descarga con la credencial de Zendesk, cumple los mismos
  límites de cantidad, tamaño y tipo, y si no se guarda figura en el informe de quien opera con su motivo.
- Los adjuntos con `inline: false` van primero. Si un comentario supera el límite de archivos o de tamaño, se pierden
  primero las imágenes en línea, que suelen ser logos de firma, y no los archivos que el cliente adjuntó.
- Una imagen en línea que no se puede ubicar en el texto (punto 4) se ve como cualquier imagen adjunta del mensaje,
  debajo del texto.
- La regla de oro 7 no cambia: una imagen en línea es un adjunto y nunca se sube a una integración.

### 4. Las imágenes en línea se muestran en su lugar dentro del texto
- **El texto sale de `html_body`** cuando el comentario tiene al menos un `<img>` que corresponde a una de sus imágenes en
  línea. Solo `html_body` dice dónde estaba cada imagen; `plain_body` no la menciona. El HTML pasa a texto como en el
  punto 2, con cada imagen en su posición, y el espacio en blanco se normaliza igual (punto 1). Los comentarios sin esas
  imágenes siguen los puntos 1 y 2 sin cambios.
- **Correspondencia de un `<img>` con su adjunto**, en este orden:
  1. su `src` es igual al `content_url` o al `mapped_content_url` del adjunto;
  2. los dos llevan el mismo token de adjunto de Zendesk (`/attachments/token/{token}/`);
  3. el nombre del archivo del `src` (su parámetro `name`) es igual al `file_name` del adjunto, y ese nombre no se repite
     entre las imágenes en línea del comentario.

  Un `<img>` sin correspondencia (una imagen externa, por ejemplo) no deja nada en el texto.
- **El mensaje se guarda como `MARKDOWN`** cuando al menos una imagen ubicada se guardó y es de un tipo que el navegador
  muestra (PNG, JPEG, GIF o WEBP). Esto modifica la tabla de ADR-0087 §3, solo para estos comentarios:
  - el texto del cliente va escapado para leerse literal, con el mismo escapado que las respuestas escritas en Slack
    (ADR-0096 §3): un `*` o un `#` que escribió no se convierte en formato;
  - cada imagen queda como `![alt](attachment:<id>)` donde estaba. El `alt` es el de la imagen o, si no tiene, el nombre
    del archivo.
- Una imagen ubicada que no se guardó (límites, descarga fallida) no deja nada en el texto. El informe la lista, como en
  el punto 3.
- **No se reconstruye el formato de Zendesk:** ni negritas, ni listas, ni tablas. Del HTML solo se toman el texto y la
  posición de las imágenes, así que la razón de ADR-0087 para no guardar markdown armado desde HTML de terceros
  («fidelidad falsa») se mantiene.
- **Si el markdown no entra**, porque supera el máximo de un cuerpo `MARKDOWN` (25.000 caracteres) o no pasa la
  validación del subconjunto, el mensaje queda `PLAIN`, con el texto sin las imágenes y las imágenes como adjuntos. Un
  ticket nunca se rechaza por esto.
- **Copia en otro ticket** (dividir un ticket, ADR-0035 §5): un cuerpo `MARKDOWN` se copia como texto plano sin las
  referencias a archivos, igual que un cuerpo `PLAIN` pierde hoy sus marcas de imagen. La copia no lleva archivos.
- **Verificación pendiente:** ni el formato real del `src` ni su relación con `content_url` están documentados. Hay que
  confirmar la correspondencia con un comentario real antes de la próxima importación en producción.

## Consecuencias
- Los comentarios importados se leen como en Zendesk, sin los huecos de líneas vacías.
- Las capturas pegadas en un correo dejan de perderse sin aviso: se ven donde el cliente las pegó, debajo del texto si
  no se pueden ubicar, o figuran en el informe.
- Un comentario puede traer más archivos que antes, por los logos de firma. Cuentan contra los límites, después de los
  adjuntos del cliente.
- La importación queda mezclada: los comentarios con imágenes ubicadas son `MARKDOWN` y el resto `PLAIN`. Entre unos y
  otros puede notarse una pequeña diferencia de espaciado entre párrafos.
- Lo ya importado no cambia con una nueva pasada (pregunta abierta 1).

## Preguntas abiertas
1. **Tickets ya importados.** Resuelta por [ADR-0106](0106-resincronizacion-de-comentarios-ya-importados-desde-zendesk.md)
   (2026-11-09): un comando del operador resincroniza los comentarios de los tickets que nadie respondió en Tasuke.
