# 05 — Flujos

## Ingreso de un ticket

1. Un adaptador (widget, correo, API) recibe la solicitud. El adaptador de correo ignora antes los
   mensajes automáticos (ver «Correo automático y descarte»).
2. Identifica al actor y resuelve el producto (clave del widget, casilla de destino,
   API key). Widget y API sin producto resoluble se rechazan.
3. Traduce a `OpenTicketCommand` con `source` y `externalId`.
4. `OpenTicket` resuelve el contacto, reserva el número (`{PREFIJO}-{secuencia}`), fija
   `ownerTeamId` con el equipo de nivel 1 del producto, crea el ticket y emite `TicketOpened`. Un correo cuya casilla no corresponde a ningún producto, o
   dirigido a varias casillas de producto, queda en `PENDING_TRIAGE` con número `TRI-`.
5. Las reglas de notificación del producto publican el ticket en su canal de Slack y se
   guarda el `thread_ts` para el hilo.

Si el correo es respuesta a un hilo existente, se agrega como mensaje del cliente en vez de crear un ticket (ver
«Correo entrante»).

## Correo entrante (ADR-0048)

1. La tarea recurrente de cada casilla conectada (`email.poll-mailbox`, cada 15 s) lee de Gmail lo que cambió desde su
   cursor (mensajes nuevos y los que una persona sacó del spam). Si Google ya no conserva el historial desde el cursor,
   relee la bandeja de entrada de los últimos 7 días sin la etiqueta `Tasuke/Procesado`, y lo deja en el log
   (`mailbox_resynchronized`): lo anterior a esos 7 días no se lee.
2. Lo enviado por la propia casilla no se toca. Lo automático, masivo, los rebotes, el spam de Gmail y el correo de otra
   casilla de la instalación se ignoran: no se guardan, se etiquetan y queda una línea de log con el motivo.
3. Los destinatarios (`To`, `Cc`, sin la subdirección) deciden el producto: casillas de un producto → ese producto;
   de varios, o solo la casilla por defecto → triage; ninguna (copia oculta, reenvío) → la casilla en la que llegó.
4. `ReceiveEmail`: un `Message-ID` ya recibido en la organización no escribe nada. Busca el ticket por los `Message-ID`
   guardados a los que responde, por el número de nuestro `Message-ID` o por la subdirección (`soporte+IBU-1042@`),
   nunca por el asunto. Si el remitente pasó SPF o DKIM alineado (según `mx.google.com`) y participa del ticket, el
   correo se agrega (un agente activo de la organización deja una nota interna, salvo que sea el solicitante del ticket,
   cuyo correo entra como su mensaje: [ADR-0048](adr/0048-canal-de-correo.md), actualización del 2026-10-19; un `SOLVED` se reabre, un
   `WAITING_CUSTOMER` vuelve a `OPEN`, un `CLOSED`, o uno con los datos congelados (ADR-0191 §5), pasa a su seguimiento, un `DISCARDED` lo guarda sin reabrir). Si no, abre un ticket nuevo, marcado «remitente no
   verificado» cuando no pasó.
5. La casilla etiqueta el correo `Tasuke/Procesado` y el cursor avanza solo cuando todos los mensajes leídos se
   entregaron: un corte a mitad se vuelve a leer (sin duplicar nada).

### Cuerpo limpio, firma plegada e imágenes en línea (ADR-0073)

Al ingresar, el adaptador limpia el cuerpo con reglas fijas (sin modelos) y marca dónde empieza la firma del cliente.
**Solo para el correo nuevo:** los mensajes guardados antes de este cambio no se recalculan y se ven como antes
([ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md) §4).

| Qué | Regla |
|---|---|
| Enlace repetido | `texto <url>` (o `texto [url]` en un correo que solo trae HTML) queda como `texto` cuando el texto ya es esa URL (sin esquema ni barra final) o el mismo teléfono (mismos dígitos). Si el texto visible es otro, la URL se conserva |
| `[image: X]` de una imagen en línea guardada (`cid:`) | Se conserva y se registra su posición (`inlineImages`). La imagen se elige por su `alt` o, si no, por el nombre del archivo, cada una una sola vez y en orden |
| `[cid:X]` (una imagen pegada en Outlook) | Si es un archivo del correo, se escribe como `[image: <nombre>]` y se registra con ese archivo, por su `Content-ID` ([ADR-0166](adr/0166-imagenes-estandar-por-su-contenido.md) §3). Si no, se deja como está |
| `[image: X]` sin imagen guardada (una imagen remota) | Dentro de la firma se quita (la línea entera si está sola). Fuera de la firma se conserva: su texto alternativo puede decir algo |
| Imágenes remotas | Nunca se descargan |
| HTML original | Sigue guardado como adjunto derivado, solo para agentes: es la referencia si la limpieza se equivoca. La retención de [ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md) también lo borra |

**Firma.** El cuerpo guarda el texto completo, también la firma; el mensaje marca dónde empieza (`signatureStart`),
siempre antes de la cita. La primera fuente que encuentra una firma gana:

1. **`html`:** el bloque que el programa de correo marca como firma (`div.gmail_signature` de Gmail, `#Signature` de
   Outlook), buscado en el texto antes de la cita.
2. **`delimiter`:** la firma que reconoce `email-reply-parser` (una línea `--`, «Enviado desde…», «Sent from…»).
3. **`heuristic`:** el último párrafo del texto propio del cliente, o lo que sigue en él a una línea de cierre
   («Saludos», «Atte.», «Gracias», «Regards»…). Es firma solo si hay texto antes, tiene al menos 2 líneas de hasta 60
   caracteres, al menos una línea es solo un teléfono, una URL, una dirección de correo, un dominio o un `[image: …]`
   (quizás tras una etiqueta corta como `Tel.`), y además sigue a una línea de cierre, tiene 2 de esas líneas o tiene
   3 líneas o más. Una frase que menciona un enlace no cuenta. Si el bloque tiene números que no son teléfonos (un
   número de pedido o de factura, un código de seguimiento, un monto), no se pliega: es contenido del cliente.

**Límite de tiempo.** `email-reply-parser` tiene medio segundo por lectura para buscar la cita y la firma `delimiter`. Un
correo normal, aun con una cadena muy larga, usa una fracción; uno armado para trabar la lectura (decenas de miles de
líneas vacías) queda sin cita ni firma plegadas por esa vía, con su texto completo, y no detiene al resto del sistema.

**Panel.** Muestra el texto, la firma plegada tras **«Firma»** y la cita plegada tras «Mostrar texto citado», en ese
orden. Cada `[image: X]` registrado se reemplaza en su lugar por la imagen, solo si es raster, descargada por la ruta
autorizada de los adjuntos ([ADR-0049](adr/0049-adjuntos.md) §4); si el adjunto se rechazó, falta o expiró, se ve el
texto `[image: X]`. Una firma mal detectada (sobre todo por la heurística) queda a un clic.

**Historial del correo** ([ADR-0167](adr/0167-historial-del-correo-como-conversacion.md)). Si el correo trae una cadena
anterior y sus mensajes se pueden separar, el panel los muestra encima del mensaje en la sección «Historial del correo»,
del más antiguo al más nuevo, cada uno con el autor y la fecha que dice el correo, sin verificar. Nace abierta en el mensaje
que abrió el ticket y cerrada en los siguientes. Si no se pueden separar, queda la cita plegada de siempre.

**Slack.** El reflejo de un correo del cliente en los hilos internos omite el historial de una respuesta (ADR-0167 §4) y lo
que va desde `signatureStart`: muestra
solo lo que escribió el cliente. Un mensaje sin firma detectada se refleja como antes. El reemplazo del correo y el
teléfono del contacto ([ADR-0070](adr/0070-contenido-de-los-mensajes-en-las-integraciones.md) §6) se sigue aplicando
al texto que queda.

**Respuesta.** La firma del cliente nunca entra en una cita saliente, y por defecto la respuesta no cita nada (ver
[Envío diferido con deshacer](#envío-diferido-con-deshacer) y los ajustes de respuesta en
[04](04-casos-de-uso.md#administración)).

## Acuse de recibo y aviso de `NOT_SUPPORT` (ADR-0050, ADR-0035 §3-4)

El aviso al cliente al derivar (ADR-0053) usa el mismo puerto y el mismo registro; se describe en [Derivación](#derivación).

1. `TicketOpened` de un ticket nuevo por correo de un producto (también el seguimiento de un `CLOSED`) llega desde el
   outbox a su consumidor, que programa la tarea `ticketing.send-system-notice` con el ticket y el correo que lo abrió.
   Nunca para el widget, la API, un ticket en triage ni una división. Un correo que se guarda en un ticket descartado como
   `NOT_SUPPORT` programa la misma tarea, en la misma transacción, para el aviso fijo; `SPAM` y `AUTOMATED` nunca.
2. `SendSystemNotice` abre primero el registro del ticket y del tipo de aviso (uno solo por ticket: una segunda ejecución
   no envía nada). Después decide: el acuse solo si el producto lo tiene encendido y el ticket sigue en su producto sin
   descartar; el aviso solo si el ticket sigue descartado por `NOT_SUPPORT`; ambos solo a un remitente autenticado (SPF o
   DKIM alineado) que no sea una dirección de sistema (`noreply`, `mailer-daemon`, `postmaster`, `bounce`) ni una casilla
   de la instalación, y nunca por una casilla en solo lectura. Al final cuenta el límite: 3 por dirección y producto en
   24 horas. Lo que no sale queda en el registro con su motivo y en una línea de log sin datos personales.
3. El texto es la plantilla del producto con sus campos (`{{ticket.number}}`, `{{ticket.subject}}` recortado a 120
   caracteres en una línea, `{{product.name}}`) o el texto fijo del aviso en el idioma del cliente; nunca el mensaje.
4. Sale por el puerto de avisos del sistema: desde la casilla del producto, en el hilo del correo, solo al contacto, con
   el nombre del equipo (`PRODUCT_ONLY`), `Auto-Submitted: auto-replied` y `X-Auto-Response-Suppress: All`. El acuse
   lleva `Re:` y el asunto del cliente, un `Message-ID` con el número y el `Reply-To` con subdirección si la casilla lo
   tiene encendido; el aviso tiene asunto fijo y no nombra el ticket.
5. Un fallo se reintenta como una respuesta (1, 5 y 15 minutos); sin casilla conectada espera hasta una hora; después se
   abandona con un log. El ticket no cambia. Lo enviado queda en la auditoría del ticket
   (`ticketing.acknowledgement-sent`, `ticketing.not-support-notice-sent`).

## Correo automático y descarte (ADR-0024)

El adaptador de correo ignora, sin almacenarlos, los mensajes con `Auto-Submitted` distinto de
`no`, `Precedence: bulk|list|junk`, notificaciones de estado de entrega (rebotes) y los marcados
como spam por el proveedor; también cuando serían respuesta a un hilo existente (un fuera de oficina
no agrega mensaje ni reabre el ticket). Solo queda un log sin datos personales y una métrica.

Lo que igualmente entra y no es soporte se descarta: cualquier agente con equipo (ticket en
`PENDING_TRIAGE`, ADR-0051) o del `ownerTeamId` (ticket de producto en categoría `NEW` sin respuesta
pública previa) ejecuta `DiscardTicket` con motivo `SPAM`, `AUTOMATED` o `NOT_SUPPORT`. El ticket pasa a
`DISCARDED`, no se borra, no se avisa al cliente y no cuenta en el SLA ni en las métricas de soporte. Si después el cliente
escribe por correo a un ticket descartado como `NOT_SUPPORT`, recibe una sola vez el aviso fijo de ADR-0035 (ver «Acuse de
recibo y aviso de `NOT_SUPPORT`»).
`RestoreDiscardedTicket` lo devuelve a su estado anterior hasta 30 días después.

## Triage

1. Cualquier agente activo de la organización que pertenece al menos a un equipo, de cualquier
   producto (ADR-0051), ve el ticket en la cola de triage del panel (enlace «Triage» con la cantidad que espera), ordenada
   por prioridad y luego por la espera más larga. Puede agregar notas internas; no puede
   responder al cliente.
2. `TriageTicket` («Asignar» en el panel) asigna cualquier producto de la organización que
   recibe tickets y, con él, el equipo mesa de ayuda dueño (`ownerTeamId`, ADR-0025). El ticket
   pasa al estado `NEW` por defecto del producto y a la versión vigente de su flujo, y se emite
   `TicketTriaged`. Si otro agente lo clasificó o lo cambió mientras tanto, se rechaza (409) y
   el panel lo informa. No se envía nada al cliente (ADR-0050).
3. Rigen las reglas de notificación del producto. El SLA del producto cuenta desde la creación
   del ticket, incluido el tiempo en triage.
4. El ticket conserva su número `TRI-` para siempre. Quien lo clasificó deja de verlo si no es
   de la mesa de ayuda del producto.

Si no es soporte, quien atiende la cola lo descarta (`DiscardTicket`). Restaurar un
ticket descartado desde triage todavía no está disponible (SP-9).

En la Fase 2, el ticket se anuncia en un canal de triage configurable y, al clasificarse, el
hilo se mueve o enlaza al canal del producto. El cliente no recibe acuse de recibo en triage ni
al clasificarse: sin producto no hay plantilla, idioma ni remitente (ADR-0050 §4, que modifica
ADR-0018).

## Derivación

```
Mesa de ayuda            Tasuke Desk                       Equipo especialista
     │  Derivar (equipo,      │                                   │
     │  motivo, resumen) ───▶ │ Escalation PENDING                │
     │                        │ Ticket → "En revisión interna" ─▶ │ Aviso en canal del equipo
     │                        │                                   │ Tomar → IN_PROGRESS
     │ ◀── Alerta ─────────── │ ◀── Solicitar información ─────── │
     │ Pregunta al cliente    │ AWAITING_INFORMATION              │
     │                        │ Ticket → "Información solicitada" │
     │ Responder a la         │                                   │
     │ derivación ──────────▶ │ ── IN_PROGRESS ─────────────────▶ │
     │                        │ Ticket → "En revisión interna"    │
     │                        │ ◀── Resolver (nota) ───────────── │
     │ ◀── "Pendiente de      │ Ticket → "Pendiente de comunicar" │
     │      comunicar"        │                                   │
     │ Responder al cliente ─▶│                                   │
```

**Redirección por error:** si Tecnología recibe algo que corresponde a Onboarding, la
redirige con motivo. La derivación conserva su historial y la mesa de ayuda recibe una
notificación informativa. Si el nuevo equipo es del mismo nivel, el reloj de ese nivel se
reinicia; si es de otro nivel (ej. de N2 a Desarrollo en N3), rigen las metas del nuevo nivel
desde ese momento. El tiempo total se conserva siempre (ADR-0019). El máximo es de 2
redirecciones por derivación: al alcanzarlo, la derivación solo puede resolverse o devolverse a la mesa de ayuda. En el
piloto no existe un camino para derivar a un supervisor
([ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md) §3).

**Quién actúa (ADR-0055 §1):** cualquier miembro activo del equipo destino toma, solicita información, redirige o
devuelve; resolver solo puede quien la tomó o un miembro del equipo destino con rol `SUPERVISOR` o superior. Derivar y
responder a la derivación son de la mesa de ayuda dueña del ticket. El especialista ve el ticket y su conversación en
solo lectura, sin el correo ni el teléfono del cliente, y nunca le responde.

**Solicitar información:** la derivación pasa a `AWAITING_INFORMATION` y el agente asignado al ticket recibe un aviso en la
campana (`ESCALATION_INFORMATION_REQUESTED`; sin asignado no hay aviso, ADR-0056 §2). Si hace
falta, la mesa de ayuda pregunta al cliente con `ReplyToCustomer`, como siempre; después contesta con «Responder a la
derivación» (`ProvideEscalationInformation`) y la derivación vuelve a `IN_PROGRESS`. Desde
[ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) §3 el ticket se mueve por turnos: al pedirse la
información pasa de «En revisión interna» a «Información solicitada» (rol `INFORMATION_REQUESTED`, categoría `OPEN`: el
SLA corre) y, cuando ya no queda ningún elemento de la ventana que espere a la mesa de ayuda, vuelve a «En revisión
interna». Solo se mueve desde el estado que puso el sistema: si un agente movió el ticket mientras tanto (por ejemplo, a
«Esperando cliente»), no se toca.

**Devolver:** con motivo; la derivación queda `RETURNED`, que es terminal, y si hace falta la mesa de ayuda crea otra.

**Agente desactivado ([ADR-0065](adr/0065-desasignar-y-liberar-al-desactivar-un-agente.md)):** al procesarse la desactivación, el
sistema desasigna sus tickets abiertos y libera las derivaciones que tomó: una `IN_PROGRESS` vuelve a `PENDING` en la cola del
equipo; una `AWAITING_INFORMATION` sigue esperando la respuesta y, al responderse, pasa a `PENDING`. El equipo la toma de nuevo;
no hay aviso por cada una, y la liberación queda en la auditoría y en el hilo del ticket. Reactivar al agente no le devuelve nada.

**Conversación entre la mesa de ayuda y el especialista ([ADR-0056](adr/0056-notas-y-avisos-de-la-derivacion.md)):**
mientras la derivación está abierta, los dos lados (la mesa de ayuda dueña del ticket y el equipo destino actual) le
agregan notas: desde la tarjeta de la derivación en el panel del ticket, desde la página de la derivación o escribiendo
en el hilo del ticket en el canal del equipo en Slack. Cada nota se refleja en los hilos del ticket en el canal del
producto y del equipo (nunca en un canal `external`). Una derivación cerrada no admite notas. La pregunta y la
respuesta formales siguen siendo «Solicitar información» y «Responder a la derivación», que mueven su estado. El agente
asignado al ticket recibe un aviso en la campana cuando el especialista pide información, y cuando la derivación se
resuelve o se devuelve (salvo que lo haya hecho él); el aviso abre el panel de derivaciones del ticket.
En Slack, la mesa de ayuda agrega notas y responde a la derivación con los botones de los pasos de la derivación en el
hilo del ticket del canal del producto, sin entrar a los canales de los equipos. En el panel, «Mis derivaciones» lista
las derivaciones abiertas de sus tickets (asignados a ella o de todo su equipo), primero las que esperan información. Las
cerradas están en sus pestañas, y «Vencidas» y «En riesgo» muestran las que apuran.
Para un especialista, que no es de la mesa de ayuda, «Mis derivaciones» abre la cola de sus equipos con el filtro
«Asignadas a mí»: las derivaciones que tiene, asignadas o tomadas (ADR-0134).

**Varias derivaciones y solicitudes internas abiertas (ADR-0055 §5, ADR-0125 §2):** la ventana del ticket cuenta sus
derivaciones abiertas (`PENDING`, `IN_PROGRESS` o `AWAITING_INFORMATION`) y sus dependencias abiertas (el ticket de la
solicitud interna no está en `SOLVED`, `CLOSED` ni `DISCARDED`). Al abrirse el primer elemento, el ticket pasa al estado
con el rol `INTERNAL_REVIEW` (o directo a `INFORMATION_REQUESTED` si ese elemento ya espera a la mesa de ayuda); abrir
otro o cerrar uno que no es el último no lo mueve, salvo por el turno. Al cerrarse el último pasa al estado con el rol
`PENDING_COMMUNICATION` si alguna derivación de esa ventana se resolvió o algún ticket dependiente terminó en `SOLVED` o
`CLOSED`, o al de rol `REOPEN` si todas se devolvieron o se descartaron; el cierre aplica también desde «Información
solicitada». El turno se recalcula sobre toda la ventana: con al menos un elemento que espera a la mesa de ayuda (una
derivación en `AWAITING_INFORMATION` o un ticket dependiente en `WAITING_CUSTOMER`), «Información solicitada»; sin
ninguno, «En revisión interna». El aviso al cliente de ADR-0053 solo lo abre una derivación, nunca una solicitud interna.
Son transiciones del sistema, como la reapertura: no salen de `SOLVED`, `CLOSED` ni `DISCARDED`, nunca llevan a
`SOLVED`, no usan aristas, condiciones ni validadores del flujo, y si la versión del flujo del ticket no tiene la transición el ticket se mueve
igual y queda un aviso en el log con ids solamente. El cliente sigue viendo «En curso» todo el tiempo (ADR-0053 §7,
ADR-0043).

**Validador:** el ticket no puede pasar a un estado `SOLVED` con derivaciones abiertas; el validador consulta el lector
real de derivaciones abiertas.

**Derivar un ticket con relacionados ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md) §2):**

1. Antes de derivar, el diálogo dice cuántos tickets relacionados tiene el ticket y que se vincularán los que lo admitan.
2. `EscalateTicket` crea la derivación como siempre y, en su misma unidad de trabajo, programa la tarea
   `escalations.link-related-tickets` (una por derivación).
3. La tarea lee los relacionados directos creados hasta que la derivación se abrió y vincula cada uno con
   `LinkTicketToEscalation`, en su propia transacción y actuando quien derivó. Cada vinculado abre su ventana (si no
   tenía derivaciones abiertas), pasa al estado con el rol `INTERNAL_REVIEW` y puede recibir el aviso de arriba, con
   sus condiciones por ticket.
4. Los que no se vinculan (triage, descartado, `SOLVED`, `CLOSED`, el tope de 50, quien derivó ya no puede vincular, el
   ticket ya no existe o la derivación se cerró) quedan en la derivación con el motivo; la página de la derivación se
   los muestra a la mesa de ayuda dueña. Reintentar la tarea es seguro: el vínculo es idempotente.

Una relación creada después de derivar no vincula sola: la mesa de ayuda usa «Vincular a una derivación abierta».

**Aviso al cliente ([ADR-0053](adr/0053-aviso-al-cliente-al-derivar.md)):** al derivarse un ticket, el equipo destino
recibe el aviso interno del diagrama y el cliente puede recibir un aviso del sistema, si el producto lo encendió
(Producto › Respuestas al cliente, apagado por defecto):

1. **Ventana.** El ticket abre una ventana cuando pasa de no tener derivaciones abiertas a tener al menos una (se deriva o
   se lo vincula a una derivación abierta, [ADR-0066](adr/0066-vincular-varios-tickets-a-una-derivacion.md)); la clave
   de la ventana es el id de la derivación que la abrió. El evento que la abre (contexto de derivaciones, Fase 3) programa la tarea `ticketing.send-system-notice` de tipo `ESCALATION_NOTICE`
   5 minutos después, una sola por ventana. Hasta que exista el contexto de derivaciones no se abre ninguna ventana y no
   se programa el aviso.
2. **Decisión al correr.** `SendSystemNotice` abre el registro del ticket, el tipo y la ventana (uno por ventana) y envía
   solo si el producto lo tiene encendido, el ticket entró por correo, sigue en su producto, no está descartado ni en un
   estado `SOLVED` o `CLOSED`, la ventana sigue siendo la abierta del ticket (si todas sus derivaciones se cerraron
   durante la espera, o otra ventana la reemplazó, queda `WINDOW_CLOSED`) y el ticket no recibió otro aviso de derivación
   en las últimas 24 horas (`NOTIFIED_RECENTLY`). Rigen las mismas reglas del destinatario que el acuse, la casilla en
   solo lectura (`MAILBOX_READ_ONLY`, no se envía más tarde) y el límite de 3 por dirección y producto en 24 horas,
   contado aparte del acuse.
3. **Texto.** La plantilla del producto con `{{ticket.number}}`, `{{product.name}}` y `{{contact.firstName}}` (la primera
   palabra del nombre del contacto, hasta 40 caracteres; vacío si no tiene nombre o se lo conoce solo por su dirección).
   Nunca el asunto del ticket, un mensaje ni nada de la derivación (equipo, motivo, resumen).
4. **Envío.** Por el puerto de avisos del sistema, como el acuse: desde la casilla del producto, solo al contacto, con
   `Re:` y el asunto original, `Auto-Submitted: auto-replied`, y en el hilo como una respuesta (`In-Reply-To` el último
   `Message-ID` público que vio el cliente, `References` los últimos). No cambia el estado, no cuenta como primera
   respuesta ni produce `ReplyDelivered`; lo enviado queda en la auditoría del ticket
   (`ticketing.escalation-notice-sent`).
5. **Lo que ve el cliente.** Mientras el ticket está en un estado con el rol `INTERNAL_REVIEW` o `PENDING_COMMUNICATION`,
   las vistas del cliente (el ticket y «mis tickets») informan `statusCategory: OPEN` («En curso»); los agentes, el SLA y
   las estadísticas siguen viendo la categoría real.

## Avisos personales en el panel (SP-17)

1. Un caso de uso de ticketing guarda su evento en el outbox (`ticket-assigned`, `customer-message-added`).
2. El despachador entrega el evento al manejador `notifications-agent` (inbox por consumidor y evento). El manejador arma un
   comando del sistema para `NotifyAgents`.
3. `NotificationPolicy` decide los destinatarios; se guarda un aviso no leído por destinatario y evento (idempotente).
4. La campana del panel (riel o barra superior en el teléfono) consulta la cantidad de no leídos cada 30 segundos mientras la
   pestaña está visible, y la lista al abrirse. Un aumento se anuncia con `aria-live`.
5. Al abrir un aviso se marca leído y se abre el ticket en la bandeja de su producto. «Marcar todos como leídos» limpia el contador.

Las derivaciones avisan a los miembros activos del equipo destino cuando se les deriva o redirige (`ESCALATION_OPENED`), y
al agente asignado al ticket cuando el especialista pide información o la derivación se resuelve o se devuelve
(`ESCALATION_INFORMATION_REQUESTED`, `ESCALATION_RESOLVED`, `ESCALATION_RETURNED`, ADR-0056 §2). Esos avisos abren el
panel de derivaciones del ticket.

## Envío diferido con deshacer

1. El agente envía la respuesta (modal de Slack o panel).
2. `ReplyToCustomer` valida la política y crea el mensaje en `SCHEDULED` con
   `sendAt = ahora + ventana` (configurable por producto, 10 s por defecto; 0 lo desactiva), y una tarea
   programada (`ticketing.deliver-reply`) en la misma transacción.
3. Slack muestra: `⏳ Se enviará a Juan Pérez (Empresa X) en 30 s · [Deshacer] [Enviar ahora]`.
   En el panel, la respuesta muestra la cuenta regresiva y, a su autor, el botón «Deshacer»; el panel
   vuelve a leer el ticket mientras haya una respuesta en camino.
4. **Deshacer:** actualización condicional `SCHEDULED → CANCELLED`; el texto vuelve al editor.
5. **Envío:** el scheduler reclama con `SCHEDULED → SENDING` (guardado antes de llamar al canal) y
   entrega por el puerto `CustomerReplyChannel`, con un id de entrega estable (el id del mensaje). Si una
   ejecución anterior pudo haber enviado (un `SENDING` que vuelve), el canal lo busca por ese id antes de
   enviar de nuevo. Un ticket del widget o de la API no tiene canal de salida: el cliente lee la respuesta
   donde escribió, así que se marca `SENT` al reclamarla. Un ticket de correo sale por la casilla conectada de su
   producto, en el hilo de Gmail del cliente, con `In-Reply-To`/`References`, la cita del último mensaje del cliente
   solo si el producto la pide (`quoteMode`, por defecto sin cita; la cita se corta antes de la firma del cliente,
   [ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md) §3), el número al pie y, si la casilla lo activa (apagado por defecto), `Reply-To` con subdirección; sin casilla conectada espera en `SENDING` sin gastar intentos. Antes
   de reenviar un intento dudoso busca el envío por su registro y en los enviados por `rfc822msgid:`.
6. **Resultado:** `SENT` emite `ReplyDelivered`, el único disparador de los efectos (regla de oro 4): la
   primera respuesta del SLA, el conteo de mensajes, la última actividad del ticket y el cambio de estado
   automático (ver «Estado automático de la conversación»). Las notificaciones se agregarán ahí cuando
   existan. Un fallo transitorio se reintenta a los 1, 5 y 15 minutos (4 intentos); agotados, o ante un
   fallo permanente, la respuesta pasa a `FAILED` con `ReplyFailed` (un motivo de un conjunto cerrado) y sin
   efectos. Un canal no disponible (casilla desconectada) pausa la entrega sin gastar intentos. La mesa de
   ayuda dueña puede reenviar una respuesta `FAILED` (`FAILED → SCHEDULED`, inmediata).
7. Si el cliente escribe durante la ventana, se muestra un aviso (no se cancela solo).

Cancelar y enviar usan la misma actualización condicional: exactamente uno gana.

## Respuesta común ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md))

```
Agente            Tasuke Desk                                         Cada ticket del grupo
  │ Enviar ───▶ CommonReply PREPARING (tarea send-common-reply)
  │             ├─ por ticket: copia de adjuntos + ReplyToCustomer ─▶ respuesta SCHEDULED, retenida (1 h)
  │             └─ fin de la preparación: RELEASED,
  │                sendAt = fin + ventana del producto ─────────────▶ todas con el mismo sendAt
  │ [Deshacer] (uno solo, hasta sendAt)                               │ al llegar sendAt: entrega y ReplyDelivered
```

1. **Grupo.** El agente abre «Responder a los relacionados» desde un ticket, «Responder a todos los tickets» desde la
   página de una derivación, o la respuesta a los vinculados a un comunicado (ver
   [Un incidente](#un-incidente-de-punta-a-punta-adr-0173)). El diálogo lee el grupo de nuevo y lista exactamente quién
   recibe la respuesta: los abiertos marcados, un `SOLVED` desmarcado con el motivo y un `CLOSED` o descartado sin
   casilla. Muestra la vista previa de la firma y advierte si el producto envía sin ventana. Los adjuntos se suben al
   ticket de origen del grupo.
2. **Pedido.** `SendCommonReply` comprueba la mesa de ayuda y los tickets elegidos, guarda la respuesta común
   (`PREPARING`) con el resultado `PENDING` de cada ticket y programa `ticketing.send-common-reply` en la misma unidad
   de trabajo. El panel muestra el avance por ticket y lo vuelve a leer cada dos segundos.
3. **Preparación.** La tarea copia los adjuntos como adjuntos propios del ticket y llama a `ReplyToCustomer` con el
   mismo actor, un ticket por vez. La respuesta nace `SCHEDULED`, retenida por la respuesta común durante una hora, y
   el resultado del ticket (`PREPARED`, o `SKIPPED` con el código del rechazo) se escribe en la misma unidad de trabajo.
   Un reintento salta los tickets que ya tienen resultado. Si la tarea falla tres veces, una corrida de cierre deja
   fuera los pendientes (`NOT_PROCESSED`).
4. **Liberación.** Al terminar, en una unidad de trabajo, la respuesta común pasa a `RELEASED` y todas las respuestas
   toman el mismo instante de envío: el fin de la preparación más la ventana del producto. En cada ticket la respuesta
   dice «Parte de una respuesta común» y «Preparándose» o la hora a la que sale con las demás.
5. **Entrega.** La entrega de cada respuesta consulta la respuesta común antes de reclamarla: con `RELEASED` sale en el
   instante compartido como cualquier respuesta (punto 5 de «Envío diferido con deshacer»), con sus efectos en
   `ReplyDelivered`. El reclamo y el deshacer escriben el mismo registro, así que exactamente uno de los dos gana.
6. **Deshacer.** El autor pulsa el único «Deshacer» mientras se prepara o antes del instante compartido.
   `CancelCommonReply` marca la respuesta común `CANCELLED`, detiene la preparación y programa
   `ticketing.settle-common-reply`. Cada respuesta que no salió se retira (`CANCELLED`) y la tarea registra el
   resultado de cada ticket; una que ya había salido queda `SENT`. El panel ofrece «Enviar de nuevo» con el texto.
7. **Retención vencida.** Si la preparación no se libera dentro de la hora, la primera entrega que lo nota marca la
   respuesta común `FAILED` y retira las respuestas: ninguna sale sola. El agente puede enviarla de nuevo.

Desde el ticket, una respuesta de una respuesta común no tiene «Deshacer» propio (la API responde 409
`REPLY_IN_COMMON_REPLY`) y «Enviar ahora» espera el envío conjunto. Cada respuesta se refleja en el hilo de Slack de
su ticket al entregarse, como cualquier otra.

## Un incidente, de punta a punta ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md))

1. **Publicar.** Quien puede publicar en Tasuke Shirase escribe el incidente y ve, antes de publicarlo, qué widgets lo van a
   mostrar. El cliente lo ve en el inicio del widget y al empezar una consulta.
2. **El cliente avisa.** Con «Me pasa lo mismo» se suma sin abrir un ticket. Si escribe por ese problema, su consulta nace
   vinculada al incidente.
3. **Vincular.** La mesa de ayuda vincula los demás tickets: de a uno, desde el ticket, o varios juntos, desde el incidente.
   Este ofrece los que llegaron desde que empezó, siguen abiertos y no tienen comunicado, sin marcar ninguno.
4. **Actualizar y resolver.** Cada actualización llega a los widgets, y a las páginas de estado encendidas si el incidente es
   para todos los clientes. Ninguna responde, cierra ni cambia un ticket. Al resolverlo, el panel dice cuántos tickets
   vinculados siguen abiertos.
5. **Responder.** Sale una respuesta común por producto, desde su mesa de ayuda. Se abre desde el incidente, en la fila de
   cada producto o en el paso que sigue a resolverlo, o desde un ticket, con «Responder a los vinculados al comunicado». Si un
   producto tiene más de 200 vinculados, el diálogo los muestra por tandas, desde el más antiguo.

Una mantención sigue el mismo camino, sin «Me pasa lo mismo».

## Una alerta del monitoreo, de punta a punta ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6 y §7)

1. **Llega la señal.** La herramienta avisa que falla un servicio. Tasuke Shirase prepara un incidente en borrador, con los
   componentes que afecta ese servicio y un texto prudente, y avisa a quien publica.
2. **Revisar.** El borrador está primero en «Comunicados», en «Por revisar». Falta lo que la alerta no sabe: si cada componente
   está «Con problemas» o «Caído». Si nadie había dicho qué afecta ese servicio, se elige ahí, y puede quedar guardado para la
   próxima alerta. En el teléfono, todo eso entra en una pantalla.
3. **Juntar.** Si una misma falla llegó como varios borradores, se juntan en uno, o se suman a otro incidente: uno publicado o uno
   que alguien está escribiendo.
4. **Publicar o descartar.** Siempre lo decide una persona. Si era una falsa alarma, al descartarlo sus alertas no preparan otro
   hasta que se recuperan y vuelven a fallar, o hasta que pasan 24 horas sin repetirse.
5. **Seguir.** Las alertas de esos componentes que llegan después se suman al incidente abierto. Si una trae otro componente, la
   página del incidente lo sugiere, y una persona lo agrega o lo ignora.
6. **Cerrar.** Con todas las alertas recuperadas, la página sugiere pasar a «En observación», con un mensaje que escribe una
   persona. Después sigue como cualquier incidente. Un borrador que nadie publicó se descarta solo 24 horas después de
   recuperarse.

## Estado automático de la conversación (P18)

El estado sigue a la conversación sin que el agente lo mueva. Son transiciones del sistema (actor `SYSTEM`, como
la reapertura de ADR-0035): no usan aristas, condiciones ni validadores del flujo, se registran como cualquier cambio
de estado (`ticketing.ticket-status-changed`, con su entrada de auditoría) y nunca llevan a `SOLVED` (regla de oro 6).
Las reglas leen categorías, nunca nombres (regla de oro 5).

1. **Respuesta entregada** (`ReplyDelivered`, nunca al programarla, regla de oro 4): un ticket en `NEW` u `OPEN` pasa
   al estado de espera del producto: el primer estado **activo** de categoría `WAITING_CUSTOMER` del catálogo, en
   el orden en que se crearon (la semilla da «Esperando cliente»; si se archiva, el siguiente). El catálogo solo tiene
   un estado por defecto para `NEW` y ningún rol de sincronización para la espera, por eso la regla es por categoría y
   orden. Si la versión del flujo del ticket no referencia ese estado, el ticket no se mueve (no podría salir de él).
   Una respuesta entregada a un ticket en `WAITING_CUSTOMER`, `ON_HOLD` o `SOLVED` no cambia su estado.
   Los efectos se aplican después de la entrega (el despachador puede ir con retraso o reintentar), así que la
   respuesta tiene que seguir siendo lo último: si el cliente escribió un mensaje público en el instante de la entrega
   o después, o el estado del ticket cambió después de ella, el ticket se queda donde está.
2. **Mensaje del cliente** (widget, API o correo): un ticket en `WAITING_CUSTOMER` vuelve a `OPEN`, al estado con el
   rol `REOPEN` del producto (el mismo de la reapertura; la semilla lo da a «En progreso»). Si la versión del flujo no
   lo referencia, se mueve igual y se deja un aviso en el log con ids solamente, como en la reapertura. Si el producto
   no tiene estado con el rol `REOPEN`, el mensaje se guarda igual, el ticket sigue esperando y queda un aviso en el
   log (ids solamente): el cambio de estado nunca hace perder el mensaje del cliente. Un `SOLVED` se
   reabre según ADR-0035 (`TicketReopened`), un `CLOSED` pasa a su seguimiento y un `NEW`, `OPEN` u `ON_HOLD` no cambia:
   un ticket que el agente dejó en otra categoría (por ejemplo, en revisión interna) sigue ahí.
3. Las derivaciones no cambian el estado que ve el cliente por esta vía.

## Pausar en espera interna ([ADR-0168](adr/0168-la-pausa-en-espera-interna-alcanza-los-tickets-abiertos.md))

Al activar «Pausar en espera interna» en el SLA del producto, sus tickets abiertos en `ON_HOLD` pausan los relojes de
inmediato, y todos los abiertos recuperan el tiempo hábil que ya habían pasado en `ON_HOLD`. Si el historial de un
ticket no está completo (por ejemplo, uno importado), solo se pausa desde ese momento. Al desactivarlo, los relojes
pausados vuelven a correr desde ese momento, sin quitar tiempo. Los tickets resueltos, cerrados y descartados no cambian.

## Editar el flujo del producto ([ADR-0027](adr/0027-estados-flujo-y-temas-del-producto.md), [ADR-0088](adr/0088-editor-visual-del-flujo-estilo-pizarra.md), [ADR-0093](adr/0093-pizarra-del-flujo-en-modal-con-posiciones-guardadas.md), [ADR-0094](adr/0094-anclajes-y-forma-de-las-flechas-de-la-pizarra.md), [ADR-0099](adr/0099-borrador-sellos-y-etiquetas-de-la-pizarra.md))

En «Flujo» del producto, la pestaña «Editar» prepara la próxima versión a partir de la vigente. El borrador es uno solo:
la lista y la pizarra lo editan por igual, y cerrar la pizarra no pierde lo que aún no se publicó. Los problemas que
impiden publicar y los cambios pendientes se muestran en la lista, y publicar exige lo mismo venga de donde venga el cambio.

- **Lista** (la página del flujo): cada estado por categoría, con los pasos que salen de él; cada paso se añade o edita
  en un diálogo. Es la vía completa con teclado y lector de pantalla, y la más cómoda para revisar condiciones paso a
  paso o trabajar en una pantalla pequeña.
- **Pizarra** (botón «Abrir pizarra»): se abre en un modal a pantalla completa y se cierra con su botón o con Escape,
  volviendo a la lista con el mismo borrador. Muestra un recuadro por estado activo, con el sello de su categoría y su nombre
  completo, **sin columnas**, y una flecha por paso. Sirve para ver el mapa completo del flujo y detectar ramas o estados sin
  salida. «Cómo se usa» explica los gestos; se abre al presionarlo, nunca al pasar el puntero.
  - **Flechas:** una flecha solo lleva texto si el paso pide algo (un resumen de sus condiciones) o si está sin publicar
    («Sin publicar»). Una flecha sin condición no lleva texto y no nombra su destino: hay que seguirla con la vista. Ninguna
    etiqueta cae sobre un estado ni sobre otra etiqueta; en un mapa con estados muy juntos, puede quedar un poco separada de
    su línea.
  - **Borrador y publicación:** la barra superior dice en qué versión se basa el borrador y cuántos cambios faltan publicar.
    «Revisar y publicar» cierra la pizarra y lleva a los cambios pendientes de la lista: **la pizarra no publica**. Allí
    siguen los problemas y el conflicto de versiones. Sin cambios, el botón queda desactivado.
  - **Zoom:** la pizarra se desplaza arrastrando el fondo. Los botones acercan y alejan de a 25 %, entre 50 % y 200 %.
    «Ajustar a la vista» encuadra todo el dibujo sin pasar del 100 %: solo cambia la vista, no mueve ningún estado ni guarda
    nada. Si el mapa es muy grande, puede no caber entero al zoom mínimo.
  - **En pantallas pequeñas:** bajo los 64rem, el formulario del panel sube como una hoja desde abajo y se desplaza por
    dentro. Bajo los 48rem, la barra muestra solo los cambios sin publicar y «Revisar», y «Añadir» agrupa «Nuevo estado» y
    «Nuevo paso».
  - **Mover estados:** cada estado se arrastra con el puntero (o con Alt y las flechas cuando tiene el foco). Su posición
    se guarda al soltarlo, sin publicar ni crear versión, y la ven todos los administradores del producto; si dos mueven el
    mismo estado, queda el último. La barra superior dice «Lugar guardado», porque mover un estado no cuenta como un cambio
    del borrador. Un estado que nadie ubicó (nuevo, o de antes de esta función) se coloca solo, de izquierda a derecha según
    los pasos desde los estados nuevos; una posición guardada no cambia. Si no se puede guardar, el estado vuelve a su lugar
    y se avisa. Las posiciones no afectan a tickets, SLA, estadísticas ni automatizaciones.
  - **Panel de un estado** (al elegirlo): muestra su categoría, que **no se puede cambiar**; permite renombrarlo o
    archivarlo con las mismas reglas y avisos que la pantalla de estados (por ejemplo, no se archiva el último estado activo
    de una categoría). «Nuevo estado» crea uno, y **solo al crearlo se elige su categoría**. Estas son acciones del
    catálogo: **se aplican al momento**, no esperan a publicar el flujo.
  - **Panel de un paso** (al elegir una flecha, al arrastrar desde el «+» de un estado hasta otro, o con «Nuevo paso»):
    permite elegir el estado de origen y el de destino, además de las condiciones con el mismo formulario que el diálogo de
    la lista. Cambiar el origen o el destino mueve el paso en el borrador; no se ofrecen destinos a los que el origen ya
    tiene un paso. También permite quitar el paso. Mientras el panel crea un paso nuevo, la pizarra dibuja su flecha
    punteada entre el origen y el destino elegidos y la actualiza si cambian; si se cancela desaparece, y recién al guardar
    entra al borrador.
  - **Anclaje y forma de una flecha:** cada estado tiene 12 puntos de anclaje, tres por lado (al inicio, en el centro y al
    final). Al elegir una flecha se ven los puntos de sus dos estados y sus dos extremos; arrastrar un extremo hasta otro
    punto del **mismo** estado lo fija ahí (soltarlo en otro lugar no cambia nada). Un extremo sin fijar es automático:
    sale o llega por el lado que mira hacia el otro estado, repartiéndose con las demás flechas de ese lado. En el panel
    del paso, «Aspecto de la flecha» elige la forma (**curva**, por defecto, o **recta (ángulos de 90°)**: solo tramos
    horizontales y verticales, que salen y entran perpendiculares a los lados de sus estados y doblan en ángulo recto lo
    menos posible, sin atravesar sus estados y rodeando a otro cuando hay una forma simple) y el punto de cada extremo, con
    «Automático» para volver a soltarlo. Como las posiciones, se guarda al momento por flecha, sin publicar, lo comparten
    todos los administradores y gana el último cambio. Se identifica por el par origen → destino: si un paso se quita, su
    estilo se ignora, y lo recupera si el paso vuelve a existir.

Un paso hacia un estado `SOLVED` exige siempre «sin derivaciones abiertas», en la lista y en la pizarra (regla de oro 6).

### Pasar los tickets existentes a la versión vigente ([ADR-0142](adr/0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md))

Publicar una versión no cambia ningún ticket: cada uno sigue con la versión con la que nació hasta que el administrador del producto pide
pasarlos (`POST /v1/products/:productId/ticket-migrations`). La pasada corre en segundo plano, de a 100 tickets, cada uno en su propia
transacción y como el sistema (motivo `workflow-migration`):

1. Entran los tickets del producto con una versión menor que la vigente, `SOLVED` incluidos; quedan fuera los `CLOSED`, los descartados y los
   de triage.
2. Un ticket cuyo estado todavía tiene salida en la versión vigente (una arista que sale de él, o un rol de sincronización) conserva su
   estado y solo toma la versión.
3. Uno cuyo estado no tiene salida, o está archivado, se mueve al destino que el administrador eligió para ese estado (un estado activo con
   salida en la versión vigente; nunca `CLOSED`; `SOLVED` solo si el origen también lo es). Sin un destino para cada estado que lo necesita, la
   pasada no empieza (422 `STATUS_MAPPING_REQUIRED`). El cambio de estado es un cambio como cualquier otro: los relojes de SLA siguen la categoría
   nueva (ADR-0058) y lo que ve el cliente puede cambiar (ADR-0043), pero el cliente no recibe ningún aviso y las reglas de automatización por
   evento no reaccionan (ADR-0085).
4. Un ticket que no se puede pasar (una derivación abierta bajo un destino `SOLVED`, un destino que dejó de servir, tres intentos perdidos
   contra otras escrituras) sigue con su versión y queda en la lista de la pasada con su motivo; volver a pedir la pasada lo intenta otra vez.
5. Hay una sola pasada en curso por producto. Si se publica otra versión mientras corre, termina la página en curso y queda `SUPERSEDED`: los
   tickets ya pasados quedan en la versión a la que llegaron.

Un ticket que cambia de estado en la pasada vuelve a contar su tiempo en el estado desde ese momento (ADR-0114), y las reglas por tiempo
(ADR-0085) también: vuelve a esperar el umbral entero. Los textos y el diálogo del panel («Pasar los tickets», «Ahora no») son de la parte del
panel de este ADR y aún no existen.

## Automatizaciones

Las reglas configurables por producto están en [ADR-0085](adr/0085-automatizaciones-de-tickets.md). El administrador
del producto las define en el panel (lista ordenable, editor e historial) o por la API pública.

### Comportamientos fijos (no son reglas)

- **Estado automático de la conversación** (sección anterior): al entregar una respuesta al cliente, un ticket en `NEW` u
  `OPEN` pasa a `WAITING_CUSTOMER`; un mensaje del cliente en `WAITING_CUSTOMER` reabre a `OPEN` (o reapertura desde
  `SOLVED` según ADR-0035). Esas transiciones usan el actor `SYSTEM` y **no** pasan por el motor de reglas.
- Aviso de ticket descartado (`NOT_SUPPORT`, ADR-0035), avisos internos de derivación (ADR-0056) y avisos de SLA
  (ADR-0058).

### Reglas precreadas (migración ADR-0050 / ADR-0053)

Cada producto recibe reglas encendibles para el **acuse de recibo** (ticket creado por correo → aviso al cliente) y el
**aviso al derivar** (derivación creada → aviso al cliente), con el texto que ya tenía el producto. El administrador
puede añadir condiciones (por ejemplo, solo ciertos temas) sin código nuevo.

### Motor de reglas del producto

- **Por evento:** ticket creado; cliente respondió; cambió estado (incluye reapertura y el paso automático a espera del
  cliente, que cuenta como cambio de estado); cambió asignado, prioridad o tema; SLA vencido; derivación creada.
- **Por tiempo:** horas o días en el estado actual, con filtro por categoría y opcionalmente por un estado concreto
  (por id, nunca por nombre). Revisión **horaria**; tickets cerrados, descartados y en triage quedan fuera; los
  resueltos entran. Cada regla recuerda a qué tickets ya se aplicó y no repite hasta que la condición se rompa y vuelva
  a cumplirse.
- **Condiciones:** canal, tema, prioridad, asignado, equipo dueño, empresa, SLA y estado (categoría o id), con «todas» o
  «alguna». También si al ticket le faltan campos obligatorios que el cliente puede contestar
  ([ADR-0145](adr/0145-pedir-por-correo-los-campos-que-faltan.md) §1).
- **Acciones:** asignado, prioridad, tema, estado (por categoría o uno específico), nota interna (texto o respuesta
  rápida del producto), avisar agentes, aviso al cliente (plantilla acotada, puerto de avisos del sistema). Un aviso con
  `{{ticket.missingFields}}` nombra los campos que faltan al enviarse, y uno con `{{ticket.missingFieldsLink}}` lleva a una
  página donde el cliente los completa; no sale si no falta ninguno o si ya se pidieron todos en ese ticket, salvo en una
  regla por tiempo (ADR-0145 §3 y §5). Sin una regla, el agente los pide con «Pedir al cliente», una respuesta normal con el
  mismo enlace (§8).
- **Acción de estado** ([ADR-0144](adr/0144-estado-especifico-en-las-automatizaciones.md)): una sola por regla, y nunca se
  salta el flujo del ticket. Al estado específico llega si hay un paso sin condiciones hasta él; por categoría, si hay un
  solo paso a esa categoría y no tiene condiciones. Si no, el cambio se rechaza y queda en el historial de la regla.
- **Orden y límites:** se aplican en el orden de la lista; «no seguir con las demás»; **sin encadenar** (un cambio de
  regla no dispara otras por evento); tope de **100 cambios automáticos** por ticket en campos y notas (los avisos al
  cliente no cuentan); el panel avisa cuando se alcanza el tope.

Ejemplo precreado **apagado:** cerrar resueltos tras N días (sin aviso previo al cliente; ver conflicto C13 en
[11](11-oportunidades-y-paridad.md)).

### Avisos cuando una regla no puede cambiar el estado (ADR-0144)

Ninguno bloquea. Si la comprobación falla, el panel lo dice y se puede seguir igual.

| Cuándo | Qué avisa |
|---|---|
| Al guardar o encender una regla | Su acción de estado no funciona desde ningún estado de partida en la versión vigente del flujo, con el motivo y qué hacer |
| Al publicar una versión del flujo | Las reglas encendidas que dejarían de cambiar el estado, por su nombre, y desde qué estados |

El segundo aviso sale de «Publicar versión», así que cubre también los cambios hechos en la pizarra, que no publica.

Guía de operación: [Reglas de automatización de tickets](14-operacion/10-reglas-de-automatizacion.md).
