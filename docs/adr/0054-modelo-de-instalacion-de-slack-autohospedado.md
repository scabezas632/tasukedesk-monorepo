# ADR-0054: Modelo de instalación de Slack para la instalación autohospedada

- Estado: Aceptada (2026-10-13)
- Implementación: Completa
- Fecha: 2026-10-13
- Modificada por: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§6: solicitar información, devolver y redirigir una derivación también entran en el piloto),
  [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (§2: el manifiesto suma el App Home; §6: el App Home entra en el piloto),
  [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§1: una conexión entrante, solo para `/mcp/slack`; §2: el manifiesto suma `mcp_servers` y `mcp:connect`; §3: el signing secret se guarda sellado),
  [ADR-0140](0140-suscripcion-a-contactos-y-empresas.md) (§2: los mensajes directos salen con `chat:write`; `im:write` sigue fuera)
- Resolvería, si se acepta: el punto de Socket Mode del conflicto C9 de [11](../11-oportunidades-y-paridad.md)
- Relacionada con: [ADR-0005](0005-slack-interfaz-principal.md) (Slack como adaptador, hilo interno por defecto),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack es opcional),
  [ADR-0033](0033-creacion-de-tickets-desde-slack.md) (`/tasuke`, Propuesta),
  [ADR-0052](0052-instalacion-sin-friccion.md) (página «Instalación» y clave de sellado),
  [12 Modelo de producto](../12-modelo-de-producto.md)

## Contexto
[12](../12-modelo-de-producto.md) pide, para la instalación autohospedada, una app de Slack creada desde un manifiesto y
Socket Mode para no exponer una URL pública. [06](../06-integraciones.md) y [07](../07-requisitos-no-funcionales.md),
en cambio, asumen que Slack llega por webhooks HTTP con verificación de firma. Es uno de los puntos del conflicto C9 de
[11](../11-oportunidades-y-paridad.md) que [ADR-0048](0048-canal-de-correo.md) dejó pendientes.

El piloto autohospedado corre en el EKS de la empresa, que no acepta conexiones entrantes desde Internet: Slack no
puede llamar a un endpoint de la instalación. La única salida posible es una conexión que abre la instalación hacia
Slack.

Puntos de la documentación vigente que no encajan del todo con este ADR y que no se resuelven en silencio:

1. [07](../07-requisitos-no-funcionales.md) exige verificación de firma en todos los webhooks, Slack incluido. Con
   Socket Mode no hay webhooks: la autenticidad la da la conexión que abre la instalación con su token (punto 1).
2. [06](../06-integraciones.md) describe App Home, recordatorios por mensaje directo y el shortcut «Enviar al cliente»
   como funciones de Slack, y la tabla de paridad de [11](../11-oportunidades-y-paridad.md) da App Home por cubierto en
   la Fase 3. Este ADR los deja fuera del piloto (punto 6).

## Decisión

### 1. Socket Mode en la instalación autohospedada
- La instalación abre una conexión WebSocket saliente con Slack (`apps.connections.open`) usando un **token de nivel de
  app** (`xapp-`, con el alcance `connections:write`). Por ella llegan los eventos, las acciones de los botones y los
  envíos de los modales. Las llamadas a la Web API (publicar, actualizar, abrir modales, buscar usuarios) usan el
  **token del bot** (`xoxb-`).
- No hay endpoint público ni firma que verificar: solo quien tiene el token de nivel de app puede abrir la conexión. La
  regla de firma de 07 sigue valiendo para el transporte HTTP del punto 7.
- Cada envoltorio se confirma (`ack`) en menos de 3 segundos, después de registrarlo en el inbox con su `envelope_id`, y
  se procesa de forma asíncrona. Slack reenvía un envoltorio sin confirmar, así que el inbox descarta los repetidos
  (`event_id` para los eventos, `envelope_id` para las acciones).

### 2. Una app por instalación, creada desde un manifiesto
- Tasuke entrega el manifiesto en la página «Instalación» del panel, listo para copiar en «Create an app › From a
  manifest». La instalación no comparte la app con otras: cada organización crea la suya en su workspace.
- El manifiesto pide solo lo que necesita el piloto (punto 6): hilos en canales, botones, modales, mensajes de los
  canales donde está el bot y búsqueda de usuarios por correo.

```yaml
display_information:
  name: Tasuke Desk
features:
  bot_user:
    display_name: Tasuke Desk
    always_online: true
oauth_config:
  scopes:
    bot:
      - chat:write          # publicar y actualizar hilos, mensajes efímeros
      - channels:read       # validar el canal configurado y detectar si es compartido (Slack Connect)
      - groups:read         # lo mismo para canales privados
      - channels:history    # requerido por el evento message.channels
      - groups:history      # requerido por el evento message.groups
      - users:read          # leer el usuario que actúa
      - users:read.email    # su correo, para mapearlo a un agente
settings:
  event_subscriptions:
    bot_events:
      - message.channels    # respuestas en hilos de canales públicos donde está el bot
      - message.groups      # lo mismo en canales privados
  interactivity:
    is_enabled: true        # botones y modales, por la conexión de Socket Mode
  socket_mode_enabled: true
  org_deploy_enabled: false
  token_rotation_enabled: false
```

> Modificado por [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) §7: el manifiesto suma
> `features.app_home` (`home_tab_enabled: true`, `messages_tab_enabled: false`) y el evento `app_home_opened`, sin
> alcances nuevos.

- Quedan fuera, a propósito: `chat:write.public` (el bot solo escribe en canales a los que lo invitaron), `im:write`
  (sin mensajes directos), `commands` (sin `/tasuke`), `reactions:*` (sin emojis como acciones) y `files:read` (los
  adjuntos de un hilo no se importan en el piloto). Sumar una función fuera del piloto suma su alcance y obliga a
  reinstalar la app.

### 3. Tokens sellados, configurados desde el panel
- El `PLATFORM_ADMIN` pega los dos tokens en la página «Instalación» ([ADR-0052](0052-instalacion-sin-friccion.md) §5).
  Ninguna variable de entorno es necesaria para activar Slack.
- Al guardar, la API valida los tokens (`auth.test` con el del bot y una apertura de conexión con el de nivel de app) y
  muestra el workspace conectado. Los tokens se guardan **sellados con la clave activa de sellado de la instalación**, como
  el cliente OAuth de Gmail, y el panel no vuelve a mostrarlos: solo se reemplazan o se quitan. Sin clave de sellado no se
  pueden guardar.
- Los tokens nunca van a un log, una traza ni un evento.

### 4. Una sola conexión activa por instalación
- Aunque haya varias réplicas de la API, solo una mantiene la conexión. Las réplicas compiten por un **lease en Mongo**
  con el mismo patrón que el ejecutor del scheduler ([02](../02-arquitectura.md)): un `findOneAndUpdate` atómico toma el
  lease vencido, que dura 60 segundos y su dueño renueva cada 20. Quien lo pierde cierra su conexión; quien lo toma abre
  una nueva.
- Durante un relevo o una reconexión pedida por Slack (`disconnect`) puede haber dos conexiones unos segundos: el inbox
  del punto 1 evita procesar dos veces el mismo envoltorio.
- Sin tokens configurados, nadie compite por el lease y la instalación funciona sin Slack (ADR-0037).

### 5. Identidad: el usuario de Slack se mapea a un agente por correo
- Cada acción lleva el id del usuario de Slack. El adaptador obtiene su correo (`users.info`, con `users:read.email`) y lo
  busca entre los agentes activos de la organización; `users.lookupByEmail` sirve en sentido contrario, para mencionar a
  un agente. El mapeo se guarda en caché por un tiempo acotado y se revalida al vencer.
- Un usuario sin agente, o con un agente desactivado, recibe un mensaje efímero que lo explica y no se ejecuta nada (regla
  de oro 3).
- Los roles y los equipos salen siempre de Tasuke Desk, nunca de Slack: ser administrador del workspace no da ningún
  permiso (regla de oro 9). La autorización vive en los casos de uso, igual que desde el panel.

### 6. Alcance del piloto
Dentro del piloto (decisión del dueño del producto):
- **Notificaciones:** un hilo por ticket en el canal del producto y uno por derivación en el canal del equipo destino
  ([06](../06-integraciones.md)).
- **Trabajo en el hilo:** lo que un agente escribe en el hilo se guarda como nota interna del ticket.
- **Botones:** tomar, derivar (modal con equipo, motivo y resumen) y cambiar estado (solo las transiciones que permite el
  flujo).
  > Modificado por [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §7: también solicitar información,
  > devolver y redirigir una derivación, cada una con su modal.
- **Responder al cliente:** un botón abre un modal que invoca `ReplyToCustomer`, con la ventana para deshacer
  (**Deshacer** y **Enviar ahora**, [ADR-0008](0008-envio-diferido.md)).

Fuera del piloto, como deseables para después ([08](../08-roadmap.md)): App Home, recordatorios por mensaje directo, el
shortcut «Enviar al cliente» sobre un mensaje y `/tasuke`, que sigue en estado Propuesta
([ADR-0033](0033-creacion-de-tickets-desde-slack.md)).

> Modificado por [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md): el App Home entra en el piloto, antes que
> el widget para clientes (decisión del dueño del producto, 2026-10-20).

### 7. HTTP Events API para la versión alojada, en el futuro
- La versión alojada podrá recibir Slack por HTTP (Events API e interactividad con firma verificada) con una app publicada,
  como prevé [12](../12-modelo-de-producto.md). Requiere su propio ADR.
- Los dos transportes son intercambiables: entregan el mismo envoltorio al mismo traductor, que produce los mismos comandos
  de casos de uso con un actor identificado. Nada del dominio ni de los casos de uso sabe por qué transporte llegó.

### 8. Límites de Slack y datos mínimos
- Lo que se publica en Slack pasa por una cola con unos 1 mensaje por segundo por canal, sobre el scheduler y el outbox;
  un `429` se reintenta en el instante que indica `Retry-After`.
- Los mensajes de Slack llevan el mínimo de datos personales (regla de oro 7): nombre del contacto, empresa y enlace al
  panel, nunca su correo ni su teléfono.
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) agrega una configuración de la organización, apagada
  por defecto, que lleva a los canales internos el texto de los pasos de la derivación; el correo exacto del contacto
  se reemplaza en todo texto escrito por personas.
- Un canal compartido con otra organización (Slack Connect, `is_ext_shared`) se trata como `external` y nunca recibe
  contenido interno (regla de oro 2).

## Consecuencias
- Slack funciona en una instalación sin endpoints públicos, con dos tokens pegados desde el panel.
- Si se acepta: 07 precisa que la verificación de firma aplica al transporte HTTP; 06 anota el modelo de instalación y
  marca App Home, recordatorios y el shortcut como posteriores al piloto; C9 de 11 queda resuelto en este punto.
- La API gana el adaptador de Socket Mode, el lease de la conexión, la configuración sellada de Slack y el mapeo de usuarios.
- Mapear por correo confía en el workspace: quien administra Slack podría cambiar el correo de un usuario. Por eso solo se
  conecta el workspace propio de la organización, y desactivar al agente en Tasuke corta también su acceso por Slack
  ([09](../09-autenticacion.md)).
- Cambiar los alcances más adelante obliga a reinstalar la app en el workspace.

## Alternativas consideradas
- **HTTP Events API también en el autohospedado:** exige un endpoint público que el EKS de la empresa no ofrece, o un
  túnel de terceros.
- **Una app publicada de Tasuke para todas las instalaciones:** necesita un servidor central que reciba los eventos de
  todos; tiene sentido solo en la versión alojada.
- **Tokens por variables de entorno:** obliga a tocar el despliegue para activar Slack y deja los tokens en otro lugar que
  los demás secretos de la instalación.
- **Una conexión por réplica:** Slack reparte los envoltorios entre conexiones, pero los relevos, el orden de los mensajes
  y el límite por canal se vuelven más difíciles de razonar; una conexión con lease alcanza para el volumen del piloto.
