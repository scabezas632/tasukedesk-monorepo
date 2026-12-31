---
# Published on the documentation site by apps/site (Starlight).
title: "Versiones y publicación"
description: "Política de versiones de Tasuke Desk, qué publica cada versión, acceso a los paquetes y verificación de firmas y atestaciones."
slug: guias/versiones-y-publicacion
sidebar:
  order: 4
---

# 16 — Versiones y publicación

Cómo se numeran las versiones de Tasuke Desk, qué publica cada una y cómo obtiene y verifica las imágenes una
organización que instala con Docker Compose ([13](13-instalacion.md)) o en Kubernetes ([15](15-despliegue-en-kubernetes.md)).
El procedimiento de quien publica está en [`RELEASING.md`](../RELEASING.md) (en inglés).

## Versiones

Tasuke Desk sigue [SemVer 2.0](https://semver.org/lang/es/): `MAYOR.MENOR.PARCHE`, con una etiqueta de git `vMAYOR.MENOR.PARCHE`.

| Cambio | Ejemplo | Qué significa para quien instala |
|---|---|---|
| Parche | `1.4.1` → `1.4.2` | Correcciones. Sin pasos manuales ni variables nuevas obligatorias |
| Menor | `1.4.2` → `1.5.0` | Funcionalidad nueva compatible. Puede traer migraciones de datos (siempre automáticas) y variables nuevas opcionales |
| Mayor | `1.5.0` → `2.0.0` | Cambios incompatibles: una versión de la API pública retirada tras su período de aviso ([ADR-0016](adr/0016-api-first-y-consumidores.md)), una variable obligatoria nueva o un paso manual. Las notas de versión dicen qué hacer |
| Preliminar | `1.5.0-rc.1` | Para probar antes de una versión final. No se usa en producción |

- **Las versiones `0.x`** (el piloto) pueden romper compatibilidad en una versión menor, como permite SemVer: leer
  siempre las notas de versión, que dicen también si una versión no admite un despliegue gradual y pide detener la
  anterior antes de migrar («Cambios que rompen»; 0.6.0 lo pide). En la API `/v1`, solo con la decisión del responsable de producto, un archivo de
  cambios aceptados revisado y la declaración en las notas
  ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
  desde `1.0.0`, nunca.
- **Migraciones de datos:** solo hacia adelante ([14](14-operacion/01-actualizar.md)). Una versión que las tiene lo dice
  en sus notas; volver a una versión anterior es restaurar el respaldo tomado antes de actualizar.
- **No saltear versiones con pasos manuales:** las notas de cada versión dicen si los tiene. Sin pasos manuales, se
  puede ir directo de cualquier versión a la última.
- La API HTTP tiene su propio versionado por ruta (`/v1`, [ADR-0016](adr/0016-api-first-y-consumidores.md)): una versión
  mayor del producto no implica una `/v2`.

## Qué publica una versión

Al subir la etiqueta `vX.Y.Z`, el flujo `.github/workflows/release.yml` corre las mismas comprobaciones que CI
(lint, tipos, pruebas unitarias, de integración y de extremo a extremo, construcción de imágenes, chart), salvo que ya
hayan pasado sobre ese mismo commit («Integración continua»), y, si pasan, publica en GitHub Container Registry (GHCR):

| Artefacto | Dónde | Etiquetas |
|---|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api` | `X.Y.Z`, `X.Y`, `X` (desde `1.0.0`), `latest`, `sha-<commit>` |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel` | Las mismas |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` | `X.Y.Z` |

- **Una versión preliminar** (`X.Y.Z-rc.N`) solo publica su propia etiqueta y `sha-<commit>`: nunca mueve `X.Y`, `X`
  ni `latest`.
- **Imágenes solo para `linux/amd64`:** mientras dure el piloto no se publica `linux/arm64` (nodos Graviton, por
  ejemplo), porque compilarla con emulación consumía la mayor parte de los minutos del release. Volver a publicarla
  requiere compilar cada plataforma en un runner nativo.
- **El chart `X.Y.Z` instala las imágenes `X.Y.Z`:** su `version` y su `appVersion` son la versión publicada, y la
  etiqueta por defecto de las imágenes es la `appVersion`. La imagen de la API registra esa versión
  (`TASUKE_VERSION`) con cada migración que aplica, y la del panel la muestra al pie del riel solo a los agentes con sesión (la lee de `/api/version`; no viaja en ninguna página pública).
  Ese número abre «Cambios recientes» (`/changelog`).
- **«Cambios recientes» en el panel:** cada versión suma su entrada en `apps/admin/app/changelog/releases.ts`, en el
  mismo cambio que sus [notas de versión](17-notas-de-version.md) y con el mismo día: lo que cambia para quien usa el
  panel, en palabras simples, en español y en inglés. Cada cambio dice en `area` a qué aplicación pertenece (`desk`,
  `dojo` o `shirase`), o `general` si es de todo el panel o de más de una, y la página los agrupa así: General, Desk, Dojo y Shirase. Lo técnico (API, migraciones, configuración, chart) queda solo en
  las notas. Una prueba del panel falla mientras una versión de las notas no tenga su entrada. Mientras un agente no
  abra la página después de una versión nueva, la versión del riel muestra «Nuevo». Una versión que vale la pena
  contar a todos lleva `announce: true`: el panel abre sus cambios en un diálogo una vez por agente al cargar
  («Novedades de la versión …»). Quien nunca abrió la página o el diálogo en ese navegador solo lo ve si esa versión es
  la última, para que nadie reciba el anuncio de una versión vieja. Lo visto se guarda en el navegador, por agente: en
  otro navegador vuelve a aparecer. Conviene reservar el anuncio para cambios grandes: casi todas las versiones solo
  encienden «Nuevo».
- **SBOM y procedencia:** cada imagen lleva, dentro de su índice, la lista de componentes (SBOM, SPDX) y la procedencia
  de la construcción (SLSA, con el commit y los parámetros), generadas por BuildKit.
- **Etiquetas OCI** (`org.opencontainers.image.*`): origen (el repositorio), commit, versión, fecha y título. La
  licencia figura como `NOASSERTION` hasta que se decida ([ADR-0029](adr/0029-licencia-del-nucleo.md)).
- **Firmas y atestaciones de GitHub**, si están activadas en el repositorio (ver «Verificar»).

**Qué etiqueta usar.** En producción, la versión exacta (`1.4.2`) o, mejor todavía, el digest (`@sha256:…`): nunca
`latest` ni `X`, que cambian solos. `X.Y` recibe los parches de esa versión menor, útil solo si se actualiza a
conciencia.

## Integración continua

El flujo de CI (`.github/workflows/ci.yml`) corre en cada pull request, en cada push a `main`, como comprobación previa
de cada versión (el flujo de publicación lo llama antes de publicar nada) y a mano. En `main` corre siempre todo: una
falla aparece con el cambio que la causó y no recién al publicar. Un push nuevo cancela la ejecución del anterior, porque
solo importa el último commit. Para correrlo a mano sobre cualquier rama:

```bash
gh workflow run ci.yml --ref <rama>
```

**Una versión no repite lo que ya pasó.** El trabajo `checked` del flujo de publicación busca una ejecución de CI que
haya terminado bien sobre el mismo commit de la etiqueta. Si la encuentra, solo vuelve a correr la compatibilidad de la
API, que depende de cuál es la versión anterior y no solo del commit. Si esa ejecución todavía no terminó, la espera
(hasta 30 minutos). Si no hay ninguna, falló o fue cancelada, corre todo. La ejecución de una pull request nunca sirve
para esto, porque es parcial.

Lo que llega a `main` sin pull request se verifica antes **en local, completo**: es la condición para integrarlo.

```bash
corepack pnpm check:boundaries
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm test:e2e
corepack pnpm turbo run generate:check   # el documento OpenAPI y el SDK coinciden con los del repositorio
```

En una pull request corre solo lo que sus cambios pueden afectar: el trabajo `changes` compara con la rama base y elige
los paquetes con `turbo ls --affected` (más el sitio de documentación si cambia `docs/`) y el resto de los trabajos
(imágenes, scripts de Compose, chart de Helm, compatibilidad de la API) por las rutas modificadas. Un cambio en los
flujos de `.github/workflows/` o en la configuración común (`turbo.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, el
`package.json` raíz, `tsconfig.base.json`, la configuración de eslint, `.nvmrc`) corre todo. Un trabajo que no corre
aparece como omitido («skipped») y no bloquea nada. El lint y las pruebas unitarias de la API y del panel, las tareas
más largas, corren en trabajos propios (`api-lint`, `api-tests`, `admin-lint`, `admin-tests`), en paralelo con `verify`.
Las pruebas unitarias del panel (2 partes) y las pruebas de punta a punta de la API (3 partes) y del panel (4 partes) se
reparten en partes (*shards*), cada una en su propio trabajo.

En `main`, en una versión y en una ejecución a mano, la comprobación de compatibilidad de la API compara el documento
OpenAPI con el de la versión anterior (la etiqueta `v*` más reciente), porque la compatibilidad se promete entre
versiones publicadas; en una pull request, con su rama base. Si la base es una etiqueta con un archivo
`.github/oasdiff/accepted-breaks-<etiqueta>.txt`, se ignoran solo los cambios incompatibles listados en él (permitido
durante `0.x`, ADR-0016); cualquier otro sigue haciendo fallar la comprobación.

## Acceso a los paquetes privados

Mientras la licencia del núcleo no esté decidida ([12](12-modelo-de-producto.md#licencia)), las imágenes y el chart son
**privados**: solo los descarga una cuenta de GitHub con permiso de lectura sobre ellos. Para una organización que
instala Tasuke Desk:

1. **Una identidad de solo lectura**, que no sea la cuenta personal de nadie: una cuenta de servicio de GitHub (un
   usuario de máquina) con acceso de lectura a los paquetes y un **token de acceso personal *classic*** con **solo** el
   alcance `read:packages`, con vencimiento, guardado en un gestor de secretos. Es el único tipo de token que GitHub
   documenta para descargar del registro de contenedores fuera de GitHub Actions: los tokens *fine-grained* y los
   tokens de una GitHub App no figuran como admitidos. Al vencer, se genera otro y se reemplaza donde se usa (abajo).
2. **Docker Compose:** en el servidor, una vez (Docker guarda la credencial en `~/.docker/config.json` del usuario que
   la corre; usar un `credsStore` si el servidor tiene uno):

   ```bash
   printf '%s' "$TOKEN" | docker login ghcr.io --username <cuenta de servicio> --password-stdin
   docker compose pull
   ```

3. **Kubernetes:** un Secret de tipo `kubernetes.io/dockerconfigjson` en el namespace, referenciado en
   `imagePullSecrets` del chart:

   ```bash
   kubectl create secret docker-registry ghcr-pull -n tasuke \
     --docker-server=ghcr.io --docker-username=<cuenta de servicio> --docker-password="$TOKEN"
   ```

   ```yaml
   imagePullSecrets:
     - name: ghcr-pull
   ```

   Mejor aún, sincronizado desde AWS Secrets Manager con el External Secrets Operator (como los Secrets de la
   aplicación, [15 §3](15-despliegue-en-kubernetes/02-imagenes-atlas-y-secretos.md#3-secretos)), con `template.type: kubernetes.io/dockerconfigjson`.
   El chart se descarga con el mismo token: `helm registry login ghcr.io --username <cuenta> --password-stdin`.

### EKS: caché de extracción de ECR para GHCR

En AWS conviene que los nodos no descarguen de GHCR: una regla de **caché de extracción** (pull-through cache) de ECR
trae cada imagen de GHCR la primera vez y después la sirve desde ECR, en la misma región. Ventajas: los nodos leen con
su rol de IAM (sin `imagePullSecrets` ni token en el cluster), una caída de GHCR no impide reiniciar pods y la
descarga queda dentro de AWS.

1. La credencial de GHCR va en AWS Secrets Manager, con un nombre que **debe** empezar con `ecr-pullthroughcache/`:

   ```bash
   aws secretsmanager create-secret --name ecr-pullthroughcache/ghcr \
     --secret-string "{\"username\":\"<cuenta de servicio>\",\"accessToken\":\"$TOKEN\"}"
   ```

2. La regla, con un prefijo propio para los repositorios que crea:

   ```bash
   aws ecr create-pull-through-cache-rule --ecr-repository-prefix ghcr \
     --upstream-registry-url ghcr.io \
     --credential-arn arn:aws:secretsmanager:<región>:<cuenta>:secret:ecr-pullthroughcache/ghcr-<sufijo>
   ```

3. El rol de los nodos necesita, además de `AmazonEC2ContainerRegistryReadOnly`, `ecr:BatchImportUpstreamImage` y
   `ecr:CreateRepository` sobre `arn:aws:ecr:<región>:<cuenta>:repository/ghcr/*`: la primera descarga crea el
   repositorio y trae la imagen. Una plantilla de creación de repositorios (*repository creation template*) para el
   prefijo `ghcr` fija el cifrado, la inmutabilidad de etiquetas y la política de ciclo de vida de lo que se crea.
4. En los valores del chart, las imágenes pasan a ECR (sin `imagePullSecrets`):

   ```yaml
   api:
     image:
       repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-api
   panel:
     image:
       repository: <cuenta>.dkr.ecr.<región>.amazonaws.com/ghcr/scabezas632/tasuke-panel
   ```

   La etiqueta sigue siendo la del chart. En Terraform, `api_image_repository` y `panel_image_repository` de
   `deploy/terraform/example`.

El chart en sí lo descarga quien instala (la máquina que corre `helm` o Terraform), directamente de GHCR con el token.
La caché sirve las imágenes tal como se publicaron (mismo digest), así que las verificaciones de abajo valen igual;
las firmas y atestaciones se consultan en GHCR.

## Verificar

Antes de instalar o actualizar, se puede comprobar que una imagen o el chart salieron del flujo de publicación de este
repositorio, para esa etiqueta, y que nadie los cambió después. Todas las verificaciones trabajan sobre el digest.

```bash
image=ghcr.io/scabezas632/tasuke-api
version=1.4.2
digest="$(docker buildx imagetools inspect "$image:$version" --format '{{json .Manifest}}' | jq -r .digest)"
```

**Firma con cosign** (si el repositorio publica con `COSIGN_KEYLESS_SIGNING`): firma sin claves, con la identidad del
flujo de GitHub Actions. Se verifica con [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 2.x o
3.x, con la sesión de `docker login ghcr.io`:

```bash
cosign verify "$image@$digest" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity "https://github.com/scabezas632/tasukedesk-monorepo/.github/workflows/release.yml@refs/tags/v$version"
```

El chart se verifica igual, con `ghcr.io/scabezas632/charts/tasuke-desk@<digest>` (el digest lo muestra
`helm pull oci://ghcr.io/scabezas632/charts/tasuke-desk --version $version`).

**Atestación de GitHub** (si el repositorio publica con `BUILD_ATTESTATIONS`): con la [CLI de GitHub](https://cli.github.com/)
y una sesión con acceso de lectura al repositorio:

```bash
gh attestation verify "oci://$image@$digest" \
  --repo scabezas632/tasukedesk-monorepo \
  --signer-workflow scabezas632/tasukedesk-monorepo/.github/workflows/release.yml \
  --source-ref "refs/tags/v$version"
```

**SBOM y procedencia de BuildKit** (siempre presentes): para leerlos, por ejemplo para pasar el SBOM a un escáner de
vulnerabilidades:

```bash
docker buildx imagetools inspect "$image@$digest" --format '{{json .SBOM}}'
docker buildx imagetools inspect "$image@$digest" --format '{{json .Provenance}}'
```

Estos dos no están firmados por sí solos: su garantía es que viajan dentro del índice cuyo digest se verificó arriba.

### Por qué la firma y las atestaciones se activan aparte

- **cosign sin claves** registra cada firma en el registro de transparencia público de Sigstore (Rekor): cualquiera
  puede ver el nombre del repositorio, el flujo, la etiqueta y el digest firmado (no el contenido). Con el repositorio
  y los paquetes privados, eso se decide a conciencia: la variable de repositorio `COSIGN_KEYLESS_SIGNING=true` lo
  activa.
- **Las atestaciones de GitHub** de un repositorio privado usan la instancia de Sigstore propia de GitHub, sin registro
  público, pero requieren un plan de GitHub que las ofrezca para repositorios privados. La variable
  `BUILD_ATTESTATIONS=true` las activa.

Sin ninguna de las dos, las imágenes igual llevan SBOM y procedencia, y el digest de cada versión queda en el resumen
de la ejecución del flujo y en las notas de versión.

## Construir desde el código

Quien prefiere no descargar las imágenes publicadas, o necesita una versión sin publicar, las construye desde el
repositorio: [13](13-instalacion/02-imagenes-dns-y-google.md#construir-las-imágenes-desde-el-código) para Compose y
[15 §1](15-despliegue-en-kubernetes/02-imagenes-atlas-y-secretos.md#1-imágenes) para subirlas a un ECR propio. Son las mismas Dockerfiles que usa
la publicación.
