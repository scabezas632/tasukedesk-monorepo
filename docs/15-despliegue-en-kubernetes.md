---
# Published on the documentation site by apps/site (Starlight).
title: "Despliegue en Kubernetes (EKS, MongoDB Atlas y ALB)"
description: "Instalar Tasuke Desk en Amazon EKS con MongoDB Atlas, ALB y ACM usando el chart de Helm publicado y los secretos en AWS Secrets Manager."
slug: guias/despliegue-en-kubernetes
sidebar:
  order: 3
  label: Kubernetes (EKS)
---

# 15 — Despliegue en Kubernetes (EKS, MongoDB Atlas y ALB)

Guía para instalar Tasuke Desk en Amazon EKS con MongoDB Atlas, un Application Load Balancer (ALB) con certificado de
ACM y los secretos en AWS Secrets Manager. Usa el chart de Helm publicado (`oci://ghcr.io/scabezas632/charts/tasuke-desk`,
el mismo que `deploy/helm/tasuke-desk`), las imágenes publicadas ([16](16-versiones-y-publicacion.md)) y los ejemplos de
Terraform de `deploy/terraform`. Es la alternativa al kit de Docker Compose de [13](13-instalacion.md) para una organización que
ya opera su propia infraestructura en AWS: mismas imágenes, mismo perfil liviano
([ADR-0031](adr/0031-perfiles-de-instalacion.md)) y una sola organización (modo `single`,
[ADR-0030](adr/0030-workspace-multi-tenant.md)). Lo que no cambia respecto de [13](13-instalacion.md) y
[14](14-operacion.md) (cliente OAuth de Google, primer administrador, migraciones de datos) se enlaza en lugar de
repetirse.

## La ruta corta

Desde [ADR-0052](adr/0052-instalacion-sin-friccion.md) la instalación vive en **un solo nombre** (`publicUrl`, por
ejemplo `https://desk.tuempresa.com`): `/v1` va a la API y el resto al panel, con un solo certificado. El chart genera
y guarda las claves de la instalación; el operador solo aporta el nombre, la cadena de conexión de MongoDB y los datos de
Google.

**Recomendado: delegar un subdominio a Route 53 una vez, y todo lo demás es automático.**

1. Con los módulos de Terraform (paso 4): `dns-zone` crea la zona del subdominio (por ejemplo `desk.tuempresa.com`) y
   da el registro NS que hay que crear **una sola vez** en el proveedor de DNS actual de `tuempresa.com`;
   `acm-certificate` emite el certificado validado por DNS en esa zona; `external-dns` crea y mantiene el registro que
   apunta al ALB.
2. Un Secret con `MONGODB_URI` y `GOOGLE_CLIENT_SECRET` (paso 3). Opcional: el módulo `atlas` crea el cluster de
   Atlas, su usuario y el acceso privado desde la VPC, y da la `MONGODB_URI` ([Atlas con Terraform](#atlas-con-terraform-opcional)).
3. `helm upgrade --install` con `publicUrl`, el `clientId` y el dominio de Google, el ARN del certificado e
   `ingress.externalDns.enabled: true` (pasos 5 y 6).
4. Abrir `https://desk.tuempresa.com/setup` y escribir el código de configuración del log de la API
   (`kubectl logs deploy/tasuke-desk-api -n tasuke | grep installation_setup_code`): esa persona queda como
   administradora ([13 §6](13-instalacion.md#6-primer-administrador)).

**Sin Route 53: dos registros a mano.** El CNAME de validación que muestra ACM para el certificado y el registro del
nombre (CNAME, o alias si el DNS es Route 53) hacia el ALB. Nada más cambia.

**Plan B, sin dominio:** `publicUrl: http://localhost:3001`, `ingress.enabled: false` y `kubectl port-forward` (ver
[Sin dominio: port-forward](#sin-dominio-port-forward)).

## Qué se despliega

Nombres para una release llamada `tasuke-desk`, la que usa esta guía (con otro nombre `<release>`, los recursos se
llaman `<release>-tasuke-desk-…`):

| Recurso | Para qué |
|---|---|
| Deployment `tasuke-desk-api` | La API con el rol `api` (y el despachador del outbox en el mismo proceso). **Una réplica** (ver «Escala y límites») |
| Deployment `tasuke-desk-panel` | El panel (Nuxt y su BFF). Llama a la API por su Service, dentro del cluster |
| Services `…-api` y `…-panel` | `ClusterIP`; cada uno fija el chequeo de salud del ALB de su grupo de destino (`/v1/health/ready` y `/login`) |
| Ingress `tasuke-desk` | Para el AWS Load Balancer Controller: un ALB con un nombre (`/v1` a la API, `/` al panel; o dos nombres con `hosts.*`), TLS con ACM y redirección de HTTP a HTTPS. Opcional: anotaciones de external-dns |
| Secret `tasuke-desk-generated` | Las claves de la instalación, generadas en la primera instalación y conservadas (`generatedSecrets`, ver paso 3) |
| Job `…-migrate` | Hook de Helm `pre-install,pre-upgrade`: aplica las migraciones de datos (rol `migrate`) antes de cambiar los Deployments |
| ServiceAccount `…-api` | La identidad de la API; con la anotación del rol de IAM (IRSA) para el bucket de adjuntos |
| PodDisruptionBudget | Opcional, apagado por defecto (con una réplica no aporta) |
| NetworkPolicy `…-api` | Opcional, apagada por defecto: a la API solo llegan el panel y el ALB (ver «Proxies de confianza») |

El chart **genera las claves de la instalación** (la de firma de los tokens, el secreto de las sesiones, el llavero que
sella secretos y la contraseña de la cookie del panel) y las guarda en su propio Secret. Lo que solo conoce el operador
(`MONGODB_URI`, el secreto del cliente de Google) viene de un Secret que ya existe (`api.existingSecret`), idealmente
sincronizado desde AWS Secrets Manager por el External Secrets Operator. MongoDB (Atlas), el certificado, el DNS y el
bucket quedan fuera del chart (los módulos de Terraform del paso 4 los crean).

**Un nombre público** (`publicUrl`), como en el kit de Compose ([13](13-instalacion.md#qué-se-instala)): el panel y, en
`/v1`, la API (el widget de los productos y sus backends la llaman en `<publicUrl>/v1`). Los dos nombres de antes
(`hosts.panel` y `hosts.api`) siguen disponibles como alternativa; no se combinan con `publicUrl`.

Contenedores endurecidos: usuario sin privilegios (uid 1000), sistema de archivos raíz de solo lectura con un `emptyDir`
en `/tmp`, sin capacidades (`drop: ALL`), sin escalada de privilegios y perfil seccomp `RuntimeDefault`. Ningún pod monta
el token de la API de Kubernetes.

## Requisitos

- **EKS** 1.30 o posterior, con nodos (o Fargate) en subredes privadas con salida a internet por un NAT Gateway: la
  API lee el documento de descubrimiento y las claves de Google, y los nodos descargan las imágenes.
- **AWS Load Balancer Controller** (v2.7 o posterior) instalado, con su IngressClass `alb`. Las subredes llevan las
  etiquetas que usa para ubicar el ALB: `kubernetes.io/role/elb=1` en las públicas (ALB `internet-facing`) o
  `kubernetes.io/role/internal-elb=1` en las privadas (ALB `internal`).
- **Certificado de ACM** en la región del cluster que cubra el nombre (por ejemplo `desk.tuempresa.com`). El módulo
  `acm-certificate` lo crea y valida en Route 53; si el DNS está en otro proveedor, crear allí el CNAME de validación que
  muestra ACM y esperar el estado `Issued`.
- **MongoDB Atlas**: un cluster dedicado (M10 o superior) de la serie 8.x, en la misma región que EKS. Los dedicados
  admiten VPC peering y PrivateLink, y tienen respaldos continuos con restauración a un punto en el tiempo; los
  compartidos no sirven para producción.
- **AWS Secrets Manager** y el **External Secrets Operator** (o, si no se usa, crear el Secret a mano: ver paso 3).
- **Acceso a las imágenes y al chart publicados** en GHCR, por ahora privados: una cuenta de servicio de GitHub y su
  token con `read:packages` ([16](16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)). Recomendado en EKS:
  una caché de extracción de ECR para GHCR (paso 1).
- **DNS**: un subdominio delegado a Route 53 una vez (recomendado), o dos registros a mano (la validación del
  certificado y el nombre hacia el ALB).
- Herramientas: `kubectl`, Helm 3.14 o posterior (o Helm 4), AWS CLI y, para los ejemplos, Terraform 1.6 o posterior.
- Una cuenta de administración de Google Workspace para el cliente OAuth
  ([13 §3](13-instalacion.md#3-cliente-oauth-de-google-workspace)), con `<publicUrl>/auth/oidc/callback` como dirección
  de retorno.

## 1. Imágenes

Cada versión publica en GHCR las imágenes `tasuke-api` y `tasuke-panel` para `linux/amd64` y `linux/arm64` (nodos
Graviton incluidos) y el chart `tasuke-desk` con la misma versión: el chart `X.Y.Z` usa por defecto las imágenes
`X.Y.Z` ([16](16-versiones-y-publicacion.md#qué-publica-una-versión)). Hay dos formas de que los nodos las descarguen:

- **Caché de extracción de ECR (recomendada):** una regla de ECR trae las imágenes de GHCR la primera vez y los nodos
  las leen de ECR con su rol de IAM; la credencial de GHCR queda en Secrets Manager y no hay token en el cluster.
  Configuración en [16 §EKS](16-versiones-y-publicacion.md#eks-caché-de-extracción-de-ecr-para-ghcr); en los valores,
  `api.image.repository` y `panel.image.repository` pasan a
  `<cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-api` (y `…/tasuke-panel`).
- **GHCR directo:** un Secret `ghcr-pull` de tipo `kubernetes.io/dockerconfigjson` en el namespace (paso 3) e
  `imagePullSecrets: [{ name: ghcr-pull }]` en los valores.

El chart lo descarga quien instala, con el mismo token:

```bash
printf '%s' "$TOKEN" | helm registry login ghcr.io --username <cuenta de servicio> --password-stdin
helm show values oci://ghcr.io/scabezas632/charts/tasuke-desk --version <versión>   # referencia de valores
```

Opcional: verificar la firma o la atestación de la versión
([16 §Verificar](16-versiones-y-publicacion.md#verificar)).

**Construir las imágenes en lugar de descargarlas** (una versión sin publicar, o sin acceso a GHCR): desde la raíz del
repositorio, en la versión a instalar, con la arquitectura de los nodos, a un ECR propio:

```bash
version="$(git rev-parse --short HEAD)"
registry=<cuenta>.dkr.ecr.<región>.amazonaws.com
aws ecr create-repository --repository-name tasuke-api --image-tag-mutability IMMUTABLE
aws ecr create-repository --repository-name tasuke-panel --image-tag-mutability IMMUTABLE
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
docker buildx build --platform linux/amd64 -f apps/api/Dockerfile --build-arg TASUKE_VERSION="$version" \
  -t "$registry/tasuke-api:$version" --push .
docker buildx build --platform linux/amd64 -f apps/admin/Dockerfile -t "$registry/tasuke-panel:$version" --push .
```

En ese caso se instala el chart de la copia (`deploy/helm/tasuke-desk`), con `image.repository` e `image.tag` de las dos
imágenes en los valores. `TASUKE_VERSION` queda registrada con cada migración de datos aplicada
([14](14-operacion.md#actualizar)). Con ECR en la misma cuenta, los nodos descargan con su propio rol (política
`AmazonEC2ContainerRegistryReadOnly`) y no hace falta `imagePullSecrets`.

## 2. MongoDB Atlas

Con Terraform, el módulo `atlas` crea todo lo de este paso ([Atlas con Terraform](#atlas-con-terraform-opcional)). Para
crearlo a mano o con otras herramientas, los requisitos:

1. **Cluster:** M10 o superior, serie 8.x, en la región de EKS. Atlas solo acepta conexiones TLS y es siempre un replica
   set, así que las transacciones que usa Tasuke funcionan sin configuración extra. Los niveles compartidos (M0, M2, M5,
   Flex) no sirven: no admiten PrivateLink ni VPC peering y no tienen restauración continua.
2. **Acceso de red** (Network Access), una de estas opciones, de la más a la menos aislada:
   - **PrivateLink** (private endpoint) hacia la VPC de EKS: el tráfico no sale de AWS. La cadena de conexión es la del
     endpoint privado.
   - **VPC peering** entre el proyecto de Atlas y la VPC de EKS, con la ruta en las tablas de las subredes privadas y el
     CIDR de la VPC en la lista de acceso de Atlas.
   - **Lista de IP**: las IP elásticas de los NAT Gateways de la VPC. Nunca `0.0.0.0/0`.
3. **Usuario de la base** (Database Access): autenticación por contraseña, con privilegios específicos
   `readWrite@tasuke` y `readWrite@tasuke_directory` (la base de la organización y el directorio, ADR-0030 §3; el
   nombre es el de la cadena de conexión y el directorio le agrega `_directory`). Nada de `atlasAdmin`.
4. **Respaldos:** activar Cloud Backup con restauración continua (ver «Respaldo»).
5. **Cadena de conexión** (`MONGODB_URI`), con la contraseña codificada para URL:
   `mongodb+srv://<usuario>:<contraseña>@<cluster>.<id>.mongodb.net/tasuke?retryWrites=true&w=majority&appName=tasuke-desk`.
   `mongodb+srv` activa TLS por defecto; no hace falta `tls=true`.

## 3. Secretos

**Lo que aporta el operador:** un Secret, `tasuke-api` (`api.existingSecret`), con `MONGODB_URI` y el secreto de cada
proveedor de identidad con el nombre que indica su `clientSecretVariable` (por ejemplo `GOOGLE_CLIENT_SECRET`), y
`GMAIL_OAUTH_CLIENT_SECRET` si hay casilla de correo (`api.gmail.clientId`).

**Lo que genera el chart** (`generatedSecrets.enabled`, encendido por defecto): en la primera instalación crea el Secret
`<release>-generated` (con la release `tasuke-desk`, `tasuke-desk-generated`) con `AGENT_TOKEN_SIGNING_KEY` (Ed25519 en
PKCS8, de la función `genPrivateKey` de Helm), `AGENT_TOKEN_KEY_ID`, `AGENT_SESSION_TOKEN_SECRET`,
`SECRET_SEALING_KEYS`, `SECRET_SEALING_ACTIVE_KEY_ID` y `NUXT_SESSION_PASSWORD`.

- Cada actualización lee el Secret que existe (`lookup`) y conserva sus valores; `helm.sh/resource-policy: keep` lo deja
  en su lugar al desinstalar, y una reinstalación con el mismo nombre de release lo vuelve a encontrar.
- Si `api.existingSecret` y `panel.existingSecret` ya tienen todas esas claves (una release instalada antes de
  ADR-0052), el chart no genera ni exige nada: la actualización sigue igual que antes.
- Si falta en una actualización y alguna clave no la tiene nadie, el chart falla nombrando esas claves en lugar de
  generarlas nuevas: un llavero nuevo deja ilegibles los secretos sellados y una clave de firma nueva termina todas las
  sesiones. Restaurarlo del respaldo ([14](14-operacion.md#respaldo)), poner las claves en el Secret del operador o, a
  sabiendas, `generatedSecrets.createOnUpgrade=true`.
- La contraseña de la cookie del panel nunca queda vacía: sale de `panel.existingSecret` o del Secret generado, y el
  chart falla si ninguno puede darla (`generatedSecrets.enabled: false` sin `panel.existingSecret`, o un
  `panel.existingSecret` sin `NUXT_SESSION_PASSWORD`).
- `ci/generated-secrets-matrix.sh` prueba estos casos sin cluster (con `lookupStubs`, solo para pruebas, en lugar de
  `lookup`) y corre en CI.
- `helm template` y `--dry-run=client` no leen el cluster: muestran valores nuevos de prueba. Para revisar una
  actualización, `--dry-run=server`.
- Una clave de `tasuke-api` gana sobre la generada (el Secret del operador va después en `envFrom`); con
  `panel.existingSecret`, el panel usa ese en lugar de la contraseña generada.
- **Respaldarlo** apenas se instala: `kubectl get secret tasuke-desk-generated -n tasuke -o yaml`, cifrado, al gestor de
  secretos ([14](14-operacion.md#respaldo)).

**Sin claves generadas** (`generatedSecrets.enabled: false`, por ejemplo cuando una política exige que todo secreto venga
de Secrets Manager): `tasuke-api` lleva además `AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID`,
`AGENT_SESSION_TOKEN_SECRET`, `SECRET_SEALING_KEYS` y `SECRET_SEALING_ACTIVE_KEY_ID`, y `tasuke-panel`
(`panel.existingSecret`) lleva `NUXT_SESSION_PASSWORD`. Cómo generar cada valor: la tabla de
[13 §5](13-instalacion.md#5-revisar-los-secretos-generados) (los comandos `openssl` de `scripts/init.sh`).

**En AWS Secrets Manager**, un secreto JSON; armarlo con `jq` evita errores de escape:

```bash
jq -n --arg uri "<cadena de conexión de Atlas>" --arg google "<secreto del cliente OAuth>" \
  '{MONGODB_URI: $uri, GOOGLE_CLIENT_SECRET: $google}' > tasuke-api.json
aws secretsmanager create-secret --name tasuke/api --secret-string file://tasuke-api.json
shred -u tasuke-api.json
```

**External Secrets Operator** (su ServiceAccount con un rol de IAM que permita `secretsmanager:GetSecretValue` sobre
`tasuke/*`):

```yaml
apiVersion: external-secrets.io/v1
kind: SecretStore
metadata:
  name: aws-secrets-manager
  namespace: tasuke
spec:
  provider:
    aws:
      service: SecretsManager
      region: <región>
      auth:
        jwt:
          serviceAccountRef:
            name: external-secrets   # ServiceAccount con el rol de IAM (IRSA)
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: tasuke-api
  namespace: tasuke
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: aws-secrets-manager
    kind: SecretStore
  target:
    name: tasuke-api        # api.existingSecret
  dataFrom:
    - extract:
        key: tasuke/api
```

(sin claves generadas, lo mismo para `tasuke-panel` desde `tasuke/panel`). El Secret debe existir **antes** del primer
`helm install`: el Job de migraciones corre primero y necesita `MONGODB_URI` (no lee el Secret generado, que todavía no
existe en ese momento). Un cambio de valor en Secrets Manager llega al Secret con el
`refreshInterval`, pero los pods lo leen solo al arrancar: aplicar con `kubectl rollout restart deployment -n tasuke`.

Sin el operador, el mismo Secret se crea con `kubectl create secret generic tasuke-api -n tasuke
--from-env-file=<archivo>` a partir de un archivo local que nunca se versiona, y el gestor de secretos sigue siendo la
copia de respaldo.

**Solo si los nodos descargan de GHCR directamente** (sin la caché de ECR del paso 1): un tercer Secret, `ghcr-pull`, de
tipo `kubernetes.io/dockerconfigjson` con el token de solo lectura
([16](16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)), referenciado en `imagePullSecrets`.

## 4. Terraform: bucket de adjuntos, DNS y certificado

`deploy/terraform` trae **módulos reutilizables** para el Terraform propio de la empresa (cada uno con sus variables,
salidas y `versions.tf` con las restricciones de proveedores; sin backend ni bloques `provider`: los del llamador
deciden la cuenta y el cluster), fijados por etiqueta de versión:

```hcl
module "dns_zone" {
  source      = "git::https://github.com/<org>/<repo>.git//deploy/terraform/dns-zone?ref=vX.Y.Z"
  domain_name = "desk.tuempresa.com"
}
```

| Módulo | Qué crea | Salidas |
|---|---|---|
| `attachments-bucket` | El bucket S3 de los adjuntos y el rol de IAM (IRSA) de la API | `bucket_name`, `role_arn` |
| `dns-zone` | La zona de Route 53 del subdominio delegado | `zone_id`, `name_servers`, `delegation_records` (el NS a crear una vez en el dominio padre) |
| `acm-certificate` | El certificado del nombre, validado por DNS en esa zona | `certificate_arn` (va en `ingress.certificateArn`) |
| `external-dns` | external-dns por `helm_release`, con un rol de IAM (IRSA) que solo cambia registros de esa zona | `role_arn`, `policy_json` |
| `atlas` (opcional) | El cluster de MongoDB Atlas, el usuario de la API y el acceso de red desde la VPC (PrivateLink por defecto) | `mongodb_uri` (sensible, va en el Secret del paso 3), `database_names` |

`deploy/terraform/example` es la única referencia que los combina: con `dns_zone_name` crea la zona, el certificado y
external-dns, con `atlas_enabled` el cluster de Atlas, y después instala el chart en un solo nombre. Validados con
`terraform fmt` y `terraform validate`.

### Bucket de adjuntos

`attachments-bucket`:

- Bucket privado: Block Public Access completo, ACL desactivadas (`BucketOwnerEnforced`), sin permisos públicos. Los
  adjuntos se descargan siempre a través de la API y del panel, con autorización; nunca con URLs públicas o firmadas
  ([ADR-0049](adr/0049-adjuntos.md)).
- Política que rechaza todo acceso sin TLS (o con TLS anterior a 1.2) y cifrado en reposo SSE-S3 o, con
  `kms_key_arn`, SSE-KMS con bucket key.
- Ciclo de vida: borra las partes de subidas que nunca terminaron (1 día) y, con versionado, las versiones anteriores
  pasado `noncurrent_version_expiration_days`. Los adjuntos sin vincular los borra el propio scheduler de la API
  (ADR-0049 §1); S3 no puede distinguirlos.
- Rol de IAM que solo puede asumir la ServiceAccount de la API en su namespace, con `s3:PutObject`, `s3:GetObject` y
  `s3:DeleteObject` sobre `<bucket>/<prefijo>/*` y, con KMS, `kms:Encrypt`, `kms:Decrypt` y `kms:GenerateDataKey` sobre
  esa clave y solo a través de S3.
- Versionado (`versioning`, por defecto `"Enabled"`): permite volver el bucket al mismo punto que un respaldo de
  Atlas, del que depende la restauración (ver «Respaldo»). La entrada es el estado que recibe S3: `"Suspended"` para
  dejar de versionar un bucket que ya tuvo versionado (S3 no permite volver a `"Disabled"`), y `"Disabled"` solo para un
  bucket nuevo que nunca lo tuvo.

Entradas: nombre del bucket, prefijo, clave KMS opcional, ARN y URL del proveedor OIDC del cluster, namespace y nombre
de la ServiceAccount. Salidas: nombre del bucket y ARN del rol, que va en `serviceAccount.irsaRoleArn`; el bucket, la
región, el prefijo y la clave KMS van en `api.attachments` (paso 5).

### DNS y certificado automáticos (opcional)

1. `dns-zone` con el subdominio que se delega (el nombre de la instalación, o uno que lo contenga como
   `aws.tuempresa.com`). Después del primer `apply`, crear en el proveedor de DNS actual del dominio padre **un**
   registro NS con los cuatro servidores de `name_servers` (la salida `delegation_records` lo da escrito). Es el único
   paso manual, y se hace una vez.
2. `acm-certificate` con el nombre de la instalación y `zone_id`: el certificado queda emitido sin intervención y ACM lo
   renueva mientras los registros de validación sigan en la zona. Crearlo en la región del cluster.
3. `external-dns` con `zone_id`, `domain_name`, el proveedor OIDC del cluster y `txt_owner_id` (por ejemplo el nombre del
   cluster). Por defecto `policy = "upsert-only"`: crea y actualiza registros, nunca los borra.
4. En el chart, `ingress.externalDns.enabled: true`: la Ingress lleva las anotaciones
   `external-dns.alpha.kubernetes.io/hostname` y `…/ttl`, y external-dns crea el registro hacia el ALB apenas existe.

### Atlas con Terraform (opcional)

`atlas` usa el proveedor oficial `mongodb/mongodbatlas` (2.x) y, para la red, el `aws` del llamador. Las credenciales de
Atlas no van en el código: una cuenta de servicio de la organización (`MONGODB_ATLAS_CLIENT_ID` y
`MONGODB_ATLAS_CLIENT_SECRET` en el entorno de quien corre Terraform) con el rol `Organization Project Creator` si el
módulo crea el proyecto, o `Project Owner` sobre un proyecto existente.

```hcl
module "atlas" {
  source = "git::https://github.com/<org>/<repo>.git//deploy/terraform/atlas?ref=vX.Y.Z"

  project_id = "<id del proyecto de Atlas>" # o org_id para crear uno
  aws_region = "sa-east-1"                  # la región de EKS
  vpc_id     = "<VPC de EKS>"

  privatelink_subnet_ids                 = ["<subred privada 1>", "<subred privada 2>"]
  privatelink_allowed_security_group_ids = ["<grupo de seguridad del cluster de EKS>"]
}
```

- `privatelink_subnet_ids`: las subredes **privadas** donde corren los nodos de EKS, una por zona de disponibilidad;
  nunca las públicas. No conviene pasar la lista completa de subredes del cluster, que puede incluir públicas.
- `privatelink_allowed_security_group_ids`: los grupos de seguridad de los nodos. El grupo del endpoint los admite en
  los puertos de PrivateLink de Atlas (TCP 1024–65535). Los grupos de nodos administrados llevan el grupo de seguridad
  del cluster de EKS; los nodos propios, el suyo.

En `deploy/terraform/example` son `atlas_privatelink_subnet_ids` (obligatoria con `atlas_enabled`) y
`atlas_node_security_group_ids` (vacía: el grupo de seguridad del cluster de EKS).

Qué crea:

- **Cluster** dedicado (`instance_size`, por defecto `M10`; los compartidos se rechazan), replica set de tres nodos en
  la región de EKS, serie `8.0`, TLS 1.2 o posterior, escalado automático del disco, Cloud Backup con restauración
  continua y protección contra el borrado (`termination_protection`, encendida por defecto: `terraform destroy` falla
  hasta apagarla). Con el escalado del disco, Atlas administra el tamaño: Terraform ignora la diferencia
  (`disk_size_gb` solo fija el tamaño inicial) en lugar de intentar volver al valor configurado en cada `plan`.
- **Usuario de la base** de la API: `readWrite` sobre `database_name` (por defecto `tasuke`) y `<database_name>_directory`,
  nada más, y válido solo en este cluster. La contraseña es aleatoria (32 letras y dígitos) o la de `database_password`.
- **Acceso de red** (`network_access`), nunca abierto a todo internet:

  | Valor | Qué crea | Entradas |
  |---|---|---|
  | `privatelink` (por defecto, recomendado) | El endpoint de Atlas en la región, un endpoint de interfaz en la VPC con su grupo de seguridad (TCP 1024–65535 solo desde los grupos o CIDR dados) y la conexión entre ambos | `vpc_id`, `privatelink_subnet_ids`, `privatelink_allowed_security_group_ids` o `privatelink_allowed_cidr_blocks` |
  | `vpc_peering` | El contenedor de red de Atlas, el peering aceptado, las rutas al CIDR de Atlas y el CIDR de la VPC en la lista de acceso | `vpc_id`, `vpc_cidr_block`, `route_table_ids`, `atlas_cidr_block` (un /21 que no se superponga con la VPC; no cambia después del primer cluster) |
  | `ip_access_list` | Solo la lista de acceso, con las direcciones dadas (por ejemplo las IP elásticas de los NAT Gateways, en `/32`); `/0` se rechaza | `ip_access_list` |

Salidas: `mongodb_uri` (sensible) es la `MONGODB_URI` completa, `mongodb+srv://<usuario>:<contraseña>@<host>/tasuke?retryWrites=true&w=majority&appName=tasuke-desk`,
con el host privado del endpoint o del peering; `database_names`, `database_username`, `project_id` y `cluster_name`.
Con PrivateLink la cadena solo resuelve dentro de la VPC (los pods la usan; `api doctor` lo comprueba,
[14](14-operacion.md#diagnóstico)). Si Atlas todavía no publicó la cadena privada (el endpoint o el peering siguen
pendientes), el `apply` falla con ese mensaje: repetirlo cuando estén disponibles.

La cadena va al Secret de la API (paso 3). Con el ejemplo y Secrets Manager:

```bash
terraform output -raw atlas_mongodb_uri \
  | jq -R --arg google "<secreto del cliente OAuth>" '{MONGODB_URI: ., GOOGLE_CLIENT_SECRET: $google}' > tasuke-api.json
aws secretsmanager put-secret-value --secret-id tasuke/api --secret-string file://tasuke-api.json
shred -u tasuke-api.json
```

La contraseña queda en el estado de Terraform (como cualquier secreto que Terraform crea): el estado va a un backend
cifrado y con acceso restringido, nunca a git.

### Requisitos sin los módulos

Para un equipo que arma lo mismo con sus propias herramientas:

- **Política de IAM de la API (adjuntos, IRSA):**

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      { "Sid": "Objects", "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], "Resource": "arn:aws:s3:::<bucket>/<prefijo>/*" },
      { "Sid": "Kms", "Effect": "Allow", "Action": ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"], "Resource": "<ARN de la clave KMS>",
        "Condition": { "StringEquals": { "kms:ViaService": "s3.<región>.amazonaws.com" } } }
    ]
  }
  ```

  (la sentencia `Kms` solo con SSE-KMS), con una relación de confianza `sts:AssumeRoleWithWebIdentity` limitada a
  `system:serviceaccount:<namespace>:<ServiceAccount de la API>` y audiencia `sts.amazonaws.com`.
- **Política de IAM de external-dns:**

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      { "Sid": "ChangeRecordsOfTheZone", "Effect": "Allow", "Action": ["route53:ChangeResourceRecordSets", "route53:ListResourceRecordSets"], "Resource": "arn:aws:route53:::hostedzone/<id de la zona>" },
      { "Sid": "FindTheZone", "Effect": "Allow", "Action": ["route53:ListHostedZones"], "Resource": "*" }
    ]
  }
  ```

  con la misma forma de confianza para su ServiceAccount, y external-dns con `--source=ingress`, `--provider=aws`,
  `--domain-filter=<subdominio>` y `--zone-id-filter=<id de la zona>`.
- **Registros DNS:** el registro del nombre (`desk.tuempresa.com`) como alias o CNAME al nombre del ALB, y el CNAME de
  validación de ACM; o, delegando, un registro NS del subdominio en el dominio padre.
- **MongoDB Atlas:** los del [paso 2](#2-mongodb-atlas): un cluster dedicado (M10 o superior, replica set, así que con
  transacciones), acceso por PrivateLink, VPC peering o una lista de IP sin `0.0.0.0/0`, y un usuario con `readWrite`
  sobre `<base>` y `<base>_directory` y nada más.
- **Valores del chart:** `publicUrl`, `api.existingSecret`, `api.trustedProxies`, `api.env.AGENT_IDENTITY_PROVIDERS`,
  `ingress.certificateArn` y, con external-dns, `ingress.externalDns.enabled: true` (paso 5).

## 5. Valores del chart

Un archivo de valores propio (sin secretos: los valores quedan guardados en el registro de la release). Referencia
completa y comentada: `helm show values` del chart (o `deploy/helm/tasuke-desk/values.yaml`); ejemplo mínimo, con
las imágenes por la caché de extracción de ECR (paso 1) y la etiqueta por defecto, la versión del chart:

```yaml
publicUrl: https://desk.tuempresa.com    # un nombre: /v1 a la API, el resto al panel

api:
  image:
    repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-api
  existingSecret: tasuke-api
  # Subredes del ALB y subredes de las que toman dirección los pods del panel; nunca la VPC entera.
  trustedProxies: 10.20.0.0/24,10.20.1.0/24,10.20.16.0/20,10.20.32.0/20
  env:
    # Sin redirectUris: la API usa https://desk.tuempresa.com/auth/oidc/callback.
    AGENT_IDENTITY_PROVIDERS: '[{"kind":"GOOGLE_WORKSPACE","name":"google","displayName":"Google Workspace","clientId":"<client id>.apps.googleusercontent.com","clientSecretVariable":"GOOGLE_CLIENT_SECRET","allowedDomains":["<dominio del Workspace>"]}]'

panel:
  image:
    repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-panel
  env:
    NUXT_AGENT_PROVIDERS: '[{"name":"google","label":"Google Workspace","kind":"GOOGLE_WORKSPACE"}]'

  # Adjuntos en el bucket del paso 4 (ADR-0049). Sin este bloque quedan en MongoDB (GridFS), que en Atlas cuesta más y tiene tope por nivel.
  attachments:
    store: s3
    s3:
      bucket: <bucket del paso 4>
      region: <región>
      prefix: attachments                 # el mismo prefijo que el módulo de Terraform
      kmsKeyId: <ARN de la clave KMS>     # solo si el bucket usa SSE-KMS; si no, SSE-S3

serviceAccount:
  irsaRoleArn: arn:aws:iam::<cuenta>:role/<rol del paso 4>

ingress:
  scheme: internet-facing               # o internal
  certificateArn: arn:aws:acm:<región>:<cuenta>:certificate/<id>   # salida certificate_arn de acm-certificate
  externalDns:
    enabled: true                       # con el módulo external-dns; si no, el registro a mano (paso 6)
```

`deploy/helm/tasuke-desk/ci/single-address-values.yaml` y `ci/port-forward-values.yaml` son ejemplos completos de los
dos modos.

El primer administrador ([13 §6](13-instalacion.md#6-primer-administrador): el código de configuración, o
`BOOTSTRAP_ADMIN_*` en `api.env`) y el cliente de Google ([13 §3](13-instalacion.md#3-cliente-oauth-de-google-workspace))
son iguales que en Compose. El chart arma lo que depende de la topología y se niega a renderizar si `api.env` o
`panel.env` lo repiten: `PORT`, `PUBLIC_URL` (o, con `hosts.*`, `API_PUBLIC_URL` y `PROBLEM_TYPE_BASE_URI`) y
`TRUSTED_PROXIES` de la API; `NUXT_TASUKE_API_URL`, `PUBLIC_URL` (o `NUXT_PANEL_ORIGIN`), `NUXT_SESSION_PASSWORD` y
`NUXT_TRUSTED_PROXY_HOPS` del panel; también falla si se definen `publicUrl` y `hosts.*` a la vez, o ninguno; `MIGRATIONS_AUTO_RUN` (ver «Actualizar»); y `ATTACHMENT_STORE` y
`ATTACHMENT_S3_*`, que salen de `api.attachments`.

**Adjuntos** ([ADR-0049](adr/0049-adjuntos.md)). `api.attachments.store: s3` guarda los archivos en el bucket con el rol
de la ServiceAccount (IRSA): no hay claves de acceso en ningún valor ni Secret. Con `s3`, el chart exige `bucket` y
`region`; `endpoint` solo hace falta para un almacén compatible con S3 que no es AWS. Los límites (`ATTACHMENT_MAX_*`) y
`ATTACHMENT_EXTRA_TYPES` van en `api.env` ([13](13-instalacion.md#adjuntos)). La API prueba el almacén al arrancar y en
cada consulta de preparación (como mucho cada cinco minutos): si al rol le falta `s3:PutObject`, `s3:GetObject` o
`s3:DeleteObject` (o el permiso de la clave KMS), el pod no queda listo y su log dice cuál.

**Proxies de confianza detrás del ALB** ([07](07-requisitos-no-funcionales.md)). A la API llegan dos saltos que
informan la dirección del visitante en `X-Forwarded-For`: el ALB, desde direcciones de las subredes donde vive
(`target-type: ip`), y el servidor del panel, que llama a la API desde la IP de su pod y reenvía a propósito la
dirección del agente para que el freno del ingreso cuente a cada persona ([09](09-autenticacion.md)). Hay que confiar
en esos dos y en nada más: quien esté dentro de un rango de confianza puede declarar cualquier dirección y saltarse el
freno o falsear la dirección que queda en la auditoría.

- `api.trustedProxies` (`TRUSTED_PROXIES`, obligatorio): los CIDR de las subredes del ALB (las públicas para
  `internet-facing`, las privadas para `internal`) y los de las subredes de las que toman dirección los pods del panel
  (las de los nodos o, con redes personalizadas del CNI, las de los pods). **Nunca el CIDR de toda la VPC.** Sin el
  panel en la lista, todos los ingresos del panel comparten un solo freno por dirección.
- `api.networkPolicy` (opcional, recomendado): si las subredes del panel también alojan otros pods, cualquiera de ellos
  podría hacerse pasar por un proxy. Con `api.networkPolicy.enabled: true` y las subredes del ALB en
  `api.networkPolicy.allowedCidrs`, a la API solo llegan el panel y el ALB. Necesita un cluster que aplique
  NetworkPolicy (en EKS, el CNI de la VPC con las políticas de red activadas, o Calico).
- `panel.trustedProxyHops` (`NUXT_TRUSTED_PROXY_HOPS`): `1` con el ALB solo (por defecto); `2` si hay CloudFront
  delante del ALB.

**El ALB.** `ingress.scheme` decide si es público (`internet-facing`) o solo accesible desde la red interna
(`internal`; en ese caso el widget y los productos también deben llegar a la API por esa red). Otras opciones:
`ingress.groupName` para compartir un ALB con otras Ingress, `ingress.inboundCidrs` para limitar quién llega,
`ingress.sslPolicy` (por defecto TLS 1.2 y 1.3) e `ingress.annotations` para lo demás (por ejemplo
`alb.ingress.kubernetes.io/wafv2-acl-arn`).

**Actualizaciones sin 502.** Al reemplazar un pod, el controlador lo saca del grupo de destino recién cuando Kubernetes
empieza a terminarlo, y el ALB tarda unos segundos en dejar de enviarle pedidos; después espera a que terminen los que
están en curso (`ingress.deregistrationDelaySeconds`, 15 s; el valor de AWS por defecto, 300 s, solo hace más lentos
los despliegues). Por eso cada contenedor sigue atendiendo `preStopSleepSeconds` (20 s) antes de recibir la señal de
parada, y `terminationGracePeriodSeconds` deja tiempo además para el cierre ordenado. El chart se niega a renderizar si
la espera es menor que el retraso de desregistro o si el plazo de terminación no la supera. La etiqueta
`elbv2.k8s.aws/pod-readiness-gate-inject=enabled` del namespace (paso 6) completa el otro lado: un pod nuevo no cuenta
como listo hasta que el ALB lo considera sano, así que el despliegue no detiene un pod viejo antes de tiempo.

### Casilla de correo (ADR-0048)

`api.gmail.clientId` activa la conexión de casillas; el resto está en
[Conectar la casilla de soporte (Gmail)](#conectar-la-casilla-de-soporte-gmail).

## 6. Instalar

```bash
kubectl create namespace tasuke
# Recomendado (antes del primer install: solo afecta a los pods nuevos): el controlador agrega una readiness gate y
# el despliegue espera a que el ALB considere sano cada pod nuevo antes de detener uno viejo.
kubectl label namespace tasuke elbv2.k8s.aws/pod-readiness-gate-inject=enabled
# El Secret del paso 3 (ExternalSecret aplicado y sincronizado):
kubectl get secret tasuke-api -n tasuke

helm upgrade --install tasuke-desk oci://ghcr.io/scabezas632/charts/tasuke-desk --version <versión> \
  -n tasuke -f valores.yaml --timeout 20m --wait
```

O con Terraform: `deploy/terraform/example` crea el bucket y su rol, y con `dns_zone_name` la zona, el certificado y
external-dns (paso 4), e instala el chart publicado con `helm_release` (`chart_version`, y el token en
`chart_registry_password`, leído de Secrets Manager) y los mismos valores.

Orden: el Job de migraciones corre primero (en una base vacía aplica las migraciones iniciales), después se crean los
Deployments y el controlador crea el ALB (uno o dos minutos). Al terminar, `helm` imprime las notas del chart: la
dirección, cómo leer el código de configuración, si el DNS y el certificado quedan a cargo de external-dns y ACM, cómo
correr el diagnóstico y qué falta (la dirección de retorno en Google y conectar el buzón en el panel). Luego:

1. **DNS:** con external-dns, nada (el registro aparece solo en uno o dos minutos: `dig +short desk.tuempresa.com`).
   Sin él, leer el nombre del ALB, `kubectl get ingress -n tasuke -o jsonpath='{.items[0].status.loadBalancer.ingress[0].hostname}'`,
   y crear un registro CNAME (o alias en Route 53) del nombre hacia él. Con `hosts.*`, uno por nombre.
2. **Primer administrador:** `kubectl logs deploy/tasuke-desk-api -n tasuke | grep installation_setup_code` y abrir
   `<publicUrl>/setup` ([13 §6](13-instalacion.md#6-primer-administrador)). Con varias réplicas de la API, cada una
   escribe su código y cualquiera sirve.
3. **Verificar** como en [13 §8](13-instalacion.md#8-verificación), cambiando `docker compose ps` por
   `kubectl get pods -n tasuke` (todos `Running` y listos) y los logs por `kubectl logs deploy/tasuke-desk-api -n tasuke`.
4. **Diagnosticar:** `helm test tasuke-desk -n tasuke --logs` corre el rol `doctor` de la imagen en un pod con el entorno,
   los Secrets y la ServiceAccount de la API (su rol de IAM, para probar el bucket) e imprime el informe
   ([14, «Diagnóstico»](14-operacion.md#diagnóstico)). Falla si alguna comprobación falla; los avisos no la hacen fallar
   (`doctor.allowWarnings`). El pod queda hasta el próximo `helm test`: `kubectl logs tasuke-desk-doctor -n tasuke`.
   `doctor.helmTest: false` lo quita.
   Las mismas comprobaciones están en el panel, en **Organización › Instalación**
   ([13, «La página Instalación»](13-instalacion.md#la-página-instalación)).
5. **Respaldar** el Secret `tasuke-desk-generated` (paso 3).

### Sin dominio: port-forward

Para probar sin DNS ni certificado: `publicUrl: http://localhost:3001` e `ingress.enabled: false`
(`deploy/helm/tasuke-desk/ci/port-forward-values.yaml`; `panel.trustedProxyHops: 0` porque no hay proxy delante), en
Google la dirección de retorno `http://localhost:3001/auth/oidc/callback`, y en la máquina propia:

```bash
kubectl port-forward -n tasuke svc/tasuke-desk-panel 3001:80
```

El panel llega a la API dentro del cluster; el widget y los backends de los productos no llegan a la API en este modo.
El chart rechaza `http` fuera de `localhost` o `127.0.0.1`, y una dirección `http` con la Ingress encendida.

## Primer producto y SLA

Igual que en Compose ([13, «Primeros pasos»](13-instalacion.md#primeros-pasos)): el primer producto se crea desde el
panel con su nombre, su prefijo y su zona horaria, y nace con el SLA activado y valores por defecto que su
`PRODUCT_ADMIN` revisa en **Producto › SLA**. No hay valores del chart para esto.

## Conectar la casilla de soporte (Gmail)

Los pasos en Google y en el panel son los de [13](13-instalacion.md#conectar-la-casilla-de-soporte-gmail); en
Kubernetes cambia dónde va la configuración.

1. **Google Cloud (una vez):** en el proyecto del ingreso de agentes, habilitar la **Gmail API**, agregar el alcance
   `https://www.googleapis.com/auth/gmail.modify` a la pantalla de consentimiento (tipo **Interno**) y crear un ID de
   cliente de OAuth (aplicación web) con el URI de redireccionamiento exacto `<publicUrl>/mailboxes/callback` (con dos
   nombres, `https://<hosts.panel>/mailboxes/callback`).
   Tasuke espera un cliente propio para la casilla; se recomienda uno separado del ingreso, aunque también sirve el del
   ingreso si se le agrega ese URI.
2. **Valores y Secret:** `api.gmail.clientId` con el ID del cliente (el chart fija `GMAIL_OAUTH_REDIRECT_URI` en
   `<publicUrl>/mailboxes/callback`, o en el nombre del panel con dos nombres, y `GMAIL_POLL_INTERVAL_SECONDS` con
   `api.gmail.pollIntervalSeconds`, 15); el secreto, en el Secret del operador (`api.existingSecret`) como
   `GMAIL_OAUTH_CLIENT_SECRET` (paso 3): el chart no lo genera. La API sale a
   `gmail.googleapis.com` y `oauth2.googleapis.com` por HTTPS: un filtro de salida debe permitirlos. Con una réplica de
   la API el sondeo corre dentro de ella; con varias, el scheduler reparte cada casilla a una sola.
3. **Consola de administración de Google Workspace:** si la organización restringe las apps de terceros
   (**Seguridad › Acceso y control de datos › Controles de API › Acceso de apps de terceros**), marcar el cliente de
   Tasuke **De confianza** o permitir el alcance de Gmail; si no, el consentimiento queda bloqueado.
4. **En Tasuke:** registrar la dirección existente (con su producto, o como casilla por defecto), elegir el modo
   (**Activa** o **Solo lectura**, para un piloto junto a otra mesa de ayuda), pulsar **Conectar**, iniciar sesión en
   Google **con la cuenta de la casilla** y aceptar.
5. **Desconectada:** un cambio de contraseña o un acceso retirado la deja **Desconectada**; se resuelve con
   **Reconectar**.

Los problemas al conectar (`admin_policy_enforced`/`access_denied`, cuenta equivocada, Gmail API sin habilitar) y el
piloto en solo lectura están en [13](13-instalacion.md#5-problemas-al-conectar).

## Conectar Slack

Los pasos en Slack y en el panel son los de [13](13-instalacion.md#conectar-slack): crear la app desde el manifiesto de
la página **Instalación**, instalarla, pegar el token del bot (`xoxb-`) y el de nivel de app (`xapp-`), invitar al bot
a los canales y elegirlos en el panel. En Kubernetes:

- No hay Ingress ni valores nuevos: Slack se activa desde el panel y los tokens quedan sellados en MongoDB con la clave
  de sellado del Secret (paso 3).
- La API abre una conexión saliente (Socket Mode): un filtro de salida debe permitir `slack.com` y
  `*.slack.com` (WebSocket) por HTTPS.
- Con varias réplicas, solo la que tiene el lease (60 s, renovado cada 20 s) mantiene la conexión; si esa réplica cae,
  otra la toma en menos de un minuto. Las publicaciones salen desde cualquier réplica, por el scheduler. Lo que llega de
  Slack (notas, botones, modales) lo procesa la réplica de la conexión; un envoltorio repetido durante un relevo se
  descarta por su clave en `slack_inbox`.

## Actualizar

Las migraciones de datos funcionan como en [14](14-operacion.md#actualizar) (solo hacia adelante, un candado para que
migre una instancia a la vez, rechazo de una versión anterior). En Kubernetes las corre el Job:

1. Leer las [notas de versión](17-notas-de-version.md). Desde 0.1.0:
   [Actualizar desde 0.1.0](17-notas-de-version.md#actualizar-desde-010) (sin valores obligatorios nuevos; las
   métricas, `api.metrics.*`, son opcionales y vienen apagadas).
2. Respaldar: una instantánea a demanda en Atlas (además de la restauración continua) y anotar la hora.
3. Elegir la versión nueva ([16](16-versiones-y-publicacion.md)) y, si se quiere, verificarla. Si las imágenes se construyen, construirlas y subirlas (paso 1).
4. Comparar `values.yaml` del chart nuevo con el anterior (variables nuevas) y actualizar el archivo de valores.
5. `helm upgrade tasuke-desk oci://ghcr.io/scabezas632/charts/tasuke-desk --version <nueva> -n tasuke -f valores.yaml --timeout 20m --wait`
   (o `chart_version` en Terraform). Las imágenes cambian con el chart; con imágenes construidas, el chart de la copia
   y `--set api.image.tag=<nueva> --set panel.image.tag=<nueva>`.

El Job `…-migrate` aplica las migraciones pendientes **antes** de tocar los Deployments; si termina bien, se despliegan
los pods nuevos uno a uno. Mientras el Job corre, la versión anterior sigue atendiendo: si las notas de versión piden
detener el servicio durante una migración, antes del paso 5
`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0` (el `helm upgrade` vuelve a la
cantidad de réplicas de los valores).

Con el Job activo (`migrations.enabled: true`, por defecto) la API arranca con `MIGRATIONS_AUTO_RUN=false`: solo el Job
migra, y un pod que se recrea (por ejemplo al caer un nodo) no migra por su cuenta. `migrations.apiAutoRun: true` deja
que la API también lo haga; `migrations.enabled: false` quita el Job y la API migra al arrancar, como en Compose (en
ese caso conviene subir `api.startupProbe.failureThreshold`).

**Si el Job falla** (o supera `migrations.activeDeadlineSeconds`), `helm upgrade` falla antes de aplicar ningún otro
objeto: los Deployments no cambian y la versión anterior sigue en marcha. Una migración puede haber quedado aplicada a
medias solo dentro de la que falló: las anteriores quedan registradas y la que falló no. Qué hacer:

1. Leer el motivo: `kubectl logs job/tasuke-desk-migrate -n tasuke` (`migration_failed id=… location=…`). El Job y su
   pod quedan hasta la próxima release a propósito: el chart no los borra al fallar (`backoffLimit: 0`, sin
   reintentos que escondan el error).
2. Decidir según las notas de versión: si la causa es externa (Atlas no responde, falta espacio) se corrige y se repite
   el paso 5, que retoma desde la migración que falló; si la migración dejó datos que la versión anterior no lee, se
   restaura el respaldo del paso 2 (ver «Volver atrás»).
3. Si `helm` terminó por tiempo, el Job puede seguir migrando: esperar a que termine
   (`kubectl get job tasuke-desk-migrate -n tasuke`) antes de reintentar, porque el siguiente `helm upgrade` lo
   reemplaza aunque esté corriendo. `--timeout` debe ser mayor que `migrations.activeDeadlineSeconds` (15 minutos).

No usar `--atomic` (Helm 3) ni `--rollback-on-failure` (Helm 4): no deshacen migraciones y la vuelta automática oculta
el estado fallido que hay que revisar. La release queda en `failed` y el siguiente `helm upgrade` funciona sobre ella.
Si lo que falla es la **primera** instalación, no hay versión anterior: corregir la causa y repetir
`helm upgrade --install` (las migraciones aplicadas quedan registradas y no se repiten). Si `helm` responde que la
release no tiene versiones desplegadas, `helm uninstall tasuke-desk -n tasuke` y volver a instalar: la base, los
Secrets y el bucket quedan fuera del chart y no se tocan.

## Volver atrás

`helm rollback` solo vuelve a los manifiestos anteriores; **no deshace migraciones de datos**. Si la versión nueva
aplicó migraciones que la anterior no conoce, la anterior se niega a arrancar (`MigrationDowngradeError`). Volver atrás
de verdad es:

1. `kubectl scale deployment -n tasuke -l app.kubernetes.io/part-of=tasuke-desk --replicas=0`.
2. Restaurar en Atlas el respaldo del paso 2 de «Actualizar» (o un punto en el tiempo anterior a la actualización) y,
   con versionado, el bucket de adjuntos al mismo momento (ver «Respaldo»).
3. `helm rollback tasuke-desk <revisión> -n tasuke --wait` (el rollback no ejecuta el Job de migraciones). Vuelve a crear
   las réplicas.

`MIGRATIONS_ALLOW_DOWNGRADE=true` (en `api.env`) arranca la versión anterior sin restaurar, solo si las notas de versión
dicen que lee bien esos datos.

## Respaldo

| Qué | Dónde | Respaldo |
|---|---|---|
| Bases `tasuke` y `tasuke_directory` | Atlas | Cloud Backup: instantáneas programadas y restauración continua a un punto en el tiempo |
| Adjuntos (cuando la API los guarde en S3) | Bucket S3 | Versionado del bucket (y, si se quiere, AWS Backup para S3 con restauración a un punto en el tiempo) |
| Secretos del operador | Secrets Manager | Su propia retención; nunca junto a los respaldos de la base |
| Claves generadas (Secret `tasuke-desk-generated`) | El cluster | Exportarlo cifrado al gestor de secretos al instalar ([14](14-operacion.md#respaldo)); sin copia no se recuperan |
| Valores del chart | Repositorio de infraestructura de la organización | Control de versiones |

- **La base y los adjuntos se restauran juntos, al mismo momento.** Los metadatos de cada adjunto viven en MongoDB y el
  contenido en S3: restaurar solo uno deja adjuntos sin contenido o contenido sin dueño. Con versionado, la retención
  de versiones anteriores (`noncurrent_version_expiration_days`) debe cubrir la de los respaldos de Atlas.
- Atlas restaura sobre el mismo cluster o sobre otro; detener la API antes (paso 1 de «Volver atrás») para que nada
  escriba durante la restauración.
- Los respaldos tienen datos personales: limitar quién puede restaurar o descargar instantáneas en Atlas.
- Practicar una restauración en un cluster aparte antes de necesitarla, como el simulacro de
  [14](14-operacion.md#simulacro-probado).

## Logs

```bash
kubectl logs -n tasuke deploy/tasuke-desk-api -f
kubectl logs -n tasuke deploy/tasuke-desk-panel --since=1h
kubectl logs -n tasuke job/tasuke-desk-migrate
```

- La API escribe en la salida estándar una línea por evento con una clave constante y sin colores; por diseño no
  registra correos, teléfonos, cuerpos de mensajes, tokens ni secretos (regla de oro 7,
  [07](07-requisitos-no-funcionales.md)). Aun así son registros internos.
- Kubernetes guarda poco y rota solo: para conservarlos, un recolector del cluster (por ejemplo Fluent Bit hacia
  CloudWatch Logs) con la retención que defina la organización.
- Los registros de acceso del ALB (atributo `access_logs.s3.enabled` en `ingress.loadBalancerAttributes`) incluyen la
  IP de cada visitante: activarlos solo si hacen falta y con una retención corta.

## Salud y monitoreo

| Comprobación | Cómo |
|---|---|
| Arranque y vida de la API | Sondas `startupProbe` y `livenessProbe` en `GET /v1/health` (no depende de MongoDB) |
| La API puede atender | Sonda `readinessProbe` y chequeo del ALB en `GET /v1/health/ready` (503 si MongoDB no responde; el motivo en el log: `readiness_check_failed`) |
| El panel responde | Sondas y chequeo del ALB en `GET /login` |
| Estado de los pods | `kubectl get pods -n tasuke`; `kubectl describe pod` muestra sondas que fallan |
| Grupos de destino del ALB | Consola de EC2 › Target groups (los destinos deben estar `healthy`) |

Un monitor externo debería consultar `https://desk.tuempresa.com/v1/health/ready` y `https://desk.tuempresa.com/login`:
también prueba el DNS, el certificado y el ALB. A diferencia de Compose, Kubernetes reinicia un contenedor cuya sonda
de vida falla.

### Métricas

Las métricas operativas de la API (catálogo y alertas sugeridas en [14](14-operacion.md#métricas)) vienen apagadas. Con
`api.metrics.enabled: true`, cada pod de la API las sirve en el puerto `api.metrics.port` (9464), que solo alcanza el
Service sin IP `<release>-api-metrics`: ni el Service de la API, ni el Ingress, ni el ALB lo publican.

```yaml
api:
  metrics:
    enabled: true
    # Anotaciones prometheus.io/scrape, /port y /path en los pods (por defecto, true).
    podAnnotations: true
    # Con el Prometheus Operator (kube-prometheus-stack): un ServiceMonitor. Requiere su CRD.
    serviceMonitor:
      enabled: false
      labels: {}          # lo que elige su serviceMonitorSelector, por ejemplo release: kube-prometheus-stack
    # Con api.networkPolicy.enabled: quién puede leer el puerto de métricas. Vacío: ningún pod del cluster (un
    # Prometheus del cluster no puede leerlas; kubectl port-forward sí, porque entra al pod por el kubelet).
    allowedFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: monitoring
```

Para mirarlas a mano: `kubectl port-forward -n tasuke deploy/tasuke-desk-api 9464` (queda en primer plano) y, en otra
terminal, `curl -s localhost:9464/metrics`.

El chart fija `METRICS_ENABLED`, `METRICS_PORT` y `METRICS_HOST=0.0.0.0`: el Service y el recolector llegan a la
dirección del pod, así que el servidor no puede escuchar en otra (`api.env` no puede cambiarlo y una clave del Secret
`api.existingSecret` no gana). El puerto no puede ser el de la API (3000): el chart lo rechaza al instalar.

Opciones en AWS, de la más simple a la más completa:

- **CloudWatch Container Insights** con la recolección de Prometheus del agente de CloudWatch: descubre los pods por las
  anotaciones `prometheus.io/*` y publica las series como métricas de CloudWatch (con su costo por métrica); las
  alarmas se arman en CloudWatch.
- **Amazon Managed Service for Prometheus** con un recolector administrado (o un agente en el cluster) que lea el
  `ServiceMonitor` o las anotaciones, y **Amazon Managed Grafana** para tableros y alertas.
- **kube-prometheus-stack** dentro del cluster (Prometheus, Alertmanager y Grafana): `serviceMonitor.enabled: true` con
  la etiqueta que su Prometheus selecciona.

Con una réplica, una métrica por pod basta; con más, los gauges de la base informan el mismo valor en cada pod (usar
`max`) y los contadores se suman (`sum(rate(...))`).

## Escala y límites del piloto

- **Una sola réplica de la API** (`api.replicaCount: 1`). Los límites de uso (el freno del ingreso, las consultas
  públicas) se cuentan por proceso: N réplicas dejan pasar N veces cada límite. Durante una actualización conviven un
  momento el pod viejo y el nuevo; el despachador del outbox y el scheduler reclaman su trabajo de forma atómica, así
  que esa superposición es segura.
- El panel no guarda estado (la sesión vive en una cookie sellada): admite más réplicas.
- Con una réplica, un PodDisruptionBudget bloquea el vaciado de nodos o no protege nada: queda apagado. Un vaciado de
  nodo es un corte breve de la API.
- Atlas escala aparte (cambio de tier sin cortes); el tamaño de la base y de las conexiones se vigila en Atlas.

## Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Cualquier síntoma, para empezar | — | `helm test tasuke-desk -n tasuke --logs`: cada problema trae su código, su causa y qué hacer ([14](14-operacion.md#diagnóstico)) |
| La Ingress no tiene dirección | El controlador no encuentra subredes o no tiene permisos | `kubectl describe ingress -n tasuke` y los logs del AWS Load Balancer Controller; revisar las etiquetas de las subredes |
| El ALB responde 502 o 503 | Ningún destino sano: pods sin listos o un grupo de seguridad que no deja llegar al puerto 3000 de los pods | `kubectl get pods -n tasuke`; grupos de destino en la consola de EC2 |
| `helm` falla con `pre-install` o `pre-upgrade` | Falló el Job de migraciones | `kubectl logs job/tasuke-desk-migrate -n tasuke`; ver «Si el Job falla» |
| El Job queda en `CreateContainerConfigError` | Falta un Secret o una clave | `kubectl describe pod -n tasuke -l app.kubernetes.io/component=migrate`; crear el Secret (paso 3) |
| La API no pasa `/v1/health/ready` o el Job no conecta | Atlas no acepta la conexión | Acceso de red de Atlas (paso 2), DNS SRV desde el cluster y usuario y contraseña de `MONGODB_URI` |
| La API reinicia con `Invalid environment configuration: …` | Un valor inválido o de ejemplo | El error nombra la variable (nunca el valor); corregir el Secret o los valores |
| El certificado no aparece en el ALB | ARN de otra región, certificado sin emitir o nombres que no cubre | Estado `Issued` en ACM, misma región que el cluster, ambos nombres incluidos |
| Google responde `redirect_uri_mismatch` | La dirección de retorno no coincide | La misma URI, exacta, en la consola de Google y la que usa la API: `<publicUrl>/auth/oidc/callback`, o la de `redirectUris` |
| `helm upgrade` falla: `the Secret … with the generated keys is missing on an upgrade` | Se borró el Secret de las claves generadas | Restaurarlo del respaldo (`kubectl apply -f …`); solo a sabiendas, `generatedSecrets.createOnUpgrade=true` |
| `helm` falla: `set publicUrl … or hosts.panel and hosts.api` | Se definieron los dos modos, o ninguno | Dejar uno: `publicUrl` (recomendado) o `hosts.panel` y `hosts.api` |
| El registro DNS no aparece con external-dns | external-dns no ve la Ingress, el nombre no está en su `domain_name` o su rol no puede escribir la zona | `kubectl logs -n external-dns deploy/external-dns`; `ingress.externalDns.enabled` y la zona del módulo |
| Los pods de la API no quedan listos y el log dice `attachment_store_probe_failed` | El rol de IRSA no puede escribir, leer o borrar en `<bucket>/<prefijo>/*`, o el bucket o la región están mal | El log nombra el permiso (`permission=s3:PutObject`); revisar el rol, `serviceAccount.irsaRoleArn` y `api.attachments` |
| Todos los ingresos del panel reciben `RATE_LIMITED` a la vez | `TRUSTED_PROXIES` no cubre el panel o el ALB | `api.trustedProxies` con las subredes del ALB y las de los pods del panel |
