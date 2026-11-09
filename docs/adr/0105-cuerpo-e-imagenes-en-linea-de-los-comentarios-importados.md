# ADR-0105: Cuerpo e imágenes en línea de los comentarios importados desde Zendesk

- Estado: Aceptada (2026-11-09)
- Implementación: Pendiente (en curso en `fix/zendesk-import-body`)
- Decidida por: el dueño del producto, el 2026-11-09, al pedir que se corrijan los espacios de más y la imagen que no se
  ve en un ticket importado (puntos 1 a 3). Las preguntas abiertas siguen sin decidir.
- Fecha: 2026-11-09
- Modifica a: [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (el cuerpo de los comentarios, que se tomaba
  de `plain_body` tal cual; §8: los adjuntos de un comentario incluyen sus imágenes en línea)
- Relacionada con: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (la importación histórica
  sigue siendo `PLAIN`), [ADR-0049](0049-adjuntos.md) y [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md)
  (límites y retención de los adjuntos)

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
- La imagen se ve como cualquier imagen adjunta del mensaje, no dentro del texto (pregunta abierta 1). El cuerpo sigue
  siendo `PLAIN` (ADR-0087 §3, tabla de formatos).
- La regla de oro 7 no cambia: una imagen en línea es un adjunto y nunca se sube a una integración.

## Consecuencias
- Los comentarios importados se leen como en Zendesk, sin los huecos de líneas vacías.
- Las capturas pegadas en un correo dejan de perderse sin aviso: se ven en el mensaje o figuran en el informe.
- Un comentario puede traer más archivos que antes, por los logos de firma. Cuentan contra los límites, después de los
  adjuntos del cliente.
- Lo ya importado no cambia con una nueva pasada (pregunta abierta 2).

## Preguntas abiertas
1. **Posición de la imagen en el texto.** Mostrarla donde estaba exige ubicar cada `<img>` de `html_body` en el texto y
   relacionarlo con su adjunto. Ni el formato de ese `src` ni su relación con `content_url` están documentados, y un
   cuerpo `PLAIN` importado no tiene hoy dónde guardar la posición: las marcas de imagen solo existen en el correo
   entrante (`email.inlineImages`).
2. **Tickets ya importados.** Los espacios se pueden corregir con una migración de datos sobre los mensajes con
   `externalId` de Zendesk. Las imágenes que faltan requieren volver a leer cada comentario desde Zendesk, algo que el
   importador no hace con los mensajes existentes.
