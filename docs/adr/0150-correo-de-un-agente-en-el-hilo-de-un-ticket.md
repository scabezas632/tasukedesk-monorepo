# ADR-0150: El correo de un agente en el hilo de un ticket es una respuesta o una nota, aunque no trabaje el ticket

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto. El 2026-12-15 pidió que el correo de un usuario de Tasuke quede como respuesta y
  no como nota interna, que la nota interna salga solo de la web, y que se guarde el correo de un agente de otra mesa
  aunque desde la web no pueda trabajar el ticket. Eligió la regla de §1 (respuesta si el cliente recibió el correo, nota
  si no), que la respuesta cuente como respuesta de la mesa de ayuda (§2) y el destino del correo a un ticket cerrado
  (§4). Cómo se muestra (§5) es una decisión técnica de la implementación.
- Fecha: 2026-12-15
- Modifica: [ADR-0048](0048-canal-de-correo.md) §4 («Remitente interno») y su actualización del 2026-10-19 (punto 2)
- Relacionada con: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) §1-§3 (resueltos, cerrados y
  descartados), [ADR-0141](0141-agregar-y-quitar-personas-en-copia.md) §3 y §7 (la copia de la conversación),
  [ADR-0061](0061-rebotes-del-correo-saliente.md) (rebotes), [ADR-0008](0008-envio-diferido.md) (ventana para
  deshacer), [ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) (comentarios en Linear), [ADR-0051](0051-triage-para-todos-los-agentes.md) (triage)

## Contexto
Con ADR-0048 §4, el correo autenticado de un agente activo que responde en el hilo de un ticket, sin ser su solicitante, se
guarda como nota interna con la política del panel (`AddInternalNote`). Eso trae dos problemas, vistos en producción el
2026-12-14:

- Un agente de otra área (otra mesa, un especialista, alguien de Comercial) responde a todos desde su correo. No trabaja el
  ticket en el panel, la política rechaza la nota con `TICKET_NOT_FOUND` y el correo queda en cuarentena (`Tasuke/Error`).
  La mesa de ayuda no ve la respuesta en el ticket, aunque el cliente sí la recibió.
- Un agente de la mesa de ayuda que responde desde su correo deja una nota interna. El ticket se ve sin respuesta (sin
  primera respuesta ni cambio de estado), aunque el cliente ya la tiene.

La web y el correo no son lo mismo. Desde la web, el agente le pide a Tasuke que actúe, y las reglas de quién puede
hacer qué aplican (`ReplyToCustomer`, `AddInternalNote`). Con un correo, el agente ya actuó: Tasuke solo registra lo que
pasó.

## Decisión

### 1. El correo de un agente: respuesta si el cliente lo recibió, nota si no
Con el ticket encontrado y el remitente autenticado (ADR-0048 §4), el orden queda así:

1. **El solicitante gana** (sin cambios, actualización del 2026-10-19 de ADR-0048).
2. **Un agente activo** de la organización, de cualquier equipo y producto:
   - Si el **cliente recibió el correo**, es una **respuesta pública** de ese agente. El cliente lo recibió cuando entre
     los destinatarios (`To` y `Cc`) está la dirección del contacto del ticket, o una dirección que ya participa en la
     conversación por correo del ticket (ADR-0141) y no es la de un agente activo. Un agente que está en la conversación
     no es el cliente: un correo que solo le llega a él es interno.
   - Si no, es una **nota interna** de ese agente, que nunca se reenvía al cliente (regla de oro 2).
3. **Una persona en copia** (sin cambios).

En los dos casos de 2 el correo se guarda **aunque el agente no pueda trabajar el ticket en el panel**: los permisos del
panel no aplican a lo que el agente ya envió. Desde el panel, Slack o la API todo sigue igual: una respuesta pasa por
`ReplyToCustomer` y una nota por `AddInternalNote`, cada una con su política.

### 2. La respuesta desde el correo cuenta como respuesta de la mesa de ayuda
- Se guarda como una respuesta **ya entregada** (`SENT`), a la hora en que llegó a la casilla, sin ventana para deshacer.
  Tasuke no la envía: no pasa por el puerto de salida al cliente (regla de oro 1) ni programa ninguna entrega.
- Tiene los efectos de `ReplyDelivered` (regla de oro 4): cumple la primera respuesta del SLA, pasa un ticket de categoría
  `NEW` u `OPEN` al estado de espera del cliente, se avisa en el hilo de Slack y se comenta en Linear cuando el producto
  lo tiene. Las direcciones a las que fue dejan de esperar su primera respuesta (ADR-0141 §7) y se suman a la copia de la
  conversación, como las de un correo del cliente.
- Un ticket `SOLVED` no se reabre: eso lo hace solo un mensaje del cliente (ADR-0035 §1).
- No se reenvía, no se deshace y no la toca un reporte de rebote (ADR-0061): el rebote de ese correo le llega al agente,
  no a la casilla de soporte.
- Sus adjuntos son públicos como el mensaje: el cliente ya los recibió.
- La siguiente respuesta desde Tasuke se hila después de ese correo (`In-Reply-To`), como después de cualquier respuesta.

### 3. La nota desde el correo
Igual que hoy, pero sin la política de acceso del panel: se guarda aunque el agente no trabaje el ticket. Sus
destinatarios no se suman a la conversación del ticket.

### 4. Tickets que no la aceptan
- **Cerrado (`CLOSED`):** si tiene un ticket de seguimiento que no está `CLOSED` ni descartado (la cadena de ADR-0035 §2),
  el correo entra en ese seguimiento con las reglas de §1-§3. Si no, queda en cuarentena (`Tasuke/Error`) y el cerrado no
  cambia.
- **Descartado:** queda en cuarentena, como hoy: un ticket descartado no recibe respuestas ni notas.
- **En triage** (sin producto): nunca tiene una respuesta pública (ADR-0051), así que el correo es siempre una nota.
- **Solicitud interna** (ADR-0110): no tiene canal con el cliente, así que el correo es siempre una nota.

### 5. Cómo se ve
- **Panel:** la respuesta muestra a su autor y «Enviada desde su correo» en lugar del estado de envío. No ofrece reenviar
  ni deshacer. El historial citado se pliega como en un correo del cliente.
- **Widget:** el cliente la ve como un mensaje de Soporte, sin el historial citado.
- **API `/v1`:** la respuesta lleva el campo opcional `reply.fromAgentEmail: true`. Es un campo nuevo: no rompe ningún
  cliente.

### 6. Lo que no cambia
- Un remitente no autenticado abre un ticket nuevo (ADR-0048 §4).
- Lo que se envía desde la propia casilla de soporte (por ejemplo, responder desde Gmail con la cuenta de soporte) sigue sin
  entrar: Tasuke no lee como entrante lo que su casilla envió.

## Consecuencias
- Un correo de un agente ya no queda en cuarentena por permisos. Solo queda en cuarentena el que responde a un ticket
  cerrado sin seguimiento abierto, o a un ticket descartado.
- Una respuesta enviada fuera de Tasuke cuenta para el SLA y el estado igual que una enviada desde Tasuke.
- Un especialista o un agente de otra mesa puede quedar como autor de una respuesta pública de un ticket que no trabaja. Es
  lo que pasó: Tasuke lo registra, no lo origina.

## Alternativas descartadas
- **Todo correo de un agente como respuesta pública:** un comentario que un agente le manda solo a la casilla de soporte
  le llegaría al cliente en el widget y en el historial de la próxima respuesta (regla de oro 2).
- **Seguir con la nota y la política del panel:** la mesa de ayuda no ve las respuestas que el cliente sí recibió.
- **Registrar la respuesta sin efectos:** el ticket se vería sin respuesta en el SLA y en su estado.
- **Guardar el correo en el ticket cerrado, o abrir un seguimiento con el correo del agente:** un cerrado no cambia más
  (ADR-0035 §2), y un ticket nuevo que empieza con un mensaje del agente no es un pedido del cliente.
