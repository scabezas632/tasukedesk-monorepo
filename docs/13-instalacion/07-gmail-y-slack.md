---
# Published on the documentation site by apps/site (Starlight).
title: "Conectar Gmail y Slack"
description: "Conectar la casilla de soporte de Gmail (también en solo lectura, junto a otra mesa de ayuda) y la integración opcional con Slack."
slug: guias/instalacion/gmail-y-slack
sidebar:
  order: 1.07
---

# Conectar Gmail y Slack

Las integraciones: la casilla de soporte de Gmail y, opcionalmente, Slack. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## Conectar la casilla de soporte (Gmail)

Tasuke lee la casilla de soporte con la Gmail API y responde desde ella (ADR-0048). La casilla es una cuenta de Google
Workspace con su propia bandeja (no un alias ni un grupo de otra cuenta). Detalle de la autorización en
[09](../09-autenticacion.md#casillas-de-correo-adr-0048).

### 1. Google Cloud (una vez)

En el mismo proyecto del paso 3, con una cuenta de administración:

1. **APIs y servicios › Biblioteca:** habilitar la **Gmail API**.
2. **Pantalla de consentimiento de OAuth:** tipo **Interno**; agregar el alcance
   `https://www.googleapis.com/auth/gmail.modify`.
3. **Credenciales › Crear credenciales › ID de cliente de OAuth**, tipo **Aplicación web**, con el URI de
   redireccionamiento exacto `<PUBLIC_URL>/mailboxes/callback` (por ejemplo `https://desk.example.com/mailboxes/callback`). Tasuke espera un cliente propio para la
   casilla (variables `GMAIL_OAUTH_*`, aparte de las del ingreso de agentes); se recomienda uno separado, aunque también
   sirve el del ingreso si se le agrega ese URI y se repiten su ID y secreto en las variables `GMAIL_OAUTH_*`.
4. En `api.env`: `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` (los dos o ninguno), y reiniciar la API
   (`docker compose up -d api`). El URI de retorno se deriva de `PUBLIC_URL`; `GMAIL_OAUTH_REDIRECT_URI` solo hace falta
   con dos nombres, o para otro valor (la variable explícita gana).

El dominio de la casilla debe tener SPF, DKIM y DMARC configurados en Google Workspace para que las respuestas lleguen.

### 2. Consola de administración de Google Workspace

Si la organización restringe las aplicaciones de terceros (**Seguridad › Acceso y control de datos › Controles de API ›
Acceso de apps de terceros**), buscar el cliente OAuth de Tasuke por su ID y marcarlo **De confianza** (o permitir el
alcance de Gmail); si no, Google bloquea el consentimiento.

### 3. En Tasuke

1. En el panel, **Organización › Casillas de correo** (o **Producto › Casilla de correo** para el administrador de un
   producto): **Registrar casilla** con la dirección existente, y su producto, o sin producto como casilla por defecto
   (su correo va a triage).
2. Elegir el **modo**: **Activa** (Tasuke crea tickets y responde desde la casilla) o **Solo lectura** (crea tickets y
   no envía nada a los clientes; ver [Piloto en paralelo](#piloto-en-paralelo-con-otra-mesa-de-ayuda-solo-lectura)).
   La opción «Responder con subdirección» viene apagada y conviene dejarla así salvo que los clientes usen programas de
   correo que pierden el hilo.
3. Pulsar **Conectar**, iniciar sesión en Google **con la cuenta de la casilla** (no con la propia) y aceptar.
4. Probar: escribir a la dirección desde otra cuenta; en menos de un minuto aparece como ticket. En modo Activa,
   responderlo desde el panel y comprobar que llega en el mismo hilo.

Tasuke lee el correo nuevo desde la conexión (no importa el anterior) y marca cada mensaje procesado con la etiqueta
`Tasuke/Procesado`; no archiva ni borra nada.

### 4. Desconexión y reconexión

Si cambia la contraseña de la casilla o alguien retira el acceso, Google revoca la autorización: la casilla aparece
**Desconectada**, el ingreso se pausa y las respuestas esperan. Se resuelve con **Reconectar**, iniciando sesión otra
vez como la casilla. Si estuvo desconectada más de unos días, ver la resincronización acotada en
[14](../14-operacion/03-logs.md#casillas-de-correo).

### Piloto en paralelo con otra mesa de ayuda (solo lectura)

Para probar Tasuke junto al sistema actual (por ejemplo Zendesk) sin escribir nunca a los clientes:

- Zendesk sigue como está, con su reenvío desde la casilla; no hay que cambiar nada en él.
- En Tasuke, registrar la misma casilla en modo **Solo lectura** y conectarla. Tasuke lee la casilla con la API, crea
  los tickets (con hilos, adjuntos y triage) y solo agrega sus etiquetas (`Tasuke/Procesado`; `Tasuke/Error` para un correo que no pudo tomar): no archiva, no borra y no
  marca como leído.
- Desde esos tickets no sale nada hacia el cliente: el panel muestra un aviso y el editor de respuestas desactivado;
  la API rechaza las respuestas (409 `MAILBOX_READ_ONLY`). Las notas internas funcionan.
- Al pasar la casilla a **Activa**, las respuestas nuevas salen por ella; lo que estaba en espera no se envía.

### 5. Problemas al conectar

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Google muestra «admin_policy_enforced» o vuelve al panel con el consentimiento rechazado (`access_denied`) | La organización bloquea apps de terceros, o se canceló el consentimiento | Marcar el cliente como De confianza (punto 2) y volver a **Conectar** |
| «No se pudo conectar» después de iniciar sesión | Se aceptó con otra cuenta que no es la casilla | **Conectar** otra vez e iniciar sesión con la cuenta de la casilla (Tasuke revoca el acceso de la cuenta equivocada) |
| «No se pudo conectar» con la cuenta correcta | La Gmail API no está habilitada en el proyecto, o falta el alcance `gmail.modify` (en el log de la API: `mailbox_connection_failed` con `reason` `MAILBOX_ACCESS_REFUSED` o `SCOPE_MISSING`) | Habilitarla y agregar el alcance (punto 1); volver a **Conectar** |
| Google responde `redirect_uri_mismatch` | El URI del cliente no coincide con `GMAIL_OAUTH_REDIRECT_URI` | El mismo URI, exacto, en ambos |
| El botón **Conectar** responde que no está configurado | Faltan las variables `GMAIL_OAUTH_*` o la clave maestra (`SECRET_SEALING_KEYS`) | Completar `api.env` y reiniciar la API |

## Conectar Slack

Slack es opcional ([ADR-0037](../adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)): sin él la
instalación funciona completa desde el panel. Conectado, cada ticket tiene un hilo en el canal de su producto
([06](../06-integraciones.md)). La instalación abre una conexión saliente con
Slack (Socket Mode, [ADR-0054](../adr/0054-modelo-de-instalacion-de-slack-autohospedado.md)): no hace falta exponer
ninguna URL pública, pero la API tiene que poder salir a `slack.com` y `wss-primary.slack.com` por HTTPS. Requiere la
clave de sellado (`SECRET_SEALING_KEYS`): sin ella el panel no ofrece guardar los tokens.

1. **Crear la app desde el manifiesto.** En el panel, **Organización › Instalación › Slack**
   (`/platform/installation/slack`), copiar el manifiesto. En [api.slack.com/apps](https://api.slack.com/apps), **Create New App › From a manifest**, elegir el
   workspace de la organización y pegarlo. El manifiesto ya activa **Socket Mode** y la interactividad, y pide solo los
   alcances del piloto.
2. **Instalar la app** en el workspace (**Install to Workspace**) y copiar el **Bot User OAuth Token** (`xoxb-…`) de
   **OAuth & Permissions**.
3. **Token de nivel de app:** en **Basic Information › App-Level Tokens**, generar uno con el alcance
   `connections:write` y copiarlo (`xapp-…`).
4. **Pegar los dos tokens** en **Instalación › Slack** y guardar. Tasuke los valida con Slack (`auth.test` y una
   apertura de conexión), muestra el workspace conectado y los guarda sellados: no se vuelven a mostrar, solo se
   reemplazan o se quitan (**Desconectar Slack**).
5. **Invitar al bot** a cada canal que se va a usar (`/invite @Tasuke Desk`; el bot no escribe en canales a los que no
   lo invitaron) y elegir los canales: el de triage en **Instalación › Slack**, el de cada producto y el de cada
   equipo en **Producto › Slack** (su `PRODUCT_ADMIN`). Un canal compartido con otra organización (Slack Connect) se
   marca como externo y solo recibe el número, el estado, el enlace y el aviso de que el cliente escribió o recibió
   respuesta, nunca textos ni notas internas.

Desde los hilos los agentes trabajan los tickets: lo que escriben queda como nota interna y los botones toman, derivan,
cambian el estado y responden al cliente con la ventana para deshacer ([06](../06-integraciones.md)). Para eso:

- La **interactividad** (botones y modales) ya viene activada por el manifiesto y llega por Socket Mode: no hay
  *Request URL* que configurar.
- Los **eventos** a los que se suscribe el bot son `message.channels` y `message.groups` (mensajes de los canales
  públicos y privados donde está el bot) y `app_home_opened` (la pestaña **Inicio** de la app); el manifiesto los trae.
- La pestaña **Inicio** de la app es la bandeja personal de cada agente
  ([ADR-0074](../adr/0074-app-home-de-slack-como-bandeja-personal.md)): sus tickets, sus derivaciones y las de sus
  equipos, con enlaces al panel. Un usuario de Slack sin agente activo ve solo un aviso, sin datos.
- Cada agente debe tener en Tasuke Desk el **mismo correo** que en Slack: un usuario de Slack sin agente activo con ese
  correo recibe un aviso y no puede hacer nada.
- No se pide ningún alcance nuevo: los mensajes efímeros usan `chat:write` y los modales no necesitan alcance. Los
  adjuntos escritos en Slack no se importan (no se pide `files:read`).

### Actualizar el manifiesto de una app ya creada

Una app creada antes de que el manifiesto trajera la pestaña **Inicio** no la tiene hasta que se actualiza su
manifiesto. Se edita la **app existente**; nunca se crea una app nueva desde el manifiesto: una app nueva deja sin
funcionar los botones de los mensajes ya publicados, obliga a invitar de nuevo al bot a cada canal y Tasuke no puede
actualizar los hilos que publicó la app anterior.

1. En el panel, **Organización › Instalación › Slack** (`/platform/installation/slack`), copiar el manifiesto.
2. En [api.slack.com/apps](https://api.slack.com/apps), abrir la app de Tasuke Desk que ya está instalada, entrar en
   **App Manifest**, reemplazar el contenido por el manifiesto copiado y guardar (**Save Changes**).
3. Los alcances no cambian (`app_home_opened` y la publicación del Inicio no piden alcances), así que no se espera
   reinstalar. Si Slack lo pidiera, reinstalar la app una vez (**Install to Workspace**) y, si emite un **Bot User OAuth
   Token** nuevo, pegarlo en **Instalación › Slack** junto con el token de nivel de app, que no cambia.
4. **Comprobarlo** (por ejemplo en staging): en Slack, abrir la app de Tasuke Desk y su pestaña **Inicio**. Un agente
   ve su bandeja con la hora de la última actualización y el botón **Actualizar**; un usuario sin agente activo ve el
   aviso de que no corresponde a un agente. Si la pestaña no aparece, revisar que el manifiesto guardado tenga
   `features.app_home.home_tab_enabled: true` y el evento `app_home_opened`.

### Activar los mensajes directos

Los agentes pueden pedir que algunos avisos les lleguen también por mensaje directo de Tasuke Desk (columna «Slack» de
«Notificaciones» en su perfil, [ADR-0140](../adr/0140-suscripcion-a-contactos-y-empresas.md)). Viene apagado:

1. Actualizar el manifiesto de la app como en la sección anterior. El manifiesto trae la pestaña **Mensajes** encendida
   y de solo lectura (`features.app_home.messages_tab_enabled: true` y `messages_tab_read_only_enabled: true`). No suma
   alcances: `chat:write` alcanza para escribirle al agente y `im:write` sigue fuera.
2. En **Organización › Instalación › Slack**, en el panel **Mensajes directos**, marcar **Enviar avisos por mensaje
   directo**. El cambio queda en el historial de auditoría.
3. **Comprobarlo:** un agente activa la columna «Slack» de un tipo de aviso en su perfil. Si la columna aparece
   desactivada, el motivo se lee debajo: la organización todavía no los activó, o no hay un usuario de Slack con el
   correo del agente en este espacio de trabajo. El aviso siempre queda también en la campana.

Variables opcionales de la API: `SLACK_LOCALE` (`es` o `en`, el idioma de lo que se publica y de las respuestas) y
`SLACK_SOCKET_MODE_ENABLED=false` para un proceso que no deba mantener la conexión. Los enlaces de los hilos usan
`PUBLIC_URL`. Con varias réplicas, una sola mantiene la conexión (un lease en MongoDB).
