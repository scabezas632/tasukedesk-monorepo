---
# Published on the documentation site by apps/site (Starlight).
title: "Tutorial: pasar los adjuntos de GridFS a S3"
description: "Paso a paso para mover los adjuntos de una instalación 0.4.0 en marcha desde GridFS (MongoDB) a un bucket de Amazon S3, sin detener la API ni perder archivos."
slug: guias/operacion/tutorial-migrar-adjuntos-a-s3
sidebar:
  order: 2.07
---

# Tutorial: pasar los adjuntos de GridFS a S3

Este tutorial lleva una instalación de Tasuke Desk **0.4.0 o posterior** que guarda los adjuntos en MongoDB (GridFS, el
valor por defecto) a un bucket privado de Amazon S3, de principio a fin y con la instalación en marcha. Recorre un solo
camino concreto; las reglas completas, los otros cambios posibles (S3 → GridFS, un bucket a otro) y los detalles de cada
variable están en la guía de referencia [Cambiar el almacén de adjuntos](06-cambiar-el-almacen-de-adjuntos.md)
([ADR-0072](../adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §4).

Cada paso trae las dos variantes: **Kubernetes** (EKS con el chart, release `tasuke-desk` en el espacio de nombres
`tasuke`) y **Compose** (el kit en `/opt/tasuke`). Los valores entre `<…>` son de cada instalación.

## Qué se obtiene y qué cuesta

| | |
|---|---|
| Interrupción | **Ninguna.** La API sigue atendiendo; no hay ventana de mantenimiento |
| Pérdida de datos | **Ninguna.** Cada archivo se copia y se compara su SHA-256; lo que no está en S3 se sigue leyendo de GridFS |
| Duración | Depende del volumen: la copia recorre cada adjunto una vez. Se puede cortar y retomar |
| Datos viejos | El contenido en GridFS **se conserva** hasta el último paso, que se hace a mano y después de un respaldo |
| Después | `mongodump` ya no respalda el contenido de los adjuntos: lo cubre el versionado del bucket ([Adjuntos en S3](02-respaldo-y-restauracion.md#adjuntos-en-s3)) |

## El recorrido

| Paso | Qué se hace | Cómo se sabe que salió bien |
|---|---|---|
| [1. Bucket y permisos](#paso-1-crear-el-bucket-y-los-permisos) | Crear el bucket y darle a la API permiso sobre él | El bucket existe, privado y cifrado |
| [2. Transición](#paso-2-pasar-a-s3-declarando-gridfs-como-anterior) | S3 pasa a ser el almacén vigente y GridFS el **anterior** | `doctor` pasa con los dos almacenes |
| [3. Copia](#paso-3-copiar-y-verificar) | `attachments copy-store` y luego `--verify` | `missing=0 mismatched=0`, código de salida 0 |
| [4. Cierre](#paso-4-cerrar-la-transición) | Quitar el almacén anterior | `doctor` pasa con S3 solo; un adjunto antiguo se descarga |
| [5. Limpieza](#paso-5-borrar-los-adjuntos-de-gridfs) | Borrar el contenido de GridFS, a mano | Después del siguiente respaldo |

## Antes de empezar

- [ ] **Versión 0.4.0 o posterior** en la API ([Notas de versión](../17-notas-de-version.md)).
- [ ] **Un respaldo reciente** de la base ([Respaldo y restauración](02-respaldo-y-restauracion.md)). Con GridFS, ese
  respaldo también contiene los adjuntos: es la red de seguridad de todo el tutorial.
- [ ] **El diagnóstico pasa hoy**: `helm test tasuke-desk -n tasuke --logs` o `docker compose run --rm api doctor`
  ([Diagnóstico](05-diagnostico-y-limites.md#diagnóstico)). Así, un error que aparezca después es del cambio.
- [ ] **Acceso a AWS** con permiso para crear el bucket y la política de IAM, en la **misma región** que la instalación.
- [ ] **Una idea del volumen**, para estimar la duración y el costo del bucket. En cada base de organización (`tasuke`
  por defecto), con `mongosh`:

  ```javascript
  db.attachment_contents.files.aggregate([{ $group: { _id: null, archivos: { $sum: 1 }, bytes: { $sum: "$length" } } }])
  ```

### Qué tiene que tener el bucket

| Requisito | Por qué |
|---|---|
| **Block Public Access** completo y ACL desactivadas | Los adjuntos se descargan siempre a través de la API, nunca con URLs públicas ni firmadas |
| **Cifrado** SSE-S3 (por defecto) o SSE-KMS con una clave propia | La API pide uno u otro en cada escritura (`ATTACHMENT_S3_KMS_KEY_ID` vacío: SSE-S3) |
| **Versionado** activo, con vencimiento de versiones anteriores (35 días por defecto) | Es el respaldo del contenido una vez en S3; conviene alinearlo con la retención de los respaldos de MongoDB |
| Región de la instalación | Menos latencia y sin transferencia entre regiones |

### Qué permisos necesita la API

Exactamente estos, sobre `arn:aws:s3:::<bucket>/attachments/*` (`attachments` es el prefijo por defecto):

| Acción | Para qué la usa la API |
|---|---|
| `s3:PutObject` | Guardar un adjunto |
| `s3:GetObject` | Descargarlo y comparar su SHA-256 |
| `s3:DeleteObject` | Borrarlo (descarte, retención) y limpiar la prueba de preparación |
| `kms:GenerateDataKey`, `kms:Decrypt` (y `kms:Encrypt`, que concede el módulo de Terraform) | **Solo con SSE-KMS**, sobre esa clave |

No necesita `s3:ListBucket` ni ningún permiso sobre el bucket en sí: un objeto que falta responde 403 y la API lo trata
como ausente.

## Paso 1: crear el bucket y los permisos

### Kubernetes (EKS): con el módulo de Terraform

El módulo `attachments-bucket` crea el bucket con todos los requisitos de arriba y el rol de IAM que solo puede asumir
la ServiceAccount de la API (IRSA) ([Terraform: bucket de adjuntos](../15-despliegue-en-kubernetes/03-terraform.md#bucket-de-adjuntos)):

```hcl
module "attachments_bucket" {
  source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/attachments-bucket?ref=v<versión>"

  bucket_name          = "<bucket>"
  prefix               = "attachments"
  kms_key_arn          = null # o el ARN de la clave, para SSE-KMS
  versioning           = "Enabled"
  oidc_provider_arn    = "<ARN del proveedor OIDC del cluster>"
  oidc_provider_url    = "<URL del emisor OIDC del cluster>"
  namespace            = "tasuke"
  service_account_name = "tasuke-desk-api" # el serviceAccount.name del chart; sin él, <fullname>-api
}
```

Después de `terraform apply`, la salida `role_arn` es el valor de `serviceAccount.irsaRoleArn` del paso 2. Sin Terraform,
la política y la relación de confianza equivalentes están en
[Requisitos sin los módulos](../15-despliegue-en-kubernetes/03-terraform.md#requisitos-sin-los-módulos).

### Compose: con la CLI de AWS

1. **El bucket**, privado, cifrado y versionado:

   ```bash
   aws s3api create-bucket --bucket <bucket> --region <región> \
     --create-bucket-configuration LocationConstraint=<región>   # omitir esta línea en us-east-1
   aws s3api put-public-access-block --bucket <bucket> --public-access-block-configuration \
     BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-ownership-controls --bucket <bucket> \
     --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
   aws s3api put-bucket-encryption --bucket <bucket> --server-side-encryption-configuration \
     '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
   aws s3api put-bucket-versioning --bucket <bucket> --versioning-configuration Status=Enabled
   aws s3api put-bucket-lifecycle-configuration --bucket <bucket> --lifecycle-configuration '{"Rules":[{
     "ID":"tasuke","Status":"Enabled","Filter":{},
     "NoncurrentVersionExpiration":{"NoncurrentDays":35},
     "AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
   ```

2. **La política de la API**, en `tasuke-attachments.json`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Sid": "Objects", "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::<bucket>/attachments/*" }
     ]
   }
   ```

   Con SSE-KMS, agregar la sentencia `Kms` de
   [Requisitos sin los módulos](../15-despliegue-en-kubernetes/03-terraform.md#requisitos-sin-los-módulos).

3. **Las credenciales.** La API nunca lee claves de su propia configuración de adjuntos: usa la cadena de credenciales
   por defecto del SDK de AWS ([Configuración: Adjuntos](../13-instalacion/03-configuracion.md#adjuntos)).

   - **Servidor en EC2 (recomendado):** la política va en el rol del perfil de instancia, y los metadatos de la instancia
     deben alcanzar al contenedor (IMDSv2 con un límite de saltos de 2):

     ```bash
     aws iam put-role-policy --role-name <rol de la instancia> --policy-name tasuke-attachments \
       --policy-document file://tasuke-attachments.json
     aws ec2 modify-instance-metadata-options --instance-id <instancia> \
       --http-tokens required --http-put-response-hop-limit 2
     ```

   - **Servidor fuera de AWS:** un usuario de IAM sin acceso a la consola, con solo esa política, y sus claves en
     `api.env` como `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` (el instalador las escribe con `--s3-access-key-id` y
     la variable `TASUKE_S3_SECRET_ACCESS_KEY`). Nunca en un repositorio ni en un ticket.

## Paso 2: pasar a S3 declarando GridFS como anterior

Desde este paso, **las subidas nuevas van a S3** y una descarga busca primero en S3 y, si el archivo no está, en GridFS.
Borrar un adjunto lo borra en los dos. La preparación de la API (`GET /v1/health/ready`) y `doctor` prueban los dos
almacenes. Nada se copia todavía.

### Kubernetes

En el archivo de valores del release:

```yaml
api:
  attachments:
    store: s3
    s3:
      bucket: <bucket>
      region: <región>
      prefix: attachments
      kmsKeyId: ""        # el ARN o alias de la clave, solo con SSE-KMS
    previous:
      store: gridfs
serviceAccount:
  irsaRoleArn: arn:aws:iam::<cuenta>:role/<rol>   # la salida role_arn del paso 1
```

Aplicar con la **misma versión** que ya corre y comprobar:

```bash
helm upgrade tasuke-desk oci://ghcr.io/scabezas632/charts/tasuke-desk --version <versión actual> \
  -n tasuke -f valores.yaml --timeout 20m --wait
helm test tasuke-desk -n tasuke --logs
```

El diagnóstico debe decir que el almacén de adjuntos (s3) y el anterior (gridfs) permiten escribir, leer y borrar.

### Compose

En la carpeta del kit, agregar a `api.env`:

```bash
ATTACHMENT_STORE=s3
ATTACHMENT_S3_BUCKET=<bucket>
ATTACHMENT_S3_REGION=<región>
ATTACHMENT_STORE_PREVIOUS=gridfs
# ATTACHMENT_S3_KMS_KEY_ID=<clave>   solo con SSE-KMS
```

Si `api.env` ya tenía `ATTACHMENT_STORE=gridfs`, cambiar esa línea en lugar de repetirla. Aplicar y comprobar:

```bash
docker compose up -d --wait
docker compose run --rm api doctor
```

Quien prefiera el instalador puede agregar a mano solo la línea `ATTACHMENT_STORE_PREVIOUS=gridfs` y volver a correr
`./scripts/install.sh --force --attachments s3 --s3-bucket <bucket> --s3-region <región>` (con las demás respuestas de
la instalación): `--force` conserva las líneas `ATTACHMENT_STORE_PREVIOUS` y `ATTACHMENT_PREVIOUS_S3_*`.

### Si algo sale mal en este paso

Volver a `store: gridfs` con `previous.store: ""` (o, en Compose, `ATTACHMENT_STORE=gridfs` sin
`ATTACHMENT_STORE_PREVIOUS`) y aplicar. **Solo si nadie subió adjuntos desde el cambio**: lo subido en S3 quedaría sin
contenido para la API. Si ya hubo subidas, usar [Volver atrás antes del cierre](#volver-atrás).

## Paso 3: copiar y verificar

La copia recorre cada organización y sus adjuntos en orden, lee cada uno de GridFS, lo escribe en S3 y compara el
SHA-256 con el de su fila. Se puede repetir: copiar dos veces un archivo solo lo reemplaza.

### Kubernetes

La copia corre como un Job con la misma especificación del pod de la API (imagen, entorno, ServiceAccount con IRSA),
con el rol `attachments` de la imagen. Requiere `jq`:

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
kubectl logs -n tasuke -f job/tasuke-desk-attachments-copy
```

Para verificar, el mismo comando con `--arg name tasuke-desk-attachments-verify` y
`.args = ["attachments", "copy-store", "--verify"]`. `kubectl get job <nombre> -n tasuke` dice `Complete` solo si el
código de salida fue 0. Un Job no se modifica: para repetirlo, `kubectl delete job <nombre> -n tasuke` y aplicar de
nuevo ([detalle](06-cambiar-el-almacen-de-adjuntos.md#pasos-en-kubernetes)).

### Compose

```bash
docker compose run --rm api attachments copy-store
docker compose run --rm api attachments copy-store --verify
```

### Cómo leer la salida

Las líneas llevan ids, conteos y bytes; nunca nombres de archivo. Una corrida sana se ve así:

```text
attachments_copy_started previous=gridfs current=s3:aws/<bucket>/attachments
attachments_copy_organization tenant=… copied=1532 alreadyPresent=18 missing=0 mismatched=0 bytes=…
attachments_copy_finished organizations=1 copied=1532 alreadyPresent=18 missing=0 mismatched=0 bytes=…
attachments_verify_finished organizations=1 present=1550 missing=0 mismatched=0 bytes=…
```

| Conteo | Qué significa | Qué hacer |
|---|---|---|
| `copied` | Copiado de GridFS a S3 y con el SHA-256 correcto | Nada |
| `alreadyPresent` | No estaba en GridFS pero sí en S3: se subió después del paso 2 | Nada |
| `missing` | La fila existe, pero el contenido **no está en ninguno de los dos** almacenes | Ver abajo |
| `mismatched` | Lo escrito en S3 no coincide con el SHA-256 de la fila; no cuenta como copiado | Volver a copiar; si persiste, revisar ese id |

Repetir copia y verificación hasta que la verificación termine con `missing=0 mismatched=0` y código de salida 0.

**Si se corta** (un nodo que se reinicia, una red que falla): volver a correr el mismo comando. Cada organización
guarda su avance y la copia retoma después del último adjunto procesado (`attachments_copy_resumed`). Para recorrer
todo de nuevo, por ejemplo después de corregir un permiso, ver
[Reanudar después de un corte](06-cambiar-el-almacen-de-adjuntos.md#reanudar-después-de-un-corte).

**Si hay faltantes** (`attachment_copy_missing tenant=… attachment=<id>`): buscar ese id en GridFS, en la base de esa
organización. El nombre del archivo en GridFS es el id del adjunto:

```javascript
db.attachment_contents.files.findOne({ filename: "<id del adjunto>" })
```

Si no está, el contenido ya faltaba antes de la migración (por ejemplo, una restauración parcial); el único lugar donde
puede seguir es un respaldo anterior. **No pasar al paso 4 con faltantes sin haberlos revisado**: después del cierre la
API ya no buscará en GridFS.

## Paso 4: cerrar la transición

Con la verificación en `missing=0 mismatched=0`:

- **Kubernetes:** volver `api.attachments.previous.store` a `""`, aplicar con el mismo `helm upgrade` del paso 2 y
  borrar los dos Jobs (`kubectl delete job tasuke-desk-attachments-copy tasuke-desk-attachments-verify -n tasuke`).
- **Compose:** quitar `ATTACHMENT_STORE_PREVIOUS` de `api.env` y aplicar con `docker compose up -d --wait`.

Comprobar:

1. `helm test tasuke-desk -n tasuke --logs` o `docker compose run --rm api doctor`: el almacén de adjuntos (s3) pasa,
   ya sin anterior.
2. En el panel, abrir un ticket antiguo y **descargar un adjunto subido antes del paso 2**, y otro reciente.
3. Opcional, con las credenciales del operador: `aws s3 ls s3://<bucket>/attachments/ --recursive --summarize` cuenta
   los objetos (uno por adjunto, bajo `attachments/<organización>/<id>`).

Desde aquí la API solo usa S3. El contenido sigue en GridFS, pero ya nada lo lee.

## Paso 5: borrar los adjuntos de GridFS

Hacerlo **solo después del siguiente respaldo completo** y con el versionado del bucket activo. Nunca lo hace la
aplicación. En cada base de organización:

```javascript
// Compose: docker compose exec mongo mongosh -u root -p --authenticationDatabase admin tasuke
// Atlas: mongosh con un usuario con permiso de escritura en esa base
db.attachment_contents.files.drop();
db.attachment_contents.chunks.drop();
```

El disco se recupera cuando MongoDB reutiliza o compacta ese espacio. Los respaldos anteriores siguen conteniendo los
adjuntos hasta que rotan ([detalle](06-cambiar-el-almacen-de-adjuntos.md#borrar-el-almacén-anterior)).

## Volver atrás

| Dónde está | Cómo se vuelve |
|---|---|
| Paso 1 | Borrar el bucket y la política (o `terraform destroy` del módulo). Nada cambió en la instalación |
| Paso 2, sin subidas nuevas | Quitar la transición, como en [Si algo sale mal en este paso](#si-algo-sale-mal-en-este-paso) |
| Pasos 2 y 3, con subidas nuevas | **Intercambiar** los almacenes: GridFS vigente y S3 anterior (`store: gridfs`, `previous.store: s3` con `previous.s3` igual al `s3` de antes; en Compose, `ATTACHMENT_STORE=gridfs`, `ATTACHMENT_STORE_PREVIOUS=s3` y las `ATTACHMENT_PREVIOUS_S3_*`). Aplicar, copiar y verificar: trae a GridFS lo subido a S3 ([detalle](06-cambiar-el-almacen-de-adjuntos.md#volver-atrás-antes-del-cierre)) |
| Después del paso 4 | No hay vuelta automática: es un cambio nuevo, de S3 a GridFS, con la guía de referencia |
| Después del paso 5 | Igual que después del paso 4; el contenido de GridFS solo está en los respaldos anteriores |

## Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| La API no queda lista; el log o `doctor` dicen `S3_PUT_OBJECT_DENIED`, `S3_GET_OBJECT_DENIED` o `S3_DELETE_OBJECT_DENIED` con `permission=s3:…` | Falta ese permiso sobre `<bucket>/<prefijo>/*`, o el prefijo de la política no es el de `ATTACHMENT_S3_PREFIX` | Agregar el permiso nombrado; revisar que el `Resource` termine en `/attachments/*` |
| Lo mismo en EKS, con la política correcta | El pod no asume el rol: `serviceAccount.irsaRoleArn` falta o está mal, o la relación de confianza nombra otra ServiceAccount u otro namespace | Comparar el `service_account_name` del módulo con la ServiceAccount real (`kubectl get sa -n tasuke`) |
| Lo mismo en Compose sobre EC2 | El contenedor no alcanza los metadatos de la instancia | IMDSv2 con `--http-put-response-hop-limit 2` (paso 1) |
| `S3_UNAVAILABLE`: «is unreachable or misconfigured» | Región equivocada, bucket inexistente o sin salida de red hacia S3 | `aws s3api get-bucket-location --bucket <bucket>` y comparar con `ATTACHMENT_S3_REGION` / `api.attachments.s3.region` |
| Denegado solo con SSE-KMS (el mensaje menciona `kms:GenerateDataKey` o `kms:Decrypt`) | La política o la política de la clave no dejan a la API usar la clave, o la condición `kms:ViaService` nombra otra región | Agregar la sentencia `Kms` sobre esa clave y revisar la política de la clave KMS |
| La API no arranca: `Invalid environment configuration: ATTACHMENT_STORE_PREVIOUS` | El anterior es el mismo almacén que el vigente (por ejemplo, `gridfs` dos veces porque `ATTACHMENT_STORE` quedó en `gridfs`) | Revisar que `ATTACHMENT_STORE=s3`; al cerrar, quitar `ATTACHMENT_STORE_PREVIOUS` |
| La API no arranca: `Invalid environment configuration: ATTACHMENT_S3_BUCKET` o `ATTACHMENT_S3_REGION` | Falta el valor o no tiene el formato de un bucket o una región (`sa-east-1`) | Corregir el valor nombrado |
| `helm upgrade` falla: `api.attachments.previous.store cannot be the current store (gridfs)` | `store` quedó en `gridfs` | Poner `api.attachments.store: s3` |
| `install.sh --force` se niega: «the previous attachment store kept from api.env … is the new store itself» | `api.env` todavía declara un anterior igual al vigente | Si el cambio terminó, quitar `ATTACHMENT_STORE_PREVIOUS` y las `ATTACHMENT_PREVIOUS_S3_*` de `api.env`; si no, elegir el almacén nuevo correcto. No cambió nada |
| `attachments copy-store` termina con 1: `attachments_copy_failed error=…` | Configuración, base o almacén con problemas | Correr `doctor`; la clase del error está en la línea |
| `attachments copy-store` termina con 1 y explica que no hay almacén anterior | Falta `ATTACHMENT_STORE_PREVIOUS` (o `previous.store`) | Hacer el paso 2 antes de copiar |

## Siguiente paso

Revisar que el plan de respaldos cubra el bucket: versionado, su vencimiento y, si hace falta más tiempo, AWS Backup
para S3 ([Adjuntos en S3](02-respaldo-y-restauracion.md#adjuntos-en-s3)).
