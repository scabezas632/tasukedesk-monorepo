# ADR-0050: Acuse de recibo configurable para los tickets por correo

- Estado: Propuesta (2026-10-11)
- Modifica: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§4, el puerto de avisos del
  sistema y la excepción a la regla de oro 1), [ADR-0018](0018-triage-y-numeracion.md) (el acuse durante el triage)
- Relacionada con: [ADR-0024](0024-descarte-de-tickets.md) (correo automático), [ADR-0048](0048-canal-de-correo.md)
  (canal de correo)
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

### 6. La excepción a la regla de oro 1
ADR-0035 §4 decía que el puerto de avisos del sistema solo envía plantillas fijas y solo para el aviso de `NOT_SUPPORT`.
Este ADR lo amplía: el puerto también envía el acuse, con la plantilla que escribe el administrador y solo con los campos
del punto 2. Sigue sin llevar el contenido de los mensajes ni pasar por un agente, y cualquier otro aviso automático
(por ejemplo, la encuesta CSAT de la Fase 4) sigue necesitando su propio ADR. Cuando este ADR se acepte, la regla de oro
1 de `CLAUDE.md` debe nombrar las dos excepciones.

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
