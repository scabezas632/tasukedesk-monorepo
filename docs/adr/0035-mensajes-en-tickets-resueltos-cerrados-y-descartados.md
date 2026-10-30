# ADR-0035: Mensajes del cliente en tickets resueltos, cerrados y descartados; división de tickets y «mis tickets»

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-05
- Modificada por: [ADR-0048](0048-canal-de-correo.md) (§3: el correo solo se hila a un `DISCARDED` con un remitente autenticado), [ADR-0050](0050-acuse-de-recibo-configurable.md) (§4: el puerto de avisos del sistema también envía el acuse de recibo configurable)
- Relacionada con: [ADR-0020](0020-valores-iniciales-de-un-producto.md) (estados y flujo por defecto), [ADR-0024](0024-descarte-de-tickets.md) (descarte), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (equipo dueño), [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados y flujos), [ADR-0034](0034-nucleo-de-tickets.md) (núcleo de tickets; sustituye su §8)

## Contexto
ADR-0034 §8 dejó pendiente qué pasa cuando el cliente escribe en un ticket `SOLVED` o `CLOSED`: el `SOLVED` recibía
el mensaje sin reabrirse y el `CLOSED` lo rechazaba (409). ADR-0024 dejó abierto qué hace un mensaje entrante en un ticket
`DISCARDED`. Además, el cliente no tenía forma de ver sus tickets. En la práctica, el cliente responde en el mismo hilo
tanto para decir «sigue sin andar» como para contar un problema nuevo («ah, y pasa esto también»), y ningún sistema
distingue esos casos de forma confiable.

## Decisión

### 1. Un `SOLVED` se reabre
Un mensaje del cliente en un ticket de categoría `SOLVED` se agrega al ticket y lo devuelve a la categoría `OPEN`, en la
misma transacción. Es una transición del sistema (actor `SYSTEM`): no pasa por las aristas, condiciones ni validadores del
flujo, porque no tiene rol, asignado ni equipo, y ninguno de los validadores existentes aplica al salir de `SOLVED`. El
destino es el estado del catálogo con el nuevo rol de sincronización `REOPEN`, análogo al de «Pendiente de comunicar»
(ADR-0020): la semilla se lo asigna a «En progreso» y, como todo estado con un rol, no se archiva (ADR-0027). Publicar una
versión del flujo exige que referencie ese estado, para que un ticket reabierto pueda seguir moviéndose. El asignado y el
equipo dueño se conservan. Se emite `TicketReopened` (ids, estados y categorías de origen y destino).

### 2. Un `CLOSED` abre un ticket de seguimiento
Un `CLOSED` sigue siendo inmutable. Un mensaje del cliente en él abre un ticket nuevo del mismo producto, contacto y
fuente, con número propio, el equipo de nivel 1 vigente como dueño (ADR-0025) y ese mensaje como primer mensaje. El ticket
nuevo guarda su origen (`origin: { kind: FOLLOW_UP, ticketId }`), y `TicketOpened` lo incluye. Si el producto ya no acepta
tickets, se rechaza como en `OpenTicket`. Si el `CLOSED` ya tiene un seguimiento que no está `CLOSED` ni descartado, el
mensaje va a ese seguimiento (y a ese le aplica el punto 1), para que dos respuestas seguidas no abran dos tickets. Por el
widget o la API la respuesta devuelve el ticket que recibió el mensaje, para que el cliente siga la conversación ahí.

### 3. Un `DISCARDED` no se reabre
- **Widget y API (síncronos):** el mensaje se rechaza con 409 y un código que no revela el descarte ni su motivo
  (`CONVERSATION_CLOSED`). No se guarda: el cliente todavía tiene el texto, y el widget le ofrece iniciar una conversación
  nueva.
- **Correo (Fase 2, asíncrono):** el mensaje que pasa el filtro de ADR-0024 se guarda en el ticket descartado, sin
  reabrirlo, sin notificaciones y fuera de las métricas; queda a la vista si alguien lo restaura. Si el motivo del descarte
  es `NOT_SUPPORT`, se envía al cliente un **aviso del sistema** en el mismo hilo: un texto fijo que dice que el mensaje no
  llega a soporte y que debe escribir un mensaje nuevo. Como máximo un aviso por ticket descartado. Nunca para `SPAM` ni
  `AUTOMATED`: responder confirma la casilla a un spammer y puede armar un bucle con un remitente automático (RFC 3834).

### 4. Excepción acotada a la regla de oro 1
El aviso del punto 3 sale por un puerto de avisos del sistema, distinto del de respuestas. Ese puerto solo envía plantillas
fijas, sin contenido del ticket ni de sus mensajes, y solo lo usa este caso. Es la única excepción a «solo `ReplyToCustomer`
llega al cliente»; cualquier otro aviso automático necesita su propio ADR.

### 5. Dividir un ticket (`SplitTicket`)
Un agente que puede agregar una nota interna al ticket (ADR-0034 §7) crea un ticket nuevo a partir de un mensaje `PUBLIC`
del cliente. El ticket nuevo tiene el mismo producto, contacto y fuente; el equipo de nivel 1 vigente como dueño; una
copia del cuerpo como primer mensaje y `origin: { kind: SPLIT, ticketId, messageId }`. El original no cambia: el mensaje
queda donde estaba y el estado no se mueve. Dividir dos veces el mismo mensaje responde el ticket que creó la primera vez.
No se divide un ticket descartado ni uno en triage.

### 6. «Mis tickets»
`GET /v1/me/tickets` atiende al cliente (ruta propia para no romper el contrato de `/v1/tickets`, ADR-0016): solo sus tickets,
en el producto de su token, con la paginación del listado de agentes y los campos de la vista de cliente de ADR-0034 §6, sin
mensajes. `companyScope` no amplía la lista hasta que
se defina. El estado visible para el cliente sigue pendiente (conflicto C14 de docs/11).

## Consecuencias
- Sustituye ADR-0034 §8 y cierra el punto pendiente de ADR-0024 sobre el mensaje entrante a un `DISCARDED`.
- `products` gana el rol `REOPEN` y la regla de publicación del punto 1; `ticketing` gana `origin`, `TicketReopened` y
  `SplitTicket`; `contracts` gana los eventos y los esquemas nuevos.
- La regla de oro 1 de `CLAUDE.md` nombra la excepción del punto 4.
- Ninguna respuesta del cliente se pierde sin aviso: el «sigue sin andar» reabre, el problema nuevo lo separa el agente y
  el cliente que escribe en una conversación cerrada lo sabe en el momento (widget) o por el aviso (correo, `NOT_SUPPORT`).
- Los puntos 1, 2, 3 (widget y API), 5 y 6 entran en la Fase 1; el correo y el aviso del sistema, en la Fase 2 con el
  ingreso por correo. El efecto de la reapertura sobre el SLA lo define [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §8: el
  reloj de resolución se reanuda con el tiempo acumulado.

## Alternativas consideradas
- **Ticket nuevo también para `SOLVED`:** separa el «sigue sin andar» de su historia.
- **Detectar automáticamente un problema nuevo en el hilo:** no es confiable; dividir lo decide el agente.
- **Guardar en silencio el mensaje del widget en un `DISCARDED`:** el cliente no sabría que nadie lo va a leer.
- **Restaurar o abrir un ticket nuevo ante un mensaje a un `DISCARDED`:** el spam esquivaría el descarte.
- **Avisar también ante `SPAM` o `AUTOMATED`:** confirma casillas y arma bucles de respuestas automáticas.

## Nota de implementación (SP-5, aviso de `NOT_SUPPORT`)

Lo implementado sigue esta decisión (§3 y §4, con la ampliación de ADR-0050); estas precisiones no la cambian:

- Un correo que `ReceiveEmail` guarda en un ticket descartado como `NOT_SUPPORT` (o en el descartado al final de una cadena
  de seguimientos) programa, en la misma transacción, la tarea `ticketing.send-system-notice`. `SPAM` y `AUTOMATED` nunca la
  programan.
- `SendSystemNotice` lo envía por el puerto de avisos del sistema con las mismas reglas que el acuse de ADR-0050: un
  registro por ticket en `system_notices` (a lo sumo un aviso por ticket descartado), solo a remitentes autenticados que no
  sean direcciones de sistema ni casillas de la instalación, nunca por una casilla en solo lectura y a lo sumo 3 por
  dirección y producto en 24 horas. Si el ticket ya no está descartado por `NOT_SUPPORT` cuando corre, no sale.
- El texto y el asunto son fijos, en el idioma del cliente del producto («Tu mensaje no llegó a soporte»): no repiten el
  asunto del cliente ni el número del ticket. El `Message-ID` es `<notice.<id>@dominio>` y el `Reply-To` es la dirección de
  la casilla, sin subdirección. Lleva `Auto-Submitted: auto-replied` y `X-Auto-Response-Suppress: All`.
- Lo enviado emite `ticketing.not-support-notice-sent` (ids), que queda en la auditoría del ticket.
