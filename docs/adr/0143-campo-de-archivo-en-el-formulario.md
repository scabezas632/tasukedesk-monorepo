# ADR-0143: Campo de archivo en el formulario del ticket

- Estado: Aceptada (2026-12-11)
- Implementación: Completa
- Decidida por: el dueño del producto, que la aceptó el 2026-12-11. Pidió el 2026-12-11 «añadir dentro del formulario un campo de adjunto,
  por ejemplo, si para un ticket se necesita si o si algún archivo, imagen, pdf, etc. Pueda ser solicitado al cliente
  sin que este tenga que recordar subirlo como archivo adjunto dentro del cuerpo del mensaje». Ese mismo día eligió que
  el administrador fije cuántos archivos admite cada campo y qué categorías de archivo acepta (§2), que los archivos se
  vean en el campo y en la conversación (§4), que los campos tengan un cupo propio, aparte del mensaje (§5), que un
  servicio con clave de API abra el ticket sin el archivo y que el ticket quede marcado (§6), que el cliente pueda agregar y quitar
  archivos después de enviar (§7), que el agente pueda asignar al campo un archivo que el cliente ya mandó (§8), y dejar
  para otro ADR que el agente se lo pida al cliente desde el panel («Fuera de alcance»).
- Fecha: 2026-12-11
- Modificada por: [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (§11: un campo de archivo cuenta para la
  condición «Campos obligatorios del cliente»; «Fuera de alcance»: pedirle el archivo al cliente),
  [ADR-0180](0180-excel-antiguo-sin-macros.md) (§2: `xls` entra en `SPREADSHEET`),
  [ADR-0163](0163-marca-y-paginas-publicas.md) (§5 y §7: tope de lo que el cliente da a los campos),
  [ADR-0166](0166-imagenes-estandar-por-su-contenido.md) (§2: más tipos en `IMAGE`)
- Modifica a: [ADR-0118](0118-campos-personalizados-del-ticket.md) (§2: un tipo nuevo, `FILE`; §3: su valor; §6:
  dónde se exige; §10: la edición del cliente; §11: mover y dividir; §12 y §13: integraciones, automatizaciones y
  analítica), [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (§1 y §2: la subida pendiente de un contacto
  también se vincula a un campo), [ADR-0049](0049-adjuntos.md) (§2: un cupo propio para los campos; §4: el cliente
  también descarga los archivos de sus campos)
- Relacionada con: [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (quién edita los datos
  del ticket), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (actividad del ticket),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (nombres de archivo en las integraciones),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén y retención),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (automatizaciones),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (copia de adjuntos al mover y dividir),
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (contenido en los clientes MCP),
  [ADR-0112](0112-adjuntos-subidos-por-una-clave-de-servicio.md) (subida por un servicio, en propuesta),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (widget de un grupo),
  [ADR-0120](0120-catalogo-de-campos-de-la-organizacion.md) (catálogo de la organización), las reglas de oro 2, 3, 7 y 9

## Contexto

Muchos casos necesitan un documento para avanzar: la factura de un cobro, la foto de un daño, el plano con el error, el
PDF de un contrato. Hoy el cliente puede adjuntar archivos desde el widget (ADR-0111), pero nada le dice **qué** archivo
se espera ni le impide enviar sin él. Si lo olvida, el agente se lo pide en una respuesta, el cliente vuelve a escribir y
el caso pierde una vuelta completa, con su tiempo de SLA.

El formulario de ADR-0118 ya decide, tema por tema, qué datos se piden y cuáles son obligatorios (`HIDDEN`, `OPTIONAL`,
`REQUIRED`, con condiciones entre campos). Sus tipos son `TEXT`, `NUMBER`, `DATE`, `CHECKBOX`, `SELECT` y
`MULTI_SELECT`, y ninguno lleva un archivo.

Lo que ya existe y este ADR reutiliza:

- **La subida del cliente** (ADR-0111 §1 a §3): `POST /v1/me/attachments` guarda el archivo como una subida `PENDING`
  del contacto, sin ticket. Valida el archivo con las mismas reglas que la subida del agente y pasa por el escáner opcional. Tiene un límite de ritmo por
  contacto (30 subidas cada 10 minutos) y un cupo de 20 subidas pendientes. `OpenTicket` y `AddCustomerMessage` vinculan
  las subidas en la misma unidad de trabajo que guarda el mensaje (`linkCustomerAttachments`), y la limpieza borra a las 24
  horas lo que nadie vinculó.
- **Las reglas de los archivos** (ADR-0049): la lista de tipos permitidos de la instalación, la detección del tipo por el
  contenido, la descarga solo por la API y el BFF, y la retención de ADR-0072 con «Adjunto expirado».
- **La edición de los campos** (ADR-0118 §10): `PUT /v1/me/tickets/:id/custom-fields` para el cliente y
  `PUT /v1/tickets/:id/custom-fields` para el agente, con el evento `TicketCustomFieldsChanged`.
- **La copia de adjuntos al mover y dividir** (ADR-0095 §4): la tarea `ticketing.copy-moved-attachments`.

Falta un campo que pida un archivo, diga qué tipos acepta y que `OpenTicket` pueda exigir.

## Decisión

### 1. Un tipo de campo nuevo: `FILE`

- `CustomFieldDefinition.type` suma `FILE`, «Archivo» en el panel. Vive en el mismo catálogo y cuenta para el mismo
  límite de 20 campos activos. Sigue las mismas reglas por tema (ADR-0118 §4) y se archiva igual.
- **Solo `fill: MANUAL`**: el archivo lo tiene la persona. No admite `SUGGESTED` ni `CONTEXT`, ni `source` ni `trust`.
- **Nunca controla una condición** (ADR-0118 §5): su valor no es un valor cerrado. Sí puede ser controlado: «si Tipo de
  reclamo = Daño, Foto del daño pasa a `REQUIRED`».
- Puede ser un campo del catálogo de la organización (ADR-0120), como cualquier otro tipo, y comparte también su
  configuración (§2).
- La `key`, el `type` y el `fill` no cambian una vez creado, como siempre. El máximo de archivos y las categorías (§2) sí
  cambian, y valen para los valores nuevos: un ticket ya guardado conserva sus archivos aunque pase el máximo nuevo o
  tenga un tipo que el campo ya no acepta.

### 2. Configuración del campo

- **`maxFiles`**: cuántos archivos admite el campo, de 1 a 10; 1 por defecto. «Foto de la boleta» pide uno; «Planos
  afectados», varios.
- **`accepts`**: las categorías de archivo que acepta. Vacío acepta cualquier tipo permitido por la instalación. Las
  categorías agrupan la lista de ADR-0049 §3:

  | Categoría | En el panel | Tipos |
  |---|---|---|
  | `IMAGE` | Imágenes | `png`, `jpeg`, `gif`, `webp`, `heic`, `bmp`, `tiff`, `avif` ([ADR-0166](0166-imagenes-estandar-por-su-contenido.md) §2) |
  | `PDF` | PDF | `pdf` |
  | `DOCUMENT` | Documentos | `docx`, `odt`, `txt` |
  | `SPREADSHEET` | Hojas de cálculo | `xlsx`, `ods`, `csv` |
  | `PRESENTATION` | Presentaciones | `pptx`, `odp` |
  | `VIDEO` | Videos | `webm`, `mp4` |
  | `OTHER` | Otros | el resto de la lista de la instalación (`eml`, `log` y los tipos que la instalación agregue) |

- La categoría de un archivo sale del tipo **detectado por el contenido** (ADR-0049 §3), nunca de la extensión. Una
  categoría nunca amplía la lista de la instalación: un tipo que la instalación no permite no entra por ninguna
  categoría.
- **Página «Formulario»** (ADR-0118 §9): el tipo «Archivo» suma «Cuántos archivos» y «Qué tipos acepta» (casillas con
  los nombres de la tabla), y la frase del campo lo dice con palabras: «El cliente adjunta hasta 3 imágenes o PDF». La
  vista previa muestra el selector. Si en un tema los máximos de los campos de archivo visibles suman más que el cupo
  de §5, la página lo advierte: el cliente no podría llenarlos todos al máximo.

### 3. Valor en el ticket

- La entrada de `customFields` es `{ fieldId, key, value }`, con `value` igual a la lista de ids de los adjuntos, en el
  orden en que el cliente los dio, de 1 a `maxFiles`. Un campo sin archivos no se guarda, como hoy.
- Sin `label` de instantánea: el nombre, el tamaño y el tipo salen de la fila del adjunto, que ya guarda el nombre como
  dato personal y que la retención puede expirar (ADR-0072). Un archivo expirado se muestra como «Adjunto expirado», con
  su tipo y su tamaño, igual que en la conversación.
- La fila del adjunto suma un `customFieldId` opcional: el campo para el que se dio el archivo. Un archivo está en un
  campo como mucho. Sigue siendo un adjunto del ticket, `PUBLIC`, con la retención del ticket, el mismo escáner y la
  misma descarga.
- **Validar es del dominio y del caso de uso** (regla de oro 3), nunca solo del widget. Cada archivo tiene que ser una
  subida que el actor puede vincular (§6 a §8). Además, la lista no puede pasar de `maxFiles` y cada archivo tiene que
  ser de una categoría que el campo acepta. Si no, responde 422 `CUSTOM_FIELD_INVALID` con el `key` en los errores de
  validación. Un archivo que no existe o que no es del actor responde `ATTACHMENT_NOT_FOUND` o
  `ATTACHMENT_NOT_AVAILABLE`, como hoy, sin revelar de quién es.
- Cada cambio es el mismo `TicketCustomFieldsChanged`, con los ids de antes y de después, nunca los nombres.

### 4. Dónde se ven los archivos

- **Panel, sección «Campos»**: cada campo de archivo lista sus archivos con el nombre, el tamaño, la vista previa de las
  imágenes raster y la descarga. Un campo obligatorio vacío se marca como falta, con el aviso «Faltan campos obligatorios»
  de siempre.
- **Conversación**: los archivos dados al abrir el ticket van también en el primer mensaje, con el nombre del campo junto
  a cada uno («Factura»). Los que el cliente o el agente agregan después (§7 y §8) aparecen en la actividad del ticket
  (ADR-0067) como una línea de `TicketCustomFieldsChanged` («El cliente agregó factura.pdf a Factura»), no como un
  mensaje. Agregar un archivo a un campo no escribe un mensaje, no reabre el ticket y no cuenta como respuesta, igual
  que editar un campo hoy.
- **Vista del cliente**: los campos de archivo con `visibleToCustomer` muestran sus archivos, que el cliente puede descargar.

### 5. Límites

- **Por archivo**: los 10 MB de la instalación (ADR-0049 §2).
- **Cupo propio de los campos**: entre todos los campos de archivo de un ticket, como mucho **10 archivos y 25 MB**,
  con los mismos valores por defecto que un mensaje entrante y configurables por variable de entorno como los demás. El
  mensaje conserva su propio cupo de 10 archivos y 25 MB. Una apertura puede llevar hasta 20 archivos y 50 MB.
- El cupo cuenta los archivos que **están** en los campos: los que se agregan después (§7) o asigna un agente (§8)
  cuentan, y los que se quitan liberan su lugar. Lo que el cliente carga después de abrir, incluido lo que ya quitó, tiene
  además un tope de cuatro veces este cupo ([ADR-0163](0163-marca-y-paginas-publicas.md) §8).
- El cupo de subidas pendientes por contacto (20, ADR-0111 §3) alcanza para un mensaje completo más los campos completos
  (10 + 10). El límite de ritmo de las subidas no cambia.

### 6. Dónde se exige un campo de archivo obligatorio

- **Widget y API con el token del cliente**: `OpenTicket` exige los campos de archivo `REQUIRED` del tema elegido,
  condiciones incluidas, como cualquier otro campo (ADR-0118 §6). Cada archivo tiene que ser una subida pendiente de
  **ese** contacto, en su producto o su grupo (ADR-0111 §2, ADR-0116 §9). `OpenTicket` los vincula al primer mensaje y al
  campo en la misma unidad de trabajo que abre el ticket. El widget no habilita «Enviar» hasta que estén y terminen de
  subir.
- **Servicio con clave de API**: un servicio no sube archivos (ADR-0111 §2). Cuando un servicio abre un ticket,
  `OpenTicket` no le exige los campos de archivo: el ticket se abre sin ellos y el panel marca «Faltan campos
  obligatorios», como con un correo. Los demás campos obligatorios se le siguen exigiendo. Un valor para un campo de
  archivo enviado por un servicio responde 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED`, como hoy con `attachmentIds`.
- **Correo**: como hoy (ADR-0118 §6), el ticket se abre sin el archivo y queda marcado. El agente puede asignar el archivo
  que el cliente mandó en el correo (§8).
- Pasar a un estado de categoría `SOLVED` sigue sin exigir los campos obligatorios.

### 7. El cliente agrega y quita archivos después de enviar

- Con las reglas de ADR-0118 §10 (el ticket no está en `SOLVED` ni en `CLOSED` ni descartado, y el campo tiene
  `visibleToCustomer` y no está oculto para el tema), el cliente puede **agregar** archivos hasta `maxFiles` y
  **quitar** cualquiera del campo. Usa `PUT /v1/me/tickets/:id/custom-fields`, que manda la lista completa del campo:
  los archivos que quedan y los ids de las subidas pendientes nuevas.
- Un campo obligatorio no se puede vaciar, como hoy. Para reemplazar un archivo, el cliente manda la lista nueva en un
  solo cambio.
- Quitar un archivo lo saca del campo, no del ticket. Si llegó en el primer mensaje, sigue en la conversación. Si se
  agregó después, sigue en la línea de la actividad, y el agente lo puede descargar. La retención es la de ADR-0072.
- El cliente descarga los archivos de sus campos visibles y los de los mensajes `PUBLIC` de su ticket (ADR-0049 §4). Si
  quita un archivo que no está en ningún mensaje, después solo lo ve el agente.
- Cada cambio es `TicketCustomFieldsChanged` con el contacto como actor, y el agente asignado recibe el aviso del panel
  (ADR-0118 §10).

### 8. El agente asigna un archivo de la conversación

- En «Campos», un agente con un rol en el producto (ADR-0063) puede elegir, para un campo de archivo, «Elegir de la
  conversación». La lista muestra los archivos de los mensajes `PUBLIC` que el **cliente** escribió en ese ticket, por el
  widget o por correo, de una categoría que el campo acepta y que no están en otro campo.
- Nunca ofrece archivos de notas `INTERNAL` ni de respuestas de agentes (regla de oro 2), y el agente nunca sube un
  archivo propio a un campo: el campo guarda solo lo que dio el cliente.
- El agente también puede quitar archivos del campo, con el mismo efecto que en §7.
- Aplican las mismas validaciones (`maxFiles`, categorías, cupo de §5), y la política vive en el caso de uso (regla de
  oro 9). Un archivo expirado no se puede asignar. El cambio es `TicketCustomFieldsChanged` con el agente como actor.

### 9. Mover y dividir (ADR-0118 §11, ADR-0095)

- Un campo de archivo cuyo `key`, `type` y `fill` existen en el producto destino hereda sus archivos como **copias**,
  hechas por la misma tarea `ticketing.copy-moved-attachments` (ADR-0095 §4). Hasta que termina, el panel los muestra
  como «copiando». Las copias tienen la retención del ticket nuevo.
- Se heredan los que caben en el campo destino, en orden, hasta su `maxFiles` y dentro de sus categorías. Los demás
  quedan solo en el ticket original, que sigue como referencia.

### 10. Integraciones, MCP y datos personales (regla de oro 7)

- Los archivos **nunca** se suben a Slack, a Linear ni a ninguna integración. Con `sharedWithIntegrations`, un campo de
  archivo muestra solo cuántos archivos tiene («Factura: 1 archivo»). Solo si la organización activó el contenido de
  los mensajes en las integraciones (ADR-0070), muestra sus nombres, enlazados al ticket en el panel y nunca al archivo
  ni a una URL de descarga. Es lo mismo que ADR-0111 §4.
- **Clientes MCP** (ADR-0104): con el permiso de los datos del ticket, el campo dice cuántos archivos tiene. Sus nombres
  acotados, el tipo y el tamaño llegan solo con el permiso de los mensajes públicos, como los adjuntos de un mensaje. Nunca llegan el contenido ni un enlace de descarga.
- Los eventos, los logs y las métricas llevan ids, tamaño, tipo, `fieldId` y `key`, nunca el nombre ni el contenido.

### 11. Automatizaciones, búsqueda y analítica

- Un campo de archivo no es condición de una regla de automatización ni placeholder (ADR-0118 §13). La analítica no
  agrupa por él y la búsqueda de texto no indexa los nombres de sus archivos.

### 12. Contratos, widget y SDK

- `customFieldTypeSchema` suma `FILE`, y la definición del campo suma `maxFiles` y `accepts`.
- `openTicketRequestSchema.customFields` acepta, para un campo de archivo, una lista de ids de adjuntos subidos con
  `POST /v1/me/attachments`. Lo mismo vale para `PUT /v1/me/tickets/:id/custom-fields`, y para
  `PUT /v1/tickets/:id/custom-fields` del agente, solo con los archivos de §8.
- Las vistas del agente y del cliente devuelven el valor como una lista de `{ id, filename, size, contentType, expired }`.
- **Widget** (`<tasuke-new-ticket>` y la vista del cliente): el campo de archivo es un selector por campo con el contrato
  de ADR-0111 §6. Muestra la lista con el progreso de cada archivo y el botón para quitarlo. Los errores aparecen antes de subir, y la accesibilidad es la misma. El atributo `accept` sale de las categorías,
  solo como ayuda, y el campo dice «Hasta N archivos». Usa la part `custom-field-<key>`, como los demás campos.
  `setFieldValues` no aplica a un campo de archivo: un producto no sube archivos a nombre del cliente.
- `openapi.json` y el SDK se regeneran. El cambio es aditivo para los consumidores (ADR-0016).

### 13. Persistencia y migración

- Staging y producción tienen datos. Ningún catálogo tiene campos de archivo, y los tickets y adjuntos existentes no
  cambian. El `customFieldId` del adjunto es opcional, así que no hace falta migrar datos. Si la vista del ticket
  necesita un índice nuevo, se crea con una migración hacia adelante.

## Alternativas consideradas

- **Marcar en el tema «exige un adjunto», sin un campo**: dice que falta un archivo, pero no cuál. Tampoco permite pedir
  dos documentos distintos ni restringir el tipo.
- **Los archivos solo en el campo, o solo en la conversación**: el dueño del producto eligió los dos lugares (§4). Solo
  en el campo, el agente que lee el hilo no los ve; solo en la conversación, se pierde qué archivo responde a qué pedido.
- **Un tope total compartido con el mensaje** (10 archivos y 25 MB al abrir): mantiene el tope de abuso de hoy, pero un
  formulario con varios campos de archivo choca con los adjuntos del mensaje. El dueño del producto eligió un cupo propio
  (§5).
- **Restringir por extensión en vez de por categoría**: da más control, pero es más técnico para el administrador, y el
  tipo igual se decide por el contenido.
- **Que el agente suba archivos propios al campo**: el campo dejaría de ser solo lo que dio el cliente. El dueño del
  producto eligió asignar solo archivos de la conversación (§8).

## Consecuencias

- El cliente sabe qué archivo se espera, y el agente lo recibe al abrir el ticket, sin una vuelta de más.
- Una apertura puede guardar hasta 50 MB (dos cupos de 25 MB), el doble que hoy.
- La fila del adjunto suma `customFieldId`, y la política de descarga del cliente suma los archivos de sus campos
  visibles.
- Los tipos de ADR-0118 crecen. Las condiciones, las automatizaciones, la analítica y la búsqueda ignoran el tipo
  nuevo.
- Un ticket abierto por un servicio con un tema que pide un archivo queda marcado, hasta que exista una subida por
  servicio (ADR-0112).

## Rollout

1. **Dominio y API**: el tipo `FILE` con `maxFiles` y `accepts`, el valor, la validación, el cupo, la apertura con el
   token del cliente y por un servicio, la edición del cliente, `customFieldId` en el adjunto, la descarga, los eventos,
   los contratos y el SDK.
2. **Panel**: la página «Formulario», la sección «Campos» con «Elegir de la conversación», el primer mensaje con el
   nombre del campo y la línea de la actividad.
3. **Widget**: el selector por campo en el formulario y en la vista del cliente.
4. **Mover y dividir, integraciones y MCP** (§9 y §10).

## Fuera de alcance

- **Pedirle el archivo al cliente desde el panel**: un botón «Pedir al cliente» que mande una respuesta con un enlace para
  subir el archivo al campo, también a quien escribió por correo. Necesita una página pública de subida con su propio
  enlace firmado, como la encuesta de ADR-0086, y queda para otro ADR.
- La subida de archivos por un servicio con clave de API (ADR-0112).
- Automatizaciones, analítica y búsqueda sobre los campos de archivo.
