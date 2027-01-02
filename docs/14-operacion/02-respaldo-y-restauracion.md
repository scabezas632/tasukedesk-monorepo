---
# Published on the documentation site by apps/site (Starlight).
title: "Respaldo y restauración"
description: "Respaldar las dos bases y los secretos, restaurar un respaldo y el simulacro probado."
slug: guias/operacion/respaldo-y-restauracion
sidebar:
  order: 2.02
---

# Respaldo y restauración

Cómo respaldar la instalación y cómo restaurarla. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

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
  ([15](../15-despliegue-en-kubernetes.md)). Exportarlo y guardarlo cifrado en el gestor de secretos:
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

### Adjuntos en S3

Con GridFS (el valor por defecto), el contenido de los adjuntos y de las imágenes de los artículos está en la base de la
organización y este respaldo lo incluye. **Con `ATTACHMENT_STORE=s3`, `mongodump` ya no respalda ese contenido**: solo sus
filas (nombre, tipo, tamaño, SHA-256). El respaldo del contenido es el **versionado del bucket**: un objeto borrado o
reemplazado se conserva como versión anterior hasta 35 días (`noncurrent_version_expiration_days` del módulo de Terraform
`attachments-bucket`); para más tiempo o una restauración a un punto en el tiempo, AWS Backup para S3.

- **Restaurar la base a una fecha anterior puede dejar filas cuyo contenido ya no existe** en el bucket (se borró después
  de esa fecha y su versión anterior ya expiró): esos adjuntos aparecen en la conversación, pero no se pueden descargar.
  Restaurar también las versiones del bucket a la misma fecha, y no restaurar la base más atrás que lo que cubren.
- Un adjunto subido después del respaldo queda en el bucket sin fila: no se muestra en ninguna parte.
- Para pasar los adjuntos existentes de GridFS a S3 (o al revés), ver
  [Cambiar el almacén de adjuntos](06-cambiar-el-almacen-de-adjuntos.md).
- **Los videos de los artículos están siempre en su propio almacén** (`ARTICLE_VIDEO_STORE`), también con los adjuntos en
  GridFS: `mongodump` no los incluye y vale para ellos todo lo anterior. El editor le pide a quien sube uno que conserve el
  original: con él, uno perdido se puede volver a subir.

#### Retención de los adjuntos

Cuando la organización guardó su retención ([ADR-0072](../adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md);
ver [04](../04-casos-de-uso.md#retención-de-los-adjuntos-adr-0072)), la tarea diaria borra el contenido y el nombre de los
adjuntos vencidos. Lo borrado no desaparece en el acto de todas partes:

| Almacén | Dónde sigue el contenido borrado | Hasta cuándo |
|---|---|---|
| S3 con versionado | Versión anterior del objeto | Hasta **35 días** después de expirar |
| GridFS | Respaldos de `mongodump` hechos antes de la expiración | Hasta que esos respaldos rotan |

La **retención efectiva** es el plazo configurado más ese tiempo; la política de privacidad de la organización debe
contarlo.

- **Una restauración a una fecha anterior puede traer filas de adjuntos que ya expiraron.** Vuelven como vinculadas:
  con S3, sin contenido en el bucket (salvo que su versión anterior siga ahí); con GridFS, con su contenido del respaldo.
  La siguiente corrida de la tarea las vuelve a expirar y desde ese momento se muestran como «Adjunto expirado». La
  tarea corre una vez al día por organización: hasta entonces, descargar una de esas filas sin contenido da error 500.
- Alargar el plazo después de una expiración no recupera nada: el único camino es restaurar, y la siguiente corrida
  vuelve a borrar lo que siga vencido.

**Con los [plazos de los demás datos](11-datos-personales.md#cuánto-se-guarda) pasa lo mismo:** un respaldo trae de vuelta los
tickets, los contactos, los eventos y la auditoría que ya habían vencido, y la siguiente corrida diaria los vuelve a borrar. Si
el respaldo es anterior al día en que se guardaron los plazos, hay que guardarlos otra vez.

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
3. Aplica las migraciones de datos que le falten al respaldo.
4. Vuelve a eliminar a las personas que se eliminaron después de hacer el respaldo
   ([abajo](#personas-eliminadas-después-del-respaldo)).
5. Vuelve a levantar todo esperando que esté sano. Los usuarios de MongoDB no se tocan: son los de la instalación donde
   se restaura.

**No es atómico entre las dos bases.** Si la restauración de una base falla, el script se detiene con
`restore: FAILED while restoring <base> (already restored: …)`, avisa que las bases pueden haber quedado inconsistentes
entre sí y deja la API y el panel detenidos para que nada trabaje sobre datos mezclados. Corregir la causa (espacio en
disco, MongoDB caído) y volver a ejecutar el mismo comando: es seguro repetirlo, cada colección se reemplaza entera.

### Personas eliminadas después del respaldo

Un respaldo trae de vuelta a quien se eliminó después de hacerlo ([Datos personales](11-datos-personales.md)). **Hay que
eliminarlo otra vez antes de abrir el servicio,** y de eso se ocupa el rol `privacy reapply` de la imagen de la API. Lee el
registro de eliminaciones y repite cada una, en todas las organizaciones. No envía nada a nadie y se puede repetir.

**`scripts/restore.sh` ya lo hace.** Guarda aparte el registro antes de reemplazar la base, y lo devuelve después. Si alguna
eliminación no se puede repetir, deja la API y el panel detenidos. Corregida la causa, los tres pasos van juntos: si el
primero no termina en 0, el servicio no se abre y no se borra lo que el script guardó aparte del registro.

```bash
docker compose run --rm api privacy reapply &&
  docker compose up -d --wait &&
  rm -rf backups/erasure-register
```

| Código de salida | Significado |
|---|---|
| `0` | No queda nada de nadie |
| `1` | Queda algo (`privacy_reapply_incomplete`, con ids y cantidades), o falló la base o el almacén |
| `64` | Uso incorrecto: lo único válido es `privacy reapply` |

- **Si se restaura de otra forma** (Atlas, `mongorestore` a mano), hay que ejecutarlo a mano, siempre con la API detenida. En
  Kubernetes, ver [Volver atrás](../15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#volver-atrás).
- **Con S3, el registro está a salvo:** su archivo queda en el bucket, fuera de la base. Si también se devuelve el bucket a una
  fecha anterior, guardarlo antes como con GridFS.
- **Con GridFS, el registro está en la misma base que se reemplaza.** El script lo guarda en `backups/erasure-register/`
  hasta que todo termina bien. A mano, antes de restaurar:

  ```bash
  docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongodump --quiet --db tasuke \
    --collection erasure_register --archive --gzip > registro.archive.gz
  # … restaurar las dos bases, con la API detenida …
  docker compose exec -T mongo sh /etc/tasuke/mongo/root-tool.sh mongorestore --quiet \
    --nsInclude tasuke.erasure_register --archive --gzip < registro.archive.gz
  docker compose run --rm api migrate
  docker compose run --rm api privacy reapply
  ```

- **Con GridFS, si se pierde el servidor también se pierde el registro** de lo eliminado después del último respaldo. Respaldar
  apenas termina cada eliminación, o guardar los adjuntos en S3. `doctor` lo avisa (`ERASURE_REGISTER_IN_DATABASE`).
- **Una derivación que vuelve abierta queda abierta y sin textos,** para que su equipo la devuelva.
- **Una versión anterior a estas eliminaciones no tiene el rol,** y el script lo dice. Si nunca se eliminó a nadie, basta
  `docker compose up -d --wait`. Si se eliminó a alguien, volver a esa versión trae sus datos de vuelta: no abrir el servicio
  con ella.

**En un servidor nuevo** (pérdida del servidor): instalar con [13](../13-instalacion.md) usando **los mismos** `.env`,
`api.env`, `panel.env`, `api.secrets.env` y `panel.secrets.env` del gestor de secretos (el mismo `TASUKE_DATABASE` y
las mismas claves; copiarlos al kit **antes** de `scripts/init.sh`, que entonces no genera nada), sin el paso 7
(primer arranque), copiar la carpeta del respaldo y ejecutar `sh scripts/restore.sh <carpeta>`: arranca primero solo
MongoDB, así la API nunca crea una organización ni un administrador nuevos antes de la restauración.

### Datos congelados o corregidos después del respaldo

El registro de eliminaciones no los cuenta: después de restaurar, **esas personas vuelven a estar sin congelar y con los datos de
antes.** Antes de restaurar, si la base todavía responde:

1. Anotar quién está en «Privacidad», pestaña «Datos congelados», y qué solicitudes de corregir se atendieron desde el día del
   respaldo.
2. Al abrir el servicio, registrarlas y atenderlas otra vez, antes de seguir con los tickets.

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

Tercer simulacro, el 2026-12-31, con el paso que vuelve a eliminar (MongoDB 8.2, adjuntos en GridFS, una persona inventada):

1. Respaldo con la persona, su ticket y su mensaje. Después se eliminó a la persona.
2. `restore.sh` guardó el registro, restauró las dos bases, devolvió el registro y la eliminó otra vez:
   `privacy_reapply_finished organizations=1 erasures=1 incomplete=0 failed=0`. Terminó en 32 s con todo sano, y no quedó nada
   de ella.
3. Con el archivo del registro dañado: terminó con error, dejó la API y el panel detenidos y conservó el registro aparte.
4. **Se encontró una falla:** al restaurar, MongoDB se detenía con `Too many open files`. Docker 29 permite 1.024 archivos
   abiertos por contenedor y MongoDB usa uno por colección e índice. El Compose ahora pide 64.000, lo que recomienda MongoDB:
   **una instalación anterior tiene que actualizar su `compose.yaml` antes de restaurar.**

Repetir el simulacro con un respaldo real en un servidor aparte al menos una vez por trimestre y después de cada
cambio del procedimiento.
