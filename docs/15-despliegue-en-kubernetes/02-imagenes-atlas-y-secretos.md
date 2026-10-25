---
# Published on the documentation site by apps/site (Starlight).
title: "Imágenes, MongoDB Atlas y secretos"
description: "Pasos 1 a 3: las imágenes, el cluster de MongoDB Atlas y los secretos en AWS Secrets Manager."
slug: guias/despliegue-en-kubernetes/imagenes-atlas-y-secretos
sidebar:
  order: 3.02
---

# Imágenes, MongoDB Atlas y secretos

Los pasos 1 a 3: las imágenes, la base en MongoDB Atlas y los secretos. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## 1. Imágenes

Cada versión publica en GHCR las imágenes `tasuke-api` y `tasuke-panel` para `linux/amd64` (por ahora no para `linux/arm64`:
los nodos Graviton no sirven) y el chart `tasuke-desk` con la misma versión: el chart `X.Y.Z` usa por defecto las imágenes
`X.Y.Z` ([16](../16-versiones-y-publicacion.md#qué-publica-una-versión)). Hay dos formas de que los nodos las descarguen:

- **Caché de extracción de ECR (recomendada):** una regla de ECR trae las imágenes de GHCR la primera vez y los nodos
  las leen de ECR con su rol de IAM; la credencial de GHCR queda en Secrets Manager y no hay token en el cluster.
  Configuración en [16 §EKS](../16-versiones-y-publicacion.md#eks-caché-de-extracción-de-ecr-para-ghcr); en los valores,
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
([16 §Verificar](../16-versiones-y-publicacion.md#verificar)).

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
([14](../14-operacion/01-actualizar.md)). Con ECR en la misma cuenta, los nodos descargan con su propio rol (política
`AmazonEC2ContainerRegistryReadOnly`) y no hace falta `imagePullSecrets`.

## 2. MongoDB Atlas

Con Terraform, el módulo `atlas` crea todo lo de este paso ([Atlas con Terraform](03-terraform.md#atlas-con-terraform-opcional)). Para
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
  sesiones. Restaurarlo del respaldo ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)), poner las claves en el Secret del operador o, a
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
  secretos ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)).

**Sin claves generadas** (`generatedSecrets.enabled: false`, por ejemplo cuando una política exige que todo secreto venga
de Secrets Manager): `tasuke-api` lleva además `AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID`,
`AGENT_SESSION_TOKEN_SECRET`, `SECRET_SEALING_KEYS` y `SECRET_SEALING_ACTIVE_KEY_ID`, y `tasuke-panel`
(`panel.existingSecret`) lleva `NUXT_SESSION_PASSWORD`. Cómo generar cada valor: la tabla de
[13 §5](../13-instalacion/04-arranque-y-verificacion.md#5-revisar-los-secretos-generados) (los comandos `openssl` de `scripts/init.sh`).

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
([16](../16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)), referenciado en `imagePullSecrets`.
