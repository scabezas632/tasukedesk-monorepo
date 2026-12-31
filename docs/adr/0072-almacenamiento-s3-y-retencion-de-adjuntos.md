# ADR-0072: Adjuntos en S3 y retención configurable de adjuntos

- Estado: Aceptada
- Implementación: Completa
- Modifica a: [ADR-0049](0049-adjuntos.md) (§1: cambio de almacén con datos; §8: retención de los adjuntos)
- Modificada por: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§5: la copia entre almacenes y
  la retención alcanzan a los archivos de la firma del producto), [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md)
  (§4: la copia no pasa de largo un archivo reclamado y mide lo presente; §8: el nombre de un expirado sale de lo guardado),
  [ADR-0170](0170-academia-para-clientes.md) (§3: direcciones temporales, solo para los videos de la academia),
  [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (§4: un ticket borrado se lleva sus adjuntos sin esperar el plazo)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (scheduler en Mongo),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría, retención y anonimización),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones), [ADR-0031](0031-perfiles-de-instalacion.md) (perfiles de
  instalación), [ADR-0048](0048-canal-de-correo.md) (§6: adjuntos e imágenes del correo),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (actividad del ticket),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (configuración de la organización; retención
  pendiente)
- Origen: retroalimentación del piloto del 2026-10-19 (puntos 6, «Mover el almacenamiento a S3», y 10, «retención de
  adjuntos, 90 días por defecto»)
- Decidida por: el dueño del producto (decisión de producto del 2026-10-20, punto por punto; ver
  [Preguntas abiertas](#preguntas-abiertas))
- Fecha: 2026-10-20

## Resumen
Dos decisiones que van juntas:

1. **Almacén.** El adaptador S3 ya existe; lo que falta es **pasar el piloto de GridFS a S3 sin perder los adjuntos que
   staging ya tiene**. Se propone un almacén de transición genérico (escribe en el nuevo, lee del nuevo y luego del
   anterior) y un comando de copia verificada, idempotente y reanudable, que sirve **de cualquier almacén a cualquier
   otro** (GridFS a S3, S3 a GridFS, un bucket a otro). Es parte del producto, con una guía para quien opera una
   instalación propia. GridFS sigue siendo el valor por defecto de la instalación propia.
2. **Retención.** Una configuración de la organización, **«Conservar los adjuntos»**, de **90 días por defecto** (7 a
   3.650, sin «conservar siempre»), contados por defecto desde que el ticket se resolvió, se cerró o se descartó, o, si la
   organización lo elige, desde la subida del adjunto. Una tarea del scheduler borra el contenido **y el nombre** del
   archivo vencido; el ticket muestra **«Adjunto expirado»** con el tipo y el tamaño. **Nada se borra hasta que un
   `TENANT_ADMIN` guarda la configuración** y confirma cuántos archivos se borrarán. Las reglas de ciclo de vida de S3 no
   aplican la retención: solo limpian lo que la aplicación ya borró.

Los nombres marcados *(propuesto)* todavía no existen en el código.

## Contexto

### El almacén hoy
- **Puerto.** `AttachmentStore` (`apps/api/src/ticketing/application/ports/attachment.store.ts`): `put`, `open` y
  `delete` por `{ tenantId, attachmentId }`. Solo bytes; los metadatos (nombre bajo `pii`, tipo, tamaño, SHA-256,
  escaneo, estado `PENDING | LINKED | DELETING`, mensaje) viven en la colección `attachments`
  (`apps/api/src/ticketing/domain/attachment.ts`). Ningún nombre de archivo llega al almacén.
- **Dos adaptadores, con el mismo test de contrato** (`attachment-store.contract.ts`):
  - `GridFsAttachmentStore`: bucket `attachment_contents` en la base de la organización, `_id` = id del adjunto,
    `metadata.tenantId`. Valor por defecto.
  - `S3AttachmentStore` (decisión P10 del piloto, nota de implementación de ADR-0049): objeto
    `<prefijo>/<organización>/<id>`, SSE-KMS con `ATTACHMENT_S3_KMS_KEY_ID` o SSE-S3, `ChecksumSHA256` en cada `put`,
    cadena de credenciales por defecto del SDK (IRSA en EKS), `ATTACHMENT_S3_ENDPOINT` para un almacén compatible
    (MinIO) por ruta. Un 403 al leer cuenta como «no existe», porque el rol no tiene `s3:ListBucket`.
- **Elección.** `ATTACHMENT_STORE=gridfs|s3` (`attachments.config.ts`), con `ATTACHMENT_S3_BUCKET`, `_REGION`,
  `_PREFIX`, `_KMS_KEY_ID`, `_ENDPOINT`. El chart lo expone en `api.attachments` (`deploy/helm/tasuke-desk/values.yaml`,
  `store: gridfs` por defecto); el instalador de Compose pregunta por S3 y, solo fuera de AWS y si se pide, por claves
  de un usuario de IAM ([13 · Configuración](../13-instalacion/03-configuracion.md)).
- **Infraestructura.** El módulo [`deploy/terraform/attachments-bucket`](../../deploy/terraform/attachments-bucket/main.tf)
  crea un bucket privado (Block Public Access, sin ACL, solo TLS 1.2+), cifrado, con versionado `Enabled` por defecto,
  ciclo de vida que aborta subidas multiparte incompletas (1 día) y expira versiones anteriores (35 días), y el rol IRSA
  con `s3:PutObject`, `s3:GetObject` y `s3:DeleteObject` sobre `<bucket>/<prefijo>/*`.
- **Preparación y métricas.** Una prueba escribe, lee y borra un objeto propio (`_readiness/`) y deja la API sin
  `ready` nombrando el permiso que falta; `tasuke_attachment_store_up` publica su último resultado.
- **Descarga.** `GET /v1/tickets/:id/attachments/:attachmentId` (`attachments.controller.ts`) autoriza con la política
  de leer el mensaje (`OpenAttachment`) y transmite el flujo con `Content-Disposition: attachment`, `nosniff`,
  `CSP: sandbox` y `Cache-Control: private, no-store`. Nunca hay URL prefirmada. Si el almacén no tiene el contenido de
  un adjunto que debería tener, `OpenAttachment` lanza un error (500), no un resultado.
- **Correo entrante.** Los adjuntos del correo, **incluidas las imágenes en línea (`cid:`)** de firmas y capturas, y los
  adjuntos derivados (HTML original, texto completo de un cuerpo largo) se guardan con `Attachment.received` en el mismo
  almacén ([ADR-0048 §6](0048-canal-de-correo.md)). No hay un almacén aparte para imágenes.

### Lo que pidió el piloto
- Staging corre en EKS con MongoDB Atlas y, según la retroalimentación del piloto, con el valor por defecto del chart,
  GridFS (sus valores viven fuera de este repositorio; confirmarlo antes del paso 2 de la migración): los adjuntos ocupan
  almacenamiento de Atlas, que es caro y tiene tope por nivel (por eso existe P10). **Staging tiene datos del piloto desde
  el 2026-10-19**: cambiar `store` a `s3` sin más dejaría los adjuntos existentes sin contenido, y descargarlos daría 500.
- No hay forma de copiar adjuntos entre almacenes. El framework de migraciones
  (`apps/api/src/shared/infrastructure/migrations/migration.ts`) solo recibe la base de datos (`up(db)`) y corre al
  iniciar, antes de servir: no es el lugar para mover gigabytes a S3.

### La retención hoy
- La única purga es la de los **pendientes sin vincular** a las 24 horas (`PurgePendingAttachments`,
  `ticketing.purge-pending-attachments`): una tarea recurrente por organización en el scheduler de Mongo, en lotes de
  100, que reclama cada fila (`PENDING → DELETING`), borra los bytes y luego la fila. Es idempotente.
- [ADR-0049 §8](0049-adjuntos.md) deja la retención de los adjuntos vinculados al anonimizador de la Fase 4 (ADR-0021),
  que no existe: hoy **un adjunto vinculado se guarda para siempre**. [07](../07-requisitos-no-funcionales.md) pide
  «retención y anonimización configurable por producto para tickets cerrados» bajo la Ley 21.719; ADR-0070 ya anota «una
  retención de adjuntos configurable, 90 días por defecto» como pendiente.
- El ticket no guarda cuándo se resolvió o se cerró: tiene `statusChangedAt` (último cambio de estado) y, si se
  descartó, `discardedAt`. Las categorías son `NEW`, `OPEN`, `WAITING_CUSTOMER`, `ON_HOLD`, `SOLVED` y `CLOSED`.
- La configuración por organización vive en el contexto de instalación (`integration_settings`, ADR-0070 §8; y
  `installation_settings`, de «primeros pasos»). Los respaldos: GridFS entra en `mongodump`; un bucket S3 no entra en
  ningún respaldo documentado ([14 · Respaldo](../14-operacion/02-respaldo-y-restauracion.md) no lo menciona).

## Decisión

### 1. Almacén: S3 para instalaciones en la nube, GridFS por defecto en la instalación propia
- **Decisión:** no cambia el puerto ni los adaptadores. El piloto (y toda instalación en AWS) usa `ATTACHMENT_STORE=s3`
  con el bucket del módulo de Terraform. La instalación propia sigue con **GridFS por defecto**; quien quiera un almacén
  compatible con S3 usa `ATTACHMENT_S3_ENDPOINT` (MinIO u otro). El desarrollo local sigue en GridFS; se agrega un
  servicio MinIO opcional al Compose de desarrollo *(propuesto)* para probar el adaptador S3 contra un almacén real
  (perfil `s3`, apagado por defecto).
- **Razón:** el perfil liviano no debe sumar servicios ([ADR-0031](0031-perfiles-de-instalacion.md),
  [12](../12-modelo-de-producto.md)) y `mongodump` ya respalda GridFS; en la nube, S3 sale más barato que Atlas y no tiene
  tope. Los dos adaptadores ya pasan el mismo contrato.
- **Descartado:** S3 por defecto en todas las instalaciones (suma MinIO, credenciales y un respaldo aparte a quien
  instala con `docker compose up`); disco local (no sobrevive al contenedor ni sirve con réplicas, ADR-0049).

### 2. Configuración y credenciales
- **Decisión:** sin variables nuevas para el almacén vigente. En EKS, **IRSA** (rol del ServiceAccount de la API, sin
  claves estáticas). Fuera de AWS, claves de un usuario de IAM solo si se piden explícitamente (como hoy en el
  instalador). Cifrado: SSE-KMS con la clave del bucket cuando se configura, si no SSE-S3; el adaptador lo pide en cada
  `put`. El bucket sigue privado, solo TLS, con el rol limitado a `<prefijo>/*`.
- Para la retención (punto 6) el rol **no** necesita permisos nuevos: borrar ya está permitido.
- **Razón:** lo que pide el punto 6 de la retroalimentación ya está construido; el trabajo es de operación y de migración.

### 3. Descarga sin cambios: siempre por la API y el BFF
- **Decisión:** sin URLs prefirmadas. La descarga sigue pasando por `OpenAttachment` con la autorización del mensaje, y
  el contenido se transmite desde el almacén.
- **Razón:** un enlace prefirmado abre el archivo a quien lo tenga mientras dure (ADR-0049 §4), y un adjunto expirado
  (punto 8) debe dejar de descargarse en el acto. Con los límites de ADR-0049 §2 (10 MB por archivo) el ancho de banda
  de la API no justifica la excepción. Si algún día la justifica, será otro ADR con medición.

### 4. Cambio de almacén con datos: de cualquier almacén a cualquier otro
- **Decisión:** un procedimiento genérico de tres pasos, sin ventana de mantenimiento, que es **parte del producto** y
  sirve en los dos sentidos y entre dos buckets: GridFS → S3, S3 → GridFS, un bucket (o prefijo, o endpoint) → otro.
  1. **Transición.** Variables nuevas describen el almacén **anterior** con la misma forma que el vigente:
     `ATTACHMENT_STORE_PREVIOUS=gridfs|s3` *(propuesto)* y, si es S3, `ATTACHMENT_PREVIOUS_S3_BUCKET`, `_REGION`,
     `_PREFIX`, `_KMS_KEY_ID`, `_ENDPOINT` *(propuesto)*. La configuración rechaza al arrancar un anterior igual al
     vigente. Con ellas, un `FallbackAttachmentStore` *(propuesto)* envuelve a los dos: `put` escribe solo en el
     vigente; `open` lee del vigente y, si no está, del anterior; `delete` borra en los dos. Las subidas nuevas ya van al
     vigente y las descargas de lo viejo siguen funcionando.
  2. **Copia verificada.** Un comando de la imagen, `attachments copy-store` *(propuesto, junto a `migrate` y `doctor`)*,
     copia del anterior al vigente según esas mismas variables. Recorre las organizaciones y sus filas de `attachments`
     en orden de `_id`, lee del anterior, escribe en el vigente y **compara el SHA-256 que mide el `put` con el de la
     fila**: si no coincide, no cuenta como copiado y lo informa por id. Es **idempotente** (escribir un id dos veces
     reemplaza el contenido, contrato del puerto) y **reanudable**: guarda el último `_id` copiado por organización en
     una colección `attachment_store_copies` *(propuesto)*, identificada por el par (anterior, vigente), y retoma desde
     ahí. `--verify` recorre todo sin copiar y cuenta lo que falta. Copia también los adjuntos `PENDING` y salta los
     `DELETING`, los `EXPIRING` y los `EXPIRED` (punto 7).
     > Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5: la copia y `--verify`
     > recorren también los archivos de la firma del producto (`product_signature_attachments`), en el mismo orden de
     > `_id` y con el mismo avance por organización, y saltan los que su retención reclamó o purgó.
     >
     > Actualizado el 2026-11-02 ([ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md)):
     > - **`alreadyPresent` está medido:** cuenta una copia del vigente con el SHA-256 de su fila, y no la reescribe. Una
     >   copia sin él se escribe otra vez desde el anterior; sin contenido en el anterior, es `mismatched` por id. Volver a
     >   correr lee una vez cada copia presente, lo que cuesta un `--verify`.
     > - **Un archivo reclamado (`EXPIRING`) detiene el avance:** no se copia, se cuenta como `claimed` y el checkpoint queda
     >   antes de él, también si el reclamo llegó mientras se escribía, porque un reclamo devuelto deja una fila `LINKED`.
     > - **Ni la copia ni `--verify` están completos** con un reclamo abierto o una copia corrupta: terminan con código 1.
  3. **Cierre.** Cuando `--verify` informa cero faltantes en todas las organizaciones, se quitan las variables del
     anterior. El almacén anterior se borra después, a mano y **después del siguiente respaldo** del vigente, nunca en
     automático.
- Mientras hay transición, la prueba de preparación corre sobre los dos almacenes; el log y la métrica de la copia llevan
  solo ids, conteos y bytes (regla de oro 7).
- **Guía para quien opera:** la implementación incluye una guía nueva,
  `docs/14-operacion/06-cambiar-el-almacen-de-adjuntos.md` *(propuesto)*, enlazada desde
  [13 · Configuración](../13-instalacion/03-configuracion.md) (sección «Adjuntos») y desde la operación en Kubernetes
  (`docs/15-despliegue-en-kubernetes/07-operacion.md`, con el Job). Cubre: prerequisitos (respaldo, permisos del almacén
  nuevo, `doctor`), los pasos para Compose y para Kubernetes, cómo verificar (`--verify`, la métrica, una descarga de
  prueba), cómo reanudar un corte, cómo volver atrás antes del cierre (intercambiar vigente y anterior) y cuándo y cómo
  borrar el almacén anterior. La guía es parte de la entrega, no un pendiente.
- **Razón:** staging tiene datos del piloto y no admite perder adjuntos; las migraciones de esquema corren al iniciar,
  solo con la base, y no deben mover bytes. Una instalación propia que empieza en GridFS tiene que poder pasar a MinIO o
  a S3 (o volver) sin ayuda del equipo.
- **Descartado:** detener la API y copiar en una ventana (el corte crece con el volumen y un fallo a la mitad deja la
  instalación detenida); copiar dentro de una migración de esquema (bloquea el arranque, sin acceso al almacén); una
  herramienta solo GridFS → S3 (cada nuevo caso pediría otra); guardar en cada fila en qué almacén está (otra migración
  de datos, y la transición la hace innecesaria).

### 5. Retención: alcance, valor por defecto y rango
- **Decisión:** una configuración **de la organización**, «Conservar los adjuntos», en días: **90 por defecto, de 7 a
  3.650**. **No existe la opción «conservar siempre».** Se guarda en el contexto de instalación, en una colección nueva
  `retention_settings` *(propuesto)*, un documento por organización (`attachmentRetentionDays`,
  `attachmentRetentionStartsFrom` del punto 6, `configuredAt`, `configuredBy`); **sin documento, rigen los valores por
  defecto, pero la purga solo informa** (punto 10).
- **Preparada para excepciones por producto:** el puerto que lee `ticketing` es
  `AttachmentRetentionReader.policyFor(tenantId, productId)` *(propuesto)* desde el inicio, aunque hoy devuelva el valor
  de la organización para todos los productos. Una excepción por producto se agregaría como un campo opcional
  `productOverrides` (por id de producto, con días y modo) en el mismo documento: un documento sin ese campo sigue siendo
  válido, así que no hace falta migración, y la tarea del punto 7 ya agrupa por producto.
- **Quién la cambia:** solo `TENANT_ADMIN`, en la política del caso de uso `ConfigureAttachmentRetention`
  *(propuesto)* (regla de oro 9), en una página «Retención de datos» de la configuración de la organización. Un
  `PRODUCT_ADMIN` la lee.
- **Razón:** es una política de privacidad y de costo de la organización entera, como la configuración de ADR-0070; un
  solo valor se explica y se audita fácil. Sin «conservar siempre», toda instalación tiene un plazo finito.

### 6. Desde cuándo cuenta: configurable, por defecto el ticket resuelto
- **Decisión:** `attachmentRetentionStartsFrom` *(propuesto)*, por organización, con dos modos:
  - **`TICKET_RESOLVED` (por defecto):** el plazo empieza cuando **el ticket entra por última vez en `SOLVED` o
    `CLOSED`, o se descarta**. Un ticket abierto conserva sus adjuntos. Si se reabre (ADR-0035), el reloj se detiene y
    vuelve a empezar al resolverse de nuevo; lo ya expirado no vuelve.
  - **`UPLOADED`:** el plazo empieza en la subida (o recepción) de cada adjunto, esté como esté el ticket.
- El ticket gana `retentionStartsAt` *(propuesto)* para el primer modo: se fija al entrar en `SOLVED`, `CLOSED` o
  `DISCARDED` y vuelve a `null` al salir de ellas, con un índice por organización. El segundo modo usa `uploadedAt` del
  adjunto, que ya existe.
- **Cambiar de modo** muestra antes cuántos adjuntos (y bytes) expirarían con el modo nuevo y pide confirmación, igual
  que acortar el plazo (punto 10).
- **Razón:** contar desde el cierre cumple «para tickets cerrados» de 07 y no borra lo que un ticket abierto usa; contar
  desde la subida es más estricto y algunas organizaciones lo prefieren por privacidad. Se cuenta desde `SOLVED` y no
  solo desde `CLOSED` porque muchos flujos nunca pasan a `CLOSED`.

### 7. Quién borra: una tarea del scheduler, no el ciclo de vida de S3
- **Decisión:** una tarea recurrente por organización, `ticketing.expire-attachments` *(propuesto)*, en el scheduler de
  Mongo ([ADR-0006](0006-scheduler-en-mongo.md), nunca demoras del broker), una vez al día y en lotes, igual que
  `PurgePendingAttachments`:
  1. Busca adjuntos `LINKED` vencidos según el modo: de tickets con `retentionStartsAt` anterior a «ahora menos los
     días», o con `uploadedAt` anterior a esa fecha.
  2. Reclama cada adjunto con un cambio condicional `LINKED → EXPIRING` *(propuesto)*, para no competir con otra corrida.
  3. Borra el contenido en el almacén (idempotente; en transición, en los dos) y deja la fila en `EXPIRED`
     *(propuesto)* con `expiredAt`, **sin nombre** (punto 8).
  4. Una corrida que muere deja filas `EXPIRING` que la siguiente termina.
  5. Sin configuración guardada, la tarea **solo informa** (punto 10): calcula, registra y no borra.
- Entra todo adjunto del ticket: los del cliente (incluidas las imágenes en línea del correo), los del agente, los de
  notas internas y los **derivados** (HTML original y texto completo). El cuerpo del mensaje no se toca: es del
  anonimizador de ADR-0021.
- **S3:** el ciclo de vida del bucket **no** aplica la retención. Se mantienen sus reglas actuales (abortar multiparte,
  expirar versiones anteriores a los 35 días), que limpian lo que la aplicación borró.
- **Razón:** la retención depende del ticket (cierre, reapertura) y de una configuración por organización que S3 no
  conoce; una expiración por edad del objeto borraría adjuntos de tickets abiertos y dejaría filas apuntando a nada
  (descargas con 500). Además, GridFS necesita la tarea de todos modos: con una sola implementación, la instalación
  propia y la nube se comportan igual.
- **Descartado:** solo ciclo de vida de S3 (no sabe del ticket, no sirve en GridFS); las dos cosas como fuentes de
  verdad (dos relojes que no coinciden).

> Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5: los archivos de la firma del
> producto tienen su propia tarea diaria, `products.expire-signature-attachments`, una por organización y con los pasos
> de este punto. Toma el plazo «Conservar los adjuntos» del punto 5, pero lo cuenta siempre desde que el archivo se quitó
> de la firma (el modo del punto 6 no aplica); un archivo que la firma usa nunca se borra. Lo purgado queda como en el
> punto 8 (sin contenido, nombre ni SHA-256) y responde 410 `ATTACHMENT_EXPIRED`, como un adjunto expirado (uno de otro
> producto sigue siendo 404); la auditoría es
> `products.signature-attachments-expired` por producto, con los ids, la cantidad y los bytes (punto 9). El conteo que la
> página «Retención de datos» muestra y que el administrador confirma (punto 10) los incluye: con los días propuestos,
> contados desde que se quitaron, se suman a los adjuntos de los tickets en el total (`count`, `bytes`, que es lo que
> registra `confirmedCount`), y la vista previa dice aparte cuántos son (`signatureFiles`).

### 8. Qué queda de un adjunto expirado
- **Decisión:** al expirar se borran el contenido **y el nombre del archivo** (el campo bajo `pii`), sin esperar al
  anonimizador de la Fase 4. La fila queda solo con id, ticket, mensaje, tipo, tamaño y `expiredAt`; el SHA-256 también
  se borra (identifica el contenido).
- **Conversación:** el panel y el widget muestran **«Adjunto expirado»** con el tipo y el tamaño, sin nombre, sin enlace
  de descarga y sin vista previa; al pasar el cursor, «Se borró el DD/MM/AAAA según la política de retención». Los textos
  van por claves de i18n. En el contrato, `Attachment.filename` pasa a ser nulo solo cuando hay `expiredAt`
  *(propuesto)*, y el SDK y el panel lo tratan como un caso propio.
- **Cuerpos (decisión D1, 2026-11-01, [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §2):** el nombre también sale
  de lo guardado, en la misma unidad de trabajo que marca el archivo: la referencia de un cuerpo `MARKDOWN` y su forma de
  búsqueda, la marca `[image: X]` de uno `PLAIN`, el extracto del ticket, el registro de una respuesta común y, al dividir,
  la copia de un ticket dividido. La migración `2026-11-01-001-expired-attachment-references` lo hace con lo ya expirado.
  «Adjunto expirado» no se guarda: lo muestra cada cliente bajo el mensaje. ADR-0096 lista los casos en que el nombre queda.
- **Firma (decisión D3, 2026-11-01, [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §4):** la purga salta una
  imagen de la firma que usa una respuesta sin enviar y lo reintenta después.
- **Descarga:** `410 Gone` con `ATTACHMENT_EXPIRED` *(propuesto)* para quien puede leer el mensaje: Problem Details sin
  nombre de archivo ni `Content-Disposition`. Quien no puede leer el mensaje sigue recibiendo 404 (no se revela que
  existe). `OpenAttachment` revisa el estado antes de abrir el almacén, así que un expirado nunca da 500.
- **Reenviar:** un adjunto expirado no se puede vincular a un mensaje nuevo (ya no es `PENDING`).
- **Razón:** el nombre de un archivo puede ser personal (ADR-0049 §1); borrarlo con el contenido cumple el fin de la
  retención (privacidad) sin depender de una fase que no existe, y «Adjunto expirado» con tipo y tamaño basta para que la
  conversación se entienda.

### 9. Auditoría de las purgas
- **Decisión:** cada lote emite por el outbox `ticketing.attachments-expired` *(propuesto)* por ticket, con `ticketId`,
  los `attachmentIds`, la cantidad, los bytes y el modo que rigió, y el actor `SYSTEM`. Nunca nombres ni SHA-256. La
  proyección de auditoría lo registra (ADR-0021) y la actividad del ticket muestra «Expiraron N adjuntos» en el
  historial ([ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) §3), sin nombres. Guardar la
  configuración emite `installation.attachment-retention-configured` *(propuesto)* con `{ days, startsFrom }`, el actor
  y cuántos adjuntos confirmó que expirarían.
- Mientras solo informa, la tarea registra `attachments_expiry_previewed` con `count` y `bytes`, sin evento de dominio.
- Log: `attachments_expired` con `count` y `bytes`; métrica `tasuke_attachments_expired_total` *(propuesto)*. Sin
  nombres, sin correos, sin contenido (regla de oro 7).
- **Razón:** borrar datos de clientes debe quedar trazable: quién fijó el plazo y el modo, cuántos archivos aceptó
  borrar, cuándo se borró qué y en qué ticket.

### 10. Activación, cambios del plazo o del modo y conservación por excepción
- **Activación:** **nada se borra hasta que un `TENANT_ADMIN` guarda la configuración en el panel.** Hasta entonces la
  tarea solo informa, y la página «Retención de datos» muestra cuántos adjuntos y bytes expirarían con los valores por
  defecto. Al guardar, el panel muestra cuántos archivos se borrarán en la siguiente corrida y pide confirmación; recién
  entonces se guarda el documento y la tarea empieza a borrar.

  > Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5: ese número incluye las
  > imágenes quitadas de la firma de un producto que su purga borraría con los días propuestos (punto 7), y el panel
  > dice cuántas de ellas son.
- **Cambios:** el plazo y el modo vigentes se leen en cada corrida. **Acortar el plazo o cambiar de modo** muestra el
  mismo conteo y pide confirmación. **Alargar el plazo** no recupera lo ya borrado.
- **Conservación por excepción (retención legal):** fuera de esta versión. Evolución posible, registrada aquí: una marca
  por ticket «Conservar adjuntos», que solo pone o quita un `TENANT_ADMIN`, auditada con su evento, y que la tarea del
  punto 7 respeta saltando esos tickets. El diseño la admite sin migración (un campo opcional del ticket).
- **Razón:** borrar es irreversible, así que se confirma con el número y lo decide una persona con permiso; la
  conservación legal no la pidió el piloto.

## Consecuencias
- El piloto deja de crecer en Atlas por los adjuntos; la API necesita el rol IRSA y el bucket ya aplicados en staging.
- Un adjunto deja de guardarse para siempre, una vez que el `TENANT_ADMIN` guarda la configuración: a los 90 días (por
  defecto) del cierre, o de la subida, se borran su contenido y su nombre. Es un cambio visible para los agentes; las
  notas de versión y la página de configuración lo explican.
- **El contenido borrado persiste un tiempo fuera de la aplicación:** con versionado, S3 lo guarda como versión anterior
  hasta 35 días más (`noncurrent_version_expiration_days`, que se mantiene); en GridFS, en los respaldos de `mongodump`
  hasta que rotan. **La retención efectiva es el plazo configurado más hasta 35 días** en S3; la página de configuración,
  la guía de operación y [14 · Respaldo](../14-operacion/02-respaldo-y-restauracion.md) lo dicen.
- Con S3, `mongodump` ya no respalda los adjuntos: 14 · Respaldo debe explicar que el respaldo del contenido es el
  versionado del bucket y que una restauración de la base a una fecha anterior puede tener filas cuyo contenido ya
  expiró (se muestran como expiradas tras la siguiente corrida).
- Cambios previstos: `Attachment` gana los estados `EXPIRING` y `EXPIRED`, `expiredAt` y el nombre nulo al expirar; el
  ticket, `retentionStartsAt`; `OpenAttachment`, el caso expirado (410); el contrato y el SDK, `expiredAt`, el nombre
  nulo y el error; el contexto de instalación, la configuración, su vista previa y su página; la imagen, el comando
  `attachments copy-store` y el almacén de transición; el chart y el instalador, las variables del almacén anterior; la
  documentación, la guía del punto 4.
- ADR-0049 §8 se actualiza al aceptarse este ADR: los adjuntos ya no esperan al anonimizador, ni para el contenido ni
  para el nombre.

## Migración y despliegue
Staging tiene datos del piloto: todo cambio de forma lleva migración hacia adelante, idempotente.

1. **Infraestructura de staging.** Aplicar el módulo `attachments-bucket` (bucket y rol IRSA) y anotar el ServiceAccount
   en los valores de staging. Verificar con `doctor` y la prueba de preparación.
2. **Pasar a S3.** Desplegar con `store: s3` y `ATTACHMENT_STORE_PREVIOUS=gridfs`. Desde ahí, las subidas nuevas van a
   S3.
3. **Copiar.** Correr `attachments copy-store` como Job de Kubernetes con el mismo ServiceAccount; si se corta, volver a
   correrlo. `--verify` hasta cero faltantes. Es el mismo procedimiento que describe la guía del punto 4.
4. **Cerrar la transición.** Quitar las variables del almacén anterior, esperar el siguiente respaldo y borrar
   `attachment_contents` con el paso documentado.
5. **Retención.** Migración de organización `YYYY-MM-DD-NNN-ticket-retention-starts-at` *(propuesto)*: fija
   `retentionStartsAt` en los tickets ya resueltos, cerrados o descartados (con `statusChangedAt` o `discardedAt`, que es
   la mejor fecha disponible) e índice. Es idempotente (solo escribe donde falta). Ninguna fila de `attachments` cambia
   de forma hasta que expira.
6. **Activación.** La tarea `ticketing.expire-attachments` se despliega solo informando en todas las organizaciones.
   Empieza a borrar en cada organización cuando su `TENANT_ADMIN` guarda la configuración y confirma el conteo (punto
   10).

Los pasos 1 a 4 no dependen de la retención: se pueden entregar primero.

## Fuera de alcance
- URLs prefirmadas o descarga directa desde S3 (punto 3).
- La retención del cuerpo de los mensajes, de los contactos, del outbox y de la auditoría: sigue en el anonimizador de
  la Fase 4 (ADR-0021).
- Copias que ya salieron de Tasuke Desk: adjuntos enviados por correo al cliente o descargados por un agente.
- Conservación legal por ticket: evolución posible descrita en el punto 10.
- Excepciones por producto: el diseño las admite sin migración (punto 5), pero no se construyen.
- Antivirus (ADR-0049 §5) y los límites de tamaño (ADR-0049 §2), que no cambian.
- Las firmas ruidosas del correo entrante (punto 9 de la retroalimentación del piloto), aunque sus imágenes en línea son
  adjuntos alcanzados por esta retención.

## Alternativas descartadas
- **Solo reglas de ciclo de vida de S3:** sin noción del ticket ni de la organización, dejan filas sin contenido y no
  sirven en GridFS.
- **«Conservar siempre»:** dejaría instalaciones sin plazo, contra el fin de privacidad del pedido.
- **Conservar el nombre del archivo expirado:** mantiene un dato personal sin el archivo que lo justificaba.
- **Borrar la fila del adjunto al expirar:** la conversación perdería el rastro de que hubo un adjunto.
- **Retención por producto desde el inicio:** más fina, pero más difícil de explicar y de auditar; queda preparada.
- **Purgar desde el despliegue con los valores por defecto:** borraría de golpe adjuntos de tickets resueltos hace
  meses sin que nadie lo decidiera.
- **Ventana de mantenimiento para la copia:** el corte depende del volumen y un fallo deja la instalación detenida.

## Preguntas abiertas
No queda ninguna. El dueño del producto las respondió el **2026-10-20**:

1. **Alcance:** configuración de la organización; preparada para excepciones por producto sin migración (punto 5).
2. **Rango:** 7 a 3.650 días, 90 por defecto, sin «conservar siempre» (punto 5).
3. **Desde cuándo cuenta:** configurable por organización entre el ticket resuelto, cerrado o descartado, con reinicio
   al reabrir (por defecto), y la subida del adjunto; cambiar de modo muestra el conteo y pide confirmación (punto 6).
4. **Nombre del archivo:** se borra al expirar junto con el contenido; el ticket muestra «Adjunto expirado» con tipo y
   tamaño, sin depender del anonimizador de la Fase 4 (puntos 8 y 9).
5. **Conservación legal:** fuera de esta versión; evolución posible como marca por ticket de un `TENANT_ADMIN`, auditada
   (punto 10).
6. **Activación:** nada se borra hasta que un `TENANT_ADMIN` guarda la configuración y confirma el conteo; hasta
   entonces la tarea solo informa (puntos 7 y 10).
7. **Cambio de almacén:** almacén de transición y copia verificada y reanudable, genérica de cualquier almacén a
   cualquier otro, parte del producto, con una guía para quien opera (punto 4).
8. **Versiones anteriores del bucket:** se mantienen los 35 días; el contenido borrado puede persistir hasta el plazo de
   retención más 35 días (Consecuencias).
