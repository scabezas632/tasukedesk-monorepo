# ADR-0141: Agregar y quitar personas en copia de un ticket de correo

- Estado: Aceptada (2026-12-03)
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-03 pidió «una opción para que, en los tickets de correos, el
  agente pueda copiar a un correo nuevo». Ese mismo día eligió que la dirección agregada quede en el ticket y que se
  pueda quitar cualquiera (§1), editar la copia en el compositor y en la fila «En copia» (§3, §4) y que el agente decida
  si incluye la conversación (§5). Lo aceptó ese mismo día.
- Fecha: 2026-12-03
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§8: el agente agrega y quita destinatarios en copia; el contacto
  sigue siendo el único «Para»), [ADR-0127](0127-participantes-en-copia-en-el-detalle-del-ticket.md) (§2: la línea «Cc»
  del compositor deja de ser solo informativa; §5: este es el ADR que anunciaba)
- Relacionada con: [ADR-0048](0048-canal-de-correo.md) (§4: quién puede escribir en el ticket por correo),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (quién ve el correo de una persona),
  [ADR-0008](0008-envio-diferido.md) (ventana para deshacer), [ADR-0061](0061-rebotes-del-correo-saliente.md) (reenvío),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (cita del último mensaje del cliente),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (respuesta común),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (los participantes viajan con el caso)

## Contexto

Un ticket de correo guarda sus participantes en `EmailConversation`: las direcciones que venían en `To` y `Cc` de los
correos aceptados del cliente, hasta 50 (ADR-0048 §4). Cada respuesta del agente sale con copia a todos ellos salvo el
contacto (ADR-0048 §8). Desde ADR-0127 el agente los ve en la fila «En copia» y en la línea «Cc» del compositor, pero no
puede cambiarlos: ADR-0048 §8 lo dejó fuera del piloto y ADR-0127 §5 lo dejó para otro ADR.

En la práctica, el agente necesita sumar a alguien que el cliente no copió: un compañero del cliente que tiene el dato
que falta, el área de facturación del cliente, un proveedor. Hoy tiene que pedirle al cliente que lo copie, o escribir
desde su propio correo, fuera del ticket. Y cuando el cliente pide «saquen a mi jefe de la copia», tampoco puede
hacerlo.

Ser participante no es solo recibir copia: un participante puede escribir en el ticket por correo (ADR-0048 §4, con su
remitente autenticado). Agregar o quitar a alguien cambia también eso. Por eso ADR-0127 pidió decidirlo aparte.

## Decisión

### 1. Qué cambia el agente

En un ticket de correo (uno que tiene `EmailConversation`, también uno importado, ADR-0078 §6), el agente puede agregar
direcciones a la copia y quitar cualquiera de ellas, la haya puesto el cliente o un agente.

- Una dirección agregada por un agente es un participante como cualquier otro: recibe en copia las respuestas
  siguientes y, si contesta, su correo entra al ticket con la misma autenticación de ADR-0048 §4.
- Una dirección quitada deja de recibir copia y deja de poder escribir en el ticket: un correo suyo abre un ticket
  nuevo, como el de cualquier remitente que no participa. Si el cliente la vuelve a copiar en un correo que el ticket
  acepta, vuelve a ser participante: lo decide el cliente.
- El contacto del ticket sigue siendo el único «Para» y no se quita ni se cambia desde aquí.

### 2. Quién puede hacerlo

Solo los miembros de la mesa de ayuda dueña del producto del ticket: los mismos que responden al cliente (regla de
oro 1) y los únicos que ven las direcciones (ADR-0127 §3). Se decide en el caso de uso, nunca en la interfaz. Los
demás lectores del ticket siguen viendo solo la cantidad, sin controles para cambiarla.

### 3. En el compositor

La línea «Cc» del compositor de respuesta al cliente pasa a ser editable, como en un cliente de correo: cada dirección
con un botón para quitarla y un campo «Agregar» que acepta una dirección, o varias separadas por coma.

- Los cambios viajan con la respuesta: la respuesta guarda, bajo `pii`, las direcciones que agrega y las que quita, no
  la lista completa.
- Se aplican a la copia del ticket cuando la respuesta se entrega (`ReplyDelivered`, regla de oro 4). Si el agente la
  deshace dentro de la ventana (ADR-0008), la copia queda como estaba y el compositor recupera también sus cambios de
  «Cc». Si la entrega falla (`ReplyFailed`), la copia tampoco cambia; si se reenvía (ADR-0061), los cambios se aplican
  cuando ese envío se entrega.
- El correo sale con la copia del ticket en el momento de la entrega más los cambios de la respuesta: lo que la
  respuesta agrega va en copia aunque alguien lo haya quitado desde el encabezado mientras esperaba, y lo que quita no
  recibe esa respuesta. Gana el último cambio que se aplica.
- Al entregar se vuelve a comprobar que lo que la respuesta agrega no sea un buzón de soporte de la organización
  (ADR-0048 §3): una dirección que pasó a serlo mientras la respuesta esperaba queda fuera de la copia.
- La respuesta entregada guarda, bajo `pii`, la copia con la que salió el correo. Al aplicar sus cambios solo entran a
  la copia del ticket las direcciones agregadas que recibieron el correo.
- La respuesta común a tickets relacionados (ADR-0076) no edita la copia: cada ticket conserva la suya.

### 4. En la fila «En copia»

En el encabezado del ticket, la fila «En copia» (ADR-0127 §1) suma, para la mesa de ayuda, un botón para quitar cada
dirección y la acción «Agregar a la copia», con el mismo campo del compositor. Un ticket de correo sin participantes
muestra la fila para la mesa de ayuda, solo con esa acción.

- El cambio es inmediato y no envía nada. La próxima respuesta ya sale con la copia nueva, también una que espera en su
  ventana para deshacer, porque la copia se lee al entregar (ADR-0048 §8).
- Quitar desde aquí pide confirmación, porque la persona deja de poder escribir en el ticket: «¿Quitar a {address} de
  la copia? Ya no recibirá las respuestas y, si escribe, su correo abrirá un ticket nuevo.» En el compositor no la pide:
  el cambio espera a la entrega y se puede deshacer.

### 5. «Incluir la conversación»

Cuando la copia de la respuesta tiene al menos una dirección que agregó un agente y que todavía no recibió ninguna
respuesta del ticket, el compositor muestra la casilla «Incluir la conversación», desmarcada. El agente decide en cada
caso si comparte el historial.

- Marcada, el correo lleva debajo de la respuesta la conversación pública del ticket: los mensajes del cliente y las
  respuestas entregadas, del más reciente al más antiguo, a lo sumo los últimos 20 y mientras su texto quepa en 64 000
  caracteres (el primero que no cabe cierra la lista; el más reciente siempre cabe), cada uno con el nombre de quien lo
  escribió y su fecha. Un participante que no es el contacto aparece con el nombre que le da el panel (ADR-0127 §1), solo
  si es un contacto que el producto conoce; si no, como «Cliente». Nunca una nota interna ni el diálogo de una derivación (regla de oro 2). De los adjuntos van
  solo sus nombres; los archivos no se reenvían. En esa respuesta reemplaza a la cita del último mensaje del cliente
  (ADR-0073).
- Un correo es uno solo: todos sus destinatarios, también el contacto, reciben la conversación. La casilla lo aclara con
  el texto de ayuda «Todos los destinatarios verán los mensajes anteriores del ticket.».
- Para saber quién todavía no recibió nada, la conversación de correo guarda aparte las direcciones agregadas por un
  agente que esperan su primera respuesta. Una respuesta entregada saca de esa lista a los destinatarios con los que
  salió, y a nadie más: una dirección agregada después de que salió sigue esperando. Quitar la dirección de la copia
  también la saca. En una conversación guardada antes de este ADR el dato falta y se lee como lista
  vacía, sin migración.

### 6. Qué direcciones se aceptan

- Una dirección de correo válida, guardada normalizada (sin espacios, en minúsculas), como los participantes que llegan
  por correo (ADR-0032).
- No puede ser el contacto del ticket (ya es «Para») ni una casilla de soporte de la organización (el correo volvería a
  entrar como mensaje nuevo). Ambos casos se rechazan con un error explicado.
- Agregar una dirección que ya está en copia, o quitar una que no está, no cambia nada y no es un error.
- La copia sigue teniendo a lo sumo 50 direcciones (ADR-0048 §4). Un correo del cliente que trae más conserva las
  primeras, como hoy; el agente, en cambio, recibe un error explicado al pasar el tope, en lugar de perder direcciones
  en silencio.

### 7. Actividad del ticket

La actividad del ticket registra el cambio sin la dirección: «{name} agregó {count} personas a la copia» y «{name} quitó
{count} personas de la copia», con su forma en singular. Un cambio hecho en el compositor se registra al entregarse la
respuesta, con su autor. El evento no lleva direcciones porque lo leen personas que no las ven (ADR-0127 §3) y porque
los eventos pasan por el outbox; la lista vigente está en la fila «En copia». El cambio no se refleja en el hilo de
Slack.

### 8. Cómo viaja

- `PATCH /tickets/{ticketId}/participants` con `{ add?: string[], remove?: string[] }` y su caso de uso
  `ChangeTicketParticipants`. Responde la misma lectura de ADR-0127 §4, con `Cache-Control: no-store`. Las direcciones
  van en el cuerpo, nunca en la ruta, para que no queden en los registros de acceso.
- La respuesta al cliente (`POST /tickets/{ticketId}/replies`, `ReplyToCustomer`) gana dos campos opcionales:
  `cc: { add?: string[], remove?: string[] }` e `includeConversation?: boolean`. En un ticket que no es de correo, los dos
  se rechazan. Un cliente que no los manda responde como hoy.
- `DeliverReply` calcula la copia con los cambios de la respuesta (§3) y, cuando la respuesta lo pide, arma la
  conversación de §5 leyendo solo los mensajes públicos, en el momento de la entrega. `OutboundConversation` gana esa
  conversación; el canal de correo la escribe debajo de la respuesta.
- Los esquemas van en `packages/contracts` y el SDK se regenera.

### 9. Fuera de alcance

- Copia oculta (`Cco`).
- Cambiar el contacto del ticket («Para»).
- Editar la copia al responder desde Slack: esa respuesta sale con la copia vigente del ticket.
- Tickets que no son de correo (widget, API): no tienen copia.
- Sugerir direcciones del directorio de contactos mientras se escribe. La fila «En copia» ya muestra el nombre del
  contacto cuando la dirección es de uno (ADR-0127 §1).
- Un aviso aparte a la persona agregada o quitada: lo único que recibe la agregada es la próxima respuesta.

## Consecuencias

- El agente suma a quien necesita sin salir del ticket, y saca a quien el cliente pide.
- Agregar a alguien le da también permiso para escribir en el ticket por correo; la autenticación del remitente de
  ADR-0048 §4 sigue aplicando.
- Quitar a alguien no es definitivo: si el cliente responde a un correo anterior que todavía lo tenía en copia, o lo
  copia de nuevo, vuelve a ser participante (ADR-0048 §4).
- `EmailConversation` gana la lista de direcciones que esperan su primera respuesta (§5) y la respuesta gana sus
  cambios de copia y la marca de §5. Son campos nuevos y opcionales bajo `pii`: los documentos anteriores se leen sin
  migración y el anonimizador los vaciará con el resto (ADR-0032).
- Ticket gana un evento de cambio de copia, sin direcciones (§7).
- Textos nuevos en `es.json` y `en.json`: «Agregar», «Agregar a la copia», «Quitar de la copia», «Incluir la
  conversación», «Todos los destinatarios verán los mensajes anteriores del ticket.», la confirmación de §4, las líneas
  de actividad de §7 y los errores de §6.
- ADR-0048 §8 y ADR-0127 §2 y §5 llevan la nota «Modificado por ADR-0141».
