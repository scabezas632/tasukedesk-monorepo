# ADR-0112: Adjuntos subidos por una clave de servicio

- Estado: Propuesta
- Implementación: Pendiente (propuesta, sin aceptar)
- Decidida por: pendiente. El dueño del producto pidió el 2026-11-13 dejarla escrita como propuesta; ningún producto
  la necesita todavía.
- Fecha: 2026-11-13
- Modificaría a: [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (§2, «Servicios con clave de API»: un
  servicio con el alcance nuevo podría subir archivos y vincularlos al abrir un ticket), solo si se acepta
- Relacionada con: [ADR-0011](0011-autenticacion.md) (claves de API por producto),
  [ADR-0016](0016-api-first-y-consumidores.md) (consumidores de la API), [ADR-0017](0017-roles-y-permisos.md)
  (el actor `SERVICE` y sus alcances), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (la organización sale de la clave), [ADR-0049](0049-adjuntos.md)
  (subir y vincular, límites, tipos, descarga), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md)
  (nombres de archivo en las integraciones), [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md)
  (almacén y retención), [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§8: limitador compartido en Mongo),
  las reglas de oro 2, 3, 7, 9 y 10

## Contexto

ADR-0111 abrió la subida de archivos a los clientes desde el widget y dejó fuera a los servicios. Hoy un producto que
llama a la API con su clave de servicio puede abrir un ticket (`POST /v1/tickets`, `ServiceOrContactGuard`, alcance
`tickets:create`) a nombre de un contacto que indica en `requester`, pero no puede acompañarlo de archivos:

- **Subir:** la única ruta de subida sin ticket, `POST /v1/me/attachments`, usa `ContactAuthGuard`, así que una clave
  de API recibe 401. `UploadCustomerAttachment` además rechaza todo actor que no sea `CONTACT` con
  `ATTACHMENT_UPLOAD_NOT_ALLOWED` (403).
- **Vincular al abrir:** si un servicio manda `attachmentIds`, `OpenTicket` responde 403
  `ATTACHMENT_UPLOAD_NOT_ALLOWED` antes de mirar los archivos.
- **Responder:** un servicio no escribe en tickets abiertos. `POST /v1/tickets/:id/messages` usa `ContactAuthGuard`;
  una clave de API recibe 401 allí, con o sin archivos.

La subida pendiente de un contacto (ADR-0111 §1) es una fila `PENDING` con `ticketId` vacío,
`uploaderType: CONTACT`, el contacto como `uploadedBy` y el producto del token. El contacto tiene un limitador propio
(30 subidas cada 10 minutos, `CUSTOMER_UPLOAD_RATE_LIMIT`) y un cupo de 20 subidas pendientes
(`CUSTOMER_MAX_PENDING_UPLOADS`).

Casos en que un backend podría necesitarlo:

- **Un formulario propio del producto**, fuera del widget, que recoge una consulta con archivos y la reenvía desde su
  servidor.
- **Un ticket abierto en forma automática** por el producto (un pago rechazado, una sincronización fallida) que lleva
  un log, un comprobante o una captura generados por el propio sistema.

ADR-0111 lo dejó fuera porque abrirlo exige decidir a nombre de quién queda la subida pendiente. Una clave de servicio
actúa por cualquier contacto de su producto: no hay un contacto autenticado que sea dueño del archivo, y el contacto
que nombra `requester` puede no existir todavía cuando se sube el archivo (`OpenTicket` lo resuelve o lo crea al
abrir). Tampoco sirven los frenos por contacto: una sola clave sube por muchos.

## Decisión propuesta

### 1. La subida pendiente es de la clave, no de un contacto
- La fila guarda la organización, el producto de la clave, `uploaderType: SERVICE` y el id de la clave como
  `uploadedBy`, con `ticketId` vacío mientras está `PENDING`, igual que la subida de un contacto.
- **Vincular:** cada archivo debe ser una subida `PENDING` de **esa** clave, del **mismo** producto y que el escáner no
  retuvo. Cualquier otro caso responde `ATTACHMENT_NOT_FOUND` o `ATTACHMENT_NOT_AVAILABLE`, sin revelar de quién es.
  Otra clave del mismo producto no vincula la subida de esta; un contacto o un agente tampoco.
- **Una clave revocada** deja de autenticar, así que sus subidas pendientes no se vinculan y la limpieza de las 24
  horas (`PurgePendingAttachments`) las borra sin una tarea nueva.
- **Compatibilidad de datos:** el valor `SERVICE` es nuevo y opcional; las filas existentes no cambian y no hace falta
  migración. Una fila vinculada de un servicio queda igual a la de un contacto, salvo el tipo de quien subió.

### 2. Ruta `POST /v1/attachments` con la clave de API
- `multipart/form-data`, campo `file`, con `ApiKeyGuard`, el mismo `AttachmentUploadInterceptor` (corta la lectura al
  pasar el límite por archivo) y la misma respuesta 201 con el `Attachment` del contrato. Sin verificación de
  orígenes (ADR-0044): es una llamada de servidor a servidor.
- El guard solo autentica y produce el `ActorRef` del servicio (regla de oro 9). Un caso de uso propio,
  `UploadServiceAttachment`, acepta solo un actor `SERVICE` con el alcance nuevo `attachments:create`, y comparte con
  `UploadCustomerAttachment` la validación (`checkUpload`), el escáner y `storePendingUpload`; la política no se
  mezcla.
- **Alcance propio:** `attachments:create` se suma a `SCOPES` y se pide además de `tickets:create` para vincular. Una
  clave existente no gana la subida sin que un administrador la emita de nuevo con ese alcance (regla de oro 10:
  permisos acotados).

### 3. Protección contra abusos, por clave y por producto
- **Límite de ritmo por clave:** un `RateLimiter` propio en Mongo, con la clave `organización:clave`. Valor propuesto:
  **300 subidas cada 10 minutos**, configurable (`SERVICE_UPLOAD_RATE_LIMIT`,
  `SERVICE_UPLOAD_RATE_LIMIT_WINDOW_SECONDS`). Pasado el límite, 429 `RATE_LIMITED` con `Retry-After`.
- **Cupo de pendientes por clave:** como mucho **100 subidas pendientes** (diez mensajes completos), configurable
  (`SERVICE_MAX_PENDING_UPLOADS`). La siguiente responde 422 `TOO_MANY_ATTACHMENTS`. Es un freno blando, como el del
  contacto: el conteo y la escritura son dos pasos, y el límite de ritmo acota cuánto se puede pasar.
- **Presupuesto por producto:** un segundo limitador cuenta las subidas de **todas** las claves del producto, con la
  clave `organización:producto`. Valor propuesto: **600 subidas cada 10 minutos**
  (`PRODUCT_SERVICE_UPLOAD_RATE_LIMIT`). Evita que varias claves del mismo producto multipliquen el tope. No cuenta las
  subidas de los contactos, que tienen su propio freno.
- El archivo se valida antes de consumir presupuesto, como en ADR-0111: un archivo rechazado no gasta cupo.

### 4. Vincular solo en las llamadas que un servicio ya hace
- `OpenTicket` deja de responder 403 cuando el actor es un servicio con `attachments:create` y vincula los archivos al
  mensaje de apertura en la misma unidad de trabajo, con la dirección `INBOUND`: 10 archivos y 25 MB en total, como un
  correo. Sin ese alcance, sigue el 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED` de hoy.
- **Solo tickets del producto de la clave:** el ticket se abre en el producto de la clave, como hoy, y la subida debe
  ser de ese mismo producto.
- **Sin rutas nuevas para escribir:** un servicio no responde en tickets existentes, ni con texto ni con archivos.
  `POST /v1/tickets/:id/messages` sigue siendo solo del contacto. Abrir una respuesta del servicio es otro ADR.
- **Visibilidad (regla de oro 2):** el mensaje de apertura es `PUBLIC` y queda del contacto `requester`, como hoy. Los
  archivos heredan esa visibilidad: el cliente los ve y los descarga desde el widget (`OpenAttachment`), igual que si
  los hubiera subido él. Un servicio no escribe mensajes `INTERNAL`.
- **Idempotencia:** un reintento con el mismo `externalId` devuelve el ticket ya abierto sin vincular nada nuevo; los
  archivos del reintento quedan pendientes y la limpieza los borra.

### 5. Lo que no cambia
- **Límites, tipos y descarga** de ADR-0049 §2-§4: 10 MB por archivo, lista de permitidos, detección por contenido y
  descarga solo por la API con `attachment`, `nosniff` y `CSP: sandbox`.
- **Antivirus** de ADR-0111 §3: `INFECTED` se rechaza sin guardar nada, un escáner configurado que no responde falla
  cerrado con 503, y sin escáner el archivo queda `NOT_SCANNED`.
- **Retención** de ADR-0072, incluido el modo `TICKET_RESOLVED` y «Adjunto expirado».
- **Regla de oro 7:** los archivos nunca se suben a Slack ni a Linear. El espejo del mensaje muestra el número de
  adjuntos o, con el contenido de los mensajes encendido (ADR-0070), sus nombres enlazados al ticket en el panel. Los
  eventos, los logs y las métricas llevan ids, tamaño y tipo, nunca el nombre ni el contenido.
- La subida no emite eventos de dominio; el ticket abierto se anuncia como hoy.

### 6. Auditoría
- El actor de la apertura es el servicio, `{ type: 'SERVICE', id: <id de la clave> }` (`actorSummary`), como hoy en
  todo ticket abierto por API. La fila del adjunto guarda la clave como `uploadedBy` con `uploaderType: SERVICE`, así
  que el historial puede decir qué clave subió cada archivo sin exponerla al cliente.

### 7. Errores (Problem Details)
Se reutilizan los códigos de ADR-0111, sin códigos nuevos:

| Caso | Respuesta |
|---|---|
| Sin alcance `attachments:create`, o actor que no es un servicio | 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED` |
| Archivo de más de 10 MB | 413 `ATTACHMENT_TOO_LARGE` |
| Tipo fuera de la lista o que no coincide con el nombre | 415 `ATTACHMENT_TYPE_NOT_ALLOWED` |
| Cupo de pendientes lleno, o más de 10 archivos al abrir | 422 `TOO_MANY_ATTACHMENTS` |
| Archivo rechazado por el antivirus | 422 `ATTACHMENT_REJECTED` |
| Id inexistente | 404 `ATTACHMENT_NOT_FOUND` |
| Subida de otra clave o producto, ya vinculada o retenida por el escáner | 409 `ATTACHMENT_NOT_AVAILABLE` |
| Límite de ritmo de la clave o del producto | 429 `RATE_LIMITED` con `Retry-After` |
| Escáner configurado que no responde | 503 `ATTACHMENT_SCAN_UNAVAILABLE` |

## Alternativas consideradas
- **La subida pendiente es del contacto nombrado en la petición** (`requester` en la subida): reutiliza la fila del
  contacto y su cupo, pero obliga a resolver o crear el contacto antes de abrir el ticket, repite en cada subida los
  datos personales del `requester` y deja que una clave consuma el cupo de un contacto real. Si el `requester` de la
  apertura no coincide con el de la subida, hace falta otra regla. La clave es quien de verdad sube.
- **Ampliar `POST /v1/me/attachments` a la clave:** una sola ruta, pero `/v1/me` es la del contacto sobre sí mismo y
  verifica orígenes del navegador; mezclaría dos actores en un mismo guard.
- **Multipart en `POST /v1/tickets`:** una sola llamada para el backend, con los mismos problemas que ADR-0111
  descartó: el almacén no entra en la transacción, un reintento sube todo otra vez y el flujo se aparta del resto.
- **Subir después de abrir, atado al ticket:** el mensaje de apertura ya guardado no cambia, y el acuse de recibo
  (ADR-0050), el aviso en Slack y `ticket-opened` saldrían sin los archivos.
- **Reutilizar `tickets:create` sin un alcance nuevo:** más simple, pero toda clave existente ganaría la subida sin
  que nadie lo decida.

## Consecuencias
- La API sumaría una ruta de subida del servicio, un caso de uso con su política, un alcance nuevo, dos limitadores y
  un cupo. El contrato es aditivo: el SDK y `openapi.json` se regeneran sin romper a los consumidores (ADR-0016).
- `OpenTicket` cambiaría su regla de hoy (403 para todo servicio con archivos) por una que mira el alcance.
- La fila del adjunto ganaría el valor `SERVICE` en el tipo de quien subió; los repositorios, la limpieza y el
  contrato de tests del repositorio lo cubren.
- La pantalla de claves de API del panel mostraría el alcance nuevo, y la guía de la API pública documentaría la
  ruta, los límites y las variables nuevas.
- Mientras no haya un escáner real, los archivos de un servicio quedarían `NOT_SCANNED`, como los del correo y del
  widget. Una clave filtrada podría subir contenido a nombre de cualquier contacto del producto; el alcance propio, los
  límites por clave y por producto y la revocación acotan ese riesgo.
- Una clave de servicio sigue siendo solo de servidor (regla de oro 10). Un formulario en el navegador sube a través
  del backend del producto, nunca con la clave en el navegador.

## Preguntas abiertas
Para que el dueño del producto las decida al aceptar o rechazar:

1. **Dueño de la subida:** ¿la subida pendiente es de la clave (`uploaderType: SERVICE`) o del contacto que nombra la
   petición?
2. **Ruta:** ¿`POST /v1/attachments` con la clave de API, u otra ruta?
3. **Alcance:** ¿un alcance nuevo `attachments:create`, o basta `tickets:create`?
4. **Valores del límite por clave y del cupo:** ¿300 subidas cada 10 minutos y 100 pendientes por clave?
5. **Presupuesto por producto:** ¿se agrega, y con 600 subidas cada 10 minutos?
6. **Visibilidad para el cliente:** ¿los archivos de un ticket abierto por API se muestran al cliente en el widget,
   como los del mensaje de apertura, o quedan solo para los agentes?
7. **Respuestas del servicio:** ¿se deja para otro ADR la posibilidad de que un servicio responda en un ticket
   existente, con o sin archivos?

## Fuera de alcance
- Que un servicio responda o escriba notas en tickets existentes.
- Que un servicio suba archivos a nombre de un agente, o a mensajes `INTERNAL`.
- Subir archivos por la ruta de los agentes (`POST /v1/tickets/:id/attachments`) con una clave de API.
- Un escáner antivirus real, cambios en los límites de ADR-0049 o en la retención de ADR-0072.
- Subir archivos a Slack, Linear o cualquier integración.
- Adjuntos desde el servidor MCP (ADR-0103).
