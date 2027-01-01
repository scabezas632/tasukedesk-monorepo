---
# Published on the documentation site by apps/site (Starlight).
title: "Actualizar"
description: "Actualizar una instalación con Docker Compose y las reglas de las migraciones de datos."
slug: guias/operacion/actualizar
sidebar:
  order: 2.01
---

# Actualizar

Cómo pasar a una versión nueva y cómo se aplican las migraciones de datos. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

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

1. Leer las [notas de versión](../17-notas-de-version.md) de la versión nueva (pasos manuales, si los hay; no se saltean
   versiones que los tengan). Desde 0.1.0: [Actualizar desde 0.1.0](../17-notas-de-version.md#actualizar-desde-010).
2. Respaldar la base (`sh scripts/backup.sh`) y copiar la configuración actual.
3. Elegir la versión nueva ([16](../16-versiones-y-publicacion.md)) y, si se quiere, verificar su firma
   ([16 §Verificar](../16-versiones-y-publicacion.md#verificar)). Si las imágenes se construyen desde el código, construirlas
   ahora ([13](../13-instalacion/02-imagenes-dns-y-google.md#construir-las-imágenes-desde-el-código)).
4. Actualizar los archivos del kit (`compose.yaml`, `Caddyfile`, `mongo/`, `scripts/`) con los de la misma versión, y
   comparar los ejemplos (`diff` entre los `*.example` viejos y nuevos) para agregar variables nuevas a `.env`,
   `api.env` y `panel.env`.
5. Cambiar `TASUKE_VERSION` en `.env` y descargar las imágenes nuevas con el servicio todavía en marcha:
   `docker compose pull api panel` (con el token de [13 §1](../13-instalacion/02-imagenes-dns-y-google.md#1-imágenes); si venció, `docker login`
   otra vez).
6. Migrar como paso propio, con la API vieja detenida para que nada escriba mientras tanto:

   ```bash
   docker compose stop api panel
   docker compose run --rm api migrate     # aplica las pendientes y termina; código 0 si todo salió bien
   ```

   (Con `MIGRATIONS_AUTO_RUN` en `true` este paso puede omitirse: el arranque del paso 7 hace lo mismo. Hacerlo aparte
   deja ver el resultado antes de abrir el servicio.)
7. Aplicar: `docker compose up -d --wait`. El Compose recrea solo los servicios que cambiaron.
8. Verificar con la lista de [13](../13-instalacion/04-arranque-y-verificacion.md#8-verificación).

**Si una migración falla** (paso 6 o 7): la API no arranca y el log nombra la migración y la base. Las migraciones
anteriores a la que falló quedan registradas; la que falló no. No volver a la versión anterior sobre esos datos: o se
corrige la causa (espacio en disco, la base caída) y se repite el paso 6, que retoma desde la que falló, o se restaura
el respaldo del paso 2 (`sh scripts/restore.sh <carpeta>`) y se vuelve a la versión anterior (`TASUKE_VERSION`).

**Volver atrás:** poner la versión anterior en `TASUKE_VERSION` de `.env`, restaurar el respaldo del paso 2 y
`docker compose up -d --wait`. Sin restaurar, la versión anterior se niega a arrancar si la nueva aplicó migraciones
que ella no conoce (ver arriba). Un respaldo también trae de vuelta a quien se eliminó después de hacerlo, y
`restore.sh` lo elimina otra vez antes de abrir el servicio
([Personas eliminadas después del respaldo](02-respaldo-y-restauracion.md#personas-eliminadas-después-del-respaldo)).

**MongoDB y Caddy:** el Compose fija la serie (`mongo:8.2`, `caddy:2.11-alpine`); los parches de seguridad se toman con
`docker compose pull mongo caddy && docker compose up -d --wait`. Pasar a otra serie de MongoDB (por ejemplo 8.3) es
un cambio del kit con su propio procedimiento (compatibilidad de versión de la base), nunca un `pull`.
