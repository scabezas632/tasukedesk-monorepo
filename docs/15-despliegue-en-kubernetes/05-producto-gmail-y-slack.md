---
# Published on the documentation site by apps/site (Starlight).
title: "Primer producto, Gmail y Slack"
description: "El primer producto y su SLA, la casilla de soporte de Gmail y Slack en un despliegue en Kubernetes."
slug: guias/despliegue-en-kubernetes/producto-gmail-y-slack
sidebar:
  order: 3.05
---

# Primer producto, Gmail y Slack

Lo que sigue a la instalación: el primer producto y las integraciones. Forma parte de la guía de [despliegue en Kubernetes](../15-despliegue-en-kubernetes.md).

## Primer producto y SLA

Igual que en Compose ([13, «Primeros pasos»](../13-instalacion/06-pagina-instalacion-y-primeros-pasos.md#primeros-pasos)): el primer producto se crea desde el
panel con su nombre, su prefijo y su zona horaria, y nace con el SLA activado y valores por defecto que su
`PRODUCT_ADMIN` revisa en **Producto › SLA**. No hay valores del chart para esto.

## Conectar la casilla de soporte (Gmail)

Los pasos en Google y en el panel son los de [13](../13-instalacion/07-gmail-y-slack.md#conectar-la-casilla-de-soporte-gmail); en
Kubernetes cambia dónde va la configuración.

1. **Google Cloud (una vez):** en el proyecto del ingreso de agentes, habilitar la **Gmail API**, agregar el alcance
   `https://www.googleapis.com/auth/gmail.modify` a la pantalla de consentimiento (tipo **Interno**) y crear un ID de
   cliente de OAuth (aplicación web) con el URI de redireccionamiento exacto `<publicUrl>/mailboxes/callback` (con dos
   nombres, `https://<hosts.panel>/mailboxes/callback`).
   Tasuke espera un cliente propio para la casilla; se recomienda uno separado del ingreso, aunque también sirve el del
   ingreso si se le agrega ese URI.
2. **Valores y Secret:** `api.gmail.clientId` con el ID del cliente (el chart fija `GMAIL_OAUTH_REDIRECT_URI` en
   `<publicUrl>/mailboxes/callback`, o en el nombre del panel con dos nombres, y `GMAIL_POLL_INTERVAL_SECONDS` con
   `api.gmail.pollIntervalSeconds`, 15); el secreto, en el Secret del operador (`api.existingSecret`) como
   `GMAIL_OAUTH_CLIENT_SECRET` (paso 3): el chart no lo genera. La API sale a
   `gmail.googleapis.com` y `oauth2.googleapis.com` por HTTPS: un filtro de salida debe permitirlos. Con una réplica de
   la API el sondeo corre dentro de ella; con varias, el scheduler reparte cada casilla a una sola.
3. **Consola de administración de Google Workspace:** si la organización restringe las apps de terceros
   (**Seguridad › Acceso y control de datos › Controles de API › Acceso de apps de terceros**), marcar el cliente de
   Tasuke **De confianza** o permitir el alcance de Gmail; si no, el consentimiento queda bloqueado.
4. **En Tasuke:** registrar la dirección existente (con su producto, o como casilla por defecto), elegir el modo
   (**Activa** o **Solo lectura**, para un piloto junto a otra mesa de ayuda), pulsar **Conectar**, iniciar sesión en
   Google **con la cuenta de la casilla** y aceptar.
5. **Desconectada:** un cambio de contraseña o un acceso retirado la deja **Desconectada**; se resuelve con
   **Reconectar**.

Los problemas al conectar (`admin_policy_enforced`/`access_denied`, cuenta equivocada, Gmail API sin habilitar) y el
piloto en solo lectura están en [13](../13-instalacion/07-gmail-y-slack.md#5-problemas-al-conectar).

## Conectar Slack

Los pasos en Slack y en el panel son los de [13](../13-instalacion/07-gmail-y-slack.md#conectar-slack): crear la app desde el manifiesto de
la página **Instalación**, instalarla, pegar el token del bot (`xoxb-`) y el de nivel de app (`xapp-`), invitar al bot
a los canales y elegirlos en el panel. En Kubernetes:

- No hay Ingress ni valores nuevos: Slack se activa desde el panel y los tokens quedan sellados en MongoDB con la clave
  de sellado del Secret (paso 3).
- La API abre una conexión saliente (Socket Mode): un filtro de salida debe permitir `slack.com` y
  `*.slack.com` (WebSocket) por HTTPS.
- Con varias réplicas, solo la que tiene el lease (60 s, renovado cada 20 s) mantiene la conexión; si esa réplica cae,
  otra la toma en menos de un minuto. Las publicaciones salen desde cualquier réplica, por el scheduler. Lo que llega de
  Slack (notas, botones, modales) lo procesa la réplica de la conexión; un envoltorio repetido durante un relevo se
  descarta por su clave en `slack_inbox`.
