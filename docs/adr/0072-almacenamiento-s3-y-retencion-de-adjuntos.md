# ADR-0072: Adjuntos en S3 y retención configurable de adjuntos

- Estado: Propuesta
- Modifica a: [ADR-0049](0049-adjuntos.md) (§1: cambio de almacén con datos; §8: retención de los adjuntos)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (scheduler en Mongo),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría, retención y anonimización),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones), [ADR-0031](0031-perfiles-de-instalacion.md) (perfiles de
  instalación), [ADR-0048](0048-canal-de-correo.md) (§6: adjuntos e imágenes del correo),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (actividad del ticket),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (configuración de la organización; retención
  pendiente)
- Origen: retroalimentación del piloto del 2026-10-19 (puntos 6, «Mover el almacenamiento a S3», y 10, «retención de
  adjuntos, 90 días por defecto»)
- Fecha: 2026-10-20

## Resumen
Dos decisiones que van juntas:

1. **Almacén.** El adaptador S3 ya existe; lo que falta es **pasar el piloto de GridFS a S3 sin perder los adjuntos que
   staging ya tiene**. Se propone un almacén de transición (escribe en S3, lee de S3 y luego de GridFS) y un comando de
   copia idempotente y reanudable. GridFS sigue siendo el valor por defecto de la instalación propia.
2. **Retención.** Una configuración de la organización, **«Conservar los adjuntos»**, de **90 días por defecto**, contados
   desde que el ticket se resolvió, se cerró o se descartó. Una tarea del scheduler borra el contenido vencido; el ticket
   conserva el nombre del archivo y lo muestra como **«Expirado»**. Las reglas de ciclo de vida de S3 no aplican la
   retención: solo limpian lo que la aplicación ya borró.

Los nombres marcados *(propuesto)* todavía no existen en el código. Las decisiones de producto que este ADR no puede
derivar de ADRs o documentos existentes están en [Preguntas abiertas](#preguntas-abiertas), con una recomendación.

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
  almacenamiento de Atlas, que es caro y tiene tope por nivel (por eso existe P10). **Staging tiene datos del piloto desde el
  2026-10-19**: cambiar `store` a `s3` sin más dejaría los adjuntos existentes sin contenido, y descargarlos daría 500.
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
- **Decisión:** sin variables nuevas para el almacén. En EKS, **IRSA** (rol del ServiceAccount de la API, sin claves
  estáticas). Fuera de AWS, claves de un usuario de IAM solo si se piden explícitamente (como hoy en el instalador).
  Cifrado: SSE-KMS con la clave del bucket cuando se configura, si no SSE-S3; el adaptador lo pide en cada `put`. El
  bucket sigue privado, solo TLS, con el rol limitado a `<prefijo>/*`.
- Para la retención (punto 6) el rol **no** necesita permisos nuevos: borrar ya está permitido.
- **Razón:** lo que pide el punto 6 de la retroalimentación ya está construido; el trabajo es de operación y de migración.

### 3. Descarga sin cambios: siempre por la API y el BFF
- **Decisión:** sin URLs prefirmadas. La descarga sigue pasando por `OpenAttachment` con la autorización del mensaje, y
  el contenido se transmite desde el almacén.
- **Razón:** un enlace prefirmado abre el archivo a quien lo tenga mientras dure (ADR-0049 §4), y un adjunto expirado
  (punto 8) debe dejar de descargarse en el acto. Con los límites de ADR-0049 §2 (10 MB por archivo) el ancho de banda
  de la API no justifica la excepción. Si algún día la justifica, será otro ADR con medición.

### 4. Cambio de almacén con datos: almacén de transición y copia reanudable
- **Decisión:** un procedimiento de tres pasos, sin ventana de mantenimiento:
  1. **Transición.** Una variable nueva, `ATTACHMENT_STORE_PREVIOUS=gridfs` *(propuesto)*, envuelve el almacén elegido
     en un `FallbackAttachmentStore` *(propuesto)*: `put` escribe solo en el nuevo; `open` lee del nuevo y, si no está,
     del anterior; `delete` borra en los dos. Las subidas nuevas ya van a S3 y las descargas de lo viejo siguen
     funcionando.
  2. **Copia.** Un comando de la imagen, `attachments copy-store` *(propuesto, junto a `migrate` y `doctor`)*, recorre
     las organizaciones y sus filas de `attachments` en orden de `_id`, lee de GridFS, escribe en S3 y **compara el
     SHA-256 que mide el `put` con el de la fila**: si no coincide, no cuenta como copiado y lo informa por id. Es
     **idempotente** (escribir un id dos veces reemplaza el contenido, contrato del puerto) y **reanudable**: guarda el
     último `_id` copiado por organización en una colección `attachment_store_copies` *(propuesto)* y retoma desde ahí;
     `--verify` recorre todo sin copiar y cuenta lo que falta. Copia también los adjuntos `PENDING` y salta los
     `DELETING` y los expirados (punto 7).
  3. **Cierre.** Cuando `--verify` informa cero faltantes en todas las organizaciones, se quita
     `ATTACHMENT_STORE_PREVIOUS`. El bucket GridFS `attachment_contents` se borra después, con un paso documentado y
     **después del siguiente respaldo**, no en automático.
- Mientras hay transición, la prueba de preparación corre sobre los dos almacenes y el log de la copia lleva solo ids,
  conteos y bytes (regla de oro 7).
- **Razón:** staging tiene datos del piloto y no admite perder adjuntos; las migraciones de esquema corren al iniciar,
  solo con la base, y no deben mover bytes a S3. La transición sirve igual a cualquier instalación propia que pase de
  GridFS a MinIO o a S3 más adelante, y al revés.
- **Descartado:** detener la API y copiar en una ventana (sencillo, pero el corte crece con el volumen y un fallo a la
  mitad deja la instalación detenida); copiar dentro de una migración de esquema (bloquea el arranque, sin acceso al
  almacén); guardar en cada fila en qué almacén está (otra migración de datos, y la transición la hace innecesaria).

### 5. Retención: alcance y valor por defecto
- **Decisión:** una configuración **de la organización**, «Conservar los adjuntos», en días, **90 por defecto**, con un
  mínimo de 7 y un máximo de 3.650 *(ver pregunta 2 sobre «sin límite»)*. Se guarda en el contexto de instalación, en
  una colección nueva `retention_settings` *(propuesto)*, un documento por organización (`attachmentRetentionDays`,
  `updatedAt`, `updatedBy`); **sin documento, rige el valor por defecto (90)**. La lee `ticketing` por un puerto.
- **Quién la cambia:** solo `TENANT_ADMIN`, en la política del caso de uso `ConfigureAttachmentRetention`
  *(propuesto)* (regla de oro 9), en una página «Retención de datos» de la configuración de la organización. Un
  `PRODUCT_ADMIN` la lee.
- **Razón:** es una política de privacidad y de costo de la organización entera, como la configuración de ADR-0070; un
  solo valor se explica y se audita fácil. 07 dice «por producto»: queda como pregunta (pregunta 1), sin cerrarle el
  paso (el documento puede ganar excepciones por producto sin migración).

### 6. Desde cuándo cuenta: el ticket resuelto, cerrado o descartado
- **Decisión:** el plazo de un adjunto empieza cuando **su ticket entra por última vez en la categoría `SOLVED` o
  `CLOSED`, o se descarta**. Un ticket abierto conserva todos sus adjuntos. Si el ticket se reabre (ADR-0035), el reloj
  se detiene y vuelve a empezar al resolverse de nuevo; lo ya expirado no vuelve.
- El ticket gana `retentionStartsAt` *(propuesto)*: se fija al entrar en `SOLVED`, `CLOSED` o `DISCARDED` y vuelve a
  `null` al salir de ellas. Es lo que consulta la tarea del punto 7, con un índice por organización.
- **Razón:** con la fecha de subida, un ticket largo perdería las capturas que todavía se están usando; contar desde el
  cierre cumple «para tickets cerrados» de 07 y es lo que un agente espera. Se cuenta desde `SOLVED` y no solo desde
  `CLOSED` porque muchos flujos nunca pasan a `CLOSED` (ver pregunta 3).
- **Descartado:** contar desde la subida (pregunta 3); solo una regla de ciclo de vida de S3 (punto 7).

### 7. Quién borra: una tarea del scheduler, no el ciclo de vida de S3
- **Decisión:** una tarea recurrente por organización, `ticketing.expire-attachments` *(propuesto)*, en el scheduler de
  Mongo ([ADR-0006](0006-scheduler-en-mongo.md), nunca demoras del broker), una vez al día y en lotes, igual que
  `PurgePendingAttachments`:
  1. Busca tickets con `retentionStartsAt` anterior a «ahora menos los días configurados» y adjuntos `LINKED`.
  2. Reclama cada adjunto con un cambio condicional `LINKED → EXPIRING` *(propuesto)*, para no competir con otra corrida.
  3. Borra el contenido en el almacén (idempotente) y deja la fila en `EXPIRED` *(propuesto)* con `expiredAt`.
  4. Una corrida que muere deja filas `EXPIRING` que la siguiente termina.
- Entra todo adjunto del ticket: los del cliente (incluidas las imágenes en línea del correo), los del agente, los de
  notas internas y los **derivados** (HTML original y texto completo). El cuerpo del mensaje no se toca: es del
  anonimizador de ADR-0021.
- **S3:** el ciclo de vida del bucket **no** aplica la retención. Se mantienen sus reglas actuales (abortar multiparte,
  expirar versiones anteriores), que limpian lo que la aplicación borró.
- **Razón:** la retención depende del ticket (cierre, reapertura) y de una configuración por organización que S3 no
  conoce; una expiración por edad del objeto borraría adjuntos de tickets abiertos y dejaría filas apuntando a nada
  (descargas con 500). Además, GridFS necesita la tarea de todos modos: con una sola implementación, la instalación
  propia y la nube se comportan igual.
- **Descartado:** solo ciclo de vida de S3 (no sabe del ticket, no sirve en GridFS); las dos cosas como fuentes de
  verdad (dos relojes que no coinciden).

### 8. Qué muestra el ticket de un adjunto expirado
- **Decisión:** la fila del adjunto queda. El panel y el widget muestran el **nombre**, el tipo y el tamaño, sin enlace
  de descarga ni vista previa, con la marca **«Expirado»** y, al pasar el cursor, «Se borró el DD/MM/AAAA según la
  política de retención». El contrato `Attachment` gana `expiredAt` *(propuesto, opcional)*; los textos van por claves
  de i18n.
- **Descarga:** `410 Gone` con `ATTACHMENT_EXPIRED` *(propuesto)* para quien puede leer el mensaje; quien no puede sigue
  recibiendo 404 (no se revela que existe). `OpenAttachment` revisa el estado antes de abrir el almacén, así que un
  expirado nunca da 500.
- **Reenviar:** un adjunto expirado no se puede vincular a un mensaje nuevo (ya no es `PENDING`).
- **Razón:** la conversación sigue legible («el cliente mandó `factura.pdf`») sin conservar el archivo. El nombre es dato
  personal (ADR-0049 §1) y se queda bajo `pii` hasta el anonimizador (pregunta 4).

### 9. Auditoría de las purgas
- **Decisión:** cada lote emite por el outbox `ticketing.attachments-expired` *(propuesto)* por ticket, con `ticketId`,
  los `attachmentIds`, la cantidad y los bytes, y el actor `SYSTEM`. Nunca nombres. La proyección de auditoría lo
  registra (ADR-0021) y la actividad del ticket muestra «Expiraron N adjuntos» en el historial
  ([ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) §3). Un cambio de la configuración emite
  `installation.attachment-retention-configured` *(propuesto)* con `{ days }` y el actor.
- Log: `attachments_expired` con `count` y `bytes`; métrica `tasuke_attachments_expired_total` *(propuesto)*. Sin
  nombres, sin correos, sin contenido (regla de oro 7).
- **Razón:** borrar datos de clientes debe quedar trazable: quién fijó el plazo, cuándo se borró qué, en qué ticket.

### 10. Cambiar el plazo y conservación por excepción
- **Decisión:** el plazo vigente se lee en cada corrida. **Acortarlo** aplica a lo existente en la siguiente corrida:
  el panel avisa cuántos adjuntos y bytes expirarían y pide confirmación. **Alargarlo** no recupera lo ya borrado.
- **Conservación por excepción** (retención legal sobre un ticket): fuera de esta primera versión (pregunta 5). El
  diseño la admite sin migración: la tarea saltaría los tickets marcados.
- **Razón:** acortar el plazo es la acción con efecto irreversible, así que se confirma con el número; la conservación
  legal no la pidió el piloto.

## Consecuencias
- El piloto deja de crecer en Atlas por los adjuntos; la API necesita el rol IRSA y el bucket ya aplicados en staging.
- Un adjunto deja de guardarse para siempre: a los 90 días del cierre su contenido se borra. Es un cambio visible para los
  agentes; las notas de versión y la página de configuración lo explican.
- **El contenido borrado persiste un tiempo fuera de la aplicación:** con versionado, S3 lo guarda como versión anterior
  hasta 35 días (`noncurrent_version_expiration_days`); en GridFS, en los respaldos de `mongodump` hasta que rotan. La
  guía de operación debe decirlo; acortar los 35 días es opción de quien opera.
- Con S3, `mongodump` ya no respalda los adjuntos: [14 · Respaldo](../14-operacion/02-respaldo-y-restauracion.md) debe
  explicar que el respaldo del contenido es el versionado del bucket y que una restauración de la base a una fecha
  anterior puede tener filas cuyo contenido ya expiró.
- Cambios previstos: `Attachment` gana los estados `EXPIRING` y `EXPIRED` y `expiredAt`; el ticket, `retentionStartsAt`;
  `OpenAttachment`, el caso expirado (410); el contrato y el SDK, `expiredAt` y el error; el contexto de instalación, la
  configuración y su página; la imagen, el comando `attachments copy-store`; el chart, `ATTACHMENT_STORE_PREVIOUS`.
- ADR-0049 §8 se actualiza al aceptarse este ADR: los adjuntos ya no esperan al anonimizador.

## Migración y despliegue
Staging tiene datos del piloto: todo cambio de forma lleva migración hacia adelante, idempotente.

1. **Infraestructura de staging.** Aplicar el módulo `attachments-bucket` (bucket y rol IRSA) y anotar el ServiceAccount
   en los valores de staging. Verificar con `doctor` y la prueba de preparación.
2. **Pasar a S3.** Desplegar con `store: s3` y `ATTACHMENT_STORE_PREVIOUS=gridfs`. Desde ahí, las subidas nuevas van a
   S3.
3. **Copiar.** Correr `attachments copy-store` como Job de Kubernetes con el mismo ServiceAccount; si se corta, volver a
   correrlo. `--verify` hasta cero faltantes.
4. **Cerrar la transición.** Quitar `ATTACHMENT_STORE_PREVIOUS`, esperar el siguiente respaldo y borrar
   `attachment_contents` con el paso documentado.
5. **Retención.** Migración de organización `YYYY-MM-DD-NNN-ticket-retention-starts-at` *(propuesto)*: fija
   `retentionStartsAt` en los tickets ya resueltos, cerrados o descartados (con `statusChangedAt` o `discardedAt`, que es
   la mejor fecha disponible) e índice. Es idempotente (solo escribe donde falta).
6. **Activación sin sorpresas.** La tarea `ticketing.expire-attachments` arranca **en modo informe** durante la primera
   versión que la incluye: calcula y registra cuántos adjuntos expirarían, sin borrar, y el panel lo muestra al
   `TENANT_ADMIN`. Borra desde la versión siguiente o cuando el administrador guarda la configuración (pregunta 6).

Los pasos 1 a 4 no dependen de la retención: se pueden entregar primero.

## Fuera de alcance
- URLs prefirmadas o descarga directa desde S3 (punto 3).
- La retención del cuerpo de los mensajes, de los contactos, del outbox y de la auditoría: sigue en el anonimizador de
  la Fase 4 (ADR-0021).
- Copias que ya salieron de Tasuke Desk: adjuntos enviados por correo al cliente o descargados por un agente.
- Conservación legal por ticket (punto 10, pregunta 5).
- Antivirus (ADR-0049 §5) y los límites de tamaño (ADR-0049 §2), que no cambian.
- Las firmas ruidosas del correo entrante (punto 9 de la retroalimentación del piloto), aunque sus imágenes en línea son
  adjuntos alcanzados por esta retención.

## Alternativas descartadas
- **Solo reglas de ciclo de vida de S3:** sin noción del ticket ni de la organización, dejan filas sin contenido y no
  sirven en GridFS.
- **Contar desde la subida:** más simple y más privado, pero borra lo que un ticket abierto todavía usa.
- **Borrar la fila del adjunto al expirar:** la conversación perdería el rastro de qué se adjuntó.
- **Retención por producto desde el inicio:** más fina, pero más difícil de explicar y de auditar; queda abierta.
- **Ventana de mantenimiento para la copia:** el corte depende del volumen y un fallo deja la instalación detenida.

## Preguntas abiertas

1. **¿Alcance de la configuración: organización o producto?**
   - Opciones: (a) un valor por organización; (b) un valor por producto; (c) un valor por organización con excepciones
     por producto.
   - **Recomendación: (a) ahora**, como ADR-0070, y (c) cuando un producto lo pida; el documento lo admite sin migración.
     07 dice «por producto»: si el dueño del producto lo considera un requisito, (c) desde el inicio.

2. **¿Rango del plazo? ¿Se permite «sin límite»?**
   - Opciones: (a) 7 a 3.650 días, sin «sin límite»; (b) igual, más «conservar siempre»; (c) valores fijos (30, 90, 180,
     365).
   - **Recomendación: (b)**, con «conservar siempre» detrás de una confirmación y señalado en la página: una
     instalación propia puede tener otra política legal. Si se prefiere forzar la privacidad, (a).

3. **¿Desde cuándo cuenta el plazo?**
   - Opciones: (a) desde que el ticket entra en `SOLVED`, `CLOSED` o se descarta, y se reinicia al reabrir; (b) solo
     desde `CLOSED`; (c) desde la subida del adjunto; (d) lo que ocurra después entre (a) y (c).
   - **Recomendación: (a)**. (b) deja para siempre los tickets de flujos que nunca cierran; (c) borra lo que un ticket
     abierto usa; (d) en la práctica equivale a (a) con más reglas.

4. **¿Se conserva el nombre del archivo expirado?**
   - Opciones: (a) sí, hasta el anonimizador (ADR-0021); (b) se reemplaza por «Archivo expirado» y se conserva solo el
     tipo y el tamaño.
   - **Recomendación: (a)**, como pidió el piloto: la conversación queda legible y el nombre ya está bajo `pii`. Si la
     organización prioriza privacidad, (b) podría ser una opción de la misma página más adelante.

5. **¿Hace falta conservación legal (retención por excepción) en esta versión?**
   - Opciones: (a) no, más adelante; (b) una marca por ticket «Conservar adjuntos», solo `TENANT_ADMIN`, auditada; (c)
     excluir por etiqueta o por producto.
   - **Recomendación: (a)**. El piloto no la pidió y el diseño la admite sin migración; si aparece un caso legal, (b).

6. **¿Cómo se activa la purga en una instalación con datos?**
   - Opciones: (a) borra desde que se despliega, con 90 días por defecto; (b) modo informe en la primera versión y
     borrado desde la siguiente o cuando el administrador guarda la configuración; (c) apagada hasta que un
     administrador la active.
   - **Recomendación: (b)**. (a) puede borrar de golpe adjuntos de tickets resueltos hace meses en staging sin aviso; (c)
     contradice el valor por defecto de 90 días que pidió el piloto.

7. **¿Cambio de almacén con transición o con ventana de mantenimiento?**
   - Opciones: (a) almacén de transición y copia reanudable (punto 4); (b) detener la API, copiar y cambiar.
   - **Recomendación: (a)**. Con el volumen actual del piloto (b) sería corta, pero (a) no tiene corte, se reanuda y sirve
     para cualquier instalación que cambie de almacén. Si se prefiere menos código, (b) con el mismo comando de copia.

8. **¿Se acortan los 35 días de versiones anteriores del bucket?**
   - Opciones: (a) se mantienen 35 días (respaldo ante un borrado por error); (b) se bajan a 7 días para que lo expirado
     desaparezca antes; (c) se apaga el versionado.
   - **Recomendación: (a)**, documentado como parte de la retención efectiva (90 días + hasta 35); (b) si la política de
     privacidad de la organización pide un plazo total más corto. (c) pierde el único respaldo del contenido en S3.
