---
# Published on the documentation site by apps/site (Starlight).
title: "Operación de la instalación autohospedada (piloto)"
description: "Actualizar, respaldar, restaurar, revisar logs, salud y diagnóstico de una instalación autohospedada de Tasuke Desk."
slug: guias/operacion
sidebar:
  order: 2
  label: Introducción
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

## Contenido

1. [Actualizar](14-operacion/01-actualizar.md) — cómo pasar a una versión nueva y cómo se aplican las migraciones de datos.
2. [Respaldo y restauración](14-operacion/02-respaldo-y-restauracion.md) — cómo respaldar la instalación y cómo restaurarla.
3. [Logs](14-operacion/03-logs.md) — dónde están los logs y qué buscar en ellos.
4. [Salud y métricas](14-operacion/04-salud-y-metricas.md) — cómo vigilar la instalación: comprobaciones de salud, métricas y alertas.
5. [Diagnóstico y límites del piloto](14-operacion/05-diagnostico-y-limites.md) — el diagnóstico de la instalación y los límites del piloto.
6. [Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md) — cómo mover los adjuntos de GridFS a S3 (o al revés, o de un bucket a otro) sin perder contenido ni detener la API.
7. [Tutorial: pasar los adjuntos de GridFS a S3](14-operacion/07-tutorial-migrar-adjuntos-a-s3.md) — paso a paso, de crear el bucket y sus permisos a borrar los adjuntos de GridFS.
8. [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md) — cómo traer los tickets de una cuenta de Zendesk y hacer el corte en dos pasadas sin que los clientes lo noten.
9. [Importar desde Zendesk en el panel](14-operacion/09-importar-desde-zendesk-en-el-panel.md) — para administradores de la organización: la misma migración desde el panel, sin línea de comandos.
10. [Reglas de automatización](14-operacion/10-reglas-de-automatizacion.md) — qué reglas trae un producto y cómo se arman otras.
11. [Datos personales](14-operacion/11-datos-personales.md) — cómo atender a quien pide que se eliminen sus datos, y qué hacer ante una filtración.
