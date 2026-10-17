---
# Published on the documentation site by apps/site (Starlight).
title: "Diagnóstico y límites del piloto"
description: "El diagnóstico de solo lectura (`doctor`) y la escala y los límites del piloto."
slug: guias/operacion/diagnostico-y-limites
sidebar:
  order: 2.05
---

# Diagnóstico y límites del piloto

El diagnóstico de la instalación y los límites del piloto. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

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
| Claves generadas | Que las cinco claves de [ADR-0052](../adr/0052-instalacion-sin-friccion.md) existan y tengan el formato correcto |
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
