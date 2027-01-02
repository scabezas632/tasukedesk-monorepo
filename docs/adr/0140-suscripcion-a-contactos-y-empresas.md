# ADR-0140: Suscripción a contactos y empresas, y avisos por mensaje directo de Slack

- Estado: Aceptada (2026-12-03)
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-03 preguntó si un usuario «(agente, lector, administrador, etc)
  se "suscriba" a un contacto o empresa para que le lleguen notificaciones cuando se crea/asocia un ticket por parte de
  el» y si ese aviso puede llegar «a su canal propio de slack». Ese mismo día eligió el mensaje directo, Slack para
  todos los tipos de aviso, apagado por defecto (§3), el contenido del Inicio de Slack (§4) y avisar por cualquier
  ticket de la empresa (§2). Lo aceptó ese mismo día, con el tope de 200 suscripciones (§1). El 2026-12-04, al revisar
  la implementación, pidió borrar la suscripción de un contacto o una empresa que se borra (§1), avisar también cuando
  un ticket de triage recibe producto («Sobre el triage, si, que se avise», §2) y que el aviso de SLA de una derivación
  diga cuándo vence (§4).
- Fecha: 2026-12-03
- Modifica a: [ADR-0102](0102-perfil-del-agente.md) (§6.1: el agente puede suscribirse a contactos y empresas; §6.2:
  el canal `SLACK` existe; §6.4: lo que no se silencia vale para la campana),
  [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (§7: la pestaña «Mensajes» se enciende, de solo lectura),
  [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§2: los mensajes directos no necesitan `im:write`,
  que sigue fuera)
- Relacionada con: [ADR-0032](0032-contactos-resolucion-y-administracion.md) y
  [ADR-0030](0030-workspace-multi-tenant.md) (contactos y empresas de la organización),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) y
  [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md) (cómo un ticket toma su empresa),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) y [ADR-0121](0121-rol-lector.md) (quién lee contactos y
  empresas; el Lector), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (§6: correo del contacto
  reemplazado), [ADR-0085](0085-automatizaciones-de-tickets.md) (las automatizaciones, que no cambian)

## Contexto

Quien atiende una cuenta (un agente, alguien de Customer Success con el rol Lector, un administrador) quiere enterarse
cuando un cliente o una empresa abre un ticket, sin revisar la bandeja, y quiere el aviso en su Slack.

### Lo que hay hoy

- **Automatizaciones (ADR-0085).** Un `PRODUCT_ADMIN` puede escribir «Ticket creado, empresa = ACME → avisar a
  agentes». Sirve a medias: la escribe un administrador, no quien quiere el aviso; vale para un producto; no tiene
  condición por contacto; no reacciona cuando un ticket se vincula a la empresa después; y no acepta a un Lector como
  agente avisado (ADR-0121, límites conocidos). El aviso llega solo a la campana.
- **La campana y las preferencias (ADR-0102 §6).** Cada aviso es un `AgentNotification` sin texto. El perfil tiene la
  matriz de tipo de aviso por canal (`PANEL`, `EMAIL`, `SLACK`), pero solo `PANEL` existe
  (`AVAILABLE_NOTIFICATION_CHANNELS` en `apps/api/src/identity/domain/agent-preferences.ts`). Las preferencias guardan
  solo lo que el agente cambió: lo demás vale `true`. `SLA_BREACHED` y `TICKET_ASSIGNED` no se silencian «en ningún
  canal que exista». §6.1 dice: «El agente no puede suscribirse a algo que la política no le envía».
- **Contactos y empresas.** Son de la organización, no de un producto (ADR-0032, ADR-0030). Un ticket toma la empresa
  de su contacto al abrirse; un contacto nuevo con el dominio de una empresa se vincula al resolverse, antes de que
  exista el ticket (ADR-0092 §1). Después, la empresa del ticket cambia por dos caminos, los dos con el evento
  `ticketing.ticket-company-changed`: una persona desde el ticket (ADR-0041) o el sistema cuando se agrega un dominio a
  la empresa (ADR-0092 §2, `follow-contact-company-by-domain.ts`), que puede vincular cientos de tickets de una vez.
- **Slack.** El usuario de Slack se encuentra por el correo del agente (ADR-0054 §5). El Inicio (ADR-0074) es personal
  y muestra el asunto y el nombre del contacto, con el correo exacto del contacto reemplazado (ADR-0070 §6). El
  manifiesto deja la pestaña «Mensajes» apagada (ADR-0074 §7).

### Lo que dice Slack de los mensajes directos

- `chat.postMessage` con el alcance `chat:write` y el id del usuario como `channel` publica en la pestaña «Mensajes»
  de la app de ese usuario. `im:write` solo hace falta para `conversations.open`
  ([chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/)). ADR-0054 §2 y ADR-0074 suponían
  lo contrario.
- Lo que la app manda por mensaje directo se ve en la pestaña «Mensajes». Con `messages_tab_read_only_enabled` la
  persona no puede escribirle a la app.
- Cambiar el manifiesto sin sumar alcances ni eventos que pidan alcances no obliga a reinstalar la app
  ([Distribution](https://docs.slack.dev/app-management/distribution/)).

## Decisión

### 1. Seguir un contacto o una empresa

- **Quién:** cualquier agente con un rol en algún producto, `VIEWER` incluido. Cada uno sigue lo suyo: nadie suscribe
  a otro.
- **Qué:** un contacto o una empresa que esa persona puede leer en el panel (ADR-0057 §2, ADR-0121 §2). Lo que no puede
  leer no existe para ella (404), igual que hoy.
- **Dónde:** un botón «Seguir» / «Dejar de seguir» en la ficha del contacto (`/contacts/:contactId`) y en la de la
  empresa (`/companies/:companyId`), y la sección «Mis suscripciones» en el perfil, con la lista y la baja de cada una.
  A las fichas se llega desde la cabecera del ticket, que ya enlaza al contacto y a la empresa, o desde «Empresas» y
  «Contactos» en el menú.
- **Slack al seguir:** al tocar «Seguir», si el agente tiene Slack apagado para «Tickets de lo que sigo», aparece la
  casilla «Avisarme también por Slack». Marcarla prende `SLACK` para `SUBSCRIPTION_TICKET` en sus preferencias
  (`PATCH /v1/me/preferences`): la suscripción no guarda canal. Sirve para todo lo que sigue, no solo para esa ficha,
  y la casilla lo dice. No aparece si la organización no activó los mensajes directos o si el agente no tiene usuario
  de Slack (§5). Pedido por el dueño del producto el 2026-12-03: sin ella, seguir algo nunca llega a Slack hasta que el
  agente lo busca en su perfil.
- **Cuántas:** hasta 200 por agente, aceptado con este ADR.
- **Si el contacto o la empresa se borra:** sus suscripciones se borran y dejan de contar para el tope. Hoy una empresa
  no se borra, y un contacto se borra solo al eliminar un producto que era el único que lo conocía y sin tickets
  (ADR-0115 §3). Por eso, tras `products.product-deleted`, el contexto de notificaciones borra las suscripciones a lo
  que ya no existe, cada una por el mismo camino que «Dejar de seguir» (`notifications.subscription-removed`, en nombre
  del sistema). Una forma nueva de borrar contactos o empresas tendrá que hacer lo mismo.
- **Modelo:** el contexto de notificaciones guarda `CustomerSubscription` (`agentId`, `target`: `CONTACT` o `COMPANY`,
  `targetId`, `createdAt`), única por agente y destino. Un agente desactivado conserva sus suscripciones y no recibe
  avisos, como hoy con todo aviso.

Esto cambia ADR-0102 §6.1: la organización sigue decidiendo los avisos de las reglas, los roles y las
automatizaciones, y además cada agente puede suscribirse a contactos y empresas. No le da a nadie acceso a un ticket
que no ve (§2).

### 2. Qué tickets avisan

| Suscripción | Avisa cuando |
|---|---|
| Empresa | Se abre un ticket con esa empresa, sin importar cómo el contacto quedó vinculado (a mano, por dominio o desde un ticket anterior). |
| Empresa | Un ticket existente pasa a esa empresa: lo vincula una persona desde el ticket (ADR-0041) o el sistema por dominio (ADR-0092 §2). |
| Contacto | Ese contacto abre un ticket. |

- «Se abre un ticket» es cualquier ticket nuevo, también uno que nace de otro (seguimiento, división o movimiento a otro
  producto, ADR-0035 y ADR-0095).
- **Triage:** un ticket en triage no tiene producto y no avisa a nadie mientras está ahí. Cuando se clasifica en un
  producto (`ticketing.ticket-triaged`, ADR-0018) avisa como un ticket que se abre (`OPENED`), con el contacto y la
  empresa que tiene en ese momento. Quien lo clasificó no recibe el aviso.
- **Un aviso por ticket**, sin resumen. Agregar un dominio que vincula cientos de tickets manda cientos de avisos: el
  dueño del producto lo aceptó («la idea es avisar por cualquier ticket creado de la empresa suscripta, independiente
  de si se asoció manualmente o por dominio»).
- Quien sigue al contacto y a su empresa recibe **un** aviso por ese ticket, no dos.
- **No avisa:** quitar la empresa de un ticket o cambiarla por otra (para quien sigue la anterior), ni el vínculo de un
  contacto con una empresa que no cambia ningún ticket.
- **Quien causó el aviso no lo recibe:** si una persona vincula un ticket a una empresa que ella misma sigue, no se
  avisa a sí misma.
- **Solo tickets que la persona ve:** la visibilidad se revisa **al crear el aviso**, no solo al leerlo, porque un
  mensaje de Slack no se puede ocultar después. La regla es la de la campana (`NotifiedTicketDirectory.visibleTo`).
- Un tipo de aviso nuevo, `SUBSCRIPTION_TICKET`, con `subscription: { target, targetId, reason }` (`reason`: `OPENED`
  o `LINKED`). La campana lo escribe como «Nuevo ticket de ACME» o «Ticket vinculado a ACME». Se puede silenciar.

### 3. Slack por mensaje directo, para todos los tipos de aviso

- El canal `SLACK` de ADR-0102 §6.2 pasa a existir para **todos** los tipos de aviso, `SUBSCRIPTION_TICKET` incluido.
  `EMAIL` sigue en «Próximamente».
- **Apagado por defecto** para todos los tipos y todos los agentes. Nadie recibe un mensaje directo hasta prender el
  tipo en su perfil. En `PANEL` el valor por defecto sigue siendo `true`.
- **ADR-0102 §6.4 vale para la campana.** `SLA_BREACHED` y `TICKET_ASSIGNED` siguen sin poder silenciarse en el panel;
  en Slack se prenden y apagan como los demás.
- **Cuándo sale un mensaje directo:** cuando se crea un aviso, el agente tiene `SLACK` prendido para ese tipo, la
  organización activó los mensajes directos (§5), el agente tiene un usuario de Slack (por su correo, ADR-0054 §5) y
  todavía ve el ticket.
- **Solo usuarios del workspace de la instalación.** Un usuario de otra organización (Slack Connect) nunca recibe un
  mensaje directo.
- El envío pasa por la misma cola que el resto de Slack (ADR-0054 §8): un mensaje por segundo por canal, y un `429` se
  reintenta cuando indica `Retry-After`. Si Slack rechaza el envío (usuario desactivado, `channel_not_found`), se
  registra con ids y el aviso sigue en la campana.

### 4. Qué dice el mensaje directo

Lo mismo que el Inicio de Slack (ADR-0074 §6), en el idioma del panel del agente (ADR-0102 §5.2):

- el tipo de aviso, con el mismo texto que la campana;
- el número del ticket, el asunto (de `TicketDigests`, con el correo exacto del contacto reemplazado, ADR-0070 §6), el
  nombre del contacto, la empresa y el producto;
- el enlace «Abrir en el panel» al ticket.

Según el tipo de aviso, suma lo que la campana ya muestra: el reloj y el vencimiento en un aviso de SLA (con el formato
de fecha de Slack, en la zona de quien lo lee; el de una derivación guarda en el aviso el vencimiento de su reloj al
crearse, porque el aviso es por ticket y no nombra la derivación), el nombre y el texto de la regla en un aviso de automatización
(configuración del producto, ADR-0085 §3). Un aviso sobre el agente (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`) no tiene
ticket.

**Nunca:** el texto de los mensajes, las notas internas, los pasos de una derivación, los valores de los campos
personalizados, ni el correo o el teléfono del cliente. El mensaje directo, como el Inicio, no es un canal: no aplica
`external` (regla de oro 2) y nunca lleva contenido interno. Las reglas de oro 2 y 7 no cambian: el asunto ya llega
al Inicio con estas mismas reglas.

El mensaje no se edita después: es un aviso, no un reflejo del ticket.

> Precisión de [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §7 (2027-01-01): se anota qué mensajes hablan de un ticket (canal e
> id, sin texto), para eliminarlos cuando el ticket se borra.

### 5. Manifiesto y activación por organización

- El manifiesto de ADR-0074 §7 enciende la pestaña «Mensajes», de solo lectura, **sin alcances ni eventos nuevos**:

  ```yaml
  features:
    app_home:
      home_tab_enabled: true
      messages_tab_enabled: true            # los avisos de este ADR
      messages_tab_read_only_enabled: true  # nadie le escribe a la app (sin message.im)
  ```

- `im:write` sigue fuera (ADR-0054 §2): el mensaje sale con `chat.postMessage` al id del usuario.
- Tasuke no puede leer si la pestaña está encendida. Por eso «Instalación › Slack» suma el interruptor «Mensajes
  directos», apagado por defecto, que el administrador de la organización enciende después de actualizar el manifiesto.
  El cambio se audita.
- Mientras está apagado, la columna Slack del perfil se ve deshabilitada con «Tu organización todavía no activó los
  mensajes directos de Slack». Un agente sin usuario de Slack la ve deshabilitada con «No encontramos tu usuario de
  Slack con tu correo». En los dos casos el aviso queda en la campana.

### 6. Casos de uso, API y eventos

| Caso de uso | Actor | API | Evento |
|---|---|---|---|
| `FollowCustomer` | el propio agente | `PUT /v1/me/subscriptions/{contacts\|companies}/:id` | `notifications.subscription-added` |
| `UnfollowCustomer` | el propio agente | `DELETE /v1/me/subscriptions/{contacts\|companies}/:id` | `notifications.subscription-removed` |
| `ListMySubscriptions` | el propio agente | `GET /v1/me/subscriptions` | — |
| `PruneGoneSubscriptions` | el sistema, tras `products.product-deleted` | — | `notifications.subscription-removed` |
| `ChangeSlackDirectMessages` | administrador de la organización | «Instalación › Slack» | `installation.slack-direct-messages-changed` |

- Las políticas viven en los casos de uso (regla de oro 9). Seguir algo que no se puede leer es 404; pasar el tope es
  422. Seguir dos veces y dejar de seguir algo que no se seguía no cambian nada.
- `PATCH /v1/me/preferences` acepta `SLACK` en la matriz de avisos.
- Los eventos llevan ids, nunca nombres ni correos.
- El glosario de [03](../03-modelo-de-dominio.md) suma «suscripción» (`CustomerSubscription`) al implementarse.

## Consecuencias

- Customer Success, con el rol Lector, sigue sus cuentas sin pedirle una regla a un administrador.
- Cualquier agente puede recibir sus avisos en Slack, si los prende. Para quien no hace nada, nada cambia.
- Agregar un dominio a una empresa seguida produce una ráfaga de mensajes directos, uno por segundo por persona.
- Un mensaje directo no se puede retirar: si alguien pierde acceso a un ticket después, el mensaje sigue en su Slack.
  Por eso la visibilidad se revisa al enviarlo.
- Cada instalación tiene que actualizar el manifiesto y encender «Mensajes directos» para usarlos. Sin eso todo sigue
  como hoy.

## Fuera de alcance

- El correo como canal de avisos (`EMAIL` sigue en «Próximamente»).
- Seguir un ticket, un equipo o una etiqueta. «Seguidores y CC» sigue en el roadmap
  ([08](../08-roadmap.md)).
- Que un administrador suscriba a otros, o una cartera de clientes que limite lo que ve un Lector (ADR-0121).
- Avisar otros eventos de lo que se sigue (mensajes del cliente, cambios de estado).
- Un resumen que agrupe avisos, y editar el mensaje directo cuando el ticket cambia.
- Escribirle a la app por mensaje directo (el asistente de ADR-0074, pregunta abierta 1).

## Alternativas consideradas

- **Un canal que el usuario elige e invita al bot.** Descartada el 2026-12-03: obliga a validar que el canal sea
  interno (regla de oro 7) y no es lo que prevé ADR-0102.
- **Slack solo para el aviso nuevo.** Descartada por el dueño del producto: quiso todos los tipos.
- **Slack prendido por defecto, como la campana.** Descartada: al actualizar, todos los agentes con usuario de Slack
  recibirían un mensaje por cada aviso, sin poder apagar `SLA_BREACHED` ni `TICKET_ASSIGNED`.
- **Un mensaje directo como la campana (tipo, número y producto).** Descartada: ni siquiera diría qué empresa disparó
  el aviso.
- **Avisar solo los vínculos que hace una persona, o resumir los de dominio en un mensaje.** Descartadas por el dueño
  del producto (§2).
- **Ampliar las automatizaciones (ADR-0085) con una condición por contacto.** Descartada: las escribe un
  administrador, son por producto y no avisan a un Lector.
- **`im:write` y `conversations.open`.** Innecesarios: `chat.postMessage` al id del usuario alcanza con `chat:write`.

## Preguntas abiertas

1. **Reinstalación.** Según Slack, encender la pestaña «Mensajes» no pide reinstalar. Se confirma al actualizar el
   manifiesto en la instalación del piloto; mientras tanto «Mensajes directos» sigue apagado y nada cambia (§5).

El tope de 200 suscripciones por agente (§1) quedó resuelto al aceptar el ADR.
