# ADR-0111: Adjuntos del cliente desde el widget

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto, el 2026-11-12: el cliente adjunta archivos desde el widget al abrir una
  consulta y al responder, con los mismos límites, tipos, antivirus y retención que los adjuntos del correo entrante.
  Aceptó este ADR el mismo día, con sus preguntas abiertas resueltas.
- Fecha: 2026-11-12
- Modificada por: [ADR-0162](0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md) (§2 y §6: el límite de lo que manda el cliente
  y los tipos los informa la API al widget), [ADR-0193](0193-antivirus-para-los-adjuntos.md) (§3: un archivo que el antivirus no
  puede abrir pasa con un aviso),
  [ADR-0194](0194-cuarentena-para-los-archivos-de-los-clientes.md) (§3: cuando el antivirus no responde, el archivo se sube igual y queda
  retenido)
- Modifica a: [ADR-0049](0049-adjuntos.md) (§1: una subida pendiente también puede ser de un contacto, sin ticket
  hasta vincularse; el cliente ya no queda fuera de la subida),
  [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) («Fuera de alcance»: los adjuntos del
  cliente pasan a este ADR)
- Relacionada con: [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (token del cliente y `ContactAuthGuard`),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (un mensaje a un ticket cerrado va a su
  continuación), [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) (lo que ve el cliente),
  [ADR-0044](0044-origenes-permitidos-del-widget.md) (orígenes permitidos), [ADR-0048](0048-canal-de-correo.md) (§6:
  los archivos del correo del cliente), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (nombres de
  archivo en las integraciones), [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén y retención),
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§8: limitador de ritmo compartido en Mongo), las reglas de oro
  2, 7 y 9

## Contexto

Hoy solo los agentes suben archivos. `POST /v1/tickets/:id/attachments` está protegido por `AgentAuthGuard` y el caso
de uso `UploadAttachment` responde `AttachmentUploadNotAllowedError` (403) a cualquier actor que no sea un agente que
trabaja el ticket. Los contratos `openTicketRequestSchema` y `ticketMessageRequestSchema` son estrictos y no llevan
`attachmentIds`. ADR-0107 dejó la vista «Responder» y el formulario de nueva consulta sin adjuntos y pidió un ADR propio
para abrir la subida a los clientes.

Un cliente que escribe por correo, en cambio, ya adjunta archivos: el canal de correo los guarda con
`Attachment.received` (ADR-0048 §6), vinculados al mensaje desde el inicio, con los límites de entrada de ADR-0049 §2,
la lista de tipos permitidos y la detección por contenido de §3, el antivirus opcional de §5 y la retención de ADR-0072.
El widget debe ofrecer lo mismo, sin abrir una puerta nueva a contenido que no pasa por esas reglas.

Lo que el código ya resuelve y este ADR reutiliza:

- **Subir y vincular son pasos separados** (ADR-0049 §1): el archivo queda `PENDING` y el caso de uso que escribe el
  mensaje lo vincula en su transacción con `linkAttachments`, con un cambio condicional que compite limpio con la
  limpieza. `PurgePendingAttachments` (`ticketing.purge-pending-attachments`) borra los pendientes de más de 24 horas
  (`PENDING_ATTACHMENT_TTL_MS`), por organización.
- **Límites:** `AttachmentLimits.DEFAULTS` en `apps/api/src/ticketing/domain/attachment.ts`: 10 MB por archivo, 10
  archivos por mensaje, 25 MB en total por mensaje entrante (`maxInboundMessageBytes`). `checkMessageAttachments` los
  aplica con la dirección `INBOUND`.
- **Descarga del cliente:** `GET /v1/tickets/:id/attachments/:attachmentId` ya acepta el token del cliente
  (`ContactOrAgentGuard`) y `OpenAttachment` le entrega solo los archivos de sus mensajes `PUBLIC` y de las respuestas
  `SENT`. El widget ya muestra y descarga los adjuntos de la conversación.
- **Antivirus:** el único adaptador de `MalwareScanner` es `NoOpMalwareScanner`, que marca todo `NOT_SCANNED`.
- **Límite de ritmo:** existe el puerto `RateLimiter` (`shared/application/rate-limiter.ts`) con un adaptador en memoria
  y uno compartido en Mongo (`MongoRateLimiter`, ADR-0103 §8). Hoy ninguna ruta del cliente cuenta sus llamadas.

Dos rasgos del flujo del cliente impiden copiar tal cual la subida de los agentes:

1. **Al abrir una consulta no hay ticket todavía**, y la fila de un adjunto exige un `ticketId`.
2. **Una respuesta puede terminar en otro ticket.** `AddCustomerMessage` lleva el mensaje a la última continuación de la
   cadena cuando el ticket está `CLOSED`, o abre una nueva (ADR-0035 §2). Un archivo atado al ticket en que el cliente
   escribió no se podría vincular al mensaje que termina en su continuación.

## Decisión

### 1. Subir primero y vincular después, con una subida pendiente del contacto
- **Ruta nueva:** `POST /v1/me/attachments` (`multipart/form-data`, campo `file`), con `ContactAuthGuard`, el mismo
  interceptor `AttachmentUploadInterceptor` (corta la lectura al pasar el límite por archivo) y la verificación de
  orígenes de ADR-0044. Responde 201 con el mismo `Attachment` del contrato que la subida del agente. Sirve para abrir
  una consulta y para responder: el widget usa una sola ruta.
- **La subida pendiente es del contacto, no de un ticket.** La fila guarda la organización, el producto del token, el
  contacto como `uploadedBy` y un tipo de quien subió (`AGENT` o `CONTACT`), y deja `ticketId` vacío mientras está
  `PENDING`. El `ticketId` se fija al vincular, con el ticket que recibe el mensaje. Así una respuesta que termina en
  una continuación (ADR-0035 §2) lleva sus archivos consigo.
- **Vincular:** `attachmentIds` se agrega a `openTicketRequestSchema` y a `ticketMessageRequestSchema`, con el mismo
  tope de tamaño de la petición que ya usan las notas y las respuestas (100 ids; el límite real es el de la
  instalación, un 422). `OpenTicket` y `AddCustomerMessage` los vinculan en la misma unidad de trabajo que guarda el
  mensaje, con la dirección `INBOUND`: 10 archivos y 25 MB en total, como un correo.
- **Compatibilidad de datos:** los campos nuevos son opcionales. Una fila sin tipo de quien subió es de un agente, como
  todas las que existen hoy; no hace falta migración. Las filas vinculadas de un contacto quedan iguales a las del
  correo.
- **Limpieza:** la subida programa `purgeTaskOf` y `expireTaskOf` como hoy. `PurgePendingAttachments` ya elige por
  estado `PENDING` y fecha de subida, no por ticket, así que borra también las subidas del contacto que nadie vinculó a
  las 24 horas, sin una tarea nueva. Lo mismo vale para una respuesta rechazada (por ejemplo, 409
  `CONVERSATION_CLOSED` en un ticket descartado): nada se vincula y la limpieza se lleva los archivos.
- **Razón:** es el flujo que ya tienen los agentes y que ADR-0049 §1 eligió porque el almacén (GridFS o S3) no entra en
  la transacción del mensaje. La subida por archivo permite el progreso y el retiro de cada uno en el widget, y el
  mensaje se guarda con una sola petición pequeña e idempotente (`externalId` en la apertura).

### 2. Autorización en los casos de uso (regla de oro 9)
- El guard solo autentica y produce el `ActorRef` del contacto (`contactId`, `productId`). Quién puede subir y vincular
  lo decide el caso de uso.
- **Subir:** un caso de uso propio, `UploadCustomerAttachment`, acepta solo un actor `CONTACT`. Valida igual que
  `UploadAttachment`: nombre, archivo vacío, límite por archivo, tipo detectado por el contenido (`sniffAttachment` y
  `classifyAttachment` con la lista de la instalación), escáner y almacén. La lógica común se comparte; la política no
  se mezcla con la del agente.
- **Vincular:** cada archivo debe ser una subida `PENDING` de **ese** contacto (`uploadedBy` y tipo `CONTACT`), del
  **mismo** producto del token y que el escáner no retuvo. Cualquier otro caso responde `ATTACHMENT_NOT_FOUND` o
  `ATTACHMENT_NOT_AVAILABLE`, como hoy, sin revelar de quién es el archivo. Un agente nunca vincula la subida de un
  contacto, ni un contacto la de un agente.
- **Solo en su propio ticket y solo en mensajes `PUBLIC` (regla de oro 2):** `AddCustomerMessage` ya exige que el
  contacto sea quien ve el ticket (otro ticket es 404) y escribe siempre un mensaje `PUBLIC`. Los archivos heredan esa
  visibilidad. El cliente no tiene ninguna ruta para escribir mensajes `INTERNAL`.
- **Servicios con clave de API:** fuera de alcance. `POST /v1/tickets` también acepta un servicio (`tickets:create`),
  pero un servicio no sube archivos: si manda `attachmentIds`, `OpenTicket` responde 403
  `ATTACHMENT_UPLOAD_NOT_ALLOWED`. Abrirlo necesita decidir a nombre de quién queda la subida (el servicio o el
  `requester`) y va en otro ADR.

### 3. Protección contra abusos
- **Límite de ritmo por contacto:** `UploadCustomerAttachment` pide permiso a un `RateLimiter` propio, compartido entre
  réplicas (`MongoRateLimiter`), con la clave del contacto en la organización. Valor propuesto: **30 subidas cada 10
  minutos**, configurable por variable de entorno. Pasado el límite responde 429 con el problema de siempre
  (`RateLimitedError`, `Retry-After`).
- **Cupo de pendientes por contacto:** como mucho **20 subidas pendientes** (dos mensajes completos) a la vez; la
  siguiente responde 422 `TOO_MANY_ATTACHMENTS` hasta que un mensaje las vincule o la limpieza las borre. Acota lo que
  un contacto puede dejar en el almacén sin escribir nada (20 × 10 MB).
- **Los demás topes no cambian:** el token del cliente es de vigencia corta y lo firma el producto (ADR-0023), los
  orígenes permitidos se verifican (ADR-0044) y el interceptor corta la lectura al pasar los 10 MB.
- **Sin escáner (el caso de hoy):** el archivo queda `NOT_SCANNED`, igual que un adjunto del correo. La defensa es la
  lista de permitidos, la detección por contenido y las cabeceras de la descarga (ADR-0049 §4: `attachment`,
  `nosniff`, `CSP: sandbox`). El panel ya avisa que el archivo no se analizó.
- **Con escáner:** `INFECTED` se rechaza en la subida y sus bytes se borran; el cliente recibe un error genérico sin
  detalle. `PENDING` se puede vincular, y el archivo no se descarga hasta el resultado, como un adjunto del correo.
- **Escáner configurado pero no disponible** (error o tiempo agotado): la subida falla cerrada con 503 y se puede
  reintentar. Nunca se guarda como `NOT_SCANNED` un archivo que un escáner configurado no pudo revisar.

### 4. Integraciones (regla de oro 7)
- Los archivos del cliente **nunca** se suben a Slack ni a Linear. El espejo del mensaje del cliente en Slack muestra
  lo mismo que para un correo con adjuntos: el número de adjuntos o, con el contenido de los mensajes encendido
  (ADR-0070), sus nombres enlazados al ticket en el panel, nunca al archivo ni a una URL de descarga.
- Los eventos (`ticket-opened`, `customer-message-added`) llevan ids, tamaño y tipo, nunca el nombre ni el contenido.
  Los logs y las métricas de la subida, lo mismo.

### 5. Sin ventana de deshacer ni efectos en el outbox
- La ventana de deshacer y los efectos en `ReplyDelivered` (regla de oro 4) son de `ReplyToCustomer`, la voz pública
  de un agente. `AddCustomerMessage` y `OpenTicket` guardan el mensaje del cliente de inmediato, sin programar su
  entrega. Vincular sus archivos ocurre en esa misma transacción y no agrega tareas, eventos ni entregas.
- La subida no emite eventos de dominio (un adjunto no es fuente de eventos, ADR-0049); el mensaje que lo vincula se
  anuncia como hoy.

### 6. Contrato de la experiencia en el widget
- **Selector:** un botón «Adjuntar archivos» con un `<input type="file" multiple>` en el formulario de nueva consulta
  y en la vista «Responder» (ADR-0107 §5). El atributo `accept` refleja la lista de permitidos solo como ayuda: la API
  decide.
- **Lista:** cada archivo elegido aparece con su nombre, tamaño, progreso de subida y un botón para quitarlo. Quitar un
  archivo subido solo lo saca del mensaje; la limpieza lo borra después.
- **Errores antes de subir:** el widget rechaza en el momento un archivo de más de 10 MB, uno que pase de 10 archivos o
  de 25 MB en total, y una extensión fuera de la lista, con un mensaje junto al archivo. Los errores de la API (413,
  415, 422, 429, 503) se muestran del mismo modo.
- **Envío:** «Enviar» queda deshabilitado mientras haya subidas en curso o con error sin quitar. Abrir una consulta
  sigue pidiendo texto (el asunto y el extracto salen de él, ADR-0039). Una respuesta puede llevar solo archivos
  (ADR-0049 §7).
- **Accesibilidad:** el selector se opera con teclado y tiene etiqueta visible; cada fila anuncia su estado
  (subiendo, listo, error) con una región `aria-live="polite"`; el botón de quitar nombra el archivo en su etiqueta
  accesible; el progreso usa `role="progressbar"` con su valor; los errores quedan asociados al archivo con
  `aria-describedby`. Los textos van por claves de i18n, en español neutro.

### 7. Lo que no cambia
- Límites, lista de tipos, detección por contenido, descarga autorizada y retención (ADR-0072, incluido el modo
  `TICKET_RESOLVED` y «Adjunto expirado») se aplican a los archivos del cliente como a los del correo. Un archivo
  expirado no se puede vincular (ya no es `PENDING`).

## Consecuencias
- La API suma una ruta de subida del contacto, un caso de uso con su política, un limitador por contacto y
  `attachmentIds` en dos contratos públicos. El cambio de contrato es aditivo (un campo opcional), así que el SDK y
  `openapi.json` se regeneran sin romper a los consumidores (ADR-0016).
- La fila del adjunto gana el tipo de quien subió y el producto, y `ticketId` puede estar vacío mientras la subida está
  pendiente. Los repositorios, las consultas de limpieza y el contrato de tests del repositorio cubren ese caso.
- El widget gana el selector, la lista y los errores en dos vistas, con sus pruebas de Playwright (ADR-0022).
- Mientras no haya un escáner real, los archivos del cliente que llegan desde el widget quedan `NOT_SCANNED`, igual
  que los del correo. El riesgo ya existe hoy por el correo; este ADR no lo agrava, pero suma otro canal.
- La guía de instalación documenta las variables nuevas del limitador y del cupo de pendientes.

## Alternativas consideradas
- **Multipart en la misma petición de apertura o de respuesta:** una sola llamada, pero una petición de hasta 25 MB que
  el almacén no puede escribir dentro de la transacción del mensaje (ADR-0049 §1). Además, un reintento por un corte de
  red sube todo otra vez, el widget no puede mostrar progreso ni quitar un archivo, y el flujo se aparta del de los
  agentes.
- **Abrir la consulta primero y subir después:** usa la ruta actual atada al ticket, pero el primer mensaje quedaría sin
  archivos o haría falta un segundo mensaje. El acuse de recibo (ADR-0050), el aviso en Slack y el evento
  `ticket-opened` saldrían antes que los archivos, y un mensaje guardado no cambia.
- **Subida atada al ticket también para responder** (ampliar `POST /v1/tickets/:id/attachments` al contacto): sirve
  para la respuesta común, pero falla cuando el mensaje termina en una continuación (ADR-0035 §2) y deja la apertura
  sin resolver. Se necesitarían dos mecanismos para lo mismo.
- **Límite de ritmo por dirección de red** (como los guards de las rutas públicas sin autenticación): el cliente ya
  está identificado y varias personas pueden compartir una dirección. La clave del contacto es más justa.

## Preguntas resueltas
Resueltas con el usuario el 2026-11-12:

1. **Valores del limitador y del cupo:** se mantienen 30 subidas cada 10 minutos y 20 subidas pendientes por contacto.
2. **Respuesta solo con archivos:** se mantiene. Una respuesta puede llevar solo archivos; abrir una consulta sigue
   pidiendo texto.
3. **Límite por producto:** no se agrega. Los límites por contacto bastan por ahora; se revisará si aparece un caso real.
4. **Servicios con clave de API:** quedan para un ADR posterior. Mientras tanto, un servicio que envíe archivos recibe
   403.
