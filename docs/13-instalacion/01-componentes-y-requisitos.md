---
# Published on the documentation site by apps/site (Starlight).
title: "Qué se instala y requisitos"
description: "Los servicios del kit de Docker Compose, el nombre público, los roles de la imagen de la API y los requisitos del servidor."
slug: guias/instalacion/componentes-y-requisitos
sidebar:
  order: 1.01
---

# Qué se instala y requisitos

Qué instala el kit de `deploy/compose` y qué necesita el servidor antes de empezar. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## Qué se instala

| Servicio | Imagen | Para qué |
|---|---|---|
| `mongo` | `mongo:8.2` | MongoDB como replica set (`rs0`) de un miembro, con autenticación y archivo de clave entre miembros. Red interna, sin puertos publicados |
| `api` | `ghcr.io/scabezas632/tasuke-api` (publicada, [16](../16-versiones-y-publicacion.md)) | La API con el rol `api`. Una sola réplica: los límites de uso se cuentan por proceso |
| `panel` | `ghcr.io/scabezas632/tasuke-panel` (publicada) | El panel de administración (Nuxt y su BFF) |
| `caddy` | `caddy:2.11-alpine` | Proxy inverso con TLS automático (Let's Encrypt). Es lo único que publica puertos (80 y 443) |

**Un solo nombre público** (`PUBLIC_URL`, por ejemplo `https://desk.tuempresa.com`), con rutas por camino:

- `/v1/*` va a la API. La llaman directamente el widget que los productos incrustan en sus páginas (desde el navegador
  de sus clientes, con CORS: [09](../09-autenticacion.md#clientes)), los backends de los productos con API keys y, si se
  conectan, las herramientas de monitoreo ([06](../06-integraciones.md#monitoreo-tasuke-shirase)), siempre en
  `<PUBLIC_URL>/v1`.
- Todo lo demás va al panel. El navegador de un agente solo habla con el panel; su servidor (BFF) llama a la API dentro
  de la red de Compose (`http://api:3000`), nunca por la dirección pública, y no expone tokens al navegador
  ([09](../09-autenticacion.md#panel-nuxt-como-bff)). Las rutas propias del BFF viven bajo `/api/*` y nunca chocan con
  `/v1/*`. Los dos documentos con los que un cliente MCP como Claude descubre el servidor de autorización
  (`/.well-known/oauth-authorization-server` y `/.well-known/oauth-protected-resource/v1/mcp`) también llegan al panel,
  que los pide a la API ([ADR-0103](../adr/0103-servidor-mcp-para-varios-clientes.md) §8): el proxy no necesita reglas
  para ellos.

**Un segundo nombre, opcional, para los clientes** (`CUSTOMER_PUBLIC_URL`, por ejemplo `https://academia.tuempresa.com`). Ahí
responden solo las páginas públicas: las de los certificados de la academia y las de estado. Sin él, responden en `PUBLIC_URL`
([Dirección para clientes](03-configuracion.md#dirección-para-clientes)).

**Y dominios para las páginas de estado, también opcionales** (`STATUS_PUBLIC_URLS`, por ejemplo `https://status.tuempresa.com`).
Pueden ser uno por sistema, o uno que comparten todos
([Dominios para las páginas de estado](03-configuracion.md#dominios-para-las-páginas-de-estado)).

**Y dominios para los portales de la academia, también opcionales** (`ACADEMY_PUBLIC_URLS`, por ejemplo
`https://academy.tuempresa.com`). Con un solo portal alcanza con la dirección para clientes
([Dominios para los portales de la academia](03-configuracion.md#dominios-para-los-portales-de-la-academia)).

Caddy conserva el encabezado `Host` y agrega `X-Forwarded-For` con la dirección del visitante. La API confía en la
subred interna `edge` (Caddy y el panel) como proxies (`TRUSTED_PROXIES`, [07](../07-requisitos-no-funcionales.md)), y
el panel confía en un salto (`NUXT_TRUSTED_PROXY_HOPS=1`): así los frenos por dirección cuentan a cada visitante y no
al proxy. El Compose lo configura solo.

**Roles de la imagen de la API.** Una sola imagen con el rol como argumento o en `TASUKE_ROLE` (ADR-0031):

| Rol | Estado | Qué corre |
|---|---|---|
| `api` | Disponible (por defecto) | La API HTTP y el despachador del outbox en el mismo proceso (perfil liviano); antes de atender aplica las migraciones de datos pendientes ([14](../14-operacion/01-actualizar.md)) |
| `migrate` | Disponible | Solo las migraciones de datos pendientes, y termina (código distinto de 0 si alguna falla) |
| `worker` | Reservado | Todavía no existe: la imagen se niega a arrancar con código de salida 64 |
| `scheduler` | Reservado | Igual que `worker` |

El perfil estándar (RabbitMQ y los roles `worker` y `scheduler` por separado) todavía no está construido.

## Requisitos

- Un servidor Linux x86_64 con 2 vCPU, 4 GB de RAM y 20 GB de disco como mínimo (8 GB de RAM con el [antivirus](03-configuracion.md#antivirus)). Los límites de memoria del Compose
  suman unos 3 GB: MongoDB 1,5 GB (con 0,5 GB de caché), la API 768 MB, el panel 384 MB y Caddy 256 MB.
- Docker Engine con el plugin Compose v2 (probado con Docker 29.8 y Compose 5.5).
- Los puertos 80/TCP y 443/TCP abiertos desde internet (80 para el desafío ACME y la redirección a `https`; 443/UDP
  opcional, para HTTP/3).
- Salida a internet desde el servidor: Caddy pide los certificados y la API lee el documento de descubrimiento y las
  claves de Google.
- Un registro DNS (A o AAAA) que apunte al servidor.
- Una cuenta de administración de Google Workspace para crear el cliente OAuth.
- `openssl` 1.1.1 o posterior en el servidor, para `scripts/init.sh` y `scripts/install.sh` (está en casi cualquier
  Linux). Los scripts del kit son de `sh` (POSIX): no hace falta Node ni otra herramienta en el servidor.
- Acceso de lectura a las imágenes publicadas en GHCR, que por ahora son privadas: una cuenta de servicio de GitHub y
  su token con `read:packages` ([16](../16-versiones-y-publicacion.md#acceso-a-los-paquetes-privados)). O, para construir
  las imágenes en lugar de descargarlas, Git y el repositorio.
