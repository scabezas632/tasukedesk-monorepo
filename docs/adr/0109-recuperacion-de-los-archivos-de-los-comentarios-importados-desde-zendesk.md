# ADR-0109: Recuperación de los archivos de los comentarios importados desde Zendesk

- Estado: Aceptada (2026-11-10)
- Implementación: Completa. Guía de operación en
  [Recuperar los archivos que no se descargaron](../14-operacion/08-importar-tickets-desde-zendesk.md#recuperar-los-archivos-que-no-se-descargaron---files)
- Decidida por: el dueño del producto, el 2026-11-10, al pedir recuperar las imágenes y archivos perdidos y decidir que los
  tickets respondidos en Tasuke sigan fuera
- Fecha: 2026-11-10
- Modifica a: [ADR-0106](0106-resincronizacion-de-comentarios-ya-importados-desde-zendesk.md) (§4: con `--files`, un
  mensaje ya resincronizado se vuelve a revisar y se descargan los archivos que le faltan),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (§8: un archivo importado recuerda su id de Zendesk)
- Relacionada con: [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) (§3 y §4: las imágenes
  en línea y su lugar en el texto), [ADR-0049](0049-adjuntos.md) (límites de los adjuntos),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (retención de los adjuntos), la regla de oro 7

## Contexto

Desde el primer cliente de Zendesk del importador (2026-10-22) hasta la 0.8.2, ninguna descarga de un archivo funcionó. El
cliente pedía cada archivo con `Accept: application/json`; Zendesk redirige la descarga a su red de contenidos
(`*.zdusercontent.com`), que responde `406` a ese encabezado. El importador lo tomaba como un archivo no disponible
(`unavailable`), lo dejaba en el informe de quien opera y seguía con el resto del ticket. La 0.8.2 corrigió la descarga
(`Accept: */*` en cada salto), pero no recupera lo que ya se perdió.

### Lo que se perdió en producción
- La importación original dejó fuera **11 archivos adjuntos** de los clientes. Están listados, con su comentario y su
  motivo, en el informe de cada ticket importado (`zendesk_import_items`, en `pii.attachmentsSkipped`).
- La resincronización de ADR-0106, corrida con la 0.8.1, reescribió 77 mensajes y no guardó ninguna de las **47 imágenes
  en línea de 31 comentarios de 21 tickets** que intentó descargar (su informe, `resync.json`).

### Por qué no basta con volver a correr la resincronización
- La resincronización toma cada mensaje una sola vez, por la versión del importador con que se escribió (ADR-0106 §4).
  Los 77 mensajes reescritos ya tienen la versión actual, así que otra pasada no los vuelve a tomar.
- Solo descarga las imágenes en línea de un comentario: los demás archivos los traía la importación original, que se daba
  por buena. Los 11 archivos adjuntos no se volverían a pedir nunca.
- Subir la versión del importador tampoco sirve. El cálculo del cuerpo no cambió (sería una versión que no corresponde a
  ningún cambio) y un archivo guardado no recuerda su id de Zendesk: volver a tomar un mensaje que sí guardó sus archivos,
  por ejemplo uno importado con la 0.8.2, los duplicaría.

## Decisión

### 1. Un archivo importado recuerda su id de Zendesk
- La fila de un archivo que trae la importación o la resincronización guarda su id en Zendesk con el prefijo del sistema
  de origen (`zendesk:<id>`), igual que un mensaje importado guarda el de su comentario.
- Es un campo opcional: los archivos guardados antes de este cambio no lo tienen y no hay migración de datos.
- No es un dato personal y la API no lo expone. Nunca va a un log junto al nombre del archivo.
- Se conserva cuando vence la retención del archivo: el vencimiento borra el contenido, el nombre y el SHA-256 (ADR-0072
  §8), no el id de Zendesk.

### 2. `import zendesk --resync --files` recupera los archivos que faltan
- Es la resincronización de ADR-0106 con una opción más, y acepta las mismas: `--dry-run` y `--report`. Toma los mismos
  tickets y deja fuera los mismos: los respondidos en Tasuke (`answered_in_tasuke`) y los que no se pueden modificar
  (`not_modifiable`). Como no sabe qué falta sin leer el ticket en Zendesk, pide a Zendesk cada ticket que toma.
- Revisa **todos** los mensajes importados del ticket, de cualquier versión del importador. Los archivos que le faltan a
  un mensaje son los de su comentario (primero los adjuntos y después las imágenes en línea, en el orden de una
  importación, ADR-0105 §3) cuyo id de Zendesk no está en ninguno de los archivos del mensaje.
- Un archivo vencido cuenta como presente: la retención nunca se deshace.
- Solo se descargan los que faltan. Los archivos que el mensaje ya tiene cuentan para el límite de archivos y de tamaño
  del mensaje (ADR-0049 §2).
- El cuerpo se vuelve a calcular como lo calcula una importación (ADR-0105 §1 a §4), con todos los archivos del mensaje:
  los que ya tenía, emparejados con su comentario por el id de Zendesk, y los nuevos. Un archivo vencido no vuelve al
  texto. Un mensaje al que no le falta nada no cambia, ni se descarga nada para él.
- Un mensaje de una versión anterior del importador se resincroniza además como lo hace `--resync` sin `--files`: el modo
  de archivos incluye todo lo que hace la resincronización.

### 3. Sin el id de Zendesk, el mensaje no se toca
- Un mensaje con algún archivo guardado sin id de Zendesk (los que guardó la 0.8.2 antes de este cambio) nunca se toma para
  recuperar archivos, porque no hay cómo saber cuáles ya tiene. El informe lo lista. Así nunca se duplica un archivo.
- Si además es de una versión anterior del importador, igual se resincroniza como en ADR-0106: sus imágenes en línea nunca
  se importaron.

### 4. Sin `--files`, `--resync` no cambia
`import zendesk --resync` sigue siendo la resincronización de ADR-0106: toma una sola vez los mensajes de una versión
anterior y solo descarga sus imágenes en línea.

### 5. Es silenciosa, y se puede volver a correr
- Como en ADR-0106 §6, no registra eventos: ninguna integración, notificación ni automatización reacciona. Solo agenda el
  vencimiento diario de los archivos, como cualquier archivo guardado (ADR-0072 §7).
- El informe lista los archivos agregados y los que siguen sin guardarse, con su motivo. Igual que el informe de
  ADR-0106, solo lleva ids, códigos, cantidades y nombres de archivo.
- Un archivo que sigue sin estar disponible se vuelve a intentar en la siguiente corrida. Una corrida después de otra
  completa no encuentra nada que falte.

### 6. La prueba no descarga nada
Con `--dry-run` lee Zendesk, aplica los mismos límites con el tamaño que declara Zendesk y lista los archivos que
agregaría, sin descargar ni escribir nada.

## Consecuencias
- Los tickets importados que nadie respondió en Tasuke recuperan los archivos que perdieron por la falla de la descarga,
  en el texto donde estaban o debajo de él.
- Los 4 tickets ya respondidos en Tasuke y los cerrados o descartados siguen como están. Mientras Zendesk siga
  disponible, sus archivos se pueden ver allá.
- La corrida pide a Zendesk cada ticket importado que toma, no solo los pendientes: tarda más que una resincronización
  sin `--files`.
- Los archivos que se guarden de aquí en adelante, por importación, resincronización o `--files`, recuerdan su id de
  Zendesk. Un campo nuevo y opcional, sin migración.
- Un mensaje con archivos guardados por la 0.8.2 antes de este cambio queda fuera de `--files` para siempre. El informe
  los lista para revisarlos a mano.
