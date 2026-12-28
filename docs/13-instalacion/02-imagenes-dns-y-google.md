---
# Published on the documentation site by apps/site (Starlight).
title: "Imágenes, DNS y Google Workspace"
description: "Pasos 1 a 3: obtener o construir las imágenes, crear el registro DNS y el cliente OAuth de Google Workspace."
slug: guias/instalacion/imagenes-dns-y-google
sidebar:
  order: 1.02
---

# Imágenes, DNS y Google Workspace

Los pasos 1 a 3: las imágenes, el registro DNS y el cliente OAuth con el que entran los agentes. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## 1. Imágenes

Las imágenes de la API y del panel se publican con cada versión en GHCR, para `linux/amd64` (por ahora no para `linux/arm64`)
([16](../16-versiones-y-publicacion.md)). Usan Node 24 (`node:24-trixie-slim`), corren con el usuario sin privilegios
`node` y solo llevan las dependencias de producción.

1. Elegir la versión en las notas de versión (por ejemplo `1.4.2`): la misma para las dos imágenes y para el kit de
   `deploy/compose` (paso 4).
2. Con el token de solo lectura, en el servidor:

   ```bash
   printf '%s' "$TOKEN" | docker login ghcr.io --username <cuenta de servicio> --password-stdin
   ```

   Compose descarga las imágenes en el primer arranque (o antes, con `docker compose pull`).
3. Opcional: verificar la firma o la atestación de la versión ([16 §Verificar](../16-versiones-y-publicacion.md#verificar)).

### Construir las imágenes desde el código

Para no depender del registro, o para una versión sin publicar, las imágenes se construyen desde el repositorio con el
archivo adicional `compose.build.yaml` del kit. Desde una copia del repositorio en la versión a instalar, con el kit en
`deploy/compose` (o con `TASUKE_SOURCE` apuntando a la copia):

```bash
git clone <url del repositorio> tasukedesk && cd tasukedesk
git checkout <etiqueta o commit de la versión>
cd deploy/compose
# En .env (paso 4): TASUKE_REGISTRY=localhost/tasuke y TASUKE_VERSION=<etiqueta sin la v, o el commit>
docker compose -f compose.yaml -f compose.build.yaml build
```

Desde ahí, **todos** los comandos de Compose de esta guía y de [14](../14-operacion.md) llevan
`-f compose.yaml -f compose.build.yaml` (o `COMPOSE_FILE=compose.yaml:compose.build.yaml` en `.env`). Con
`TASUKE_REGISTRY=localhost/tasuke` nada se descarga de un registro en lugar de las imágenes locales.

## 2. DNS

Crear el registro y esperar a que resuelva (`dig +short desk.tuempresa.com`) antes del primer arranque: Caddy pide el
certificado al arrancar y Let's Encrypt limita los intentos fallidos.

Si la instalación va a tener una [dirección para clientes](03-configuracion.md#dirección-para-clientes) o
[dominios para las páginas de estado](03-configuracion.md#dominios-para-las-páginas-de-estado), que son opcionales, cada nombre
necesita otro registro hacia el mismo servidor. Se pueden sumar después.

## 3. Cliente OAuth de Google Workspace

Los agentes entran con su cuenta de Google Workspace (proveedor `GOOGLE_WORKSPACE`, detalle en
[09](../09-autenticacion.md#proveedores-oidc-y-google-workspace-adr-0046-1-4)). En la consola de Google Cloud, con una
cuenta de administración del Workspace:

1. Crear (o elegir) un proyecto.
2. **Pantalla de consentimiento de OAuth:** tipo de usuario **Interno** (solo cuentas del Workspace), nombre de la
   aplicación y correo de soporte. Alcances: `openid`, `email` y `profile`.
3. **Credenciales › Crear credenciales › ID de cliente de OAuth**, tipo **Aplicación web**. En **URI de
   redireccionamiento autorizados**, exactamente `<PUBLIC_URL>/auth/oidc/callback` (por ejemplo
   `https://desk.tuempresa.com/auth/oidc/callback`).
4. Guardar el **ID de cliente** (`….apps.googleusercontent.com`) y el **secreto del cliente**.

Ya no hace falta conocer el identificador de Google (`sub`) de la primera persona administradora: se reclama con el
código de configuración (paso 6).

La casilla de soporte usa su propio cliente OAuth en este mismo proyecto: se configura después, en
[Conectar la casilla de soporte (Gmail)](07-gmail-y-slack.md#conectar-la-casilla-de-soporte-gmail). Sin él la instalación funciona y las
respuestas a tickets de correo esperan.
