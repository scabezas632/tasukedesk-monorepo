# ADR-0053: Aviso al cliente cuando su ticket se deriva

- Estado: Aceptada (2026-10-13)
- Implementación: Completa
- Modificada por: [ADR-0085](0085-automatizaciones-de-tickets.md) (§9: el aviso pasa a ser una regla de automatización
  precreada, con la misma configuración y sin revelar el equipo, el motivo ni datos internos)
- Fecha: 2026-10-13
- Complementada por: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (el aviso enviado se registra en
  el historial del ticket)
- Modificaría, si se acepta: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§4, el puerto de
  avisos del sistema), [ADR-0050](0050-acuse-de-recibo-configurable.md) (§6, la lista de excepciones a la regla de oro 1)
  y [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) (§1, la etiqueta que ve el cliente en los estados de
  sincronización de las derivaciones)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0048](0048-canal-de-correo.md) (canal de correo e hilado)

## Contexto
Cuando la mesa de ayuda deriva un ticket a un equipo especialista (Tecnología, Onboarding, ...), el trabajo sigue del
lado interno y el cliente no se entera: desde afuera parece que nadie atiende su consulta. El dueño del producto decidió
(2026-10-13) que, al derivar:

- **el equipo destino recibe un aviso interno** en el panel y, si hay Slack, en el hilo de la derivación en el canal del
  equipo. Eso ya está descrito en [05](../05-flujos.md) (Derivación) y [06](../06-integraciones.md) (Slack) y este ADR
  no lo cambia;
- **el cliente recibe un aviso** de que su consulta está en revisión, sin que cambie el estado que ve.

El aviso al cliente choca con la regla de oro 1: solo `ReplyToCustomer` llega al cliente, con dos excepciones acotadas
en el puerto de avisos del sistema (`SystemNoticeChannel`): el aviso fijo de `NOT_SUPPORT`
([ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) §4) y el acuse de recibo configurable
([ADR-0050](0050-acuse-de-recibo-configurable.md)). Los dos ADR exigen un ADR propio para cualquier otro aviso automático.
También toca la regla de oro 2: que existe una derivación, a qué equipo y por qué son datos internos.

Puntos de la documentación vigente que no encajan del todo con la decisión y que este ADR no resuelve en silencio:

1. **El estado que ve el cliente sí cambia en el widget.** Abrir una derivación mueve el ticket al estado de
   sincronización «En revisión interna», de categoría `ON_HOLD` ([03](../03-modelo-de-dominio.md)), y
   [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) muestra esa categoría al cliente como «En pausa». Por correo
   el cliente no ve ningún estado, así que en el piloto (solo correo) la decisión se cumple; en el widget, no. Lo
   resuelve el punto 7 (decisión del usuario del 2026-10-13).
2. **El contacto no tiene nombre de pila.** El contacto guarda un solo nombre en `pii`
   ([ADR-0032](0032-contactos-resolucion-y-administracion.md)); el campo `{{contact.firstName}}` del punto 2 se deriva de
   él.
3. **El asunto del ticket puede ser interno.** La mesa de ayuda puede reescribir el asunto, y un asunto reescrito es
   interno ([ADR-0039](0039-asunto-y-extracto-del-ticket.md), [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md)).
   Por eso este aviso, a diferencia del acuse, no admite `{{ticket.subject}}`.
4. **Un solo aviso por ticket y tipo.** La implementación de ADR-0050 (SP-5) registra los avisos en `system_notices` con
   un índice único `{tenantId, ticketId, kind}`. Este aviso puede repetirse en un mismo ticket (punto 4), así que su
   registro necesita una clave por ventana.

## Decisión

### 1. Ajuste por producto, apagado por defecto
- Cada producto tiene un aviso de derivación, **apagado por defecto**. Lo configura el `PRODUCT_ADMIN`; el cambio se
  audita sin el texto.
- Encenderlo exige una plantilla válida guardada.

### 2. Plantilla del administrador, con campos permitidos
- Cuerpo en texto plano, de hasta 2.000 caracteres, contados como en el acuse (puntos de código del texto recortado y en
  NFC). El asunto es siempre el del correo original con `Re:` delante (ADR-0048 §8), nunca editable.
- Solo admite estos campos:
  - `{{ticket.number}}`: el número del ticket (`IBU-1042`).
  - `{{product.name}}`: el nombre del producto.
  - `{{contact.firstName}}`: la primera palabra del nombre del contacto, recortada a 40 caracteres y sin saltos de
    línea. Si el contacto no tiene nombre, queda vacío.
- Un campo desconocido se rechaza al guardar. Quedan fuera, explícitamente:
  - el contenido de cualquier mensaje, el asunto del ticket (punto 3 del contexto) y el extracto;
  - todo dato de la derivación: el equipo destino, su nivel, el motivo, el resumen, su estado y quién la tomó;
  - los campos de la firma de [ADR-0048](0048-canal-de-correo.md) (`{{agent.displayName}}`, `{{team.name}}`): el aviso no
    lo escribe un agente, y `{{team.name}}` invita a confundir el equipo dueño con el equipo destino (regla de oro 2).
- La regla de la plantilla vive en el mismo núcleo compartido que la del acuse: la aplican `products` al guardar y
  `ticketing` al enviar.

### 3. Editor guiado con vista previa
- En el panel, en Producto › Respuestas al cliente, junto al acuse de recibo y con el mismo diseño: texto sugerido en el
  idioma del cliente del producto (ADR-0048 §8), selector de campos que los inserta donde está el cursor y vista previa
  con datos de ejemplo, con el remitente y el asunto como los verá el cliente. La vista previa muestra los dos casos de
  `{{contact.firstName}}` (con nombre y sin nombre), para que el texto se lea bien en ambos.
- Texto sugerido en español: «Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro
  equipo de {{product.name}}. Seguimos a cargo y te vamos a escribir en este mismo hilo cuando tengamos novedades. No hace
  falta que respondas este correo.»
- El editor lista cuándo no se envía (punto 4).

### 4. Cuándo se envía
**Ventana de derivación.** Un ticket abre una ventana cuando pasa de no tener derivaciones abiertas a tener al menos una:
porque se crea una derivación desde él o porque se lo vincula a una derivación abierta (varios tickets por derivación,
[03](../03-modelo-de-dominio.md)). Una derivación está abierta en `PENDING`, `IN_PROGRESS` y `AWAITING_INFORMATION`. La
ventana se cierra cuando todas quedan `RESOLVED` o `RETURNED`.

Se envía solo si se cumplen todas estas condiciones:
1. El producto tiene el aviso encendido.
2. El ticket se abrió por un canal que admite el aviso: hoy solo el correo (fuente `EMAIL`). El widget lo sumará cuando
   llegue (slice 8d), mostrando el aviso en la conversación; la API nunca, porque quien llama es el sistema del producto.
3. **A lo sumo uno por ventana:** una derivación más, una redirección, tomar, pedir información o resolver una de varias
   no generan otro aviso mientras la ventana siga abierta. Una derivación posterior, después de que todas se cerraron,
   abre una ventana nueva y puede avisar otra vez.
4. **Nunca dos en menos de 24 horas para el mismo ticket**, aunque sean ventanas distintas.
5. **Espera de gracia:** se programa 5 minutos después de abrirse la ventana. Si al correr la ventana ya se cerró (una
   derivación hecha por error y devuelta enseguida), no sale.
6. El ticket sigue en un producto, no está descartado y no está en una categoría `SOLVED` ni `CLOSED` al correr.
7. Las mismas condiciones del destinatario que el acuse ([ADR-0050](0050-acuse-de-recibo-configurable.md) §4): el correo
   que abrió el ticket venía de un remitente autenticado (SPF o DKIM alineado con su `From`), y la dirección del contacto
   no es una dirección de sistema ni una casilla de la instalación.
8. **Límite por dirección:** como mucho 3 avisos de derivación por dirección y producto en 24 horas, contados aparte del
   acuse y con la misma técnica (dirección guardada solo como HMAC con la clave derivada de la clave de sellado, reserva
   atómica que vale con varias réplicas, el lugar se devuelve si el aviso no sale).
9. **Casillas en solo lectura:** si la casilla de ingreso del ticket o la de su producto está en `READ_ONLY`
   ([ADR-0048](0048-canal-de-correo.md), modo sombra), no se envía. El aviso queda `SKIPPED` con ese motivo y no se
   envía más tarde aunque la casilla vuelva a `ACTIVE`: su momento ya pasó.

### 5. Cómo se envía
- Lo dispara el evento que abre la ventana (Fase 3, contexto de derivaciones) desde el outbox: un consumidor programa la
  tarea `ticketing.send-system-notice` con el tipo `ESCALATION_NOTICE`. No tiene ventana para deshacer porque no lo
  escribe una persona; la espera del punto 4.5 cumple ese papel.
- Sale por el **puerto de avisos del sistema** (`SystemNoticeChannel`), con `SendSystemNotice` como único caso de uso que
  lo tiene, nunca por `CustomerReplyChannel` ni por `ReplyToCustomer`.
- Va solo al contacto del ticket, sin copias, desde la casilla del producto, con el remitente `PRODUCT_ONLY` de
  ADR-0048 §8, por el **mismo canal por el que entró el ticket** y en su hilo: `In-Reply-To` y `References` como una
  respuesta (ADR-0048), `Message-ID` con el número del ticket y `Reply-To` según el ajuste de la casilla. Lleva
  `Auto-Submitted: auto-replied` y `X-Auto-Response-Suppress: All`.
- El registro en `system_notices` usa como clave de la ventana el id de la derivación que la abrió
  (`{tenantId, ticketId, kind, windowKey}`), con la misma escritura condicional que el acuse.
- Un fallo de envío se reintenta como el acuse (ADR-0048 §9) y después se abandona con un log y una métrica, sin datos
  personales.
- No cambia el estado del ticket, no cuenta como primera respuesta del SLA ni produce `ReplyDelivered` (regla de oro 4:
  no es una respuesta). Lo enviado emite `ticketing.escalation-notice-sent` (ids), que queda en la línea de tiempo del
  ticket.

  > Complementado por [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md): la línea de tiempo es el
  > historial del área «Actividad» del ticket, donde el aviso aparece con la plantilla usada, nunca con el texto
  > enviado ni la dirección.

### 6. La tercera excepción a la regla de oro 1
El puerto de avisos del sistema pasa a enviar tres avisos: el fijo de ADR-0035, el acuse de ADR-0050 y este. Sigue sin
llevar contenido de mensajes ni pasar por un agente, y cualquier otro aviso automático (por ejemplo, la encuesta CSAT de
la Fase 4) sigue necesitando su propio ADR. Con la aceptación (2026-10-13), la regla de oro 1 de `CLAUDE.md` pasa a
decir:

> 1. Only the `ReplyToCustomer` use case can reach the customer-facing outbound port.
>    Authorization is enforced in the use case (actor must belong to the help desk team
>    that owns the ticket), never only in a UI or adapter. The only exceptions are three
>    system notices, sent through their own system-notice port and never carrying ticket
>    message content: the ADR-0035 notice (a fixed template, only for an email to a ticket
>    discarded as `NOT_SUPPORT`), the ADR-0050 configurable acknowledgement of a new
>    email ticket (an admin-authored template limited to its allowed placeholders) and the
>    ADR-0053 configurable escalation notice (an admin-authored template limited to its
>    allowed placeholders, never revealing the escalation's team, reason or any other
>    internal data).

### 7. El estado que ve el cliente no cambia al derivar
Decisión del usuario (2026-10-13): los agentes conservan el estado interno «En revisión interna» y su categoría
`ON_HOLD`, que el SLA sigue usando ([ADR-0019](0019-sla-por-nivel.md)); lo que cambia es solo la vista del cliente.
- Mientras el ticket está en un estado con el rol de sincronización `INTERNAL_REVIEW` o `PENDING_COMMUNICATION`, las
  vistas del cliente informan `statusCategory: OPEN`, y el widget muestra «En curso» / «In progress», en lugar de la
  categoría real del estado.
- Los dos roles son los estados a los que solo entra el flujo de derivaciones (`workflow.ts`: al abrirse una derivación
  y al resolverse). `PENDING_COMMUNICATION` ya está sembrado en `OPEN`, así que para él la regla no cambia nada hoy;
  se incluye para que la vista dependa del rol y no de la categoría que tenga el estado. El rol `REOPEN` no se incluye:
  no lo fija una derivación.
- La regla vive donde se arma la vista del cliente, por rol y nunca por nombre; la vista de los agentes, el SLA, las
  estadísticas y las automatizaciones siguen trabajando sobre la categoría real (regla de oro 5).
- Modifica la tabla de [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) §1 solo para esos dos roles; el resto
  del mapeo de categoría a etiqueta no cambia.

## Puntos resueltos al aceptar
1. **Campos de la firma:** el aviso no lleva la firma del producto (ADR-0048) ni sus campos.
2. **Espera de gracia y separación:** 5 minutos y 24 horas son valores fijos en el piloto; convertirlos en ajustes del
   producto requiere modificar este ADR.

## Consecuencias
- El cliente que escribió por correo sabe que su consulta sigue viva aunque la mesa de ayuda espere a otro equipo, si el
  producto lo decide.
- La regla de oro 1 pasa a tener tres excepciones, todas en el mismo puerto; `CLAUDE.md` ya lo refleja.
- El cliente del widget ve «En curso» mientras su ticket está derivado; ADR-0043 §1 queda modificado para los roles
  `INTERNAL_REVIEW` y `PENDING_COMMUNICATION`.
- `products` gana la segunda plantilla y su interruptor; `ticketing`, el tipo de aviso `ESCALATION_NOTICE`, la clave de
  ventana en `system_notices` y su contador por dirección; el contexto de derivaciones, el evento que abre la ventana.
- Depende de las derivaciones (Fase 3 de [08](../08-roadmap.md)); no entra antes.

## Alternativas consideradas
- **Enviar el aviso por `ReplyToCustomer`:** necesitaría un agente como autor, tendría ventana para deshacer y contaría
  como primera respuesta del SLA.
- **Que el agente escriba el aviso a mano al derivar:** ya es posible con `ReplyToCustomer`; el pedido es no depender de
  que alguien se acuerde.
- **Un aviso por cada derivación:** un ticket derivado a dos equipos o redirigido escribiría varias veces al cliente.
- **Nombrar al equipo destino («lo está revisando Tecnología»):** expone la organización interna (regla de oro 2) y
  queda falso tras una redirección.
- **Texto fijo, sin edición:** más simple, pero cada producto quiere su tono, como en el acuse.
- **Encendido por defecto:** cada instalación escribiría al cliente antes de que alguien revise el texto.
