---
# Published on the documentation site by apps/site (Starlight).
title: "Importar tickets desde Zendesk"
description: "Paso a paso para traer los tickets de una cuenta de Zendesk a una organización de Tasuke Desk y cambiar de mesa de ayuda sin que los clientes lo noten: mapeo, prueba, corte en dos pasadas y casilla de soporte."
slug: guias/operacion/importar-tickets-desde-zendesk
sidebar:
  order: 2.08
---

# Importar tickets desde Zendesk

Esta guía lleva los tickets de una cuenta de Zendesk a una organización de Tasuke Desk con el comando `import zendesk`
de la API, y recorre el cambio completo: preparar el mapeo, probar sin escribir nada, importar en dos pasadas y mover la
casilla de soporte. Las reglas detrás de cada paso están en
[ADR-0078](../adr/0078-importador-de-tickets-desde-zendesk.md). El comando usa el mismo motor de importación que el panel
([ADR-0079](../adr/0079-importacion-desde-zendesk-en-el-panel.md)): cada vez que se corre crea una ejecución que queda
guardada en la base de datos y se ve en el panel. Un administrador de la organización puede hacer la misma migración
desde el panel, sin línea de comandos: [Importar desde Zendesk en el panel](09-importar-desde-zendesk-en-el-panel.md).
Para eso la instalación necesita lo que dice
[Lo que necesita la instalación para el panel](#lo-que-necesita-la-instalación-para-el-panel).

Requiere una versión **posterior a 0.4.0** ([Notas de versión](../17-notas-de-version.md)). Cada paso trae las dos
variantes: **Compose** (el kit en `/opt/tasuke`) y **Kubernetes** (EKS con el chart, release `tasuke-desk` en el espacio
de nombres `tasuke`). Los valores entre `<…>` son de cada instalación.

## Qué se obtiene y qué no

| | |
|---|---|
| Tickets | Por defecto, **solo los abiertos** de Zendesk (`new`, `open`, `pending`, `hold`), más los resueltos y cerrados que una pasada anterior ya importó, para actualizarlos. Con `--include-closed`, también todos los resueltos y cerrados |
| Cada ticket | Un número nuevo de Tasuke (`IBU-1042`) en el orden en que se crearon en Zendesk, con sus fechas originales, sus comentarios públicos (mensajes públicos) e internos (notas internas), su estado por categoría, su prioridad y su asunto. El número de Zendesk queda visible («Zendesk #12345») y se puede buscar |
| Efectos | **Ninguno.** No sale ningún correo al cliente, ni acuse de recibo, ni aviso a agentes, ni mensaje de Slack, y no arranca ningún reloj de SLA. El historial del ticket registra «Importado desde Zendesk #12345» |
| Después | Un ticket abierto importado es un ticket normal: se responde desde el panel y la respuesta sale por correo en la misma conversación que el cliente ya tenía con Zendesk |
| No se importa | Macros, disparadores, automatizaciones, vistas, políticas de SLA, encuestas, centro de ayuda, etiquetas, campos personalizados ni conversaciones laterales (el informe solo cuenta cuántos tickets las tenían) |

## El recorrido

| Paso | Qué se hace | Cómo se sabe que salió bien |
|---|---|---|
| [1. Preparar](#paso-1-preparar-tasuke-y-zendesk) | Productos, equipos, agentes y casillas en Tasuke; token de Zendesk | La casilla de cada producto aparece **Conectada** |
| [2. Mapeo](#paso-2-el-archivo-de-mapeo) | Escribir el archivo que dice a qué producto va cada marca de Zendesk | El comando lo acepta |
| [3. Prueba](#paso-3-prueba-sin-escribir-nada) | `--dry-run` | El informe no tiene rechazos inesperados |
| [4. Primera pasada](#paso-4-primera-pasada-días-antes-del-corte) | Importación completa, días antes del corte | Código de salida 0; los tickets aparecen en el panel |
| [5. Corte](#paso-5-el-corte) | Pasada incremental desde el archivo de estado y cambio de la casilla | Código de salida 0; un correo de prueba se hila en Tasuke |

## Paso 1: preparar Tasuke y Zendesk

- [ ] **Un respaldo reciente** de la base ([Respaldo y restauración](02-respaldo-y-restauracion.md)).
- [ ] **El diagnóstico pasa hoy**: `docker compose run --rm api doctor` o `helm test tasuke-desk -n tasuke --logs`
  ([Diagnóstico](05-diagnostico-y-limites.md#diagnóstico)).
- [ ] **Un producto de Tasuke por cada marca de Zendesk** que se vaya a importar, con su mesa de ayuda (la crea el
  producto) y, si se van a mapear grupos, los equipos de cada producto.
- [ ] **Los agentes, con el mismo correo que tienen en Zendesk.** Así cada comentario de un agente queda a su nombre, y el
  asignado de un ticket se conserva. Un agente de Zendesk que no existe en Tasuke no se crea: sus comentarios quedan con
  el nombre que tenían en Zendesk y sin cuenta detrás. Un agente desactivado en Tasuke sigue siendo el autor de sus
  comentarios.
- [ ] **La casilla de soporte de cada producto, conectada** (modo **Activa** o **Solo lectura**):
  [Conectar la casilla de soporte](../13-instalacion/07-gmail-y-slack.md#conectar-la-casilla-de-soporte-gmail) en Compose,
  o [en Kubernetes](../15-despliegue-en-kubernetes/05-producto-gmail-y-slack.md#conectar-la-casilla-de-soporte-gmail). Es
  la casilla desde la que saldrán las respuestas a los tickets importados; tiene que seguir conectada durante todo el
  cambio.
- [ ] **Un token de API de Zendesk de un administrador.** En el Admin Center de Zendesk, en la sección de la API de
  Zendesk: habilitar el acceso por token y crear uno. El comando necesita también el correo de ese administrador y el
  subdominio de la cuenta (`acme` en `acme.zendesk.com`). El token da acceso de lectura a toda la cuenta: tratarlo como
  una contraseña y revocarlo al terminar. En el Admin Center: «Apps and integrations» › «APIs» › «API configuration»
  para permitir el acceso por token, y «API tokens» › «Add API token» para crearlo.
- [ ] **Tener en cuenta que Zendesk retira los tokens de API**
  ([Managing API token access](https://support.zendesk.com/hc/en-us/articles/4408889192858-Managing-API-token-access-to-the-Zendesk-API)):
  desde el 2026-07-28 borra solo un token que no se usó en 30 días, así que entre una pasada y la siguiente no deben
  pasar 30 días; y el **2027-04-30 todos los tokens de API dejan de funcionar**
  ([aviso de Zendesk](https://support.zendesk.com/hc/en-us/articles/8843683464346-Important-update-Password-access-for-APIs-will-soon-be-removed)).
  El importador solo se conecta con token de API: la migración tiene que terminar antes de esa fecha.

### Qué se importa de cada ticket

| De Zendesk | En Tasuke |
|---|---|
| Marca (`brand_id`) | El producto que dice el mapeo. Un ticket de una marca sin mapear no se importa (`unmapped_brand`) |
| Grupo (`group_id`) | El equipo que dice el mapeo, si es de ese producto. Un ticket **sin grupo o con un grupo sin mapear** va a la mesa de ayuda del producto |
| Estado | La categoría: `new` → `NEW`, `open` → `OPEN`, `pending` → `WAITING_CUSTOMER`, `hold` → `ON_HOLD`, `solved` → `SOLVED`, `closed` → `CLOSED`. Va al estado por defecto de esa categoría en el producto, salvo que el mapeo asocie el estado personalizado de Zendesk a un estado concreto |
| Prioridad | `low` → `LOW`, `normal` → `NORMAL`, `high` → `HIGH`, `urgent` → `URGENT`, o lo que diga el mapeo |
| Asignado | El agente con ese correo, solo si está **activo y es miembro del equipo dueño**; si no, el ticket queda sin asignar en la cola del equipo |
| Solicitante y otros usuarios finales | Contactos, por correo. Un ticket cuyo solicitante no tiene correo no se importa: no se podría responder por correo |
| Comentario público / privado | Mensaje público / nota interna, con su fecha original |
| Adjuntos | Se descargan y se guardan en el almacén de adjuntos, con los límites de cantidad, tamaño y tipo de cualquier correo. Uno que no se pudo traer no impide importar el ticket: solo figura en el informe. Las imágenes en línea de un comentario también se importan como adjuntos y cuentan contra los límites después de los archivos que adjuntó el cliente. Una imagen pegada en un comentario se muestra donde estaba; si no se puede ubicar, debajo del texto |

## Paso 2: el archivo de mapeo

Un archivo JSON, obligatorio. Las claves son identificadores de Zendesk (números, entre comillas); los valores, de Tasuke.
El comando rechaza una sección mal escrita o un campo de más, nombrando dónde está el error.

| Sección | Obligatoria | Qué dice |
|---|---|---|
| `brands` | Sí | Cada marca → `productId` (el producto de Tasuke) y `mailboxAddress` (la dirección de su casilla de soporte en Tasuke, o uno de sus alias) |
| `groups` | No | Cada grupo → el id de un equipo de ese producto. Lo que no esté aquí va a la mesa de ayuda del producto |
| `customStatuses` | No | Cada estado personalizado de Zendesk → el id de un estado activo del producto **de la misma categoría**. Si no coincide, el ticket va al estado por defecto de la categoría |
| `priorities` | No | Solo las prioridades que cambian, por ejemplo `"urgent": "HIGH"` |

```json
{
  "brands": {
    "360001234567": {
      "productId": "0192f0c4-7d3e-7c1a-9b2f-1a2b3c4d5e6f",
      "mailboxAddress": "soporte@acme.example.com"
    }
  },
  "groups": {
    "360009876543": "0192f0c4-8a11-7e22-8c33-6f5e4d3c2b1a"
  },
  "customStatuses": {
    "11223344": "0192f0c4-9b44-7f55-9d66-0a1b2c3d4e5f"
  },
  "priorities": {
    "urgent": "HIGH"
  }
}
```

**Los identificadores de Zendesk** se leen con su API, con el mismo token:

```bash
curl -s -u "<correo del administrador>/token:<token>" https://<subdominio>.zendesk.com/api/v2/brands.json
curl -s -u "<correo del administrador>/token:<token>" https://<subdominio>.zendesk.com/api/v2/groups.json
curl -s -u "<correo del administrador>/token:<token>" https://<subdominio>.zendesk.com/api/v2/custom_statuses.json
```

**Los identificadores de Tasuke** se leen en la base de la organización (`tasuke` por defecto), con `mongosh`; cada uno
aparece como `UUID('…')` y en el mapeo va el texto de adentro:

```javascript
db.products.find({}, { name: 1 })
db.teams.find({}, { name: 1, productId: 1, level: 1 })   // level 1: la mesa de ayuda
db.status_catalogs.find({}, { "statuses.id": 1, "statuses.name": 1, "statuses.category": 1, "statuses.archived": 1 })
```

`mailboxAddress` tiene que ser la casilla **conectada de ese producto** (o un alias suyo): si no existe, es de otro
producto o no está conectada, el ticket se rechaza con `unknown_mailbox`. Es la casilla desde la que saldrán sus
respuestas.

## Cómo se corre el comando

```text
import zendesk --organization <id|slug> --mapping <archivo> (--start <fecha ISO> | --created-since <fecha ISO> | --state <archivo>)
               [--state <archivo>] [--include-closed] [--dry-run] [--report <archivo>]
```

| Opción | Qué hace |
|---|---|
| `--organization` | La organización a la que van los tickets: su id o su slug (`default` en una instalación de una sola organización) |
| `--mapping` | El archivo de mapeo |
| `--start` | Primera pasada: lee los tickets que Zendesk **modificó desde esa fecha** (ISO 8601, por ejemplo `2015-01-01` o `2015-01-01T00:00:00Z`) |
| `--created-since` | Primera pasada: importa solo los tickets **creados desde esa fecha** (ISO 8601) y lee la exportación desde ella. Los creados antes quedan fuera (`created_before_start`), también los abiertos. No se combina con `--start`. El archivo de estado la guarda: las pasadas siguientes la heredan y rechazan otra |
| `--state` | Archivo con el cursor de la exportación. Si existe, la pasada sigue desde ese cursor (y `--start` se ignora); al terminar guarda el cursor nuevo, si la ejecución se completó sin tickets fallidos |
| `--include-closed` | También los tickets resueltos y cerrados |
| `--dry-run` | Revisa cada ticket y dice qué pasaría, sin escribir tickets, contactos ni adjuntos (tampoco el archivo de estado). Solo guarda la ejecución y su resultado por ticket |
| `--report` | Archivo JSON con el informe para quien opera |
| `--help` | Muestra el uso y termina con 0 |

Variables de entorno, además de las de la API (`MONGODB_URI` y las demás, que ya tiene el contenedor):

| Variable | Valor |
|---|---|
| `ZENDESK_SUBDOMAIN` | El subdominio de la cuenta (`acme`) |
| `ZENDESK_EMAIL` | El correo del administrador dueño del token |
| `ZENDESK_API_TOKEN` | El token. **Secreto:** nunca se muestra, se registra ni se escribe en el informe |
| `ZENDESK_REQUESTS_PER_MINUTE` | Pedidos por minuto a Zendesk. Por defecto `200`, el límite del plan más bajo (Team); se puede subir hasta el límite del plan (400 Professional, 700 Enterprise). La exportación incremental tiene además su propio límite de 10 por minuto, que el comando respeta solo |

El comando respeta `Retry-After` cuando Zendesk lo pide: espera lo indicado (un minuto si Zendesk no lo dice) y sigue;
después de dos horas seguidas de pausas, la ejecución falla con `RETRIES_EXHAUSTED`. Mientras corre escribe una línea por
evento (`zendesk_import_started`, una por página leída y una por ticket, `zendesk_import_run_finished` con los totales y
`zendesk_import_finished`), con identificadores, códigos y conteos: nunca un correo, un asunto ni un texto.

### La ejecución guardada

Cada vez que se corre, el comando crea una **ejecución** de importación en la base de datos y la avanza ahí mismo, por
lotes, hasta que termina: primero guarda cada página de la exportación como ítems (uno por ticket de Zendesk) y después
importa los ítems del más antiguo al más nuevo. Así la exportación nunca se tiene entera en memoria, y el informe sale de
la ejecución guardada.

- Una organización tiene **una sola ejecución en curso** a la vez, la lance el comando o el panel. Si ya hay una, el
  comando termina con 1 y `the organization already has a Zendesk import run in progress`, sin leer nada de Zendesk; el
  panel tampoco deja iniciar otra mientras corre la del comando.
- El planificador de la API no toma las ejecuciones del comando: solo las avanza el proceso que las creó.
- Las ejecuciones y su resultado por ticket quedan guardados (también los de una prueba con `--dry-run`) y aparecen en
  «Corridas» de la pantalla «Importar desde Zendesk» del panel, con su informe y su descarga en JSON o CSV.
- Una ejecución del comando que pasa **3 horas sin avanzar** (el proceso murió sin poder cerrarla) se cierra sola como
  `FAILED` con `ABANDONED`, y la organización puede empezar otra.
- El resultado por ticket se borra **90 días** después de que termina la ejecución; los totales quedan.

### Códigos de salida

| Código | Significado |
|---|---|
| `0` | La exportación se leyó hasta el final y cada ticket quedó resuelto: importado, actualizado, omitido o rechazado (el informe lista los rechazados y omitidos) |
| `1` | Algo falló: la configuración, el mapeo, la organización, Zendesk o algún ticket. El cursor solo avanza hasta el último punto en que todo lo anterior quedó resuelto; volver a correr retoma desde ahí |
| `64` | Error de uso: falta una opción o un valor no es válido |

### Compose

La imagen no tiene un rol `import`: se corre `node dist/main.js` dentro del contenedor de la API, en una carpeta montada
para el mapeo, el estado y el informe. El contenedor corre con el usuario `node` (uid 1000), que tiene que poder escribir
en ella:

```bash
cd /opt/tasuke
mkdir -p zendesk && cp mapping.json zendesk/ && sudo chown -R 1000:1000 zendesk && chmod 700 zendesk
export ZENDESK_SUBDOMAIN=acme ZENDESK_EMAIL=<correo del administrador>
read -rs ZENDESK_API_TOKEN && export ZENDESK_API_TOKEN   # pegar el token: no queda en el historial de la terminal

docker compose run --rm -v "$PWD/zendesk:/import" \
  -e ZENDESK_SUBDOMAIN -e ZENDESK_EMAIL -e ZENDESK_API_TOKEN \
  api node dist/main.js import zendesk --organization default --mapping /import/mapping.json \
  --start 2015-01-01 --state /import/state.json --report /import/report.json --dry-run
```

`-e NOMBRE` sin valor pasa al contenedor el valor de la terminal, así el token no aparece en la línea de comandos. El
comando corre junto a la API en marcha; no hace falta detenerla.

### Kubernetes

El chart no trae un Job ni valores para la importación. Se corre en un pod temporal con la misma especificación del pod
de la API (imagen, entorno, ServiceAccount, contexto de seguridad), como el Job de
[attachments copy-store](06-cambiar-el-almacen-de-adjuntos.md#pasos-en-kubernetes), pero que espera en lugar de terminar,
para poder copiar los archivos. El sistema de archivos del pod es de solo lectura salvo `/tmp` (64 MiB por defecto,
`tmpVolume.sizeLimit`), que alcanza para el mapeo, el estado y el informe. Requiere `jq`:

```bash
# 1. Las credenciales de Zendesk, en un Secret (zendesk.env con ZENDESK_SUBDOMAIN, ZENDESK_EMAIL y ZENDESK_API_TOKEN).
kubectl create secret generic tasuke-zendesk-import -n tasuke --from-env-file=zendesk.env && shred -u zendesk.env

# 2. El pod temporal: las etiquetas son otras a propósito, para que el Service de la API no le envíe tráfico.
kubectl get deployment tasuke-desk-api -n tasuke -o json | jq '
  {apiVersion: "v1", kind: "Pod",
   metadata: {name: "tasuke-desk-zendesk-import", namespace: .metadata.namespace,
     labels: {"app.kubernetes.io/component": "zendesk-import"}},
   spec: (.spec.template.spec
     | .restartPolicy = "Never"
     | .containers = [.containers[0]
         | .args = ["sleep", "86400"]
         | .envFrom = ((.envFrom // []) + [{secretRef: {name: "tasuke-zendesk-import"}}])
         | del(.ports, .startupProbe, .livenessProbe, .readinessProbe, .lifecycle)])}' \
  | kubectl apply -f -
kubectl wait -n tasuke --for=condition=Ready pod/tasuke-desk-zendesk-import

# 3. El mapeo adentro, el comando, y el informe y el estado afuera.
kubectl exec -i -n tasuke tasuke-desk-zendesk-import -- sh -c 'cat > /tmp/mapping.json' < mapping.json
kubectl exec -n tasuke tasuke-desk-zendesk-import -- node dist/main.js import zendesk --organization default \
  --mapping /tmp/mapping.json --start 2015-01-01 --state /tmp/state.json --report /tmp/report.json --dry-run
kubectl exec -n tasuke tasuke-desk-zendesk-import -- cat /tmp/report.json > report.json
kubectl exec -n tasuke tasuke-desk-zendesk-import -- cat /tmp/state.json > state.json   # después de una pasada real
```

`/tmp` se pierde con el pod: **guardar `state.json` afuera después de cada pasada real**. Para la pasada del corte, si el
pod ya no existe, se crea de nuevo y se copia el estado adentro igual que el mapeo. Al terminar todo:
`kubectl delete pod tasuke-desk-zendesk-import -n tasuke` y `kubectl delete secret tasuke-zendesk-import -n tasuke`.

## Paso 3: prueba sin escribir nada

Correr el comando con `--dry-run` y `--report` (los ejemplos de arriba). La prueba revisa cada ticket con las mismas
comprobaciones que la importación (producto, equipo, casilla, estado, comentarios) y no escribe tickets, contactos,
adjuntos ni el archivo de estado; solo guarda la ejecución y su resultado por ticket.

| Campo del informe | Qué es |
|---|---|
| `runId`, `state` | La ejecución guardada y cómo terminó: `COMPLETED`, `FAILED` o `CANCELLED` |
| `complete` | La ejecución terminó (`COMPLETED`, la exportación se leyó hasta el final) y ningún ticket falló |
| `counts` | `read` (todos los tickets que entregó la exportación, también los que quedaron fuera), `wouldImport` y `wouldUpdate` en una prueba, `imported` y `updated` en una pasada real, y `skipped`, `rejected` y `leftOut` por motivo, `failed` (los que fallaron y los que la ejecución no llegó a intentar) |
| `tickets` | Una línea por ticket de Zendesk (`zendeskId`), en el orden de creación en Zendesk: resultado, número de Tasuke si lo tiene, comentarios escritos o por escribir, motivo |
| `attachmentsSkipped` | Los archivos que no se importaron: ticket, comentario, **nombre del archivo** y motivo (`unavailable`, `empty`, `too_large`, `too_many`, `type_not_allowed`, `macros`: un `.xls` con macros o con contraseña) |
| `sideConversations` | Cuántos tickets tenían conversaciones laterales y cuántas eran (no se importan) |
| `cursor`, `cursorSaved` | El cursor desde el que sigue la próxima pasada (solo si `complete` es `true`) y si se guardó en el archivo de estado |
| `failureReason` | Por qué falló la ejecución, si falló (ver [Motivos de falla](#motivos-de-falla-de-una-ejecución)) |

#### Motivos de falla de una ejecución

Son los mismos para el comando y para el panel:

| `failureReason` | Qué pasó |
|---|---|
| `ZENDESK_UNAUTHORIZED`, `ZENDESK_FORBIDDEN` | Token, correo o permisos: el token se revocó, Zendesk lo borró por no usarlo en 30 días, o el usuario no es administrador |
| `ZENDESK_NOT_FOUND`, `ZENDESK_REJECTED`, `ZENDESK_MALFORMED`, `ZENDESK_TOO_LARGE` | Zendesk no encontró la cuenta, rechazó un pedido o respondió algo que no se pudo leer |
| `ZENDESK_UNAVAILABLE` | Zendesk no estuvo disponible |
| `RETRIES_EXHAUSTED` | Zendesk siguió sin responder (también después de dos horas seguidas de pausas), o un error del lado de Tasuke |
| `CONNECTION_UNAVAILABLE` | La ejecución no encontró la conexión con Zendesk: en el panel, la cuenta se desconectó o la migración terminó mientras corría |
| `MAPPING_INVALID` | El mapeo guardado no es uno que una ejecución pueda leer; en el panel, guardarlo de nuevo |
| `WRITE_REFUSED` | La base de datos rechazó guardar la ejecución por un motivo que reintentar no cambia |
| `ABANDONED` | Pasó 3 horas sin avanzar y ningún proceso la tenía tomada: el comando murió sin cerrarla, o los lotes de una corrida del panel murieron una y otra vez sin avanzarla |

Motivos que hay que revisar antes de seguir:

| Dónde | Motivo | Qué hacer |
|---|---|---|
| `leftOut` | `unmapped_brand` | Falta esa marca en `brands`, si se quería importar. Solo se cuenta: no tiene fila en `tickets` |
| `leftOut` | `created_before_start` | Creado antes de `--created-since`: no se importa. Solo se cuenta: no tiene fila en `tickets` |
| `leftOut` | `not_open`, `deleted`, `unknown_status`, `gone` | Resuelto o cerrado y nunca importado (sin `--include-closed`), eliminado, con un estado desconocido o ya inexistente en Zendesk: no se importa |
| `rejected` | `unknown_product`, `unknown_team`, `unknown_mailbox`, `unmapped_status` | Corregir el mapeo, o el producto en Tasuke (casilla conectada, un estado de esa categoría) |
| `rejected` | `requester_without_email` | El solicitante no tiene correo en Zendesk: no se puede importar |
| `rejected` | `no_comments`, `invalid_data` (con `field`) | Datos de Zendesk que Tasuke no acepta; el campo dice cuál |
| `skipped` | `answered_in_tasuke`, `not_modifiable`, `unchanged`, `open_escalations` | Solo en una segunda pasada: ver el paso 5 |

Los tickets de `unmapped_brand` y `created_before_start` no tienen fila en `tickets` del informe; suman en
`counts.read` y `counts.leftOut`. Los contadores pueden contar más de una vez un ticket que se modificó durante la
recolección.

**Lo que la prueba no ve:** no resuelve los contactos, así que un ticket cuyo correo de usuario final Tasuke no acepta
aparece como `would_import` y la pasada real lo rechaza con `invalid_data` y `field: contact`.

## Paso 4: primera pasada, días antes del corte

Una importación completa mientras se sigue atendiendo en Zendesk: el mismo comando sin `--dry-run`, con `--start` y
`--state`. La exportación incremental de Zendesk lee los tickets **modificados** desde `--start`: para no dejar afuera un
ticket abierto que nadie tocó en mucho tiempo, usar una fecha anterior a la creación de la cuenta de Zendesk.

- **Con `--created-since <fecha>`** en lugar de `--start`, la pasada lee la exportación desde esa fecha e importa solo
  los tickets creados desde ella: en una cuenta con años de historial termina mucho antes, pero **los tickets creados
  antes quedan en Zendesk**, también los abiertos. El archivo de estado guarda la fecha (`createdSince`) y el corte la
  usa solo; pasar otra fecha, o agregarla a un estado que no la tiene, se rechaza.
- Al terminar, el archivo de estado guarda el cursor. **No borrarlo ni editarlo:** la pasada del corte sigue desde ahí.
- Los tickets aparecen en el panel con su número nuevo. Para encontrar uno por su número de Zendesk, escribir en la
  búsqueda `zendesk 12345` (también vale `Zendesk #12345`); el encabezado del ticket muestra «Zendesk #12345».
- Un ticket rechazado **también mueve el cursor**: la pasada siguiente no lo vuelve a leer salvo que cambie en Zendesk.
  Después de corregir el mapeo, se reimporta con una pasada con `--start` (una fecha anterior al ticket) **sin** el
  archivo de estado del corte, o con otro: la pasada no duplica lo que ya se importó.
- Si un ticket falló (`failed` o `not_attempted`), la pasada no guarda el cursor: basta con volver a correr el mismo
  comando, que sigue desde el cursor anterior.
- Los archivos de `attachmentsSkipped` hay que recuperarlos a mano desde Zendesk si hacen falta.

Volver a correr es seguro en cualquier momento: un ticket ya importado nunca se duplica.

## Paso 5: el corte

### 1. La pasada incremental

El mismo comando, ahora solo con `--state` (y `--report`). Trae los tickets nuevos y, en los ya importados, agrega solo
los comentarios nuevos y actualiza el estado, la prioridad y el asunto. Un ticket importado se deja como está cuando:

| Motivo en `skipped` | Por qué |
|---|---|
| `answered_in_tasuke` | Alguien ya escribió en él desde Tasuke (una respuesta o una nota): desde ahí Tasuke es la fuente de verdad |
| `not_modifiable` | Está cerrado o descartado en Tasuke |
| `unchanged` | No cambió en Zendesk |
| `open_escalations` | Se resolvió en Zendesk, pero en Tasuke tiene derivaciones abiertas: no se resuelve mientras sigan abiertas (regla de oro 6). Cerrarlas o resolverlo en Tasuke; una pasada posterior también lo actualiza |

Un ticket que se resolvió o cerró en Zendesk después de la primera pasada **se actualiza en esta**, aunque no se use
`--include-closed`: pasa al estado resuelto o cerrado y suma los comentarios nuevos (salvo los motivos de la tabla). Un
ticket resuelto o cerrado que la primera pasada no importó sigue fuera (`leftOut: not_open`) y no se le piden sus
comentarios a Zendesk. La prueba (`--dry-run`) predice lo mismo: `would_update` para el primero y `not_open` para el
segundo.

Desde que termina esta pasada, se deja de responder en Zendesk.

### 2. La casilla de soporte

Las respuestas de los clientes tienen que llegar a la casilla de Tasuke, no a Zendesk. Tasuke guardó los `Message-ID` de
los correos que Zendesk envió con cada comentario, así que una respuesta a un correo viejo de Zendesk se hila en el
ticket importado, sin importar cuánto tiempo pasó.

| La dirección de soporte | Qué hacer en el corte |
|---|---|
| **De dominio propio** (`soporte@acme.example.com`, una cuenta de Google Workspace) | Quitar el reenvío de esa casilla hacia Zendesk, para que el correo quede en la casilla que Tasuke lee. Si estaba en **Solo lectura**, pasarla a **Activa** ([casilla](../13-instalacion/07-gmail-y-slack.md#3-en-tasuke)). Las respuestas a correos de Zendesk ya van a esa dirección |
| **Alojada en Zendesk** (`soporte@acme.zendesk.com`) | Los clientes responden a Zendesk: configurar en Zendesk un reenvío de ese correo a la casilla de Tasuke y **mantener la cuenta de Zendesk activa** mientras queden clientes respondiendo a esos correos. El reenvío tiene que conservar las cabeceras `In-Reply-To` y `References` del mensaje original; si no, la respuesta abre un ticket nuevo. Las respuestas que Tasuke envía salen desde la casilla de Tasuke, así que la conversación sigue allí |

Comprobar con un correo de prueba: responder desde una cuenta propia a un correo viejo de Zendesk de un ticket importado
abierto; en menos de un minuto aparece en ese ticket, no como uno nuevo.

Una respuesta a un correo que no se pudo vincular abre un ticket nuevo, como cualquier correo; la mesa de ayuda lo
relaciona con el original. Para mover cada conversación al hilo de Tasuke, un agente puede responder los tickets abiertos
después del corte (una respuesta normal, o la respuesta común de [ADR-0076](../adr/0076-respuesta-comun-a-tickets-relacionados.md) entre tickets relacionados); el importador nunca envía nada.

## Resincronizar los comentarios ya importados

Un ticket importado antes de [ADR-0105](../adr/0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) muestra
sus comentarios con el espacio en blanco tal como venía de Zendesk y sin las imágenes pegadas en el texto. Una nueva
pasada de importación no lo corrige, porque solo agrega los comentarios que faltan. Para eso está `--resync`
([ADR-0106](../adr/0106-resincronizacion-de-comentarios-ya-importados-desde-zendesk.md)): vuelve a escribir esos
comentarios como los escribe hoy una importación, con sus imágenes en su lugar.

```text
import zendesk --resync --organization <id|slug> --mapping <archivo> [--dry-run] [--report <archivo>]
```

- **La conexión es la de la importación:** las variables `ZENDESK_*` y el archivo de mapeo. No usa el token guardado en
  el panel ni crea una ejecución: no aparece en «Corridas», no cuenta como una importación completa ni mueve el cursor
  del corte. También sirve después de «Terminar migración». No se combina con `--start`, `--created-since`, `--state`
  ni `--include-closed` (termina con `64`).
- **Qué tickets toma:** los importados desde Zendesk que nadie respondió en Tasuke (todos sus mensajes son importados) y
  que no están cerrados, en triage ni descartados. Los demás quedan como están y el informe dice por qué
  (`answered_in_tasuke`, `not_modifiable`). Las dos condiciones se vuelven a comprobar al escribir.
- **Qué cambia:** solo el texto y el formato de los mensajes importados y sus imágenes en línea, que se descargan y
  quedan como adjuntos del mensaje; su retención cuenta desde ese momento. Los archivos que el mensaje ya tenía cuentan
  para el límite de archivos y de tamaño de un mensaje. Nunca cambia el estado, la prioridad, el asignado ni el resto del
  ticket; el extracto sigue al primer mensaje. No registra eventos: ninguna integración, notificación ni automatización
  reacciona.
- **Primero, la prueba:** con `--dry-run` lee Zendesk y dice qué cambiaría (`would_resync`, cuántos mensajes y cuántas
  imágenes intentaría descargar), sin descargar archivos ni escribir nada. Aplica los mismos límites de un mensaje que la
  pasada real, con el tamaño que declara Zendesk: una imagen que no cabe figura en `attachmentsSkipped` (`too_many` o
  `too_large`) y no cuenta como un cambio.
- **Se puede volver a correr:** cada mensaje guarda la versión del importador que lo escribió y se toma una sola vez.
  Otra pasada, o una después de un corte, no vuelve a pedir a Zendesk los tickets ya resincronizados, no descarga las
  imágenes otra vez ni duplica adjuntos. Ctrl+C (`SIGINT`) o `SIGTERM` la detienen entre un ticket y el siguiente.
- **Lo que falta en Zendesk:** un ticket que ya no está queda igual y figura como `skipped` con `not_found`. Un
  comentario que ya no está deja su mensaje como estaba, figura en `commentsNotFound` y una pasada posterior lo vuelve
  a intentar.
- **Cuándo se detiene antes del final:** el informe lo dice en `stopped`. `INTERRUPTED` es Ctrl+C o `SIGTERM`;
  `ZENDESK_UNAUTHORIZED` y `ZENDESK_FORBIDDEN`, que Zendesk rechazó las credenciales o los permisos;
  `ZENDESK_UNAVAILABLE`, que Zendesk no respondió después de los reintentos; `STORE_UNAVAILABLE`, que la base de datos no
  respondió al leer los tickets importados. Igual escribe el informe con los tickets que alcanzó a tratar y termina con
  1; los cuatro últimos dejan además una línea `zendesk_resync_stopped` con el código. Una falla de Zendesk que es solo
  de un ticket no la detiene: ese ticket figura como `failed` con su código y la pasada sigue con el siguiente. Lo
  mismo pasa si la base de datos falla mientras se trata un ticket: ese ticket queda `failed` y la pasada sigue. Volver
  a correrla es seguro, porque cada mensaje recuerda la versión del importador con que se escribió.

El informe (`--report`) tiene `mode: "resync"`, los totales (`counts`) y una línea por ticket con su id de Zendesk, su
número en Tasuke, el resultado (`resynced`, `unchanged`, `skipped`, `would_resync` o `failed`), el motivo o el código de
error, cuántos mensajes se reescribieron y cuántas imágenes se agregaron. `attachmentsSkipped` lista los archivos que no
se guardaron, con su motivo. Igual que el informe de la importación, solo lleva ids, códigos, cantidades y nombres de
archivo: nunca una dirección, un asunto ni un texto. En la salida queda una línea por ticket (`zendesk_resync_ticket`) y
otra con los totales (`zendesk_resync_finished`).

| Código | Significado |
|---|---|
| `0` | Llegó al último ticket y ninguno falló (el informe lista los omitidos) |
| `1` | Algún ticket falló, la pasada se interrumpió o Zendesk la detuvo. Volver a correrla sigue con lo que quedó pendiente |
| `64` | Error de uso: falta una opción, se combinó con una opción de la importación o se usó `--files` sin `--resync` |

### Recuperar los archivos que no se descargaron (`--files`)

Hasta la 0.8.2 ninguna descarga de un archivo de Zendesk funcionó: Zendesk respondía `406` y cada archivo quedó en el
informe como `unavailable`. La importación y `--resync` no los vuelven a pedir, porque dan cada mensaje por terminado.
`--files` los recupera ([ADR-0109](../adr/0109-recuperacion-de-los-archivos-de-los-comentarios-importados-desde-zendesk.md)).

```text
import zendesk --resync --files --organization <id|slug> --mapping <archivo> [--dry-run] [--report <archivo>]
```

- **Cuándo usarla:** después de actualizar desde una versión anterior a la 0.8.2, si con esa versión se corrió una
  importación (desde el panel o con `import zendesk`) o una resincronización. Basta con una corrida completa; volver a
  correrla solo reintenta lo que siguió sin estar disponible.
- **Qué tickets toma:** los mismos que `--resync`, y deja fuera los mismos (`answered_in_tasuke`, `not_modifiable`). A
  diferencia de `--resync`, pide a Zendesk cada ticket que toma, porque solo Zendesk sabe qué archivos tiene cada
  comentario: tarda más.
- **Qué cambia:** a cada mensaje importado, de cualquier versión del importador, le agrega los archivos de su comentario
  que no tiene, primero los adjuntos y después las imágenes en línea. Cada archivo guardado recuerda su id de Zendesk, y
  así se sabe cuáles tiene un mensaje. Los archivos que el mensaje ya tiene cuentan para el límite de archivos y de tamaño
  de un mensaje. El texto se vuelve a escribir como lo escribe hoy una importación, con las imágenes en su lugar. Un
  archivo vencido cuenta como presente: no se vuelve a descargar ni vuelve al texto. Un mensaje al que no le falta nada
  no cambia. Un mensaje de una versión anterior del importador se resincroniza además como con `--resync`. No registra
  eventos, igual que `--resync`.
- **Un mensaje que no toma:** si tiene algún archivo guardado sin su id de Zendesk (los que guardó la 0.8.2 antes de este
  cambio), no hay forma de saber cuáles tiene. Queda como está y su comentario figura en `commentsWithUntrackedFiles`. Así
  nunca se duplica un archivo; lo que le falte se recupera a mano.
- **Primero, la prueba:** con `--dry-run` lista en `attachmentsAdded` los archivos que agregaría, sin descargar ni
  escribir nada. Aplica los límites con el tamaño que declara Zendesk: un archivo que no cabe figura en
  `attachmentsSkipped`.
- **Se puede volver a correr:** un archivo que sigue sin estar disponible figura en `attachmentsSkipped` y la corrida
  siguiente lo vuelve a intentar. Una corrida después de otra completa no descarga nada.
- **Hasta la 0.9.0, un archivo de un comentario cuyo autor no es nadie en Tasuke hacía fallar el ticket:** el ticket
  figuraba como `failed` y no se guardaba ninguno de sus archivos. Desde la 0.9.1 se guardan: volver a correr
  `--resync --files` después de actualizar los recupera.

El informe es el de `--resync` con estos agregados: `files: true`; `counts.files`; en cada ticket, `files` (los archivos
adjuntos agregados; `images` cuenta las imágenes en línea) y `commentsWithUntrackedFiles`; y `attachmentsAdded`, con el id
de Zendesk del ticket y del comentario y el nombre de cada archivo agregado. Igual que el resto del informe, solo lleva
ids, códigos, cantidades y nombres de archivo. Los códigos de salida son los de la tabla anterior.

## Límites

- **Memoria:** la exportación no se lee entera en memoria; se guarda por páginas en la base de datos y los tickets se
  importan por lotes. Con `--include-closed` en una cuenta grande la pasada solo tarda más.
- **Interrumpir el comando cancela la ejecución:** con Ctrl+C (`SIGINT`) o `SIGTERM` (lo que mandan `docker stop` y
  Kubernetes al borrar el pod) el comando deja terminar el lote en curso (hasta 30 segundos; una segunda señal deja de
  esperar), pide cancelar la ejecución, la cierra como `CANCELLED`, escribe el informe y termina con 1 sin guardar el
  cursor. Si el lote no termina a tiempo, la ejecución queda en curso con la cancelación pedida y la línea
  `zendesk_import_interrupted` lo dice con `finished=false`. Un proceso matado sin señal (`SIGKILL`, el nodo que se cae)
  deja la ejecución en curso y la organización no puede empezar otra hasta que se cierre sola como `ABANDONED`, a las 3
  horas sin avanzar: en Kubernetes, dar al pod un `terminationGracePeriodSeconds` de al menos 40.
- **Duración:** cada ticket se pide además por su id, con sus comentarios y las notificaciones de cada uno, así que manda
  el límite por minuto del plan. Con 400 pedidos por minuto, unos 100 000 tickets llevan del orden de 8 a 10 horas; con solo los
  abiertos, una fracción de eso.
- **El aviso de derivación de [ADR-0053](../adr/0053-aviso-al-cliente-al-derivar.md) no sale en un ticket importado**
  hasta que el cliente escriba por correo a Tasuke: no hay un correo del cliente recibido por Tasuke al que responder.
- **Los relojes de SLA no son retroactivos:** un ticket importado arranca sin relojes; el siguiente mensaje del cliente
  los arranca como en cualquier ticket.
- **El token de API tiene fecha de vencimiento:** Zendesk borra un token sin uso en 30 días y todos dejan de funcionar el
  2027-04-30 (ver el [paso 1](#paso-1-preparar-tasuke-y-zendesk)). La conexión por OAuth está pendiente.
- **Verificación pendiente contra una cuenta real:** algunos detalles de Zendesk que el ADR lista en «Verificación
  pendiente» (cuánto conserva Zendesk los registros de notificaciones, la forma exacta de sus `Message-ID`) no están
  confirmados. Hacer la prueba y una primera pasada con días de margen, y probar el hilado con el correo de prueba del
  paso 5 antes de cambiar la casilla.

## Lo que necesita la instalación para el panel

La importación desde el panel corre en la API, en segundo plano. Quien opera la instalación se asegura de que:

| Qué | Por qué | Cómo se comprueba |
|---|---|---|
| **Clave maestra de secretos** (`SECRET_SEALING_KEYS`, `SECRET_SEALING_ACTIVE_KEY_ID`; [Arranque y verificación](../13-instalacion/04-arranque-y-verificacion.md)) | El token de Zendesk se guarda sellado con ella. Sin clave, conectar responde `SECRET_SEALING_NOT_CONFIGURED`. Perder la clave es perder el token guardado: el administrador tiene que conectar de nuevo | Conectar Zendesk desde el panel funciona |
| **Planificador de tareas encendido** en algún proceso de la API (`SCHEDULER_ENABLED`, `true` por defecto) | Las corridas del panel avanzan por lotes con la tarea `ticketing.zendesk-import-run`, y la limpieza y el control de corridas abandonadas también son tareas. Sin planificador, una corrida queda «En cola» | La alerta «Scheduler atrasado» de [Salud y métricas](04-salud-y-metricas.md) no salta |
| **Salida HTTPS a `*.zendesk.com`** desde los procesos de la API | La API habla con `https://<subdominio>.zendesk.com` de cada organización. En el modo `hosted`, la de cada organización que importe | Desde el contenedor de la API, `https://<subdominio>.zendesk.com` responde |

Cada proceso de la API corre **una corrida de importación a la vez** (las de varias organizaciones se turnan), y cada
conexión tiene su propio límite de pedidos por minuto, que elige el administrador al conectar (200 por defecto). Las
corridas del panel sobreviven a un reinicio o una actualización de la API: el lote en curso se repite sin duplicar.

## Datos personales

- Las credenciales de Zendesk del comando viven solo en el entorno del proceso (en Kubernetes, en un Secret que se borra
  al terminar); nunca en el mapeo, el informe ni los logs. Las del panel se guardan selladas con la clave maestra y se
  borran al terminar la migración.
- El informe y el archivo de estado se escriben con permisos `0600` (solo los lee quien corrió el comando). El informe
  contiene nombres de archivos de clientes (`attachmentsSkipped`): guardarlo como un dato personal y borrarlo cuando ya no
  haga falta.
- La ejecución guardada tiene, por ticket, el resultado del informe: identificadores, códigos y conteos, y aparte los
  nombres de los archivos que no se importaron. Ese detalle se borra a los 90 días de que termina la ejecución; los
  totales quedan.
- Las líneas que escribe el comando llevan solo identificadores (de Zendesk y de Tasuke), códigos y conteos.
- El importador no publica nada en Slack, Linear ni avisos internos.

## Errores comunes

| Síntoma | Causa | Qué hacer |
|---|---|---|
| Termina con 64 y muestra el uso | Falta `--organization`, `--mapping`, o `--start`/`--created-since`/`--state`; se pasaron `--start` y `--created-since` juntos; una fecha no es ISO 8601 | Revisar las opciones |
| `import zendesk: invalid or missing environment variables: …` | Falta una variable `ZENDESK_*` o tiene un valor inválido | Pasarla al contenedor (`-e`, o el Secret en Kubernetes) |
| `import zendesk: The Zendesk mapping file is invalid: /brands/… (…)` | Una sección o un campo del mapeo está mal | Corregir lo que nombra (un id de Zendesk no numérico, un id de Tasuke que no es un UUID, una dirección inválida) |
| `the state file does not exist yet: the first run needs --start or --created-since` | Se pasó `--state` con un archivo que todavía no existe, sin `--start` ni `--created-since` | Primera pasada: agregar una de las dos |
| `--created-since differs from the cutoff the state file keeps` o `the state file was saved without --created-since` | La pasada sigue desde un estado con otra fecha de creación, o sin ninguna | Quitar `--created-since`: la pasada usa la del estado |
| `--created-since is in the future` | La fecha es posterior a ahora | Usar una fecha pasada |
| `there is no organization with that id or slug` | `--organization` no corresponde a ninguna organización | En una sola organización, `default` |
| Termina con 1 y `failureReason` es `ZENDESK_UNAUTHORIZED` o `ZENDESK_FORBIDDEN` | Token, correo o subdominio equivocados, o el usuario no es administrador | Revisar las variables y el token |
| `the organization already has a Zendesk import run in progress` | Otra ejecución de la organización está en curso (otra pasada del comando o una lanzada desde el panel) | Esperar a que termine |
| `EACCES` al escribir el informe o el estado (Compose) | La carpeta montada no es del usuario 1000 | `sudo chown -R 1000:1000 zendesk` |
| Todos los tickets rechazados con `unknown_mailbox` | La casilla del producto no está conectada, o `mailboxAddress` no es su dirección ni un alias | Conectarla, o corregir el mapeo |
