# ADR-0050: Acuse de recibo configurable para los tickets por correo

- Estado: Aceptada (2026-10-11)
- Implementación: Completa
- Modificada por: [ADR-0085](0085-automatizaciones-de-tickets.md) (§9: el acuse pasa a ser una regla de automatización
  precreada, con la misma configuración; §6: la excepción a la regla de oro 1 pasa a ser la de los avisos de las reglas)
- Modifica: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§4, el puerto de avisos del
  sistema y la excepción a la regla de oro 1), [ADR-0018](0018-triage-y-numeracion.md) (el acuse durante el triage)
- Relacionada con: [ADR-0024](0024-descarte-de-tickets.md) (correo automático), [ADR-0048](0048-canal-de-correo.md)
  (canal de correo)
- Complementada por: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (el acuse enviado se registra en
  el historial del ticket)
- Fecha: 2026-10-11

## Contexto
Quien escribe a soporte por correo quiere saber que su mensaje llegó y con qué número seguirlo. En el widget lo ve en
pantalla; por correo, solo con una respuesta automática. La regla de oro 1 dice que solo `ReplyToCustomer` llega al
cliente, con una única excepción: el aviso del sistema de [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md)
§4, una plantilla fija sin contenido del ticket. ADR-0035 exige un ADR propio para cualquier otro aviso automático.
[ADR-0018](0018-triage-y-numeracion.md) ya preveía un acuse con el número `TRI-` durante el triage, sin definirlo.

Un acuse mal hecho es peligroso: confirma la casilla a un spammer, arma bucles con otros respondedores automáticos
(RFC 3834) y, si repite lo que escribió el remitente, sirve para mandar spam a una dirección falsificada.

## Decisión

### 1. Ajuste por producto, apagado por defecto
- Cada producto tiene un acuse de recibo para los tickets nuevos que llegan por correo, **apagado por defecto**. Lo
  configura el `PRODUCT_ADMIN`; el cambio se audita sin el texto.
- No aplica al widget (el cliente ve su ticket en pantalla) ni a la API (quien llama es el sistema del producto).

### 2. Plantilla del administrador, con campos permitidos
- El texto lo escribe el administrador: cuerpo en texto plano, de hasta 2.000 caracteres. El asunto es siempre el del
  correo original con `Re:` delante, como en las respuestas (ADR-0048 §8): cambiarlo partiría la conversación del
  cliente.
- Solo admite estos campos: `{{ticket.number}}`, `{{ticket.subject}}` y `{{product.name}}`. Nunca el cuerpo de un
  mensaje, el nombre del agente ni nada más del ticket. Un campo desconocido se rechaza al guardar.
- `{{ticket.subject}}` repite lo que escribió el remitente: se recorta a 120 caracteres, sin saltos de línea, y solo
  se usa porque el acuse va únicamente a remitentes autenticados (punto 4), que no pueden ser una dirección
  falsificada.

### 3. Editor guiado con vista previa
- El panel ofrece un texto por defecto en el idioma del cliente del producto (ADR-0048 §8) que el administrador puede
  usar tal cual o editar, inserta los campos con un selector (no hace falta escribir las llaves) y muestra una vista
  previa con datos de ejemplo, con el remitente y el asunto como los verá el cliente. El texto por defecto incluye el
  número del ticket.
- Encender el acuse exige una plantilla válida guardada.

### 4. Cuándo se envía
Se envía solo si se cumplen todas estas condiciones:
1. El ticket se abrió por correo (fuente `EMAIL`) en un producto con el acuse encendido. Un ticket de seguimiento de un
   `CLOSED` (ADR-0035 §2) cuenta como ticket nuevo.
2. El remitente está autenticado: SPF o DKIM alineado con su `From` (ADR-0048 §4).
3. El correo no es automático: pasó el filtro de ADR-0024 y no viene de una dirección de sistema (`noreply`,
   `mailer-daemon`, `postmaster`) ni de una casilla configurada en el directorio.
4. **A lo sumo uno por ticket:** el ticket registra que se envió con una actualización condicional.
5. **Límite por dirección:** como mucho 3 acuses por dirección y producto en 24 horas, contados en Mongo (vale con
   varias réplicas). Pasado el límite no se envía y se registra una métrica.

No se envía durante el triage ni al clasificar el ticket: un ticket en triage no tiene producto, y por lo tanto ni
plantilla ni idioma. Modifica la línea de [ADR-0018](0018-triage-y-numeracion.md) que permitía el acuse con el número
`TRI-`.

### 5. Cómo se envía
- Lo dispara `TicketOpened` desde el outbox, después de que el ticket existe; no tiene ventana para deshacer porque no
  lo escribe una persona.
- Sale por el **puerto de avisos del sistema** (`SystemNoticeChannel`, ADR-0035 §4), nunca por `CustomerReplyChannel`,
  en el hilo del correo original, desde la casilla del producto, con el remitente `PRODUCT_ONLY` de ADR-0048 §8 (no
  representa a ningún agente). Como una respuesta, lleva un `Message-ID` con el número del ticket y, si la casilla lo
  tiene encendido, el `Reply-To` con subdirección (ADR-0048 §8); el número no va en el asunto.
- Lleva `Auto-Submitted: auto-replied` (RFC 3834) y `X-Auto-Response-Suppress: All`, para que otros respondedores
  automáticos no contesten.
- Un fallo de envío se reintenta como una respuesta (ADR-0048 §9) y después se abandona con un log y una métrica, sin
  datos personales: el ticket no cambia ni muestra un error al agente.
- Se registra en la línea de tiempo del ticket que el acuse se envió.

  > Complementado por [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md): la línea de tiempo es el
  > historial del área «Actividad» del ticket, donde el acuse aparece con la plantilla usada, nunca con el texto
  > enviado ni la dirección.

### 6. La excepción a la regla de oro 1
ADR-0035 §4 decía que el puerto de avisos del sistema solo envía plantillas fijas y solo para el aviso de `NOT_SUPPORT`.
Este ADR lo amplía: el puerto también envía el acuse, con la plantilla que escribe el administrador y solo con los campos
del punto 2. Sigue sin llevar el contenido de los mensajes ni pasar por un agente, y cualquier otro aviso automático
(por ejemplo, la encuesta CSAT de la Fase 4) sigue necesitando su propio ADR. La regla de oro 1 de `CLAUDE.md` nombra las
dos excepciones.

## Consecuencias
- El cliente que escribe por correo recibe su número sin esperar a un agente, si el producto lo decide.
- Un remitente con SPF y DKIM mal configurados no recibe acuse; es el precio de no generar spam reflejado.
- `products` gana la plantilla y el interruptor; `ticketing`, la marca de acuse enviado y el contador por dirección;
  el adaptador de correo, el envío por `SystemNoticeChannel`.
- La regla de oro 1 pasa a tener dos excepciones acotadas en el mismo puerto: el aviso fijo de ADR-0035 y este acuse.

## Alternativas consideradas
- **Acuse fijo, sin edición:** más simple, pero cada producto quiere su tono; el editor con campos permitidos da eso sin
  abrir el contenido del ticket.
- **Encendido por defecto:** cada instalación nueva respondería sola antes de que alguien revise el texto.
- **Plantilla libre con cualquier dato del ticket:** podría filtrar contenido interno o datos personales y repetir el
  cuerpo de un spam.
- **Enviar el acuse por `ReplyToCustomer`:** necesitaría un agente como autor y contaría como primera respuesta del SLA.
- **Acuse también en triage, con el número `TRI-`:** sin producto no hay plantilla, idioma ni remitente que elegir.

## Nota de implementación (SP-5, piloto)

Lo implementado sigue esta decisión; estas precisiones no la cambian:

- **Ajuste y API.** `products` guarda `acknowledgement: { enabled, template }` (`null` hasta configurarlo: apagado).
  `GET`/`PUT /v1/products/:productId/acknowledgement`: lo leen todos los agentes con rol en el producto, junto con el texto
  sugerido en el idioma del cliente (`defaultTemplate`); lo cambia el `PRODUCT_ADMIN` (422
  `INVALID_ACKNOWLEDGEMENT_SETTINGS` para un campo desconocido, un texto mal formado o encenderlo sin plantilla). El
  evento `products.acknowledgement-configured` solo lleva el id del producto. La regla de la plantilla vive en el núcleo
  compartido porque la aplican `products` al guardar y `ticketing` al enviar.
- **Panel.** El editor está en Producto › Respuestas al cliente, debajo de los ajustes de respuesta: interruptor, «Usar
  el texto sugerido», selector de campos que los inserta donde está el cursor, vista previa con el remitente (el nombre
  del equipo) y el asunto (`Re:` y un asunto de ejemplo), y la lista de cuándo no se envía.
- **Una vez por ticket (§4.4).** La marca no vive en el documento del ticket sino en `system_notices`, un registro por
  ticket y tipo de aviso con índice único `{tenantId, ticketId, kind}`, abierto con un upsert: la escritura condicional
  que pide la decisión, sin tocar el agregado `Ticket` ni su versión. Solo un registro `PENDING` cambia; queda `SENT`,
  `SKIPPED` (con el motivo) o `FAILED`.
- **Límite por dirección (§4.5).** `system_notice_quotas` guarda, por dirección, producto y tipo de aviso, los lugares
  tomados en las últimas 24 horas, cada uno con el id del aviso que lo ocupa. Una sola actualización atómica reserva el
  lugar solo si el aviso no tiene uno y hay menos de 3 (vale con varias réplicas, y una ejecución repetida del mismo aviso
  no toma un segundo lugar); un aviso que no sale (rechazado, sin intentos, sin casilla) devuelve su lugar, así que un
  fallo no consume acuses. La dirección se guarda solo como HMAC-SHA-256 con una clave derivada (HKDF) de la clave activa
  de sellado de la instalación: sin la clave, una lista de direcciones no la revierte. Sin clave de sellado no se puede
  contar, y el aviso espera como sin casilla (en la práctica no hay casilla sin esa clave). Rotar la clave activa reinicia
  la cuenta. Un índice TTL olvida una dirección 24 horas después de su último aviso. Pasado el límite se registra
  `RATE_LIMITED` y una línea de log `system_notice_rate_limited`, que hace de métrica hasta que la instalación tenga
  métricas.
- **Unidad de los límites (§2).** Los 2.000 caracteres de la plantilla y los 120 del asunto se cuentan como en la firma:
  puntos de código del texto recortado y en NFC, igual en el contrato, el dominio, el BFF y el panel (sin `maxlength`
  de HTML, que cuenta unidades UTF-16).
- **Correo automático (§4.3).** El filtro de ADR-0024 corre antes de abrir el ticket: un correo automático nunca abre uno,
  así que no llega a pedir acuse. El acuse revisa además las direcciones de sistema (`noreply` y sus variantes,
  `mailer-daemon`, `postmaster`, `bounce`) y las casillas de la instalación (el directorio global de direcciones).
- **Disparo (§5).** Un consumidor de `TicketOpened` (`ticketing-acknowledgement`) programa la tarea
  `ticketing.send-system-notice` para un ticket de producto con fuente `EMAIL`, incluido el seguimiento de un `CLOSED`.
  Una división (`origin.kind = SPLIT`) no tiene acuse: el cliente no escribió nada nuevo.
- **Envío (§5).** `SendSystemNotice` es el único que tiene el puerto `SystemNoticeChannel` (una prueba de arquitectura
  revisa las importaciones). El correo va solo al contacto del ticket, sin copias, con `In-Reply-To` y `References` al
  correo que abrió el ticket y con el `Message-ID` `<NÚMERO.<id del aviso>@dominio>`, que una respuesta del cliente usa para
  hilarse. Se reintenta 4 veces (1, 5 y 15 minutos); sin casilla conectada espera sin gastar intentos hasta una hora desde la
  primera espera (nunca se reprograma más allá) y después se abandona con el motivo `CHANNEL_UNAVAILABLE`, sin volver a
  llamar al canal.
- **Línea de tiempo (§5).** El acuse enviado emite `ticketing.acknowledgement-sent` (ids), que queda en la auditoría del
  ticket y en su historial ([ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) §3), que el panel muestra
  en el área «Actividad» del ticket.
- **Pendiente.** El `Message-ID` del acuse no se suma a los `References` de las respuestas siguientes (sí el del correo
  del cliente), y el contador por motivo es una línea de log.
