---
# Published on the documentation site by apps/site (Starlight).
title: "Secretos, primer administrador y verificación"
description: "Pasos 5 a 8: los secretos generados, el código de configuración del primer administrador, el primer arranque y la verificación."
slug: guias/instalacion/arranque-y-verificacion
sidebar:
  order: 1.04
---

# Secretos, primer administrador y verificación

Los pasos 5 a 8: revisar los secretos, reclamar la instalación, arrancar y verificar. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## 5. Revisar los secretos generados

Este paso no genera nada: `scripts/init.sh` (paso 4, también cuando lo corre el instalador) ya escribió los secretos, en archivos temporales que renombra
recién cuando están completos, así que una ejecución interrumpida no deja archivos a medias. Si un archivo de secretos
existe pero le falta un valor, el script se detiene y lo dice: restaurarlo del respaldo; borrarlo solo si nada arrancó
nunca con él. Qué hay en cada archivo y qué pasa si se pierde:

| Variable | Archivo | Cómo la genera `init.sh` | Si se pierde o cambia |
|---|---|---|---|
| `MONGO_ROOT_PASSWORD`, `MONGO_APP_PASSWORD` | `.env` | `openssl rand -hex 24` | Solo se leen con el volumen vacío (ver «Solución de problemas») |
| `MONGO_REPLICA_SET_KEY` | `.env` | `openssl rand -base64 756` en una línea | Debe ser la misma en todos los miembros del replica set |
| `SECRET_SEALING_KEYS`, `SECRET_SEALING_ACTIVE_KEY_ID` | `api.secrets.env` | `k1:` y 32 bytes aleatorios en base64; `k1` | **Irrecuperable:** sin ella no se abren los secretos sellados en la base; hay que volver a cargarlos |
| `AGENT_TOKEN_SIGNING_KEY`, `AGENT_TOKEN_KEY_ID` | `api.secrets.env` | Clave Ed25519 PKCS8 de `openssl genpkey`, en una línea con `\n`; `generated-1` | Cambiarla invalida los tokens emitidos: los agentes vuelven a ingresar |
| `AGENT_SESSION_TOKEN_SECRET` | `api.secrets.env` | `openssl rand -hex 32` | Cambiarlo solo rompe un refresco en vuelo |
| `NUXT_SESSION_PASSWORD` | `panel.secrets.env` | `openssl rand -hex 32` | Cambiarla cierra todas las sesiones del panel |
| `GOOGLE_CLIENT_SECRET` | `api.env` | No la genera: es el secreto del cliente OAuth (paso 3) | Se regenera en la consola de Google |

Una clave escrita en `api.env` o `panel.env` gana sobre la generada (los archivos `*.secrets.env` se cargan antes).
Guardar una copia de `.env`, `api.env`, `panel.env`, `api.secrets.env` y `panel.secrets.env` en el gestor de secretos
de la organización, aparte de los respaldos de la base ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)).

## 6. Primer administrador

Sin `BOOTSTRAP_ADMIN_*` (lo normal), mientras la organización no tiene ningún administrador activo, la API genera en
cada arranque un **código de configuración** de un solo uso y lo escribe una vez en su log, con nivel `WARN`
([ADR-0052](../adr/0052-instalacion-sin-friccion.md)):

```bash
docker compose logs api | grep installation_setup_code
# … installation_setup_code setupCode=ABCDE-FGHJK-MNPQR-STVWX-YZ012-34567 expiresAt=… next=open <PUBLIC_URL>/setup …
```

1. Abrir `<PUBLIC_URL>` y seguir «¿Primera vez? Configurar Tasuke» (o abrir `<PUBLIC_URL>/setup`).
2. Pegar el código (no importan las mayúsculas ni los guiones) y elegir **Continuar con Google Workspace**.
3. Entrar con la cuenta de Google. Al volver, esa persona es la administradora de la organización.

El código vale 24 horas y solo se guarda su huella (SHA-256). Si venció, reiniciar la API (`docker compose restart
api`) da uno nuevo. Al reclamarlo se queman todos los códigos y la API deja de generarlos; la pantalla dice entonces
que la instalación ya tiene administrador. Un código equivocado recibe el mismo rechazo genérico que cualquier ingreso
fallido, y los intentos con código tienen un límite por dirección (10 cada 15 minutos). El alta queda registrada por el
sistema (`installation-setup`) en la auditoría.

Quien puede leer el log de la API puede reclamar la instalación mientras nadie lo hizo: reclamarla apenas arranca.

**Alternativa: nombrar al administrador por adelantado.** Con `BOOTSTRAP_ADMIN_PROVIDER=google` (el `name` de la
entrada de `AGENT_IDENTITY_PROVIDERS`), `BOOTSTRAP_ADMIN_SUBJECT` con su identificador de Google (`sub`, solo dígitos) y
`BOOTSTRAP_ADMIN_NAME` (`BOOTSTRAP_ADMIN_EMAIL` es opcional) en `api.env`, la API crea ese agente al arrancar y no
genera ningún código. Es la vía para un proveedor puente, que no puede llevar el código. El `sub` se lee con esa cuenta en
el [OAuth 2.0 Playground](https://developers.google.com/oauthplayground) (alcance `openid email`, **Exchange
authorization code for tokens**, y el `id_token` en `https://oauth2.googleapis.com/tokeninfo?id_token=<id_token>`). Si
esa identidad ya pertenece a un agente que no es administrador activo, la API no arranca y lo dice
(`bootstrap_admin_identity_taken`).

Los demás agentes se dan de alta desde el panel.

## 7. Primer arranque

```bash
cd /opt/tasuke
docker compose up -d --wait
```

El orden lo decide el Compose: MongoDB inicia el replica set y crea el usuario de la API, la API arranca cuando
MongoDB es primario, el panel cuando la API está lista, y Caddy pide el certificado. La primera vez tarda alrededor
de un minuto.

## 8. Verificación

- [ ] `docker compose ps`: `mongo`, `api` y `panel` en `healthy`; `caddy` en `Up` (no tiene healthcheck).
- [ ] `docker compose run --rm api doctor` termina con código 0 y `Resultado: 0 con falla`
      ([14, «Diagnóstico»](../14-operacion/05-diagnostico-y-limites.md#diagnóstico)). Las mismas comprobaciones están en el panel, en
      **Organización › Instalación** ([La página «Instalación»](06-pagina-instalacion-y-primeros-pasos.md#la-página-instalación)).
- [ ] `curl -fsS https://desk.tuempresa.com/v1/health/ready` responde `{"status":"ready"}`.
- [ ] `curl -fsS https://desk.tuempresa.com/v1/auth/sign-in-options` lista el proveedor `google`.
- [ ] `https://desk.tuempresa.com` abre la página de ingreso con un certificado válido, el botón de Google Workspace y
      el enlace «¿Primera vez? Configurar Tasuke».
- [ ] La primera persona reclama la instalación con el código (paso 6) y ve la administración de la organización.
- [ ] `curl -fsS https://desk.tuempresa.com/v1/installation/setup` responde `{"status":"CLAIMED"}`.
- [ ] El administrador inicial crea el primer producto desde el panel (ver [Primeros pasos](06-pagina-instalacion-y-primeros-pasos.md#primeros-pasos)).
- [ ] Un primer respaldo y su copia fuera del servidor ([14](../14-operacion/02-respaldo-y-restauracion.md#respaldo)).
