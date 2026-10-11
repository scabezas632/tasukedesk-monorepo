# 14 — Operación de la instalación autohospedada (piloto)

Cómo actualizar, respaldar, restaurar y vigilar una instalación hecha con [13](13-instalacion.md). Todos los comandos
se ejecutan en la carpeta del kit en el servidor (por ejemplo `/opt/tasuke`).

## Qué hay que cuidar

| Qué | Dónde | Respaldo |
|---|---|---|
| Base de la organización (`tasuke`) | Volumen `mongo-data` | `scripts/backup.sh` |
| Directorio (`tasuke_directory`: organización, identidades, sesiones del panel; ADR-0030 §3) | Volumen `mongo-data` | `scripts/backup.sh` |
| Configuración y secretos (`.env`, `api.env`, `panel.env`) | Carpeta del kit | Gestor de secretos, aparte de los respaldos de la base |
| Configuración del replica set | Volumen `mongo-config` | No hace falta: se recrea |
| Certificados TLS | Volúmenes `caddy-data` y `caddy-config` | No hace falta: Caddy los vuelve a pedir |

Una instalación con otro `TASUKE_DATABASE` usa `<nombre>` y `<nombre>_directory`. En el modo `single` no hay bases
por organización (ADR-0030 §2): las dos bases son todos los datos.

## Actualizar

**Migraciones de datos.** El ejecutor de migraciones versionadas al iniciar llega con la tarea SP-6 del piloto
([08](08-roadmap.md)). Hasta entonces la API no transforma datos existentes al arrancar: cada actualización del piloto
sigue sus **notas de versión**, que dicen si hace falta algún paso manual. No se saltean versiones con pasos manuales.

Procedimiento:

1. Leer las notas de versión de la versión nueva.
2. Respaldar la base (`sh scripts/backup.sh`) y copiar la configuración actual.
3. Construir las imágenes de la versión nueva ([13](13-instalacion.md#1-construir-las-imágenes)) con una etiqueta nueva.
4. Actualizar los archivos del kit (`compose.yaml`, `Caddyfile`, `mongo/`, `scripts/`) con los de la misma versión, y
   comparar los ejemplos (`diff` entre los `*.example` viejos y nuevos) para agregar variables nuevas a `.env`,
   `api.env` y `panel.env`.
5. Cambiar `TASUKE_API_IMAGE` y `TASUKE_PANEL_IMAGE` en `.env` y aplicar: `docker compose up -d --wait`. El Compose
   recrea solo los servicios que cambiaron.
6. Verificar con la lista de [13](13-instalacion.md#8-verificación).

**Volver atrás:** poner las etiquetas anteriores en `.env` y `docker compose up -d --wait`. Si la versión nueva ya
escribió datos en un formato que la anterior no entiende (lo dicen las notas de versión), restaurar el respaldo del
paso 2.

**MongoDB y Caddy:** el Compose fija la serie (`mongo:8.2`, `caddy:2.11-alpine`); los parches de seguridad se toman con
`docker compose pull mongo caddy && docker compose up -d --wait`. Pasar a otra serie de MongoDB (por ejemplo 8.3) es
un cambio del kit con su propio procedimiento (compatibilidad de versión de la base), nunca un `pull`.

## Respaldo

`scripts/backup.sh` deja una carpeta `backups/tasuke-<fecha UTC>/` con un archivo comprimido por base
(`tasuke.archive.gz` y `tasuke_directory.archive.gz`, formato de `mongodump --archive --gzip`), legible solo por su
dueño:

```bash
sh scripts/backup.sh                     # o: sh scripts/backup.sh /ruta/de/la/carpeta
```

- **Detiene la API mientras copia** (segundos en un piloto) para que las dos bases queden en el mismo punto, y la
  vuelve a arrancar aunque la copia falle. Mientras tanto el panel muestra errores y el widget no responde.
- Usa el usuario administrador de MongoDB con las variables del propio contenedor: la contraseña no se escribe en ningún archivo ni en el historial de la consola.
- **Los respaldos tienen datos personales** (contactos, mensajes): cifrarlos antes de sacarlos del servidor (por
  ejemplo con `age` o `gpg`), guardarlos fuera del servidor y definir cuántos se conservan.
- **Los secretos van aparte.** Un respaldo sin `SECRET_SEALING_KEYS` no permite abrir los secretos de cliente sellados
  en la base (habría que volver a cargarlos), y uno sin `AGENT_TOKEN_SIGNING_KEY` obliga a todos a volver a ingresar.
  Guardar `.env`, `api.env` y `panel.env` en el gestor de secretos y actualizarlos cuando cambien; nunca junto a los
  archivos de la base.
- Programarlo, por ejemplo con cron del servidor:
  `0 3 * * * cd /opt/tasuke && sh scripts/backup.sh >> /var/log/tasuke-backup.log 2>&1`.

Sin el script, el equivalente por base es:

```bash
docker compose stop api
docker compose exec -T mongo sh -c 'mongodump --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db tasuke --archive --gzip' > tasuke.archive.gz
docker compose exec -T mongo sh -c 'mongodump --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db tasuke_directory --archive --gzip' > tasuke_directory.archive.gz
docker compose start api
```

## Restauración

```bash
sh scripts/restore.sh backups/tasuke-20261011T221655Z
```

El script arranca MongoDB si hace falta, comprueba que estén los dos archivos, detiene la API y el panel, reemplaza
las dos bases (`mongorestore --drop`: las colecciones de esas bases que no están en el respaldo se conservan, las que
están se reemplazan enteras) y vuelve a levantar todo esperando que esté sano. Los usuarios de MongoDB no se tocan:
son los de la instalación donde se restaura.

**En un servidor nuevo** (pérdida del servidor): instalar con [13](13-instalacion.md) usando **los mismos** `.env`,
`api.env` y `panel.env` del gestor de secretos (el mismo `TASUKE_DATABASE` y las mismas claves), sin el paso 7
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

## Salud y monitoreo

| Comprobación | Cómo |
|---|---|
| La API vive | `GET https://api.desk.example.com/v1/health` → 200 `{"status":"ok"}` (no depende de MongoDB) |
| La API puede atender | `GET https://api.desk.example.com/v1/health/ready` → 200 `{"status":"ready"}`; 503 si MongoDB no responde (el motivo, en el log: `readiness_check_failed`) |
| El panel responde | `GET https://desk.example.com/login` → 200 |
| Estado de los contenedores | `docker compose ps` (columna de estado: `healthy`, `unhealthy`, `starting`) |
| Espacio en disco | `docker system df -v` (volumen `mongo-data`) y `df -h` |
| Certificados | Caddy los renueva solo antes de que venzan; los errores aparecen en `docker compose logs caddy` |

Un monitor externo de disponibilidad debería consultar `/v1/health/ready` y `/login` por sus nombres públicos: así
también prueba DNS, TLS y Caddy. Docker reinicia un contenedor que termina (`restart: unless-stopped`), pero **no**
uno que solo queda `unhealthy`: eso lo detecta el monitor.

## Escala y límites del piloto

- **Una sola réplica de la API.** Los límites de uso (el freno del ingreso, las rutas públicas) se cuentan por proceso:
  dos réplicas duplicarían cada límite.
- **Un miembro de MongoDB.** El replica set ya usa autenticación con archivo de clave y nombre de host estable
  (`mongo:27017`), así que admite sumar miembros (`rs.add`) con la misma clave; un replica set de tres miembros en
  servidores separados queda fuera del piloto.
- Los límites de memoria del Compose (`deploy.resources.limits`) se ajustan en `compose.yaml`; la caché de MongoDB
  (`--wiredTigerCacheSizeGB`) se sube junto con su límite.
