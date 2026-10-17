---
# Published on the documentation site by apps/site (Starlight).
title: "Instalación autohospedada (piloto)"
description: "Instalar Tasuke Desk en un servidor propio con Docker Compose: requisitos, DNS, Google Workspace, secretos, primer administrador, verificación y la casilla de Gmail."
slug: guias/instalacion
sidebar:
  order: 1
  label: Introducción
---

# 13 — Instalación autohospedada (piloto)

Guía para instalar Tasuke Desk en un servidor propio con Docker Compose, con el kit de `deploy/compose`. Es la
instalación de referencia del perfil liviano ([ADR-0031](adr/0031-perfiles-de-instalacion.md)) para una sola
organización (modo `single`, [ADR-0030](adr/0030-workspace-multi-tenant.md)). La operación diaria (actualizar,
respaldar, restaurar, logs y salud) está en [14](14-operacion.md). Para Kubernetes en AWS (EKS, MongoDB Atlas, ALB
con ACM), con las mismas imágenes, ver [15](15-despliegue-en-kubernetes.md).

## La ruta corta

La instalación propia pide lo mínimo ([ADR-0052](adr/0052-instalacion-sin-friccion.md)):

1. **Un registro DNS** que apunte al servidor (por ejemplo `desk.tuempresa.com`); Caddy obtiene el certificado solo.
2. **El cliente OAuth de Google** (ID y secreto), con la dirección de retorno `https://desk.tuempresa.com/auth/oidc/callback`.
3. **`./scripts/install.sh`** en el kit (recomendado): pregunta la versión, la dirección, MongoDB (el del kit o uno
   externo como Atlas), Google, la casilla de Gmail y dónde guardar los adjuntos; escribe los archivos de
   configuración, genera las contraseñas de MongoDB y las claves de la instalación, valida todo con
   `docker compose config` y, si se le pide, arranca el servicio. Al terminar imprime los pasos que faltan con los
   valores de la instalación (`./scripts/next-steps.sh` los repite cuando haga falta). La vía manual
   (`./scripts/init.sh` y completar los archivos a mano) sigue disponible: [paso 4](13-instalacion/03-configuracion.md).
4. **`docker compose up -d --wait`** (si el instalador no lo hizo), y `docker compose run --rm api doctor` para revisar
   la instalación ([14](14-operacion/05-diagnostico-y-limites.md#diagnóstico)).
5. **Abrir `https://desk.tuempresa.com`**, seguir «¿Primera vez? Configurar Tasuke», escribir el código de
   configuración que la API dejó en su log (`docker compose logs api | grep installation_setup_code`) y entrar con
   Google: esa persona queda como administradora de la organización.

Los pasos detallados están en las páginas de la guía, en el orden de abajo. Para probar sin dominio, en la propia máquina, ver
[Prueba sin dominio](13-instalacion/05-un-nombre-y-prueba-sin-dominio.md#prueba-sin-dominio).

## Contenido

1. [Qué se instala y requisitos](13-instalacion/01-componentes-y-requisitos.md) — qué instala el kit de `deploy/compose` y qué necesita el servidor antes de empezar.
2. [Imágenes, DNS y Google Workspace](13-instalacion/02-imagenes-dns-y-google.md) — los pasos 1 a 3: las imágenes, el registro DNS y el cliente OAuth con el que entran los agentes.
3. [Copiar el kit y crear la configuración](13-instalacion/03-configuracion.md) — el paso 4: copiar el kit al servidor y crear su configuración, con el instalador o a mano.
4. [Secretos, primer administrador y verificación](13-instalacion/04-arranque-y-verificacion.md) — los pasos 5 a 8: revisar los secretos, reclamar la instalación, arrancar y verificar.
5. [Un solo nombre y prueba sin dominio](13-instalacion/05-un-nombre-y-prueba-sin-dominio.md) — dos variantes de la dirección pública: pasar de dos nombres a uno y probar sin dominio.
6. [La página «Instalación» y primeros pasos](13-instalacion/06-pagina-instalacion-y-primeros-pasos.md) — lo que el administrador encuentra en el panel una vez reclamada la instalación.
7. [Conectar Gmail y Slack](13-instalacion/07-gmail-y-slack.md) — las integraciones: la casilla de soporte de Gmail y, opcionalmente, Slack.
8. [Solución de problemas](13-instalacion/08-solucion-de-problemas.md) — síntomas frecuentes de una instalación con Docker Compose, su causa probable y qué hacer.
