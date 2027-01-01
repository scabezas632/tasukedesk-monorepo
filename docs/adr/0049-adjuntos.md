# ADR-0049: Adjuntos en los mensajes

- Estado: Aceptada (2026-10-11)
- Implementación: Completa
- Modifica: [ADR-0034](0034-nucleo-de-tickets.md) (§4, un mensaje con adjuntos puede no tener texto)
- Relacionada con: [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (retención y anonimización),
  [ADR-0031](0031-perfiles-de-instalacion.md) (perfiles de instalación), [ADR-0048](0048-canal-de-correo.md) (canal de
  correo)
- Modificada por: [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (§1: cambio de almacén con datos; §8:
  retención de los adjuntos), [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (§2: un cupo propio para los
  archivos de los campos; §4: el cliente también descarga los archivos de sus campos),
  [ADR-0162](0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md) (§2: un límite propio para lo que manda el cliente;
  §3: `mpp` como tipo que la instalación puede agregar), [ADR-0166](0166-imagenes-estandar-por-su-contenido.md) (§3: `bmp`,
  `tiff` y `avif`, y una imagen con el nombre de otra se acepta por su contenido; §4: `bmp` y `avif` en línea),
  [ADR-0170](0170-academia-para-clientes.md) (§4: direcciones temporales, solo para los videos de la academia),
  [ADR-0180](0180-excel-antiguo-sin-macros.md) (§3: `xls`, solo sin macros, como tipo que la instalación puede agregar),
  [ADR-0193](0193-antivirus-para-los-adjuntos.md) (§5: ClamAV como antivirus opcional, y un estado para lo que no puede analizar)
- Fecha: 2026-10-11

## Contexto
El piloto necesita adjuntos desde el inicio, de entrada (lo que manda el cliente) y de salida (lo que adjunta el
agente). Hoy un mensaje es solo texto (ADR-0034 §4). [07](../07-requisitos-no-funcionales.md) pide almacenamiento
privado y escaneo antivirus, pero no hay un almacén elegido, ni límites, ni reglas de acceso. Un adjunto es contenido del
ticket, así que lo alcanzan las reglas de oro 2 (visibilidad) y 7 (datos mínimos hacia las integraciones), y la
instalación propia debe seguir siendo liviana (ADR-0031).

## Decisión

### 1. Puerto `AttachmentStore`
- Un puerto de `ticketing` guarda y lee el contenido: guardar un flujo de bytes (devuelve id, tamaño y SHA-256), leerlo
  como flujo y borrarlo. Los metadatos viven en la colección `attachments`: `tenantId`, ticket, mensaje, quién lo subió,
  tipo detectado, tamaño, SHA-256, estado del escaneo y, bajo `pii`, el nombre del archivo (un nombre puede ser un dato
  personal).
- **Primer adaptador: GridFS** en la base de la organización. No agrega infraestructura y el respaldo de Mongo
  (`mongodump`) lo cubre sin pasos extra. Un adaptador compatible con S3 llega después, para volumen o para la versión
  alojada; los dos pasan los mismos tests de contrato.
- GridFS no entra bien en una transacción (límites de tamaño y de tiempo), así que subir y vincular son pasos separados:
  el archivo se sube primero como **pendiente**, ligado a quien lo subió y al ticket, y el caso de uso que crea el
  mensaje lo vincula en su transacción. Una tarea del scheduler borra los pendientes sin vincular después de 24 horas.

### 2. Límites
Valores por defecto de la instalación, configurables por variable de entorno; un producto no los puede subir:

| Límite | Valor |
|---|---|
| Por archivo | 10 MB |
| Por mensaje entrante (suma) | 25 MB |
| Por respuesta saliente (suma) | 18 MB |
| Archivos por mensaje | 10 |

Gmail acepta como máximo 25 MB por correo enviado, contando la codificación base64, que agrega alrededor de un tercio;
18 MB de adjuntos caben con margen. Lo que excede un límite de entrada se rechaza archivo por archivo (ADR-0048 §6); en
la salida, el panel no deja enviar.

### 3. Tipos permitidos
- **Lista de permitidos**, no de prohibidos: imágenes (`png`, `jpeg`, `gif`, `webp`, `heic`; y `bmp`, `tiff` y
  `avif` desde ADR-0166), PDF, texto (`txt`, `csv`, `log`), documentos de Office y OpenDocument sin macros (`docx`, `xlsx`, `pptx`, `odt`, `ods`, `odp`), correo
  adjunto (`eml`) y video (`webm`, `mp4`; ADR-0123). La instalación puede agregar tipos (`zip`; `mpp`, ADR-0162; `xls`
  sin macros, ADR-0180), bajo su responsabilidad.
- Siempre prohibidos, aunque la instalación los agregue: ejecutables y scripts (`exe`, `msi`, `bat`, `cmd`, `com`,
  `scr`, `ps1`, `vbs`, `js`, `jar`, `apk`, `dmg`, `sh`), documentos con macros (`docm`, `xlsm`, `pptm`), `html` y `svg`
  (pueden ejecutar código en un navegador).
- Un documento de Office también se rechaza cuando declara sus partes de una forma que no es la habitual: en otra codificación que
  UTF-8, con entidades, con letras escritas por su número o en una lista repetida. También si dice ser a la vez un OpenDocument. Ahí podría esconder
  que tiene macros.
- El tipo se detecta por el contenido (firma de bytes), no por la extensión ni por el tipo declarado; si no coinciden,
  se rechaza. Entre dos imágenes de la lista decide el contenido ([ADR-0166](0166-imagenes-estandar-por-su-contenido.md) §1).
- Los adjuntos derivados de ADR-0048 (HTML original, texto completo) los genera Tasuke, no pasan por esta lista y se
  sirven siempre como `text/plain`.

### 4. Descarga solo a través de la API y del BFF
- Nunca hay URLs públicas ni prefirmadas: un enlace que se reenvía o queda en un historial abriría el archivo sin
  autorización. El panel descarga por su BFF, que llama a la API con la sesión del agente; el widget, por la API con el
  token del cliente.
- La API autoriza la descarga con la **misma política que leer el mensaje** (ADR-0034 §6 y §7): el cliente solo los
  adjuntos de sus mensajes `PUBLIC` y de las respuestas `SENT` de su ticket, nunca los derivados; el agente, los de
  los tickets que ve. Quien no ve el mensaje recibe 404.
- Respuesta con `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` y `Content-Security-Policy:
  sandbox`. Solo las imágenes raster se pueden mostrar en línea, para la vista previa del panel.

### 5. Antivirus opcional
- Un puerto `MalwareScanner` analiza cada archivo antes de que se pueda descargar o enviar. El adaptador por defecto no
  hace nada y marca el archivo `NOT_SCANNED`; el panel lo indica. Un adaptador ClamAV (u otro) llega después, como
  pieza opcional de la instalación.
- Con un escáner configurado, el archivo queda `PENDING` hasta el resultado; uno `INFECTED` no se descarga ni se envía,
  y el panel lo muestra bloqueado.

### 6. Visibilidad y datos mínimos
- Un adjunto hereda la visibilidad de su mensaje (regla de oro 2): el de una nota interna nunca sale por un canal del
  cliente ni por un canal Slack `external`. Una respuesta al cliente solo envía sus propios adjuntos; reutilizar el de
  una nota exige subirlo de nuevo a la respuesta.
- Las integraciones no reciben archivos ni nombres de archivo (regla de oro 7): Slack, Linear y las notificaciones
  internas como mucho dicen cuántos adjuntos hay. Los eventos llevan ids, tamaño y tipo, nunca el nombre ni el
  contenido; los logs, lo mismo.

### 7. Mensajes con adjuntos y sin texto
Un mensaje con al menos un adjunto puede tener el cuerpo vacío: un correo que solo trae una captura, o una respuesta
del agente que solo envía un archivo. Modifica ADR-0034 §4, que rechazaba siempre el cuerpo vacío; un mensaje sin texto
y sin adjuntos se sigue rechazando.

### 8. Retención
Los adjuntos siguen al mensaje: el anonimizador de la Fase 4 (ADR-0021) borra su contenido y su nombre junto con el
cuerpo. El contenido de un ticket descartado se purga con la misma política.

> **Reemplazado por [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §5 a §8 para los adjuntos
> vinculados.** Su contenido y su nombre ya no esperan al anonimizador de la Fase 4: los borra la retención configurable
> de la organización (90 días por defecto) y el ticket muestra «Adjunto expirado» con el tipo y el tamaño. El cuerpo de
> los mensajes sigue en el anonimizador.

### Nota de implementación (2026-10-11, decisión P10 del piloto)
El piloto de la empresa corre en AWS (EKS y MongoDB Atlas), donde guardar archivos en la base es caro y tiene tope por
nivel. Por eso el adaptador S3 se construye junto con GridFS desde el inicio, no después: `ATTACHMENT_STORE=gridfs|s3`
elige uno (GridFS por defecto). El adaptador S3 usa la cadena de credenciales por defecto del SDK (el rol IAM del pod por
IRSA, sin claves estáticas), cifrado SSE-KMS con `ATTACHMENT_S3_KMS_KEY_ID` o SSE-S3, claves
`<prefijo>/<organización>/<id>` sin nombres de archivo, y trata un 403 al leer como «no existe» (el rol no tiene
`s3:ListBucket`). La descarga sigue pasando por la API y el BFF con la autorización del mensaje: no hay URLs prefirmadas.
Una prueba de preparación escribe, lee y borra un objeto propio y deja la API sin `ready` nombrando el permiso que falta.
Las decisiones de este ADR no cambian.

## Consecuencias
- Sin piezas nuevas en el perfil liviano; el respaldo de la base ya incluye los adjuntos, y la base crece con ellos: la
  guía de instalación debe dimensionar el disco de Mongo.
- [07](../07-requisitos-no-funcionales.md) dice «URLs prefirmadas y escaneo antivirus»: este ADR lo reemplaza por
  descarga autorizada a través de la API y escaneo opcional (07 ya lo refleja).
- El panel gana la carga y descarga de adjuntos en la respuesta y en la nota interna; la API, la subida de pendientes y
  la descarga autorizada; el SDK, sus métodos.
- Sin antivirus, la defensa es la lista de permitidos y la detección por contenido; el panel avisa que el archivo no se
  analizó.
- Descargar por la API consume ancho de banda del proceso de la API; con volumen, el adaptador S3 puede servir el
  contenido por un flujo interno sin cambiar la regla de autorización.

## Alternativas consideradas
- **S3 compatible primero (MinIO en la instalación propia):** escala mejor, pero agrega un servicio, credenciales y un
  respaldo aparte.
- **Disco local:** no sobrevive a reemplazar el contenedor, no lo cubre `mongodump` y no sirve con varias réplicas.
- **URLs prefirmadas:** descargan sin pasar por la API, pero cualquiera que tenga el enlace descarga mientras dure, sin
  la autorización del mensaje.
- **Lista de prohibidos:** cada tipo nuevo peligroso pasa hasta que alguien lo agrega.
- **Antivirus obligatorio:** ClamAV pide más de 1 GB de memoria; contradice el perfil liviano.
