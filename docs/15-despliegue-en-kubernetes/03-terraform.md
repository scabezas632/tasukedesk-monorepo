---
# Published on the documentation site by apps/site (Starlight).
title: "Terraform: bucket de adjuntos, DNS y certificado"
description: "Paso 4: el bucket de adjuntos, el DNS y el certificado, y Atlas con los módulos de Terraform o sin ellos."
slug: guias/despliegue-en-kubernetes/terraform
sidebar:
  order: 3.03
---

# Terraform: bucket de adjuntos, DNS y certificado

El paso 4: la infraestructura de AWS (y, opcionalmente, de Atlas) con los ejemplos de Terraform. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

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
| `attachments-bucket` | El bucket S3 de los adjuntos (y de los videos de los artículos, si se pide) y el rol de IAM (IRSA) de la API | `bucket_name`, `role_arn` |
| `dns-zone` | La zona de Route 53 del subdominio delegado | `zone_id`, `name_servers`, `delegation_records` (el NS a crear una vez en el dominio padre) |
| `acm-certificate` | El certificado del nombre, y de los de `subject_alternative_names`, validado por DNS en esa zona | `certificate_arn` (va en `ingress.certificateArn`) |
| `external-dns` | external-dns por `helm_release`, con un rol de IAM (IRSA) que solo cambia registros de esa zona | `role_arn`, `policy_json` |
| `atlas` (opcional) | El cluster de MongoDB Atlas, el usuario de la API y el acceso de red desde la VPC (PrivateLink por defecto) | `mongodb_uri` (sensible, va en el Secret del paso 3), `database_names` |

`deploy/terraform/example` es la única referencia que los combina: con `dns_zone_name` crea la zona, el certificado y
external-dns, con `atlas_enabled` el cluster de Atlas, y después instala el chart en un solo nombre. Validados con
`terraform fmt` y `terraform validate`.

## Bucket de adjuntos

`attachments-bucket`:

- Bucket privado: Block Public Access completo, ACL desactivadas (`BucketOwnerEnforced`), sin permisos públicos. Los
  adjuntos se descargan siempre a través de la API y del panel, con autorización; nunca con URLs públicas o firmadas
  ([ADR-0049](../adr/0049-adjuntos.md)).
- **Videos de los artículos** (opcional, [13](../13-instalacion/03-configuracion.md#videos-de-los-artículos)). Con
  `panel_origins = ["https://desk.tuempresa.com"]` el mismo bucket los guarda en otra carpeta (`videos_prefix`, por defecto
  `videos`): agrega la regla CORS que deja al panel subirlos y leerlos, y le da al rol los mismos tres permisos ahí. Sin esa
  entrada nada cambia.
- **Subtítulos de esos videos** (opcional, [13](../13-instalacion/03-configuracion.md#subtítulos-de-los-videos)). Con
  `writes_captions = true` el rol puede además crear trabajos de Amazon Transcribe, y leer y borrar los suyos. La política que le
  impide a AWS usar los audios va antes y es de la organización: este módulo no la crea.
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
región, el prefijo y la clave KMS van en `api.attachments` y, para los videos, en `api.articleVideos` (paso 5).

## DNS y certificado automáticos (opcional)

1. `dns-zone` con el subdominio que se delega (el nombre de la instalación, o uno que lo contenga como
   `aws.tuempresa.com`). Después del primer `apply`, crear en el proveedor de DNS actual del dominio padre **un**
   registro NS con los cuatro servidores de `name_servers` (la salida `delegation_records` lo da escrito). Es el único
   paso manual, y se hace una vez.
2. `acm-certificate` con el nombre de la instalación y `zone_id`: el certificado queda emitido sin intervención y ACM lo
   renueva mientras los registros de validación sigan en la zona. Crearlo en la región del cluster. Con una
   [dirección para clientes](04-valores-e-instalacion.md#dirección-para-clientes) o
   dominios para las [páginas de estado](04-valores-e-instalacion.md#dominios-para-las-páginas-de-estado) o para los
   [portales de la academia](04-valores-e-instalacion.md#dominios-para-los-portales-de-la-academia), esos nombres van en
   `subject_alternative_names`, y tienen que estar dentro de la misma zona. En el ejemplo son `customer_host`, `status_hosts` y
   `academy_hosts`.
3. `external-dns` con `zone_id`, `domain_name`, el proveedor OIDC del cluster y `txt_owner_id` (por ejemplo el nombre del
   cluster). Por defecto `policy = "upsert-only"`: crea y actualiza registros, nunca los borra.
4. En el chart, `ingress.externalDns.enabled: true`: la Ingress lleva las anotaciones
   `external-dns.alpha.kubernetes.io/hostname` y `…/ttl`, y external-dns crea el registro hacia el ALB apenas existe.

## Atlas con Terraform (opcional)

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
[14](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)). Si Atlas todavía no publicó la cadena privada (el endpoint o el peering siguen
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

## Requisitos sin los módulos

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
  `system:serviceaccount:<namespace>:<ServiceAccount de la API>` y audiencia `sts.amazonaws.com`. Para los videos de los
  artículos, la misma sentencia `Objects` sobre su carpeta y la
  [regla CORS](../13-instalacion/03-configuracion.md#videos-de-los-artículos) en el bucket.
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
- **MongoDB Atlas:** los del [paso 2](02-imagenes-atlas-y-secretos.md#2-mongodb-atlas): un cluster dedicado (M10 o superior, replica set, así que con
  transacciones), acceso por PrivateLink, VPC peering o una lista de IP sin `0.0.0.0/0`, y un usuario con `readWrite`
  sobre `<base>` y `<base>_directory` y nada más.
- **Valores del chart:** `publicUrl`, `api.existingSecret`, `api.trustedProxies`, `api.env.AGENT_IDENTITY_PROVIDERS`,
  `ingress.certificateArn` y, con external-dns, `ingress.externalDns.enabled: true` (paso 5).
