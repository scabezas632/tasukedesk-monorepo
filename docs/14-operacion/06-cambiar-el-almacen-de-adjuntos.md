---
# Published on the documentation site by apps/site (Starlight).
title: "Cambiar el almacén de adjuntos"
description: "Mover los adjuntos de un almacén a otro (GridFS, S3 o un almacén compatible) sin perder contenido ni detener la API."
slug: guias/operacion/cambiar-el-almacen-de-adjuntos
sidebar:
  order: 2.06
---

# Cambiar el almacén de adjuntos

Cómo mover el contenido de los adjuntos de un almacén a otro con la instalación en marcha, sin ventana de mantenimiento
y sin perder archivos ([ADR-0072](../adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §4). Forma parte de la guía de
[operación de la instalación autohospedada](../14-operacion.md) y sirve también en
[Kubernetes](../15-despliegue-en-kubernetes/07-operacion.md).

Para recorrer el caso más común paso a paso, de GridFS a Amazon S3 y con la creación del bucket y sus permisos, ver el
[Tutorial: pasar los adjuntos de GridFS a S3](07-tutorial-migrar-adjuntos-a-s3.md).

## Resumen

| Paso | Qué se hace | Resultado |
|---|---|---|
| 1. Transición | El almacén nuevo pasa a ser el vigente y el actual se declara como **anterior** | Las subidas nuevas van al vigente; lo viejo se sigue descargando del anterior |
| 2. Copia | `attachments copy-store` copia del anterior al vigente y comprueba cada archivo | Se puede repetir y retoma donde quedó |
| 3. Verificación | `attachments copy-store --verify` hasta `missing=0 mismatched=0 claimed=0` | El vigente tiene todo |
| 4. Cierre | Se quitan las variables del anterior | La API solo usa el vigente |
| 5. Limpieza | Después del siguiente respaldo del vigente, se borra el almacén anterior **a mano** | Nunca es automático |

Sirve para cualquier cambio: GridFS → S3, S3 → GridFS, un bucket S3 → otro, o el mismo bucket con otro prefijo u otro
endpoint (por ejemplo, de MinIO a AWS). Cambiar `ATTACHMENT_STORE` sin este procedimiento deja los adjuntos existentes sin
contenido: descargarlos da un error 500.

La copia y la verificación cubren todo lo que la API guarda en el almacén: los adjuntos de los tickets, los archivos de
las respuestas rápidas y las imágenes de la firma del producto (colección `product_signature_attachments`,
[ADR-0087](../adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5). Todos se copian, se verifican y se
cuentan igual.

El mismo comando copia y verifica también las imágenes de los artículos
([ADR-0170](../adr/0170-academia-para-clientes.md) §1), después de los adjuntos y con sus propias líneas. Están en una
carpeta propia: el bucket `article_images` de GridFS en la base de cada organización, o
`<prefijo>/<organización>/article-images/<imagen>` en S3.

**Los videos de los artículos no entran en este procedimiento**, porque tienen su propio almacén (`ARTICLE_VIDEO_*`). Para
cambiarlo se copia su carpeta completa con la herramienta del servicio, por ejemplo
`aws s3 sync s3://<anterior>/videos s3://<nuevo>/videos`; se cambian las variables, se corre `doctor` y se repite la copia, por
si alguien subió uno mientras tanto. Los artículos no cambian: guardan solo el id de cada video.

**Tampoco se copian los archivos preparados para quien pidió ver sus datos**
([Datos personales](11-datos-personales.md#ver-los-datos-o-llevárselos)), que duran como máximo 7 días. Mientras hay transición se
siguen descargando del anterior. Después del cierre, el responsable de privacidad prepara otro.

## Antes de empezar

- [ ] **Respaldo reciente** de la base ([Respaldo y restauración](02-respaldo-y-restauracion.md)); con GridFS, ese
  respaldo también contiene los adjuntos.
- [ ] **Almacén nuevo listo.** Para S3: el bucket privado y el rol (o el usuario de IAM) con `s3:PutObject`,
  `s3:GetObject` y `s3:DeleteObject` sobre `<bucket>/<prefijo>/*`, y `kms:GenerateDataKey` y `kms:Decrypt` con una clave
  KMS ([13 · Configuración](../13-instalacion/03-configuracion.md#adjuntos)). Durante la transición la misma identidad
  necesita esos permisos **también sobre el almacén anterior**: la API lee de él, borra en él y lo prueba. En S3 → S3 con
  el módulo de Terraform `attachments-bucket`, eso es un permiso extra sobre el bucket anterior.
- [ ] **Espacio** en el almacén nuevo para todo el contenido (en GridFS, el disco de MongoDB).
- [ ] **El diagnóstico pasa** después de configurar la transición (paso 1): `doctor` prueba los dos almacenes.

## Variables del almacén anterior

Describen el almacén **del que se sale**, con la misma forma que las del vigente:

| Variable | Valor |
|---|---|
| `ATTACHMENT_STORE_PREVIOUS` | `gridfs` o `s3`. Sin valor: no hay transición |
| `ATTACHMENT_PREVIOUS_S3_BUCKET`, `ATTACHMENT_PREVIOUS_S3_REGION` | Obligatorias si el anterior es `s3` |
| `ATTACHMENT_PREVIOUS_S3_PREFIX` | Por defecto `attachments` |
| `ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID` | Opcional, como `ATTACHMENT_S3_KMS_KEY_ID` |
| `ATTACHMENT_PREVIOUS_S3_ENDPOINT` | Opcional, como `ATTACHMENT_S3_ENDPOINT` |

La API no arranca si el anterior es el mismo almacén que el vigente (dos veces `gridfs`, o el mismo bucket, prefijo y
endpoint); el error nombra `ATTACHMENT_STORE_PREVIOUS`. Mientras hay transición:

- `put` escribe solo en el vigente; una descarga lee del vigente y, si el archivo no está, del anterior; borrar un
  adjunto lo borra en los dos.
- `GET /v1/health/ready` y `tasuke_attachment_store_up` cubren los dos almacenes: si uno falla, la API no queda lista y el
  log dice cuál y qué permiso falta.

## Pasos en Compose

Todos los comandos se ejecutan en la carpeta del kit (por ejemplo `/opt/tasuke`). El ejemplo pasa de GridFS a S3.

1. **Transición.** En `api.env`, configurar el almacén nuevo y declarar el anterior:

   ```bash
   ATTACHMENT_STORE=s3
   ATTACHMENT_S3_BUCKET=<bucket>
   ATTACHMENT_S3_REGION=<región>
   ATTACHMENT_STORE_PREVIOUS=gridfs
   ```

   Aplicar con `docker compose up -d --wait` y comprobar con `docker compose run --rm api doctor`: el almacén de
   adjuntos y el anterior deben permitir escribir, leer y borrar. `scripts/install.sh --force` conserva las líneas
   `ATTACHMENT_STORE_PREVIOUS` y `ATTACHMENT_PREVIOUS_S3_*` agregadas a mano; si describen el mismo almacén que el
   nuevo vigente, se niega sin cambiar nada (la API no arrancaría) y pide quitarlas, como en el paso 4.
2. **Copia.**

   ```bash
   docker compose run --rm api attachments copy-store
   ```

   Recorre cada organización y sus adjuntos `PENDING` y `LINKED` en orden, junto con los archivos de las respuestas
   rápidas y de la firma del producto, y salta los que se están borrando o ya expiraron. Escribe líneas con ids, conteos
   y bytes, nunca nombres de archivo:
   `attachments_copy_organization tenant=… copied=… alreadyPresent=… missing=… mismatched=… claimed=… bytes=…` y, al final,
   `attachments_copy_finished`. `alreadyPresent` cuenta las copias del vigente que miden el SHA-256 de su fila: no se
   reescriben. Si se corta, ver [Reanudar](#reanudar-después-de-un-corte).

   Las imágenes de los artículos escriben `article_images_copy_organization tenant=… copied=… alreadyPresent=… missing=…
   bytes=…` y, al final, `article_images_copy_finished`. No guardan avance: cada corrida revisa todas y copia las que
   faltan. Con `--verify` las líneas son `article_images_verify_organization` y `article_images_verify_finished`.
3. **Verificación.**

   ```bash
   docker compose run --rm api attachments copy-store --verify
   ```

   No copia: lee del vigente cada adjunto y compara su SHA-256. Repetir copia y verificación hasta que termine con
   `attachments_verify_finished … missing=0 mismatched=0 claimed=0` (código de salida 0). Después, descargar desde el panel un
   adjunto antiguo y uno nuevo.
4. **Cierre.** Quitar de `api.env` `ATTACHMENT_STORE_PREVIOUS` y las `ATTACHMENT_PREVIOUS_S3_*`, y aplicar con
   `docker compose up -d --wait`. Comprobar otra vez con `doctor`.
5. **Limpieza**, más adelante: [Borrar el almacén anterior](#borrar-el-almacén-anterior).

## Pasos en Kubernetes

Con el chart, el almacén vigente está en `api.attachments` y el anterior en `api.attachments.previous`; el chart escribe
las variables (no se ponen en `api.env`). El ejemplo pasa de GridFS a S3 en el release `tasuke-desk` del espacio de
nombres `tasuke`.

1. **Transición.** En los valores:

   ```yaml
   api:
     attachments:
       store: s3
       s3:
         bucket: <bucket>
         region: <región>
         prefix: attachments
       previous:
         store: gridfs
   serviceAccount:
     irsaRoleArn: <ARN del rol con acceso al bucket>
   ```

   Aplicar con `helm upgrade` ([Actualizar](../15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)) y
   diagnosticar con `helm test tasuke-desk -n tasuke --logs`. Para S3 → S3, `previous.store: s3` con su `previous.s3`.
2. **Copia, como Job.** El Job usa la misma especificación del pod de la API (imagen, entorno, ServiceAccount con IRSA,
   contexto de seguridad), con el rol `attachments` de la imagen y sin sondas. Requiere `jq`:

   ```bash
   kubectl get deployment tasuke-desk-api -n tasuke -o json | jq --arg name tasuke-desk-attachments-copy '
     {apiVersion: "batch/v1", kind: "Job",
      metadata: {name: $name, namespace: .metadata.namespace},
      spec: {backoffLimit: 0, ttlSecondsAfterFinished: 604800,
        template: {
          metadata: {labels: {"app.kubernetes.io/component": "attachments-copy"}},
          spec: (.spec.template.spec
            | .restartPolicy = "Never"
            | .containers = [.containers[0]
                | .args = ["attachments", "copy-store"]
                | del(.ports, .startupProbe, .livenessProbe, .readinessProbe, .lifecycle)])}}}' \
     | kubectl apply -f -
   kubectl logs -n tasuke -f job/tasuke-desk-attachments-copy   # sigue la salida hasta que termina
   kubectl get job tasuke-desk-attachments-copy -n tasuke          # Complete (salida 0) o Failed
   ```

   Las etiquetas del pod son otras a propósito: así el Service de la API no le envía tráfico. Un Job no se puede
   modificar: para volver a correrlo, `kubectl delete job tasuke-desk-attachments-copy -n tasuke` y aplicar de nuevo.
3. **Verificación.** El mismo Job con otro nombre y `.args = ["attachments", "copy-store", "--verify"]`
   (por ejemplo `--arg name tasuke-desk-attachments-verify`). Repetir hasta `missing=0 mismatched=0 claimed=0`; el Job queda
   `Complete` solo con código de salida 0. Luego descargar un adjunto antiguo desde el panel.
4. **Cierre.** Volver `api.attachments.previous.store` a `""` y aplicar con `helm upgrade`. Borrar los Jobs.
5. **Limpieza**, más adelante: [Borrar el almacén anterior](#borrar-el-almacén-anterior).

## Resultado del comando

| Código de salida | Significado |
|---|---|
| `0` | Nada falta ni difiere |
| `1` | Falta o difiere algo, la retención tiene reclamado un archivo, o falló la configuración, la base o un almacén (la línea `attachments_copy_failed` dice la clase del error) |
| `64` | Uso incorrecto: lo único válido es `attachments copy-store [--verify]` |

- `attachment_copy_missing tenant=… attachment=…`: la fila existe, pero el contenido no está en ninguno de los dos
  almacenes. Revisar ese id en el almacén anterior antes de cerrar.
- `attachment_copy_mismatch` o `attachment_verify_mismatch`: lo escrito no coincide con el SHA-256 de la fila, o el vigente
  tiene otro contenido y el anterior no tiene con qué reemplazarlo. No cuenta como copiado.
- `attachment_copy_claimed` o `attachment_verify_claimed`: la retención reclamó ese archivo (`EXPIRING`). No se copia, y la
  corrida no está completa aunque `missing=0 mismatched=0`, porque un reclamo devuelto deja una fila sin su contenido en el
  vigente. Repetir cuando termine la purga: el archivo habrá expirado o será copiable.
- `article_image_copy_missing tenant=… image=…` o `article_image_verify_missing`: el vigente no tiene completa la imagen
  de un artículo; al copiar, tampoco la tiene el anterior. El comando termina con 1.
- `erasure_register_missing tenant=… erasures=…`: al vigente le falta parte del registro de las personas eliminadas
  ([Datos personales](11-datos-personales.md)), que viaja con los adjuntos. El comando termina con 1; copiar otra vez. Sin ese
  registro, un respaldo restaurado las traería de vuelta.
- Sin `ATTACHMENT_STORE_PREVIOUS`, el comando termina con 1 y lo explica.

## Reanudar después de un corte

Volver a ejecutar el mismo comando. Cada organización guarda su avance en la colección `attachment_store_copies` de su
base, un documento por par de almacenes (`<organización> <anterior> -> <vigente>`, por ejemplo
`… gridfs -> s3:aws/<bucket>/attachments`), y la copia retoma después del último adjunto procesado. Una copia que ya mide
el SHA-256 de su fila no se escribe otra vez; una que no lo mide se escribe de nuevo desde el anterior. Un archivo
reclamado detiene el avance: la siguiente corrida vuelve a recorrer desde él, y leer cada copia presente cuesta lo mismo que
un `--verify`.

El avance también pasa por los adjuntos que faltaron o no coincidieron. Para volver a recorrer todo (por ejemplo,
después de corregir un permiso), borrar los documentos de ese par en cada base de organización, por ejemplo
`db.attachment_store_copies.deleteMany({ previous: "gridfs" })` en `mongosh`, y copiar de nuevo.

## Volver atrás antes del cierre

Mientras las variables del anterior siguen puestas, el cambio se deshace **intercambiando** vigente y anterior: el
almacén original vuelve a ser el vigente y el nuevo pasa a ser el anterior. Así nada se pierde:

1. Configurar el original como vigente y el nuevo como anterior (en el ejemplo, `ATTACHMENT_STORE=gridfs` y
   `ATTACHMENT_STORE_PREVIOUS=s3` con `ATTACHMENT_PREVIOUS_S3_*` iguales a las `ATTACHMENT_S3_*` de antes; en el chart,
   `store: gridfs` y `previous.store: s3`) y aplicar.
2. Correr la copia: trae al original los adjuntos subidos durante la transición (es otro par, empieza desde el principio;
   lo que el original ya tiene con el mismo contenido cuenta como `alreadyPresent`).
3. Verificar y cerrar como en los pasos 3 y 4.

Después del cierre ya no hay vuelta atrás automática: las subidas nuevas solo están en el vigente.

## Borrar el almacén anterior

El almacén anterior se borra **a mano, después del siguiente respaldo del vigente**, y nunca lo borra la aplicación.

- **De GridFS** (después de pasar a S3, con el versionado del bucket activo): en cada base de organización (`tasuke` por
  defecto, o el `TASUKE_DATABASE` de la instalación), borrar los buckets `attachment_contents` y `article_images`:

  ```javascript
  // docker compose exec mongo mongosh -u root -p --authenticationDatabase admin tasuke
  db.attachment_contents.files.drop();
  db.attachment_contents.chunks.drop();
  db.article_images.files.drop();
  db.article_images.chunks.drop();
  ```

  La colección `article_images`, sin sufijo, tiene las filas de las imágenes y **no se borra**.

  En Atlas, con `mongosh` y un usuario con permiso de escritura en esa base. El espacio se recupera en el disco cuando
  MongoDB lo reutiliza o compacta; los respaldos anteriores siguen conteniendo los adjuntos hasta que rotan.
- **De S3** (después de pasar a otro bucket, otro prefijo o GridFS, con el respaldo del vigente hecho): vaciar el
  prefijo anterior, por ejemplo `aws s3 rm s3://<bucket anterior>/<prefijo>/ --recursive`, o el bucket entero si era
  solo de Tasuke Desk. **Con versionado, S3 conserva lo borrado como versión anterior hasta 35 días más**
  (`noncurrent_version_expiration_days` del módulo de Terraform) y después lo elimina solo; para eliminarlo antes,
  borrar también las versiones.
- Con el almacén ya vacío, quitar los permisos de la identidad de la API sobre él.

## Siguiente paso

Revisar que el respaldo cubra el almacén nuevo: con S3, `mongodump` ya no respalda el contenido
([Respaldo y restauración](02-respaldo-y-restauracion.md#adjuntos-en-s3)).
