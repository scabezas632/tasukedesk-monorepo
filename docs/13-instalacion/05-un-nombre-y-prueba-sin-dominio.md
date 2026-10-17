---
# Published on the documentation site by apps/site (Starlight).
title: "Un solo nombre y prueba sin dominio"
description: "Pasar una instalación de dos nombres a uno y probar Tasuke Desk en la propia máquina, sin DNS ni certificado."
slug: guias/instalacion/un-nombre-y-prueba-sin-dominio
sidebar:
  order: 1.05
---

# Un solo nombre y prueba sin dominio

Dos variantes de la dirección pública: pasar de dos nombres a uno y probar sin dominio. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## Pasar de dos nombres a uno

Una instalación anterior a [ADR-0052](../adr/0052-instalacion-sin-friccion.md) servía el panel y la API en dos nombres
(`PANEL_DOMAIN` y `API_DOMAIN`). Con el kit nuevo: en `.env`, `PUBLIC_URL=https://<nombre del panel>` en lugar de las
dos variables; en `api.env`, quitar `redirectUris` (o dejarlos si coinciden). Para no cortar el widget ni los backends
que todavía llaman al nombre viejo de la API, copiar `sites/legacy-api-domain.caddy.example` como
`sites/legacy-api-domain.caddy`, escribir en él ese nombre y reiniciar Caddy: sigue sirviendo la API ahí mientras los
productos pasan a `<PUBLIC_URL>/v1`. Después, borrar la copia y el registro DNS viejo. Las claves de `api.env` siguen
valiendo (ganan sobre las generadas).

## Prueba sin dominio

Para probar en la propia máquina, sin DNS ni certificado: en `.env`, `PUBLIC_URL=http://localhost:8080` y
`HTTP_PORT=8080` (Caddy escucha en el puerto publicado y sirve `http` en `localhost`), y en la consola de Google la
dirección de retorno `http://localhost:8080/auth/oidc/callback`. El instalador escribe `HTTP_PORT` solo a partir de la
dirección. El resto de la guía no cambia. `http` solo se acepta
en `localhost` o `127.0.0.1`: para una instalación real, el nombre con `https`.
