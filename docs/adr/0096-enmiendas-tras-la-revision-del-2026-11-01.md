# ADR-0096: Enmiendas al formato del cuerpo, la retención y las etiquetas tras la revisión del 2026-11-01

- Estado: Aceptada (2026-11-02)
- Implementación: Completa
- Fecha: 2026-11-02; decisiones D1 a D4 del 2026-11-01
- Decidida por: el dueño del producto (D1 a D4; las enmiendas del §1 llevan su propia fecha)
- Modifica: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§3, §6, §7 y §10),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (§4 y §8),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§1),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (§1 y §4)
- Relacionada con: [ADR-0044](0044-origenes-permitidos-del-widget.md) (§2), [ADR-0048](0048-canal-de-correo.md) (§8),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md), [ADR-0080](0080-respuestas-rapidas-por-producto.md)

## Contexto
La revisión del 2026-11-01 sobre los commits de ADR-0087 y ADR-0091 encontró dos cosas. Varias enmiendas se escribieron
dentro de ADR-0087, una decisión ya aceptada, sin un ADR que las registre. Y algunas conductas no estaban decididas: qué
queda del nombre de un archivo expirado, cómo sale una respuesta escrita en Slack, qué pasa con una imagen de la firma
mientras una respuesta sin enviar la usa. Este ADR registra las enmiendas y fija esas decisiones.

## Decisión

### 1. Enmiendas ya hechas en ADR-0087
No cambian: quedan registradas aquí con la decisión que las autorizó. Las citas vienen de `odd/tasks/`.

| Enmienda en ADR-0087 | Decisión | Origen |
|---|---|---|
| §8: el widget muestra con formato las respuestas `MARKDOWN`, sin esperar a la Fase 8d. Lo que escribe el cliente sigue en texto plano | 2026-10-31, «Arregla los pendiente» | `message-body-format-gaps.md`, L1 y S4 |
| §8 y ADR-0044 §2: la descarga de un archivo (`GET /v1/tickets/{id}/attachments/{attachmentId}`) responde CORS, porque el widget descarga con el token del cliente (ADR-0049 §4) | Consecuencia de la fila anterior, hallada al implementarla | `message-body-format-gaps.md`, L6 |
| §5: una imagen de la firma que se usa se conserva; una que se quitó se borra al pasar el plazo «Conservar los adjuntos», contado desde que se quitó | 2026-10-30, «Detached: purge after the deadline (Recommended)» | `signature-files-retention.md`, S1 |
| §5: esas imágenes entran en el conteo que se confirma; una purgada responde 410 `ATTACHMENT_EXPIRED`; la métrica es propia | 2026-10-30, «2 dale con las 3» | `signature-files-retention.md`, L6 y L7 |
| «Fuera de alcance»: las notas de una derivación siguen en texto plano, y una respuesta rápida insertada en una entra como su texto plano | 2026-10-30, «Leave it as plain for now (Recommended)» | `message-body-format.md`, L18 |

### 2. D1: el nombre de un archivo expirado sale de lo guardado (modifica ADR-0072 §8 y ADR-0073 §1)
Al purgar, el nombre de un archivo expirado deja de estar en lo guardado, también en el texto que lee la búsqueda. Los
correos ya enviados no cambian.

- **Cuerpo `MARKDOWN`:** la referencia sale de `pii.markdown` y de la forma de búsqueda `pii.body`
  (`withoutAttachmentReferences`). Una imagen se va con su `alt`, porque el panel lo llena con el nombre del archivo. Lo
  que quede vacío se va también (una marca, una línea, un título, un elemento de lista, una cita).
- **Cuerpo `PLAIN`:** sale la marca `[image: X]` registrada del archivo, con los desplazamientos de la firma y la cita
  corridos, y cualquier otra marca que lea como su etiqueta o como el nombre exacto del archivo (`withoutImageMarkers`).
- **Lo que se muestra:** ningún texto de ese estado se guarda. Panel y widget listan bajo el mensaje el archivo que el
  cuerpo no referencia, con su propio «Adjunto expirado», el tipo y el tamaño.
- **Lo que también lo perdía:** todos los mensajes del ticket, porque una respuesta deshecha aún nombra un archivo que
  soltó; `Ticket.excerpt`, cuando vino de un cuerpo reescrito (`(sin texto)` si queda vacío); el registro `MARKDOWN` de
  una respuesta común, cuando expira su fuente o la copia de cualquier ticket; y la copia del primer mensaje de un ticket
  dividido, que deja fuera las etiquetas registradas al dividir, porque ninguna expiración llega a esa copia.
- **Atomicidad:** la reescritura y la marca `EXPIRED` van en la misma unidad de trabajo. Un conflicto la revierte, las
  filas siguen `EXPIRING` y la corrida siguiente termina.
- **Lo ya expirado:** la migración `2026-11-01-001-expired-attachment-references` hace lo mismo, sin cambiar `version`.

**Límites abiertos:**
- Queda una marca no registrada cuyo texto no es una etiqueta registrada ni el nombre exacto: nada la ata a un archivo, y
  el texto de una imagen remota se conserva (ADR-0073 §1). En la migración el nombre ya no está en la fila, así que ahí
  solo cuentan las etiquetas registradas.
- Una marca no registrada de un archivo vivo con el mismo nombre que uno expirado pierde su texto.
- Los mensajes posteriores de un ticket dividido que citan una marca la conservan.
- Un registro o una respuesta deshecha cuyos archivos solo se purgaron como `PENDING` conservan el nombre: esa purga no
  es una expiración.

### 3. D2: una respuesta escrita en Slack sale como la del panel (modifica ADR-0087 §3, §7 y §10)
`ReplyToCustomer` recibe desde Slack el texto escapado a markdown (`escapeMarkdownText`) con `bodyFormat: 'MARKDOWN'`. Sale
con HTML y la firma completa, y se lee literal: la sintaxis de Slack no se interpreta.

- **Deshacer:** el modal recibe el texto plano derivado (`plainTextOf`), así que el agente no ve los escapes.
- **Límite:** `REPLY_MAX` (1.200) queda muy por debajo de los 25.000 del markdown.
- **Las notas no cambian:** las de Slack siguen en `PLAIN` con su propia sintaxis.
- **Límite abierto:** el escape convierte la sangría en espacios de no separación y quita los espacios al final de una
  línea, así que el texto no vuelve idéntico en esos dos casos.

**Etiqueta de la imagen en la vista del cliente:** `imageLabelOf` pasó al kernel y `GetTicket` deriva el `body` de un mensaje
`MARKDOWN` en el idioma de los clientes del producto. Si no puede leerlo, queda en español con una advertencia.

### 4. D3: la purga espera a las respuestas sin enviar (modifica ADR-0087 §5)
La purga salta una imagen de la firma que usa una respuesta sin enviar y lo reintenta en una corrida posterior.

- **Sin enviar** es `reply.status` en `SCHEDULED` o `SENDING`. Una respuesta retenida está `SCHEDULED`. `FAILED` no retiene
  el archivo.
- `SignatureFilesInUseReader` lo lee, con un índice parcial nuevo `{ tenantId, reply.status }` en mensajes.
- La vista previa y la corrida excluyen esos archivos, así que no ocupan lugar en el lote.

### 5. D4: una etiqueta archivada se puede editar (modifica ADR-0091 §1)
El `PRODUCT_ADMIN` puede renombrar y cambiar el color de una etiqueta archivada, que sigue archivada. La restricción sale
del dominio, de las pruebas y de [04](../04-casos-de-uso.md). Se elimina el error `TAG_ARCHIVED`, que nunca estuvo en una versión
publicada. Aplicar una archivada sigue rechazándose con `TAG_NOT_AVAILABLE` y `COMPANY_TAG_NOT_AVAILABLE`.

### 6. Una respuesta rápida con un campo vacío siempre se lee (modifica ADR-0087 §6)
`renderCannedResponse` nunca produce markdown que no se pueda leer.

| Lo que queda sin texto | Resultado |
|---|---|
| Un enlace | Se lee su dirección, sin `mailto:` |
| Una imagen copiada al ticket | Toma el nombre base de su archivo como `alt` |
| Un archivo copiado al ticket | Toma su nombre |
| Una referencia a un archivo no copiado | Pasa a su texto (`alt` o nombre); sin texto, se va |
| Código en línea o una marca | Se va |
| Una línea, un título, un elemento de lista, una cita o un bloque de código | Se va; un elemento que tiene una lista anidada se queda |

Una plantilla hecha solo de campos vacíos da un texto vacío: al insertarla en una derivación entra vacía, y la nota de una
automatización recibe el rechazo de cuerpo vacío que ya existía, visible en el historial de la regla.

### 7. El recorrido de una empresa es una tarea programada (modifica ADR-0091 §4)
`products.company-tags-changed` programa `ticketing.refresh-company-tags`, una por empresa y producto. Recorrer dentro
del manejador sería una sola transacción larga aunque fuera por páginas, porque corre en la transacción del inbox y una
unidad de trabajo anidada se une a ella.

- **Una transacción por página**, sin transacción exterior. Al terminar lee otra vez las etiquetas; si cambiaron recorre
  de nuevo, hasta 3 veces, y después la tarea se reprograma.
- **Cambio durante la corrida:** `ticketing.refresh-company-tags-follow-up` cubre el que llega cuando la tarea ya estaba.
- **Reintento:** las páginas confirmadas quedan y la siguiente corrida empieza por la primera, con el conjunto vigente. No
  se guarda ninguna posición.
- **Efecto visible:** el filtro por etiqueta de empresa de la bandeja se actualiza poco después del evento, no mientras se
  procesa.

### 8. Más causas para refrescar `companyTagIds` (modifica ADR-0091 §4)
Además de `ticketing.ticket-company-changed`, refrescan el ticket `ticketing.ticket-opened` (si ya tiene producto),
`ticketing.ticket-imported` y `ticketing.ticket-triaged`. Sin ellos, un ticket nuevo de una empresa etiquetada no mostraría
ninguna etiqueta hasta el siguiente cambio de la empresa.

Cada refresco lee las etiquetas vigentes, nunca las que trae el evento, así que un evento repetido o fuera de orden
converge.

## Alternativas consideradas
- **D1, escribir «Adjunto expirado» en el cuerpo:** guardaría un texto de interfaz en un idioma. Los clientes ya listan un
  archivo que el cuerpo no referencia, con su propia traducción.
- **D1, solo ocultar el nombre al mostrar:** el nombre seguiría en lo guardado y en la búsqueda, y la retención busca que
  no quede.
- **D2, dejar las respuestas de Slack en `PLAIN`:** saldrían solo en `text/plain`, con la firma sin imágenes.
- **D2, traducir el mrkdwn de Slack al subconjunto:** una conversión con casos sin equivalente, que nadie pidió.
- **D3, purgar y quitar la imagen de la respuesta pendiente:** cambiaría un correo que el agente ya vio y confirmó.
- **§7, páginas dentro del manejador:** no cambia nada, por la transacción del inbox.

## Consecuencias
- Una versión con esto suma la migración y los índices del §2 y el §4, y dos tipos de tarea que un proceso anterior no
  conoce: [las notas de 0.6.0](../17-notas-de-version.md) piden detener la versión anterior antes de migrar.
- Un nombre borrado no se recupera: volver atrás es restaurar el respaldo.
- La copia entre almacenes cambia su resultado por el trabajo de retención: ver [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §4.
- La auditoría de `products.company-tags-changed` guarda el conjunto de ids (`tagIds`), la única lista que admite
  `factsOf`: completa o nada. Nada la lee hoy por HTTP.
