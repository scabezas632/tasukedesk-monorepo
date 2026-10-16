---
# Published on the documentation site by apps/site (Starlight).
title: "Operación de la instalación autohospedada (piloto)"
description: "Actualizar, respaldar, restaurar, revisar logs, salud y diagnóstico de una instalación autohospedada de Tasuke Desk."
slug: guias/operacion
sidebar:
  order: 2
  label: Operación
---

# 14 — Operación de la instalación autohospedada (piloto)

Cómo actualizar, respaldar, restaurar y vigilar una instalación hecha con [13](13-instalacion.md). Todos los comandos
se ejecutan en la carpeta del kit en el servidor (por ejemplo `/opt/tasuke`). Una instalación en Kubernetes
(EKS con MongoDB Atlas) se actualiza, respalda y vigila como dice [15](15-despliegue-en-kubernetes.md); las reglas de
las migraciones de datos de «Actualizar» valen para las dos.

## Qué hay que cuidar

| Qué | Dónde | Respaldo |
|---|---|---|
| Base de la organización (`tasuke`) | Volumen `mongo-data` | `scripts/backup.sh` |
| Directorio (`tasuke_directory`: organización, identidades, sesiones del panel; ADR-0030 §3) | Volumen `mongo-data` | `scripts/backup.sh` |
| Configuración y secretos (`.env`, `api.env`, `panel.env`) | Carpeta del kit | Gestor de secretos, aparte de los respaldos de la base |
| Claves generadas de la instalación (`api.secrets.env`, `panel.secrets.env`, [ADR-0052](adr/0052-instalacion-sin-friccion.md)) | Carpeta del kit (las escribe `scripts/init.sh` una sola vez) | Gestor de secretos, aparte de los respaldos de la base. **Sin copia no se recuperan** |
| Configuración del replica set | Volumen `mongo-config` | No hace falta: se recrea |
| Certificados TLS | Volúmenes `caddy-data` y `caddy-config` | No hace falta: Caddy los vuelve a pedir |

Una instalación con otro `TASUKE_DATABASE` usa `<nombre>` y `<nombre>_directory`. En el modo `single` no hay bases
por organización (ADR-0030 §2): las dos bases son todos los datos.

## Actualizar

**Migraciones de datos.** Cada versión trae sus migraciones de datos: código que transforma los datos existentes al
formato nuevo. Se aplican **solo hacia adelante** (no hay "deshacer"; volver atrás es restaurar el respaldo) y cada base
guarda en su colección `migrations` cuáles se aplicaron, cuándo, cuánto tardaron y con qué versión (`TASUKE_VERSION` de
la imagen). Se aplican al directorio (`tasuke_directory`) y a cada ubicación de datos de organizaciones (la base
`tasuke` y, en una instalación con bases por organización, cada una de ellas).

- **Por defecto la API las aplica al arrancar**, antes de atender: si alguna falla, la API no arranca (el contenedor
  termina y el log dice `migration_failed id=… location=…`). Con `MIGRATIONS_AUTO_RUN=false` en `api.env` la API no
  las aplica: hay que correrlas como paso propio.
- **Una sola instancia migra a la vez**: un candado con vencimiento en el directorio. Otra instancia que arranca mientras
  tanto espera (hasta 10 minutos) y después sigue sin nada pendiente, o termina con
  `MigrationLockTimeoutError`. Si la instancia que migraba muere, el candado vence al minuto.
- **Vuelta atrás detectada:** si una base registra una migración que la versión que arranca no conoce (la corrió una
  versión más nueva), la API y `migrate` se niegan a arrancar (`MigrationDowngradeError`, con los ids). Lo correcto es
  restaurar el respaldo tomado antes de actualizar. `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual: solo si las notas
  de versión dicen que la versión anterior lee bien esos datos.
- Una base de organización creada después del último arranque recibe las migraciones de la versión en el siguiente
  arranque (o `migrate`); como son idempotentes, sobre datos ya actuales no cambian nada.

Procedimiento:

1. Leer las [notas de versión](17-notas-de-version.md) de la versión nueva (pasos manuales, si los hay; no se saltean
   versiones que los tengan). Desde 0.1.0: [Actualizar desde 0.1.0](17-notas-de-version.md#actualizar-desde-010).
2. Respaldar la base (`sh scripts/backup.sh`) y copiar la configuración actual.
3. Elegir la versión nueva ([16](16-versiones-y-publicacion.md)) y, si se quiere, verificar su firma
   ([16 §Verificar](16-versiones-y-publicacion.md#verificar)). Si las imágenes se construyen desde el código, construirlas
   ahora ([13](13-instalacion.md#construir-las-imágenes-desde-el-código)).
4. Actualizar los archivos del kit (`compose.yaml`, `Caddyfile`, `mongo/`, `scripts/`) con los de la misma versión, y
   comparar los ejemplos (`diff` entre los `*.example` viejos y nuevos) para agregar variables nuevas a `.env`,
   `api.env` y `panel.env`.
5. Cambiar `TASUKE_VERSION` en `.env` y descargar las imágenes nuevas con el servicio todavía en marcha:
   `docker compose pull api panel` (con el token de [13 §1](13-instalacion.md#1-imágenes); si venció, `docker login`
   otra vez).
6. Migrar como paso propio, con la API vieja detenida para que nada escriba mientras tanto:

   ```bash
   docker compose stop api panel
   docker compose run --rm api migrate     # aplica las pendientes y termina; código 0 si todo salió bien
   ```

   (Con `MIGRATIONS_AUTO_RUN` en `true` este paso puede omitirse: el arranque del paso 7 hace lo mismo. Hacerlo aparte
   deja ver el resultado antes de abrir el servicio.)
7. Aplicar: `docker compose up -d --wait`. El Compose recrea solo los servicios que cambiaron.
8. Verificar con la lista de [13](13-instalacion.md#8-verificación).

**Si una migración falla** (paso 6 o 7): la API no arranca y el log nombra la migración y la base. Las migraciones
anteriores a la que falló quedan registradas; la que falló no. No volver a la versión anterior sobre esos datos: o se
corrige la causa (espacio en disco, la base caída) y se repite el paso 6, que retoma desde la que falló, o se restaura
el respaldo del paso 2 (`sh scripts/restore.sh <carpeta>`) y se vuelve a la versión anterior (`TASUKE_VERSION`).

**Volver atrás:** poner la versión anterior en `TASUKE_VERSION` de `.env`, restaurar el respaldo del paso 2 y
`docker compose up -d --wait`. Sin restaurar, la versión anterior se niega a arrancar si la nueva aplicó migraciones
que ella no conoce (ver arriba).

**MongoDB y Caddy:** el Compose fija la serie (`mongo:8.2`, `caddy:2.11-alpine`); los parches de seguridad se toman con
`docker compose pull mongo caddy && docker compose up -d --wait`. Pasar a otra serie de MongoDB (por ejemplo 8.3) es
un cambio del kit con su propio procedimiento (compatibilidad de versión de la base), nunca un `pull`.

## Respaldo

`scripts/backup.sh` deja una carpeta `backups/tasuke-<fecha UTC>/` con un archivo comprimido por base
(`tasuke.archive.gz` y `tasuke_directory.archive.gz`, formato de `mongodump --archive --gzip`) y un `MANIFEST`, legible
solo por su dueño:

```bash
sh scripts/backup.sh                     # o: sh scripts/backup.sh /ruta/de/la/carpeta
```

- **Detiene la API mientras copia** (segundos en un piloto) para que las dos bases queden en el mismo punto, y la
  vuelve a arrancar siempre al terminar: con éxito, con error o interrumpido (Ctrl+C, `kill`, cierre de la sesión).
  Mientras tanto el panel muestra errores y el widget no responde.
- **Solo una carpeta con `MANIFEST` es un respaldo.** Cada archivo se escribe con un nombre temporal (`*.partial`), se
  comprueba que el gzip esté completo (`gzip -t`) y recién entonces toma su nombre; el `MANIFEST` se escribe al final,
  con la base, la fecha, la imagen de la API y el tamaño y el SHA-256 de cada archivo. Una copia que falla o se
  interrumpe borra sus archivos parciales y avisa `backup: NOT completed`; el script termina con error y
  `restore.sh` rechaza cualquier carpeta sin `MANIFEST` válido.
- No escribe en una carpeta que ya tiene archivos.
- Usa el usuario administrador de MongoDB con las variables del propio contenedor (`mongo/root-tool.sh`): la contraseña
  llega a `mongodump` en un archivo temporal dentro del contenedor, nunca en una línea de comandos (la lista de
  procesos del servidor las muestra) ni en el historial de la consola.
- **Los respaldos tienen datos personales** (contactos, mensajes): cifrarlos antes de sacarlos del servidor (por
  ejemplo con `age` o `gpg`), guardarlos fuera del servidor y definir cuántos se conservan.
- **Los secretos van aparte.** Un respaldo sin `SECRET_SEALING_KEYS` no permite abrir los secretos de cliente sellados
  en la base (habría que volver a cargarlos), y uno sin `AGENT_TOKEN_SIGNING_KEY` obliga a todos a volver a ingresar.
  Guardar `.env`, `api.env`, `panel.env`, `api.secrets.env` y `panel.secrets.env` en el gestor de secretos y
  actualizarlos cuando cambien; nunca junto a los archivos de la base. Las claves generadas (ADR-0052) no se pueden
  volver a generar iguales: `scripts/init.sh` crea claves **nuevas** si falta el archivo, y con un llavero nuevo los
  secretos sellados de la base quedan ilegibles. Para exportarlas basta copiar los dos archivos (por ejemplo
  `tar czf - api.secrets.env panel.secrets.env | age -r <clave pública> > claves-tasuke.tar.gz.age`).
- **En Kubernetes**, las claves generadas por el chart viven en el Secret `<release>-generated` del espacio de nombres
  ([15](15-despliegue-en-kubernetes.md)). Exportarlo y guardarlo cifrado en el gestor de secretos:
  `kubectl get secret <release>-generated -n <ns> -o yaml > tasuke-generated.yaml` (luego cifrarlo y borrar la copia
  en claro). Para restaurarlo antes de una reinstalación: `kubectl apply -f tasuke-generated.yaml`. Si se borra y no
  hay copia, el chart se niega a actualizar en vez de generar claves nuevas sin avisar.
- Programarlo, por ejemplo con cron del servidor:
  `0 3 * * * cd /opt/tasuke && sh scripts/backup.sh >> /var/log/tasuke-backup.log 2>&1`.

Sin el script, el equivalente por base es (sin `MANIFEST`: `restore.sh` no lo acepta, se restaura a mano con
`mongorestore`):

```bash
docker compose stop api
docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongodump --quiet --db tasuke --archive --gzip > tasuke.archive.gz
docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongodump --quiet --db tasuke_directory --archive --gzip > tasuke_directory.archive.gz
gzip -t tasuke.archive.gz tasuke_directory.archive.gz
docker compose start api
```

## Restauración

```bash
sh scripts/restore.sh backups/tasuke-20261011T221655Z
```

El script:

1. Rechaza la carpeta si no tiene un `MANIFEST` completo, si el respaldo es de otro `TASUKE_DATABASE` o si algún
   archivo no coincide con su tamaño y su SHA-256 del `MANIFEST` o no es un gzip completo (respaldo inconcluso,
   dañado o modificado). En ese caso no toca nada.
2. Arranca MongoDB si hace falta, detiene la API y el panel y reemplaza las dos bases, una después de la otra
   (`mongorestore --drop --stopOnError`: las colecciones de esas bases que no están en el respaldo se conservan, las
   que están se reemplazan enteras).
3. Vuelve a levantar todo esperando que esté sano. Los usuarios de MongoDB no se tocan: son los de la instalación donde
   se restaura.

**No es atómico entre las dos bases.** Si la restauración de una base falla, el script se detiene con
`restore: FAILED while restoring <base> (already restored: …)`, avisa que las bases pueden haber quedado inconsistentes
entre sí y deja la API y el panel detenidos para que nada trabaje sobre datos mezclados. Corregir la causa (espacio en
disco, MongoDB caído) y volver a ejecutar el mismo comando: es seguro repetirlo, cada colección se reemplaza entera.

**En un servidor nuevo** (pérdida del servidor): instalar con [13](13-instalacion.md) usando **los mismos** `.env`,
`api.env`, `panel.env`, `api.secrets.env` y `panel.secrets.env` del gestor de secretos (el mismo `TASUKE_DATABASE` y
las mismas claves; copiarlos al kit **antes** de `scripts/init.sh`, que entonces no genera nada), sin el paso 7
(primer arranque), copiar la carpeta del respaldo y ejecutar `sh scripts/restore.sh <carpeta>`: arranca primero solo
MongoDB, así la API nunca crea una organización ni un administrador nuevos antes de la restauración.

### Simulacro probado

Ejecutado el 2026-10-11 sobre una instalación de prueba completa (las imágenes del repositorio, este Compose con
nombres `.localhost` y secretos generados para la prueba):

1. Con la instalación sana, se insertó un documento marcador en `tasuke.restore_drill` (la base tenía 18 colecciones,
   el directorio 8 y un agente, el administrador inicial).
2. `sh scripts/backup.sh`: dos archivos (3,9 kB y 1,2 kB).
3. `docker compose down -v`: contenedores y volúmenes borrados.
4. `docker compose up -d --wait mongo`: base vacía (0 marcadores, 0 agentes).
5. `sh scripts/restore.sh backups/tasuke-…`: terminó en 23 s.
6. Resultado: 1 marcador, 1 agente, 8 colecciones en el directorio, `/v1/health/ready` 200, el panel 200 en `/login` y
   la API registró `default_tenant_already_present` y `bootstrap_admin_already_present` (no creó datos nuevos).

Segundo simulacro, el mismo día, con los scripts que escriben y comprueban el `MANIFEST` (contraseña de root con
comilla y espacio):

1. Respaldo completo: dos archivos y el `MANIFEST`; la API volvió a `healthy`.
2. Respaldo interrumpido con `kill -TERM` a mitad del volcado (2,1 MB escritos de una base de 200 000 documentos):
   el script terminó con 143, borró los parciales, la API volvió a arrancar y `restore.sh` rechazó la carpeta.
3. Un archivo truncado en una copia del respaldo: `restore.sh` lo rechazó sin tocar nada.
4. Un archivo del directorio que coincide con su `MANIFEST` pero no es un volcado: la primera base se restauró, la
   segunda falló, el script avisó la posible inconsistencia y dejó la API y el panel detenidos.
5. Restauración del respaldo bueno: 1 marcador, 8 colecciones en el directorio, `/v1/health/ready` 200.
6. Durante un volcado, ninguna línea de la lista de procesos del servidor contenía la contraseña.

Repetir el simulacro con un respaldo real en un servidor aparte al menos una vez por trimestre y después de cada
cambio del procedimiento.

## Logs

```bash
docker compose logs -f api               # seguir la API
docker compose logs --since 1h panel     # la última hora del panel
docker compose logs caddy mongo
```

- Cada contenedor guarda sus logs con el controlador `json-file` del Compose, rotados a 5 archivos de 10 MB.
- La API escribe una línea por evento con una clave constante (por ejemplo `bootstrap_admin_created`,
  `readiness_check_failed`, `oidc_sign_in_failed reason=…`), sin colores. Por diseño no registra correos, teléfonos,
  nombres de clientes, cuerpos de mensajes, tokens ni secretos (regla de oro 7, [07](07-requisitos-no-funcionales.md));
  aun así son registros internos.
- Caddy no guarda registros de acceso por defecto. Si hacen falta, se activa la directiva `log` en el `Caddyfile`,
  teniendo en cuenta que registran direcciones IP.
- Para enviar los logs a un sistema central, se cambia el controlador de logging del bloque `x-logging` del Compose
  (por ejemplo `journald` o `syslog`).

### Casillas de correo

- **Casilla desconectada:** el panel la muestra como «Desconectada» (con el aviso de que Google revocó el acceso) y el
  log tiene `mailbox_disconnected`. Se resuelve en el panel con **Reconectar**, iniciando sesión como la casilla.
  Mientras tanto las respuestas esperan en «Enviando» sin gastar intentos.
- **Resincronización:** `mailbox_resynchronized` (con `days: 7`) dice que Google ya no conservaba el historial y que se
  releyó solo la bandeja de entrada de los últimos 7 días sin la etiqueta `Tasuke/Procesado`. El correo anterior que
  nunca se procesó no se lee: una casilla desconectada por más de unos días debe revisarse a mano en Gmail.
- **Correo ignorado:** `email_ignored` con el motivo (`AUTO_SUBMITTED`, `PRECEDENCE_BULK`, `DELIVERY_STATUS`,
  `SPAM_VERDICT`, `OWN_MAILBOX`, `NO_SENDER`, `UNREADABLE`) y el id de Gmail; el mensaje sigue en Gmail con la etiqueta
  `Tasuke/Procesado`. Con las [métricas](#métricas) activas, `tasuke_email_ignored_messages_total` los cuenta por motivo.
- **Correo en cuarentena:** un correo que no se pudo convertir en ticket nunca bloquea la casilla. Si Tasuke lo rechaza
  (una dirección inválida, la nota de un agente que no ve el ticket o en un ticket cerrado) queda en Gmail con la
  etiqueta `Tasuke/Error` y el log `email_quarantined` (con el código). Una caída (la base o la red no responden, un
  tiempo agotado) o un conflicto solo posterga el sondeo (`email_intake_deferred`) y no cuenta para la cuarentena. Un
  correo que falla por sí mismo se reintenta en los sondeos siguientes (`email_intake_failed`, con el intento) y pasa a
  cuarentena tras 5 fallos que abarquen al menos 15 minutos. Revisar la etiqueta `Tasuke/Error` en Gmail: esos correos no están en Tasuke; la resincronización
  tampoco los vuelve a leer.
- **Casilla en solo lectura:** sus tickets no envían nada al cliente (piloto en paralelo, decisión del 2026-10-12). Una
  respuesta que esperaba al cambiar el modo queda «Fallida» con el motivo `MAILBOX_READ_ONLY` y no se envía al volver a
  Activa; el agente puede reenviarla a mano después.
- **Conexión fallida:** `mailbox_connection_failed` con el `reason` (`ADDRESS_MISMATCH`: se aceptó con otra cuenta;
  `MAILBOX_ACCESS_REFUSED`: Gmail rechazó el acceso recién dado, por la Gmail API sin habilitar o un alcance bloqueado;
  `SCOPE_MISSING`, `CODE_REJECTED`, `NO_REFRESH_TOKEN`). Todo acceso que Google dio en un intento fallido se revoca.
- **`mailbox_grant_not_revoked`:** al desconectar una casilla, Google no confirmó la revocación (o el token no se pudo
  abrir): la casilla queda desconectada en Tasuke, pero el acceso sigue en la cuenta de Google; retirarlo a mano en
  **Cuenta de Google › Seguridad › Apps de terceros** de la casilla.
- **`email_message_id_replaced`:** Gmail cambió el `Message-ID` de una respuesta enviada; el hilado sigue por la
  subdirección y por el id que Gmail informó (nota de implementación de ADR-0048).

### Slack

- **Conexión:** `slack_socket_connected` y `slack_socket_closed` los escribe la réplica que tiene el lease de Socket
  Mode ([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md) §4). `slack_socket_connect_failed` (con
  la clase del error) dice que Slack no aceptó la conexión: se reintenta cada 20 s; si sigue, revisar en la página
  **Instalación** que los tokens sigan vigentes y que la app tenga Socket Mode.
- **Publicaciones:** cada cambio de un ticket es una tarea `slack.post-thread-update` del scheduler. Un `429` de Slack
  la pausa hasta su `Retry-After` sin gastar intentos; Slack sin responder se reintenta 6 veces. `slack_post_refused`
  (con el canal y el código, por ejemplo `not_in_channel`) dice que el bot ya no está en el canal: invitarlo otra vez.
- Los logs de Slack llevan ids (ticket, canal) y códigos; nunca tokens, nombres ni textos.

## Salud y monitoreo

Todas en la única dirección pública (`PUBLIC_URL`, aquí `https://desk.tuempresa.com`): `/v1` va a la API y el resto al
panel.

| Comprobación | Cómo |
|---|---|
| La API vive | `GET https://desk.tuempresa.com/v1/health` → 200 `{"status":"ok"}` (no depende de MongoDB) |
| La API puede atender | `GET https://desk.tuempresa.com/v1/health/ready` → 200 `{"status":"ready"}`; 503 si MongoDB no responde (el motivo, en el log: `readiness_check_failed`) |
| El panel responde | `GET https://desk.tuempresa.com/login` → 200 |
| Estado de los contenedores | `docker compose ps` (columna de estado: `healthy`, `unhealthy`, `starting`) |
| Espacio en disco | `docker system df -v` (volumen `mongo-data`) y `df -h` |
| Certificados | Caddy los renueva solo antes de que venzan; los errores aparecen en `docker compose logs caddy` |

Un monitor externo de disponibilidad debería consultar `/v1/health/ready` y `/login` por sus nombres públicos: así
también prueba DNS, TLS y Caddy. Docker reinicia un contenedor que termina (`restart: unless-stopped`), pero **no**
uno que solo queda `unhealthy`: eso lo detecta el monitor.

## Métricas

La API puede exponer métricas operativas en el formato de texto de Prometheus, en un puerto propio del contenedor que
Caddy, el Ingress y el ALB nunca publican. Vienen **apagadas**: una instalación sin nadie que las recolecte no gana nada
y abriría un puerto más y consultas a la base en cada lectura. Se encienden en `api.env` (Kubernetes:
`api.metrics.enabled`, [15](15-despliegue-en-kubernetes.md#métricas)):

```bash
METRICS_ENABLED=true
METRICS_PORT=9464          # opcional; nunca el PORT de la API
```

`GET http://<api>:9464/metrics` responde con todas las series; cualquier otra ruta, 404. En Compose, un Prometheus (o
Grafana Alloy) en la red `edge` lee `http://api:9464/metrics`; para leerlas desde el propio servidor, se publica el
puerto solo en la interfaz local (`"127.0.0.1:9464:9464"`, el ejemplo comentado de `compose.yaml`), nunca en todas.

Ninguna etiqueta lleva un id, una dirección de correo, un número de ticket ni texto de un mensaje (regla de oro 7): solo
conjuntos cerrados (resultado, motivo, estado, canal), el tipo de tarea programada y la plantilla de la ruta HTTP
(`/v1/tickets/:id`, nunca la ruta pedida; una ruta que ninguna plantilla reconoce es `unmatched`). Un valor fuera de su
conjunto aparece como `other`. Los ids siguen en los logs.

### Catálogo

| Métrica | Tipo | Etiquetas | Qué mide |
|---|---|---|---|
| `tasuke_http_server_request_duration_seconds` | histograma | `method`, `route`, `status_class` | Tiempo de respuesta de la API; su `_count` es la cantidad de pedidos |
| `tasuke_scheduler_task_runs_total` | contador | `type`, `outcome` | Ejecuciones de tareas programadas por resultado: `COMPLETED`, `RESCHEDULED`, `DEFERRED` (pausa sin gastar intento), `RETRY`, `FAILED` |
| `tasuke_scheduler_task_run_duration_seconds` | histograma | `type` | Duración de cada ejecución |
| `tasuke_scheduler_lease_lost_total` | contador | `type` | Ejecuciones cuyo resultado no se guardó porque otro proceso ya había tomado la tarea (el plazo venció a mitad de camino) |
| `tasuke_scheduler_due_tasks` | gauge | `type` | Tareas vencidas que esperan quién las ejecute |
| `tasuke_scheduler_oldest_due_task_age_seconds` | gauge | `type` | Cuánto lleva esperando la más vieja de ellas |
| `tasuke_scheduler_failed_tasks` | gauge | `type` | Tareas abandonadas (`FAILED`), guardadas hasta que alguien decida |
| `tasuke_outbox_pending_events` | gauge | — | Eventos de dominio aún no entregados a sus manejadores |
| `tasuke_outbox_oldest_due_event_age_seconds` | gauge | — | Cuánto lleva esperando el evento vencido más viejo (0 si no hay) |
| `tasuke_outbox_failed_events` | gauge | — | Eventos que el despachador abandonó |
| `tasuke_email_inbound_messages_total` | contador | `outcome` | Correos leídos de las casillas: `ACCEPTED` (es ticket o mensaje), `IGNORED`, `QUARANTINED` (`Tasuke/Error`), `DEFERRED` (caída o conflicto: el sondeo espera), `FAILED` (se reintenta hasta la cuarentena). Los tres primeros se cuentan cuando la etiqueta de Gmail se pudo poner: un correo que se relee porque falló la etiqueta se cuenta una sola vez |
| `tasuke_email_ignored_messages_total` | contador | `reason` | Correos ignorados por motivo (los de `email_ignored`, ADR-0024) |
| `tasuke_email_mailbox_poll_duration_seconds` | histograma | `result` | Duración de cada sondeo de una casilla: `NEXT`, `PAUSED` (sin conectar o Gmail no disponible), `STOPPED` |
| `tasuke_email_mailboxes` | gauge | `status` | Casillas por estado: `NOT_CONNECTED`, `CONNECTED`, `DISCONNECTED` (Google revocó el acceso); siempre las tres |
| `tasuke_replies_sent_total` | contador | `channel` | Respuestas entregadas: `EMAIL`, o `IN_APP` (widget y API: el cliente la lee donde escribió) |
| `tasuke_reply_delivery_delay_seconds` | histograma | `channel` | Desde que la respuesta venció (terminó la ventana para deshacer) hasta que salió |
| `tasuke_replies_failed_total` | contador | `reason` | Respuestas que quedaron «Fallida»: `RECIPIENT_REJECTED`, `MESSAGE_REJECTED`, `RETRIES_EXHAUSTED`, `ATTACHMENTS_NOT_CLEARED`, `MAILBOX_READ_ONLY` |
| `tasuke_reply_transient_failures_total` | contador | — | Intentos que el canal falló por ahora (se reintentan) |
| `tasuke_reply_channel_waits_total` | contador | — | Entregas que encontraron el canal no disponible (sin casilla o desconectada) y esperaron sin gastar intento |
| `tasuke_system_notices_sent_total` | contador | `kind` | Avisos automáticos enviados (`ACKNOWLEDGEMENT`, `NOT_SUPPORT`, `ESCALATION_NOTICE`) |
| `tasuke_system_notices_skipped_total` | contador | `kind`, `reason` | Avisos que no salieron por regla; `RATE_LIMITED` es el límite por dirección. Del aviso de derivación: `TICKET_RESOLVED` (el ticket ya estaba resuelto o cerrado), `WINDOW_CLOSED` (las derivaciones de la ventana se cerraron antes, o otra ventana la reemplazó) y `NOTIFIED_RECENTLY` (ya hubo un aviso de derivación en las últimas 24 horas, o uno de otra ventana pudo salir sin respuesta) |
| `tasuke_system_notices_failed_total` | contador | `kind`, `reason` | Avisos abandonados |
| `tasuke_attachment_store_up` | gauge | — | Resultado de la última prueba del almacén de adjuntos (1 pasó, 0 falló); la corren las comprobaciones de disponibilidad |
| `tasuke_migrations_pending` | gauge | — | Migraciones de datos de esta versión sin aplicar, contadas al arrancar el proceso |

Los gauges que consultan la base (scheduler, outbox, casillas) se calculan al leer `/metrics`, con conteos sobre índices
y un límite de 2 segundos por consulta, y se guardan 15 segundos: lecturas más seguidas no vuelven a consultar. Ese
límite lo aplican la base (`maxTimeMS`) y también el propio cliente (`timeoutMS` del driver): una conexión medio abierta
(el otro extremo desapareció sin cerrarla, o un firewall descarta los paquetes) no responde nunca, y sin el límite del
cliente esa consulta no terminaría y su ubicación quedaría fuera de todas las lecturas siguientes. Al vencer, el driver
cierra esa conexión y la próxima lectura abre otra. Cada
ubicación de datos se lee por separado y tiene 3 segundos: una base que falla o no responde queda fuera de esa lectura
(`metrics_gauge_location_failed` en el log, con el gauge y la clase del error) y el gauge informa lo de las demás. Si
ninguna responde, o la lectura entera pasa de 5 segundos (`metrics_gauge_failed`), ese gauge falta en esa lectura de
`/metrics` y la siguiente vuelve a consultar: una base colgada nunca deja colgado `/metrics`. El conteo de migraciones
pendientes del arranque tiene el mismo límite de 5 segundos: si no termina, el arranque sigue y el gauge queda sin
valor (`migrations_pending_count_failed`). Abarcan
todas las organizaciones de la instalación, por eso con varias réplicas cada una informa el mismo valor (usar `max`);
los contadores e histogramas son de cada proceso (usar `sum(rate(...))`). Un contador vuelve a cero al reiniciar el
proceso, como en todo Prometheus.

### Alertas sugeridas

| Alerta | Expresión (PromQL) | Qué hacer |
|---|---|---|
| Scheduler atrasado | `max(tasuke_scheduler_oldest_due_task_age_seconds) > 300` durante 10 min | Ver si algún proceso corre el scheduler (`SCHEDULER_ENABLED`) y su log (`scheduler_tick_failed`) |
| Tareas abandonadas | `max(tasuke_scheduler_failed_tasks) > 0` | Buscar `scheduled_task_failed` en el log por tipo |
| Outbox atrasado | `max(tasuke_outbox_oldest_due_event_age_seconds) > 300` o `max(tasuke_outbox_failed_events) > 0` | Log `outbox_event_failed` / `outbox_dispatch_tick_failed` |
| Correo en cuarentena | `sum(increase(tasuke_email_inbound_messages_total{outcome="QUARANTINED"}[1h])) > 0` | Revisar la etiqueta `Tasuke/Error` en Gmail ([casillas](#casillas-de-correo)) |
| Casilla desconectada | `max(tasuke_email_mailboxes{status="DISCONNECTED"}) > 0` durante 5 min | **Reconectar** en el panel |
| Respuestas fallidas | `sum(increase(tasuke_replies_failed_total[15m])) > 0` | El panel ofrece reenviarlas; el motivo está en la etiqueta `reason` |
| Respuestas que esperan | `sum(increase(tasuke_reply_channel_waits_total[30m])) > 0` | Casilla sin conectar o desconectada |
| Adjuntos | `min(tasuke_attachment_store_up) == 0` | El log `attachment_store_probe_failed` nombra el permiso que falta |
| Errores del servidor | `sum(rate(tasuke_http_server_request_duration_seconds_count{status_class="5xx"}[5m])) > 0.1` | Buscar `request_failed` en el log |
| Migraciones pendientes | `max(tasuke_migrations_pending) > 0` durante 30 min | Correr `migrate` ([Actualizar](#actualizar)) |
| Disponibilidad | `up == 0` para el trabajo que lee la API, junto al monitor externo de `/v1/health/ready` | Ver [Salud y monitoreo](#salud-y-monitoreo) |

## Diagnóstico

La imagen de la API trae el rol `doctor`: revisa la instalación con la misma configuración que la API y escribe un
informe. No cambia nada: lo único que escribe son documentos de prueba que borra enseguida (colección `doctor_probes`).
Nunca muestra el valor de un secreto.

```bash
# Compose (en la carpeta del kit; arranca MongoDB si no está arriba)
docker compose run --rm api doctor
# Kubernetes (docs/15): un pod de prueba con el entorno, los Secrets y la ServiceAccount de la API
helm test tasuke-desk -n tasuke --logs
```

| Comprobación | Qué revisa |
|---|---|
| Configuración | Las mismas reglas del arranque sobre las variables de entorno (nombra las variables inválidas, nunca sus valores) y qué funciones opcionales están activas |
| Claves generadas | Que las cinco claves de [ADR-0052](adr/0052-instalacion-sin-friccion.md) existan y tengan el formato correcto |
| MongoDB | Que responda, sea un replica set y acepte una transacción de prueba (que se aborta); versión, latencia y si es Atlas |
| Bases de datos | Escribir, leer y borrar una prueba en el directorio, en la base compartida y en cada base propia de una organización |
| Migraciones | Pendientes o de una versión más nueva (no aplica ninguna) |
| Reloj | Diferencia con el reloj de MongoDB: aviso desde 2 segundos, falla desde 30 |
| Adjuntos | La prueba del almacén (GridFS o S3) con su límite de tiempo; nombra el permiso que falta |
| Ingreso de agentes | El documento de descubrimiento de cada proveedor OIDC o Google, y las direcciones de retorno que hay que autorizar en su cliente OAuth |
| Casillas de correo | Con el cliente OAuth de Gmail: su ID y la dirección de retorno que hay que autorizar en Google (`<PUBLIC_URL>/mailboxes/callback`), la clave maestra que sella el acceso, las casillas conectadas, sin conectar y desconectadas, y los correos que fallaron 5 veces o más al entrar en la última semana (en cuarentena, `Tasuke/Error`). Solo cuenta: nunca muestra una dirección |
| Dirección pública | Que el nombre de `PUBLIC_URL` resuelva y que su certificado sea válido para ese nombre y no venza en menos de 14 días (se omite con `http://localhost`) |

Cada problema trae un código estable (por ejemplo `MONGO_NOT_REPLICA_SET` o `PUBLIC_URL_CERT_INVALID`), su causa en una
línea y qué hacer en otra. Una comprobación que depende de otra que falló se omite. La última línea es un resumen para
scripts: `DOCTOR_SUMMARY {"status":…,"exitCode":…,"counts":…,"problems":[…]}`.

Código de salida: `0` todo bien, `1` alguna falla, `2` solo avisos. Con `--allow-warnings` los avisos terminan en `0`
(`helm test` lo usa por defecto, `doctor.allowWarnings`). Desde adentro de una red que no deja volver a su propia
dirección pública, la conexión TLS a `PUBLIC_URL` solo da un aviso (`PUBLIC_URL_UNREACHABLE`): conviene probarla desde
afuera con `curl -I <PUBLIC_URL>/v1/health`.

## Escala y límites del piloto

- **Una sola réplica de la API.** Los límites de uso (el freno del ingreso, las rutas públicas) se cuentan por proceso:
  dos réplicas duplicarían cada límite.
- **Un miembro de MongoDB.** El replica set ya usa autenticación con archivo de clave y nombre de host estable
  (`mongo:27017`), así que admite sumar miembros (`rs.add`) con la misma clave; un replica set de tres miembros en
  servidores separados queda fuera del piloto.
- Los límites de memoria del Compose (`deploy.resources.limits`) se ajustan en `compose.yaml`; la caché de MongoDB
  (`--wiredTigerCacheSizeGB`) se sube junto con su límite.
