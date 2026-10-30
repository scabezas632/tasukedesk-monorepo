# ADR-0061: Rebotes del correo saliente

- Estado: Aceptada (2026-10-16)
- Implementación: Completa
- Fecha: 2026-10-16
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§8: el `Message-ID` de un reenvío lleva el número de envío; §9: los
  rebotes dejan de ignorarse y hay una transición nueva `SENT → FAILED`),
  [ADR-0024](0024-descarte-de-tickets.md) (§1: un `DELIVERY_STATUS` se lee antes de descartarse y se evalúa antes que
  `AUTO_SUBMITTED`)
- Relacionada con: [ADR-0008](0008-envio-diferido.md) (envío diferido y efectos en `ReplyDelivered`),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (outbox e inbox),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) y [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (avisos del
  sistema), [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (contactos en el panel),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§5: destinatarios de los avisos sin asignado)

## Contexto
Una respuesta por correo pasa a `SENT` cuando Gmail acepta el envío (ADR-0048 §9). Eso no significa que llegó: el
servidor del cliente puede rechazarla después y devolver una notificación de estado de entrega (DSN, RFC 3464) dentro de
un `multipart/report; report-type=delivery-status` (RFC 6522). Hoy ese correo se ignora con el motivo `DELIVERY_STATUS`
(ADR-0024 §1, `apps/api/src/email/application/inbound-rules.ts`), así que el agente cree que el cliente recibió una
respuesta que nunca llegó y el ticket queda esperando al cliente. ADR-0048 §9 dejó la correlación como trabajo posterior.

Lo que existe hoy en el código:
- El `Message-ID` de una respuesta es `<{número}.{id de la respuesta sin guiones}@{dominio de la casilla}>`
  (`email-reply.channel.ts:83`), **el mismo para todo envío de la respuesta**, reenvíos incluidos: el id de entrega es el
  id del mensaje (`deliver-reply.ts:128`). Si Gmail lo reemplaza, se guarda el suyo en `email_sent_replies`
  (`messageIdHeader`, una fila por respuesta que se sobrescribe) y en `Message.email.messageId` al pasar a `SENT`.
- Reenviar (`FAILED → SCHEDULED`) conserva `effectsAppliedAt` (`message.ts:382`). Al volver a `SENT` se emite otro
  `ReplyDelivered`, pero `takeDeliveryEffects` devuelve `false` porque ya estaban aplicados (`message.ts:373`,
  `apply-reply-delivered-effects.ts:64`): **los efectos no se repiten**. Sí se repite el reflejo en el hilo de Slack, que
  publica cada entrega (`slack-thread-events.handler.ts:114`).
- El correo de un contacto cambia solo por el puente de usuarios de un producto (`resolve-contact.ts:157`,
  `Contact.changeDetails`); la instantánea del ticket guarda el correo del momento de apertura y no cambia (docs/03), y
  una respuesta sale a esa dirección (`deliver-reply.ts:137`), con copia a los participantes del hilo.
- Los avisos del sistema (ADR-0035, 0050, 0053) usan `<{número o «notice»}.{id del aviso}@{dominio}>`
  (`email-system-notice.channel.ts:50`): ese id no es el de ninguna respuesta.

El dueño del producto decidió de forma explícita (2026-10-16) qué es un rebote, a quién se avisa, que el SLA y el estado
del ticket no cambian, la transición `SENT → FAILED` con el motivo `BOUNCED`, la marca de la dirección y que la demora
solo deja una nota. Este ADR fija esas decisiones y el diseño técnico de la correlación.

## Decisión

### 1. Qué es un rebote y qué es una demora
- Se lee cada bloque por destinatario del DSN (`Action` y `Status`, RFC 3464 §2.3), en este orden:
  1. **Rebote:** `Action: failed`, o un `Status` de clase 5 (`5.x.x`).
  2. **Demora:** `Action: delayed`, o un `Status` de clase 4 (`4.x.x`).
  3. **Sin efecto:** `delivered`, `relayed` o `expanded`.
- Solo cuenta el bloque del destinatario principal de la respuesta (el `To`, la dirección de la instantánea del
  contacto). Un rebote de una dirección en copia no cambia la respuesta: el cliente la recibió.
- Solo se lee un DSN **autenticado**: su remitente pasa la misma verificación que un correo entrante (SPF o DKIM alineado
  con el dominio del `From`, por el `Authentication-Results` de `mx.google.com`, ADR-0048 §4, `senderAuthenticated`). Un
  DSN falsificado por quien conoce el `Message-ID` (por ejemplo, alguien en copia) no tiene efecto.
- Un DSN no autenticado, sin efecto, que no se correlaciona (§2) o viejo (§3) se ignora como hoy: sin guardarse, con un
  log y una métrica por motivo, sin datos personales.

### 2. Correlación con la respuesta
- El contexto `email` reemplaza el «ignorar» de `DELIVERY_STATUS` por un lector de DSN y evalúa el reporte **antes** que
  `AUTO_SUBMITTED` (un DSN puede traer esa cabecera). El veredicto de spam sigue primero.
- Se toma el `Message-ID` del mensaje original de la parte `text/rfc822-headers` o `message/rfc822` del reporte:
  1. Si tiene nuestra forma y el dominio de una casilla de la organización, da el número, la respuesta y el envío (§3).
  2. Si no, se busca en `email_sent_replies` por `messageIdHeader` (Gmail reemplazó el nuestro).
  3. Si el reporte no trae el mensaje original (RFC 6522 la deja opcional), se prueba `In-Reply-To` solo si tiene
     nuestra forma exacta. `References` nunca: nombra el hilo, no la respuesta rebotada.
- Lo que no da una respuesta de la organización no se correlaciona. Es el caso de los avisos del sistema: su id no es el
  de una respuesta, así que sus rebotes se ignoran como hoy.

### 3. Número de envío: un rebote viejo no afecta un reenvío
- La respuesta gana un **número de envío** (`sendNumber`): 1 en el primer envío, y cada reenvío lo incrementa.
- El `Message-ID` del envío 1 no cambia; desde el 2 es `<{número}.{id sin guiones}-{n}@{dominio}>`, que sigue cumpliendo
  la forma que lee el hilado (ADR-0048 §8). `email_sent_replies` guarda una fila por (respuesta, envío).
- Un rebote solo aplica a una respuesta en `SENT` cuyo envío actual es el del `Message-ID`. Un DSN repetido (la respuesta
  ya está `FAILED`) o uno de un envío anterior es un no-op. Compararlo con `sentAt` no alcanza: los DSN no traen una fecha
  obligatoria del envío original.
- Además arregla un riesgo actual: con un solo `Message-ID` y una fila por respuesta, el reintento dudoso de un reenvío
  (ADR-0048 §9) encontraría el envío anterior y daría por enviada una respuesta que no salió.

### 4. Caso de uso y eventos en `ticketing`
- El contexto `email` llama a un caso de uso de `ticketing` (`RecordReplyDeliveryReport`) con un actor `SYSTEM` del
  tenant de la casilla y un motivo propio (`email-delivery-report`), como el sondeo (`poll-mailbox.ts:104`) y los demás
  comandos del sistema (regla de oro 3). Las direcciones del reporte viajan solo en memoria para comparar con el `To`.
- **Rebote:** `SENT → FAILED` con el motivo `BOUNCED`, nuevo en el conjunto cerrado de `ReplyFailureReason`, y un código
  de rebote (§6). Se emite un evento nuevo, `ticketing.reply-bounced` (ids del ticket, producto, mensaje, autor y
  contacto, y el código). No se reutiliza `ticketing.reply-failed`: su contrato dice que no hubo `ReplyDelivered`, y aquí
  sí lo hubo.
- **Demora:** la respuesta guarda `deliveryDelayedAt` (el instante en que llegó el último DSN de demora) y sigue `SENT`.
  Sin evento, como la espera del canal (`channelWaitSince`): es un dato visible, no un hecho al que alguien reaccione.
- Reenviar no cambia: `ResendReply` (`FAILED → SCHEDULED`) vale para una respuesta rebotada, con la misma política que
  `ReplyToCustomer`. El reenvío limpia `deliveryDelayedAt`.

### 5. SLA, estado del ticket y efectos ya aplicados
- Los efectos de `ReplyDelivered` no se deshacen: la primera respuesta del SLA queda cumplida, y el pase automático a la
  espera del cliente no se revierte. La regla de oro 4 no cambia.
- **Regla:** `resend` nunca limpia `effectsAppliedAt`, así que el `ReplyDelivered` del reenvío no vuelve a aplicar los
  efectos (hoy ya es así, §Contexto).
- El estado del ticket nunca cambia por un rebote; el agente decide.

### 6. Códigos de rebote
- Conjunto cerrado, derivado de la clase y el sujeto del `Status` (RFC 3463):
  `UNKNOWN_RECIPIENT` (`5.1.x`, dirección inexistente), `MAILBOX_FULL` (`5.2.2`), `MAILBOX_UNAVAILABLE` (otro `5.2.x`,
  por ejemplo deshabilitada), `REJECTED` (`5.7.x`, política o seguridad) y `OTHER` (el resto, o `failed` sin `Status`
  de clase 5).
- El texto libre del DSN (`Diagnostic-Code`, el cuerpo legible) nunca se guarda, se registra ni se muestra: puede traer
  la dirección del cliente.

### 7. Aviso de campana
- Un rebote crea un aviso nuevo, `REPLY_BOUNCED`, para el autor de la respuesta y el agente asignado al ticket, sin
  duplicados. Si el ticket no tiene asignado, lo reciben, en lugar del asignado, los `SUPERVISOR` o superiores de la mesa
  de ayuda dueña, como los avisos de SLA (ADR-0058 §5). Lo decide `NotificationPolicy`, desde `ticketing.reply-bounced`.
- La demora no avisa: solo se ve en la respuesta.

### 8. Marca de dirección rebotada en el contacto
- Un consumidor de `contacts` marca el contacto con la fecha y el código del rebote, y guarda (bajo `pii`) la dirección
  marcada, que obtiene del `To` de la respuesta por un puerto de lectura. Solo marca si esa dirección es el correo actual
  del contacto: un rebote de una dirección anterior no marca la nueva.
- La marca se borra cuando el contacto se resuelve por un correo entrante autenticado (ADR-0048 §4) desde esa dirección,
  y cuando cambia el correo del contacto. No se borra con un `SENT`: solo dice que Gmail aceptó el envío.
- Ese correo autenticado deja registrada la confirmación de la dirección aunque no haya marca: un rebote registrado
  antes de él, cuyo evento se procesa después, no marca el contacto. Cuesta una escritura del contacto por cada correo
  autenticado, sin evento de auditoría cuando no había marca que borrar.
- El panel muestra la marca, con fecha y motivo y sin la dirección (el agente no ve el correo del contacto), en el
  ticket y en el editor de la respuesta. **Nunca bloquea el envío:** `ReplyToCustomer` no cambia.
- `contacts` emite eventos de marca y de borrado con el id del contacto y el código, para la auditoría.

### 9. Reglas de oro y Gmail
- **1:** nada sale hacia el cliente por un rebote. Un DSN nunca llega a `ReceiveEmail`, así que no abre ticket ni dispara
  el acuse (ADR-0050); la política de avisos ya excluye `mailer-daemon` (`system-notice.policy.ts:59`).
- **3:** el DSN no es un contacto; el comando lo hace el sistema con un actor `SYSTEM`.
- **7:** eventos, avisos, logs y métricas llevan ids y códigos, nunca la dirección ni el texto del DSN.
- **Supuesto a comprobar en el piloto:** que Gmail deja los DSN en la bandeja de entrada de la casilla que envió (desde
  `mailer-daemon@googlemail.com`, como `multipart/report` con la parte del mensaje original) y que el sondeo los lee. El
  código y la documentación del repositorio no lo confirman; si falta la parte original, el reporte no se correlaciona.
- **Segundo supuesto a comprobar en el piloto:** que el DSN que genera el propio Gmail (rechazo durante el envío SMTP)
  llega con un `Authentication-Results` de `mx.google.com` y DKIM `d=googlemail.com` alineado con su `From`, y por eso
  pasa §1. Una fuente secundaria muestra un DSN real de Gmail con DKIM `googlemail.com` y DMARC en `pass`, pero no hay
  documentación oficial. La métrica de no autenticados distingue el remitente `mailer-daemon@googlemail.com` del resto:
  si los DSN de Gmail caen ahí, se revisa §1 con una muestra real antes de relajar la regla.

## Consecuencias
- [ADR-0048](0048-canal-de-correo.md) §9 queda modificado: un rebote se correlaciona y lleva la respuesta a `FAILED`.
  Las transiciones pasan a ser `SCHEDULED → SENDING → SENT | FAILED`, `SENT → FAILED` (rebote), `SCHEDULED → CANCELLED`
  y `FAILED → SCHEDULED`. §8 gana el sufijo de envío en el `Message-ID`.
- [ADR-0024](0024-descarte-de-tickets.md) §1: `DELIVERY_STATUS` sigue sin crear tickets, pero se lee antes de ignorarse.
- Una respuesta rebotada deja de verse para el cliente en el widget y la API (que solo muestran respuestas `SENT`) y deja
  de citarse en las respuestas siguientes (`deliver-reply.ts:244`).
- `packages/contracts` gana `BOUNCED`, el evento `ticketing.reply-bounced`, el conjunto de códigos de rebote y los
  eventos de la marca del contacto; `notifications` gana `REPLY_BOUNCED`.
- `email_sent_replies` pasa a una fila por envío, con un índice por `messageIdHeader` para la correlación.
- Se pierden los rebotes de servidores que no firman con DKIM ni publican SPF para el `From` del DSN: se ignoran como
  hoy. Se mide en el piloto con la métrica de no autenticados.
- Métricas nuevas por resultado del reporte: rebote, demora, sin efecto, no autenticado, no correlacionado, viejo y solo
  copia.

## Alternativas consideradas
- **Reutilizar `ticketing.reply-failed` con `BOUNCED`:** rompe su contrato («no hubo `ReplyDelivered`») para quien ya
  lo consume.
- **Distinguir un DSN viejo por `sentAt`:** el DSN no trae con certeza la fecha del envío original.
- **Correlacionar por `References`:** apunta al hilo, no a la respuesta, y puede elegir otra respuesta del ticket.
- **Bloquear el envío a una dirección rebotada o cambiar el estado del ticket:** fuera de alcance por decisión del
  dueño del producto; un rebote temporal mal clasificado dejaría al cliente sin respuesta.
- **Revertir la primera respuesta del SLA:** cambiaría reportes hacia atrás y la regla de oro 4.
- **Aceptar cualquier DSN que se correlacione:** un tercero que conoce el `Message-ID` podría ocultar una respuesta del
  widget, avisar en falso y marcar el contacto.
