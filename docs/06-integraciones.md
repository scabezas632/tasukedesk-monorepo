# 06 — Integraciones

Principio: las integraciones son adaptadores. Solo traducen hacia casos de uso con un
actor identificado, y desde eventos de dominio hacia el exterior. Nunca contienen
reglas de negocio.

## Slack (integración opcional de los agentes)

Slack es un adaptador opcional: el panel es el espacio de trabajo completo y ningún caso de uso exige Slack
([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)). Cuando está activo, rige lo siguiente
([ADR-0005](adr/0005-slack-interfaz-principal.md)).

Modelo de instalación de la instalación autohospedada: Socket Mode, una app por instalación creada desde un
manifiesto de Tasuke, tokens sellados configurados desde el panel y una sola conexión activa; el piloto cubre
notificaciones, trabajo en el hilo, las acciones de la derivación y el App Home, y deja recordatorios por mensaje directo y
`/tasuke` para después ([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md), Aceptada, modificada por
[ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md) y [ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md)). Cómo conectarlo:
[13](13-instalacion/07-gmail-y-slack.md#conectar-slack).

### Lo construido (SP-18: configuración e hilos salientes)

- **Configuración.** El administrador de la organización pega el token del bot (`xoxb-`) y el de nivel de app
  (`xapp-`) en la página «Instalación › Slack» del panel (`/platform/installation/slack`); la API los valida (`auth.test` y `apps.connections.open`) y los guarda sellados
  en la base del directorio. Nunca se devuelven ni se registran. El canal de triage se elige en la misma página; el del
  producto y el de cada equipo, en **Producto › Slack**, entre los canales públicos y privados donde está el bot
  (`conversations.list`). Un canal compartido con otra organización (`is_ext_shared`) se marca `external`.
- **Una conexión.** Solo la réplica que tiene el lease de MongoDB (60 s, renovado cada 20 s) mantiene la conexión de
  Socket Mode. Lo que entra por ella se describe en «Lo construido (SP-19)».
- **Hilos.** Se siguen los eventos del outbox: ticket abierto (abre el hilo en el canal del producto, o en el de
  triage sin producto), clasificado (abre el hilo en el canal del producto y lo avisa en el de triage), asignado,
  cambio de estado (por categoría), reabierto, descartado, mensaje del cliente, nota interna y respuesta entregada
  (en `ReplyDelivered`, regla de oro 4). El hilo de cada ticket y canal se guarda en `slack_threads` (es el
  `slackThreadTs` de [03](03-modelo-de-dominio.md)). El mensaje padre lleva número, asunto de trabajo, nombre del
  contacto, empresa, estado y enlace al panel; nunca correo ni teléfono. El mensaje de un correo del cliente se refleja
  sin su firma detectada ([ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md) §2).
  Todo hilo nuevo del canal del producto o de triage empieza con la descripción del ticket, como su primera respuesta
  justo después del padre y con las mismas reglas que un mensaje del cliente: hasta 3.000 caracteres, sin la firma y
  con los adjuntos por nombre o por cantidad ([ADR-0138](adr/0138-descripcion-del-ticket-en-el-hilo-de-slack.md)). Se
  publica una sola vez, nunca en un canal `external` ni en el hilo de un equipo especialista, y los hilos que ya existían
  no la reciben.
- **Campos personalizados en el mensaje padre** ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md) §12). Los
  campos con `sharedWithIntegrations` se listan como `• nombre: valor` bajo los datos del mensaje padre del hilo del
  ticket y del hilo de la derivación en el canal del equipo; nunca en resúmenes ni en un canal `external` (Slack Connect).
  Un `TEXT` es texto escrito por personas: además necesita «Mostrar el contenido de los mensajes en las integraciones»
  encendido (ADR-0070). Un `SELECT` o `MULTI_SELECT` muestra sus nombres de opción y un `CHECKBOX`, sí o no. Un `FILE` ([ADR-0143](adr/0143-campo-de-archivo-en-el-formulario.md) §10) muestra cuántos archivos tiene («Factura: 1 archivo»); sus nombres, enlazados al ticket en el panel y nunca al archivo, solo con ese mismo contenido de ADR-0070. Un archivo nunca se sube a Slack. Un `CONTEXT` con `trust: PAGE` y el
  contexto del sistema nunca salen. El correo del contacto se reemplaza en todo valor. Cuando cambian los valores del
  ticket (`TicketCustomFieldsChanged`), Tasuke Desk edita (`chat.update`) los mensajes padre ya publicados en el canal
  del producto y en el del equipo, con las mismas reglas y con los datos del ticket de ese momento; no publica nada
  nuevo ni abre un hilo que no exista. Un canal `external` no se toca. Tampoco se edita un hilo de un canal que ya no
  está elegido para el producto ni para un equipo (el de triage, por ejemplo), ni el de un canal elegido para varios,
  porque no se sabe qué botones llevaba. Un evento repetido no vuelve a editar.
- **Canales `external`.** Reciben el número, la categoría del estado, el enlace y el aviso de que el cliente escribió o
  recibió respuesta, sin el texto. Nunca el asunto, el contacto, nombres de agentes, asignaciones, notas internas ni
  decisiones de triage (el producto al que se clasificó, el descarte) (regla de oro 2). Se pueden elegir para que la
  otra organización siga sus tickets sin ver contenido. Como un canal puede compartirse después de elegirlo, antes de
  publicar se pregunta a Slack (`conversations.info`, recordado un minuto por canal): si ahora es `is_ext_shared` se
  trata como `external`, y si Slack no responde no se publica y la tarea se reintenta.
- **Aviso de clasificación.** Solo se publica en el hilo del ticket en el canal de triage configurado, nunca en el hilo
  de otro canal (de un equipo o de otro producto), y no se publica si ese canal es externo o es el mismo del producto.
- **Ritmo.** Cada publicación es una tarea del scheduler: aproximadamente 1 mensaje por segundo por canal (cada tarea
  que espera recibe su propio turno, así una ráfaga no despierta a todas a la vez) y, ante un `429`, una pausa hasta su
  `Retry-After`. El inbox del consumidor evita programar dos veces el mismo evento.
- **Orden.** Las actualizaciones de un mismo ticket se publican de a una y en el orden en que se registraron sus
  eventos, aunque las registren réplicas distintas de la API en el mismo milisegundo y aunque venzan en el mismo instante.
  Cada evento que cuenta el hilo (del ticket, de sus mensajes y de sus derivaciones) recibe al registrarse el siguiente
  número de cada ticket al que se refiere: un contador por organización y ticket que se incrementa (`$inc`, en el
  primario) dentro de la misma transacción que escribe el evento, así que el número se confirma o se descarta con él y
  dos registros simultáneos del mismo ticket quedan uno detrás del otro. Las tareas de publicación forman una secuencia
  del scheduler ordenada por ese número, y una no corre mientras otra anterior siga pendiente o en curso (una que falló
  definitivamente deja pasar a la siguiente). Además, la publicación del número N espera a que todos los anteriores
  hayan llegado al consumidor del hilo: el consumidor reconoce cada número en un cursor por ticket, con o sin algo que
  publicar (por ejemplo, con Slack desconectado), y la comprobación lee ese cursor del primario. La espera es una pausa
  que no gasta intentos y tiene un tope: 2 minutos desde que esa publicación empezó a esperar (no desde que se registró
  el evento, así un atraso del outbox o del consumidor no suelta un hilo entero desordenado). Pasado ese tope (un
  evento anterior que no llegará, porque falló antes del consumidor) se publica igual, los números que faltan se dan por
  perdidos y el log lo deja anotado solo con ids (`slack_thread_gap_released`); el hilo se retrasa una vez, nunca para
  siempre. Los tickets distintos se publican en paralelo.
- **Publicaciones sin respuesta.** Slack no tiene clave de idempotencia. Si `chat.postMessage` no responde a tiempo (o
  responde sin `ts`), el mensaje pudo publicarse igual. El mensaje padre lleva una marca (metadatos del mensaje con el id
  del ticket, que su enlace al panel ya muestra): la reclamación del hilo se conserva con ese instante y el siguiente
  intento lo busca en el historial del canal (`conversations.history`), desde un tiempo máximo del cliente (más un
  margen por la diferencia de relojes) antes de esa marca, antes de publicar otro. Si Slack no deja buscar durante 10
  minutos (sin el permiso de historial, o caído), se publica igual, con un aviso en el log
  (`slack_parent_search_expired`): a lo sumo un padre repetido es mejor que un hilo que nunca se abre. La marca se
  conserva aunque otra tarea haya tomado la reclamación mientras se publicaba. Una respuesta del hilo no
  se busca: se descarta con un aviso en el log (como mucho una vez; el panel tiene el ticket completo). Si una tarea
  tarda más que el minuto de su reclamación y otra la toma, su padre queda sin registrar (aviso en el log) y la
  actualización va al hilo registrado. La conexión de Socket Mode tiene un tiempo máximo de apertura (30 s), menor que
  el lease.
- **Derivaciones.** Al abrirse o redirigirse una derivación se abre el hilo del ticket en el canal del equipo destino, y
  cada paso (derivada, tomada, asignada, información pedida y respondida, redirigida, resuelta, devuelta, liberada) se
  cuenta en el hilo del ticket; nunca en un canal `external`. La asignación se cuenta sin nombres («La derivación se
  asignó a un miembro del equipo especialista», ADR-0071 §5). Soltada por una persona, el paso es una advertencia («Se
  soltó la derivación y espera que alguien del equipo la tome») en el hilo del ticket y en el del canal del equipo
  destino actual, se encienda o no la configuración de abajo (no tiene texto escrito por personas); la liberación del
  sistema sigue solo en el hilo del ticket. Con la configuración de la organización «Mostrar el contenido de los
  mensajes en las integraciones» apagada (lo predeterminado), cada paso es solo el hecho, sin textos. Encendida
  ([ADR-0070](adr/0070-contenido-de-los-mensajes-en-las-integraciones.md)), el paso lleva su texto en los canales
  internos: el motivo y el resumen al abrirse, la pregunta y la respuesta de cada pedido de información, el motivo de
  una redirección y el texto de cierre al resolverse o devolverse. El hilo del canal del equipo destino recibe, sin
  botones, la apertura y la redirección hacia él (motivo y resumen de la derivación, y el motivo de la redirección), la
  pregunta y la respuesta. Los adjuntos de los mensajes del ticket se listan por nombre, con enlace al ticket en el
  panel, nunca el archivo. Un mensaje escrito en markdown llega como su texto plano derivado, sin formato: los
  enlaces como `texto <url>`, las imágenes intercaladas como `[imagen: alt]` y los archivos por su nombre ([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §9).
  Todo texto va escapado, citado y
  recortado con «(continúa en Tasuke Desk)» y el enlace al ticket. La configuración se lee al armar cada publicación y
  no edita lo ya publicado. En todo texto que llega a Slack se reemplaza el correo exacto del contacto del ticket por
  «[correo del cliente]», se encienda o no. Cada nota
  de la derivación (ADR-0056 §3) se publica con su autor y su texto en el hilo del ticket del canal del producto y en el
  del canal del equipo destino actual; nunca en un canal `external`, y no se repite en el canal desde el que se escribió.
- **Usuarios.** `SlackUserDirectory` mapea un usuario de Slack a un agente activo por el correo de `users.info`, con
  caché de 10 minutos por organización; sin agente, o con más de uno con ese correo, no hay actor. Los roles y equipos
  del agente se leen de Tasuke Desk en cada acción, así que un agente desactivado deja de actuar aunque el mapeo siga en
  caché.

### Lo construido (SP-19: trabajo desde Slack)

Lo que un agente hace en Slack se traduce al mismo caso de uso que el panel, con las mismas políticas
([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md) §5 y §6,
[ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md) §7). Las respuestas de Tasuke a quien actuó son mensajes
efímeros en el hilo (solo esa persona los ve), en el idioma de `SLACK_LOCALE`.

- **Envoltorios.** Cada envoltorio se interpreta, su clave se registra en `slack_inbox` (el `event_id` de un evento, el
  `envelope_id` de una interacción; se guarda un día, sin contenido) y se confirma; el trabajo corre después, fuera de
  los 3 segundos. Un envoltorio repetido (reintento de Slack, o dos conexiones durante un relevo) se confirma y no se
  vuelve a procesar. Lo que no es de Tasuke (otros eventos, botones o modales de otra app) se confirma y se descarta. Si
  el trabajo falla después de confirmar, se registra en el log con su clase de error, la persona recibe un mensaje
  efímero («No se pudo completar la acción…») y la clave se borra de `slack_inbox`, así que si Slack lo vuelve a
  entregar se procesa; el agente también puede repetir la acción.
- **Quién actúa** (regla de oro 3). Un usuario de Slack sin agente activo recibe un mensaje efímero que lo explica y no
  se ejecuta nada. Ser administrador del workspace no da permisos (regla de oro 9).
- **Canales compartidos** (regla de oro 2). Nada que llegue desde un canal `external` (Slack Connect, o compartido
  después de elegirlo: se pregunta a Slack, como al publicar) se convierte en nada: ni nota ni respuesta al cliente. La
  persona recibe un mensaje efímero que explica por qué. Si Slack no puede decir quién lee el canal, tampoco se hace
  nada. Los mensajes padre en esos canales no llevan botones.
- **Lo escrito en el hilo** de un ticket es una nota interna del ticket (`AddInternalNote`), con el texto de Slack
  convertido a texto plano (enlaces con su dirección, menciones con su nombre). Los mensajes de bots y las ediciones o
  borrados posteriores se ignoran. No se repite en el mismo hilo (ya está escrita ahí), pero sí se refleja en los demás
  hilos del ticket. Los adjuntos no se importan (el manifiesto no pide `files:read`): la nota dice cuántos quedaron en
  Slack y el agente recibe el aviso «adjunto no soportado aún; súbelo desde el panel». Lo escrito en el hilo del ticket
  en el **canal de un equipo** es una nota de la derivación (`AddEscalationNote`, ADR-0056 §3) de la derivación abierta
  del ticket en ese equipo, con la misma autorización que el panel (equipo destino actual o mesa de ayuda dueña); si no
  hay derivación abierta del ticket en ese equipo o el agente no puede, recibe un mensaje efímero y no se guarda nada.
  Un canal elegido para un equipo es siempre el de ese equipo, aunque también esté elegido para un producto.
- **Botones del hilo del ticket** (canal del producto): **Tomar** (`AssignTicket` a quien lo pulsa), **Derivar** (modal
  con un equipo especialista del producto, motivo y resumen; `EscalateTicket`), **Cambiar estado** (modal con los
  estados a los que llega la versión del flujo del ticket desde su estado, sin archivados; `TransitionTicket`, que
  vuelve a validar condiciones y validadores) y **Responder al cliente**. Un ticket en triage no tiene botones.
- **Responder al cliente** (reglas de oro 1 y 4, [ADR-0008](adr/0008-envio-diferido.md)). El modal pide el texto
  (hasta 1200 caracteres; una respuesta más larga se escribe en el panel) y un cambio de estado opcional; al enviarlo
  muestra la vista previa con el texto exacto que recibirá el cliente, y solo al confirmarla se llama a
  `ReplyToCustomer`. El texto del modal es texto plano: el cliente lo recibe tal cual. El estado cambia solo si la
  respuesta quedó programada. Un mensaje efímero en el hilo dice en cuántos segundos sale, con **Deshacer**
  (`CancelReplyDelivery`: la respuesta no sale y el modal se abre otra vez con el texto, antes de cualquier otro mensaje
  porque Slack acepta abrirlo solo unos 3 segundos después del clic; si no se puede abrir, el texto llega en un mensaje
  efímero para no perderlo) y **Enviar ahora**
  (`SendReplyNow`: termina la ventana; solo el autor). Los efectos (primera respuesta, estado automático, reflejo en
  el hilo) siguen ocurriendo en `ReplyDelivered`. Un especialista que pulsa el botón recibe «Solo la mesa de ayuda
  responde al cliente. Deja una nota para la mesa de ayuda en el ticket.».
- **Botones del hilo de la derivación** (canal del equipo): **Tomar derivación** (`TakeEscalation`), **Solicitar
  información** (modal con la pregunta; `RequestEscalationInformation`), **Devolver** (modal con el motivo;
  `ReturnEscalation`) y **Redirigir** (modal con otro equipo especialista del producto y el motivo;
  `RedirectEscalation`). Actúan sobre la derivación abierta del ticket en el equipo de ese canal. Resolver, asignar y
  soltar se hacen desde el panel (ADR-0071 §6).
- **Botones de la mesa de ayuda en el hilo del ticket** (canal del producto, ADR-0056 §4): cada paso de una derivación
  que la deja abierta (derivada, tomada, asignada, información pedida y respondida, redirigida, liberada) se publica con **Nota a la
  derivación** (modal con la derivación y el texto; `AddEscalationNote`) y, en una solicitud de información, con
  **Responder a la derivación** (modal con la derivación y la respuesta; `ProvideEscalationInformation`). El modal
  ofrece las derivaciones abiertas del ticket que el agente puede leer (para responder, solo las que esperan
  información) y preselecciona la del paso; si no queda ninguna, un mensaje efímero lo dice. Nunca en un canal
  `external`.
- **Errores.** Un rechazo del caso de uso se muestra por su código (`errors.<code>` en español o inglés), nunca con el
  mensaje interno; un código sin texto propio muestra un mensaje genérico. El log guarda el código, nunca lo escrito.
  Como los botones de una derivación son los mismos para todos en el canal, su rechazo dice el motivo: quien no es
  miembro del equipo que tiene la derivación lo lee al tomarla, pedir información, devolverla o redirigirla; pedir
  información sobre una derivación que nadie tomó pide tomarla primero; y una derivación ya resuelta o devuelta se
  informa como cerrada. Cualquier otro rechazo de una derivación se muestra por su código, como el resto.
  **Solicitar información** solo abre el modal sobre una derivación en curso: sobre una que nadie tomó (o que ya
  espera información) responde de inmediato con ese rechazo, sin pedir una pregunta que se perdería. Si la derivación
  cambia mientras el modal está abierto y el envío se rechaza, el mensaje efímero devuelve la pregunta escrita, citada,
  para que no se pierda.

- **Un hilo por ticket** en el canal del producto; **un hilo por derivación** en el canal
  del equipo destino. Las actualizaciones de la derivación también se reflejan en el hilo
  del ticket. El aviso al cliente cuando su ticket se deriva no sale por Slack: es un aviso del sistema por el canal del
  ticket ([ADR-0053](adr/0053-aviso-al-cliente-al-derivar.md), Aceptada).
- **Lo escrito en el hilo es interno por defecto.** Responder al cliente requiere una
  acción explícita: botón "Responder al cliente" (modal con respuesta rápida, cambio de
  estado opcional y previsualización) o el shortcut "Enviar al cliente" sobre un mensaje (el shortcut queda
  fuera del piloto, ADR-0054).
- Envío diferido con **Deshacer** y **Enviar ahora** (ver [05 Flujos](05-flujos.md)).
- Acciones: tomar, cambiar estado/prioridad, derivar, redirigir, devolver, solicitar
  información, cerrar. En el piloto: tomar, cambiar estado (solo las transiciones que permite el flujo) y, sobre la
  derivación, derivar (modal con equipo destino, motivo y resumen), solicitar información (modal con la pregunta),
  devolver (modal con el motivo) y redirigir (modal con equipo destino y motivo) (ADR-0054 §6, ADR-0055 §7). Cada una
  invoca el mismo caso de uso que el panel, con las mismas políticas; lo demás se hace desde el panel.
- **App Home**: bandeja personal (SLA en riesgo o vencido, mis tickets, pendientes de comunicar, mis derivaciones y las
  derivaciones de mi equipo), con «Tomar derivación», «Vincular a una derivación» y «Desvincular». En el piloto, antes
  que el widget ([ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md), Aceptada).
- **Avisos por mensaje directo** ([ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md), Aceptada): cada agente elige
  en su perfil, por tipo de aviso, cuáles le llegan además por mensaje directo de Tasuke Desk (columna «Slack», apagada
  por defecto). Solo salen si el administrador de la organización activó «Mensajes directos» en «Instalación › Slack»,
  si el agente tiene un usuario de Slack con su correo en el mismo espacio de trabajo (nunca Slack Connect) y si todavía
  ve el ticket. El mensaje se parece a una fila del Inicio de Slack, en el idioma del panel del agente: el tipo de aviso,
  el número, el asunto (sin el correo del cliente), el contacto, la empresa, el producto y «Abrir en el panel». El de la hora de una
  mantención (ADR-0173 §2) no es de un ticket: dice que llegó, sin el título, y lleva al comunicado en el panel. Nunca el
  texto de los mensajes, las notas internas, los pasos de una derivación, los campos personalizados ni el correo o el
  teléfono del cliente. Usa la misma cola de Slack (un mensaje por segundo por canal) y nunca se edita después. La app
  necesita su manifiesto actualizado: la pestaña «Mensajes» queda encendida y de solo lectura; no suma permisos
  (`chat:write` alcanza; `im:write` sigue fuera). Un rechazo de Slack queda en el registro y el aviso sigue en la campana.
- **Seguir contactos y empresas** (ADR-0140): desde la ficha de un contacto o de una empresa, «Seguir» avisa en la
  campana, y por mensaje directo si el agente lo pidió, cuando se abre un ticket de ese contacto o de esa empresa o se le
  vincula uno a la empresa. Recordatorios por mensaje directo y `/tasuke` siguen fuera del piloto (ADR-0054).
- **Borrado de datos personales** ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §7): Tasuke Desk elimina lo que publicó del
  ticket, en los hilos y por mensaje directo, con los permisos que ya tiene (`chat:write` y los de historial). Lo que escribieron las
  personas queda, y la solicitud lo dice.
- **Fase 2, triage:** los tickets de triage se anuncian en un canal de triage configurable
  (ajuste de plataforma). Al clasificarse, rigen las reglas de notificación del producto y el
  hilo se mueve o enlaza al canal del producto (ADR-0018).
- **Sin datos de contacto del cliente** (correo, teléfono) en mensajes de Slack: se
  muestra nombre, empresa y enlace al panel.
- Canales marcados `external` (Slack Connect) nunca reciben contenido interno.
- Si un especialista intenta responder al cliente, recibe un mensaje efímero indicando
  que debe dejar una nota para la mesa de ayuda.
- Técnico: ack en menos de 3 s y proceso asíncrono; conversión de mrkdwn a HTML;
  descarga de adjuntos con el token del bot; rate limit (~1 msg/s por canal) mediante
  cola con reintentos; verificación de firma.
- Las ediciones o borrados en Slack después del envío no modifican lo enviado.

### Tickets relacionados y respuesta común ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md))

- **Slack no cambia.** Relacionar, desrelacionar y la respuesta común se hacen en el panel (ADR-0037). Cada respuesta de
  una respuesta común es una respuesta normal de su ticket y se refleja en el hilo de **su** ticket al entregarse
  (`ReplyDelivered`). No hay un mensaje que agrupe el envío ni que mencione los otros tickets.
- **Eventos nuevos, con ids solamente** (regla de oro 7): `ticketing.tickets-related` y `ticketing.tickets-unrelated`
  (los dos tickets, el producto y quien actuó) y `ticketing.common-reply-requested` (`commonReplyId`, `productId` y
  cuántos tickets). Ninguno lleva texto, nombres ni direcciones, y ninguno abre ni actualiza un hilo de Slack: el
  historial de cada ticket los registra (ADR-0067).
- **Sin texto para `REPLY_IN_COMMON_REPLY` en Slack.** El «Deshacer» y el «Enviar ahora» del mensaje efímero solo
  aparecen en las respuestas enviadas desde Slack, y una respuesta común nunca se envía desde Slack, así que ese
  rechazo no puede llegar a Slack.
- **Correo:** cada cliente recibe solo su copia, desde la casilla de su producto y en el hilo de su ticket. Nunca hay
  varios destinatarios, ni en CC ni en CCO.

## Correo

Transporte, hilado, contenido y respuestas: [ADR-0048](adr/0048-canal-de-correo.md); adjuntos:
[ADR-0049](adr/0049-adjuntos.md); acuse de recibo: [ADR-0050](adr/0050-acuse-de-recibo-configurable.md) (las tres
Aceptadas el 2026-10-11); aviso al derivar: [ADR-0053](adr/0053-aviso-al-cliente-al-derivar.md) (Aceptada el 2026-10-13).
Lo que sigue es el resumen.

- Una casilla por producto (el destinatario determina el producto).
- Un correo a una dirección que no corresponde a ningún producto, o dirigido a varias casillas
  de producto a la vez (ambiguo), crea un ticket en triage (`PENDING_TRIAGE`, número `TRI-`).
  El adaptador evalúa todos los destinatarios del mensaje, no cada casilla por separado
  (ADR-0018).
- El asunto de las respuestas es el del cliente con `Re:`, sin el número del ticket: cambiar el asunto parte la
  conversación en Gmail y Outlook. El número (ej. `IBU-1042`) viaja en el `Message-ID`, al pie de la respuesta y,
  si la casilla lo activa, en un `Reply-To` con subdirección (`soporte+IBU-1042@…`); el asunto nunca une un correo a un
  ticket (ADR-0048). La subdirección viene apagada por defecto (decisión del 2026-10-12): apagada, el cliente solo ve la
  dirección real; encendida, el hilado sobrevive a programas de correo que pierden `In-Reply-To`/`References`.
- Hilado por `Message-ID` / `In-Reply-To` / `References`.
- `Reply-To` asociado al ticket, nunca la casilla personal de un agente.
- Correo de un agente activo de la organización (de cualquier equipo o producto) dentro de un hilo de cliente
  (ADR-0150, que modifica ADR-0048 §4): si el cliente lo recibió (la dirección del contacto del ticket, o una que ya
  participa en la conversación por correo del ticket, está entre sus destinatarios `To` o `Cc`), se guarda como una
  respuesta pública de ese agente, ya entregada (`SENT`): Tasuke no la envía ni programa ninguna entrega, y tiene los
  efectos de `ReplyDelivered` (primera respuesta, estado de espera del cliente, Slack, Linear); un ticket `SOLVED` no se
  reabre. Si el cliente no lo recibió, se guarda como nota interna y no se reenvía. En ambos casos se guarda aunque el
  agente no pueda trabajar el ticket en el panel (esas reglas aplican a lo que se pide desde el panel, Slack o la API,
  no a lo que el agente ya envió). Un ticket en triage o una solicitud interna siempre recibe una nota. Un ticket
  `CLOSED` entrega el correo a su seguimiento abierto; sin seguimiento, y para un ticket descartado, el correo queda en
  cuarentena (`Tasuke/Error`). Excepción previa: si ese remitente es el solicitante del ticket (su dirección es la del
  contacto del ticket), su correo entra como mensaje del cliente (ADR-0048, actualización del 2026-10-19).
- Idempotencia por `Message-ID`.
- **Transporte (ADR-0048):** puerto `Mailbox`; primer adaptador Gmail, conectado desde el panel con el consentimiento
  OAuth de la propia casilla (cliente OAuth interno de la instalación, alcance `gmail.modify`, refresh token sellado),
  ingreso por sondeo del historial (15 s, sin endpoint público) y salida en el hilo de Gmail. Si Google revoca el
  token, la casilla queda desconectada, el panel pide reconectar y el ingreso se pausa; al reconectar, el sondeo sigue
  desde su cursor o, si Google ya no conserva ese historial, relee solo la bandeja de entrada de los últimos 7 días que
  no tenga la etiqueta `Tasuke/Procesado` (la resincronización está acotada: el correo más antiguo no se lee). IMAP/SMTP
  llega después.
- **Remitente autenticado para hilar (ADR-0048):** un correo que apunta a un ticket existente solo entra si pasó SPF o
  DKIM alineado con su `From` y es participante del ticket; si no, abre un ticket nuevo.
- **Respuestas (ADR-0048):** sale de la casilla del producto con el nombre de remitente que elige el producto (agente y
  producto, o solo producto), la firma del producto con campos inteligentes y el idioma del cliente del producto. Cita
  el último mensaje del cliente, sin su firma, solo si el producto lo pide; por defecto, sin cita
  ([ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md) §3). Una respuesta escrita en el panel (`MARKDOWN`)
  sale como `multipart/alternative`: `text/plain` derivado del markdown y `text/html` de un renderizador propio del
  subconjunto, con las imágenes intercaladas como partes `cid:`; la firma y la cita van en ambas partes. Una `PLAIN`
  sale solo como `text/plain` ([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §7). Un
  fallo de entrega pasa a `FAILED` tras 3 reintentos (4 intentos en total) y el panel ofrece reenviar.
- **Adjuntos (ADR-0049):** de entrada y de salida, con límites de tamaño y lista de tipos permitidos; se descargan solo
  a través de la API, con la autorización del mensaje. La entrega de una respuesta ya entrega al canal sus propios
  archivos (nombre, tipo, tamaño, SHA-256 y una forma de leer sus bytes); el adaptador de correo los adjunta.
- **Implementación del piloto (SP-4):** contexto `email` en `apps/api/src/email`. Casillas en `support_mailboxes` (una por
  producto y una por defecto) con sus direcciones únicas en el directorio global (`mailbox_addresses`); conexión
  `POST /v1/mailboxes/{id}/connection` → consentimiento de Google → `/mailboxes/callback` del panel →
  `POST /v1/mailbox-connections`. Cada casilla conectada tiene una tarea recurrente del scheduler (`email.poll-mailbox`)
  que lee el historial de Gmail, filtra (ADR-0024 y las propias casillas), decide el producto por los destinatarios y
  entrega el correo a `ReceiveEmail` de `ticketing`, que hila, autentica, resuelve el contacto y guarda adjuntos. La
  idempotencia es el `Message-ID` del mensaje, único en la organización: un correo con copia oculta a dos casillas abre
  un solo ticket. Las respuestas salen por el canal de correo enchufado al puerto `CustomerReplyChannel`. Lo que hay que
  comprobar con Gmail real durante el piloto está en la nota de implementación de ADR-0048.
- **Modo solo lectura (decisión del 2026-10-12):** cada casilla es **Activa** o **Solo lectura**. En solo lectura el
  ingreso es idéntico (tickets, hilos, adjuntos, triage), pero nada sale hacia el cliente desde los tickets de esa casilla
  (la que recibió el correo o la del producto): `ReplyToCustomer` y el reenvío responden 409 `MAILBOX_READ_ONLY`, una
  respuesta que esperaba al cambiar de modo falla con ese motivo y no se envía al volver a Activa, y el acuse de
  ADR-0050, el aviso de ADR-0035 y el aviso al derivar de ADR-0053 consultan la misma verificación y no salen (motivo `MAILBOX_READ_ONLY`). Sirve para un piloto en paralelo con otra mesa de
  ayuda: Tasuke lee la casilla con la API y solo agrega sus etiquetas (`Tasuke/Procesado`, o `Tasuke/Error` para un correo
  que no pudo tomar), sin archivar ni borrar
  ([13](13-instalacion/07-gmail-y-slack.md#piloto-en-paralelo-con-otra-mesa-de-ayuda-solo-lectura)).
- **Acuse de recibo (ADR-0050):** opcional por producto, apagado por defecto; lo escribe el `PRODUCT_ADMIN` en el panel
  (Producto › Respuestas al cliente) desde un texto sugerido en el idioma del cliente, con un selector de campos
  (`{{ticket.number}}`, `{{ticket.subject}}`, `{{product.name}}`) y una vista previa. Lo dispara `TicketOpened` desde el
  outbox y sale por el puerto de avisos del sistema (`SystemNoticeChannel`), desde la casilla del producto, en el hilo del
  correo, solo al remitente, con el nombre del equipo, `Re:` y el asunto original, un `Message-ID` con el número, el
  `Reply-To` con subdirección si la casilla lo tiene encendido, `Auto-Submitted: auto-replied` y
  `X-Auto-Response-Suppress: All`. Solo a remitentes autenticados que no sean `noreply`, `mailer-daemon`, `postmaster`,
  `bounce` ni otra casilla de la instalación; nunca en triage ni por una casilla en solo lectura; a lo sumo uno por
  ticket y 3 por dirección y producto en 24 horas (contados en Mongo, guardando solo un HMAC de la dirección con una clave
  derivada de la clave de sellado; un aviso que no sale devuelve su lugar). Los fallos se
  reintentan como una respuesta y luego se abandonan con un log; el ticket no cambia. Un rebote de un aviso del sistema
  se ignora: su `Message-ID` no es el de una respuesta ([ADR-0061](adr/0061-rebotes-del-correo-saliente.md) §2).
- **Aviso de `NOT_SUPPORT` (ADR-0035 §3-4):** un correo que llega a un ticket descartado como `NOT_SUPPORT` se guarda sin
  reabrirlo y recibe, una sola vez por ticket, un aviso de texto fijo (en el idioma del cliente, con asunto fijo, sin el
  número ni nada del ticket) por el mismo puerto y con las mismas reglas. Nunca para `SPAM` ni `AUTOMATED`.
- **Aviso al derivar (ADR-0053):** opcional por producto, apagado por defecto, con el mismo editor que el acuse y los
  campos `{{ticket.number}}`, `{{product.name}}` y `{{contact.firstName}}` (nunca el asunto del ticket ni nada de la
  derivación). Sale por el mismo puerto, a lo sumo uno por ventana de derivaciones abiertas, 5 minutos después de abrirse
  y solo si sigue abierta, nunca dos en 24 horas al mismo ticket, con las mismas reglas del destinatario y un límite de 3
  por dirección y producto en 24 horas contado aparte del acuse. Va en el hilo como una respuesta y no cambia el ticket
  ni su SLA. El flujo está en [05](05-flujos.md#derivación).
- **Filtro previo (ADR-0024):** se ignoran, sin almacenar, los mensajes con `Auto-Submitted` distinto
  de `no` (RFC 3834), `Precedence: bulk|list|junk`, rebotes (`multipart/report` con
  `report-type=delivery-status`) y los marcados como spam por el proveedor, tanto para tickets
  nuevos como para respuestas a un hilo existente. Se registra un log sin datos personales y una
  métrica por motivo.
- **Rebotes del correo saliente ([ADR-0061](adr/0061-rebotes-del-correo-saliente.md)):** un rebote se evalúa después
  del veredicto de spam y antes que `Auto-Submitted`. Antes de ignorarse, se lee: si su remitente está autenticado (SPF
  o DKIM alineado, como un correo entrante) y el `Message-ID` del mensaje original corresponde al envío actual de una
  respuesta, un rebote del destinatario principal lleva la respuesta a `FAILED` (motivo `BOUNCED`), avisa en la campana
  y marca el contacto; una demora solo guarda `deliveryDelayedAt`. Todo lo demás (no autenticado, sin correlación, de un
  envío anterior, solo de una copia, o de un aviso del sistema) se ignora como antes. Nunca crea un ticket, y el texto
  libre del reporte no se guarda ni se registra.
- **Borrado de datos personales ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §7):** los correos del ticket van a la
  papelera de la casilla, con el permiso que ya tiene (`gmail.modify`). Gmail los borra del todo a los 30 días.

## Linear

Lo rigen [ADR-0124](adr/0124-sincronizacion-de-tickets-con-linear.md) y
[ADR-0126](adr/0126-actor-de-integracion.md) (el actor de la integración).

- La organización conecta su workspace de Linear con OAuth, desde su página «Linear». Un workspace se conecta a una sola
  organización de Tasuke: Linear entrega una sola vez los webhooks de cada workspace (`LINEAR_WORKSPACE_TAKEN`).
- Cada producto elige un equipo y, opcionalmente, un proyecto en su página «Linear» (pestañas «Sincronización» y
  «Estados»), que es de su administrador de producto.
- Cada ticket nuevo de un producto vinculado crea un issue con el resumen y el enlace al ticket, sin el correo ni el
  teléfono del solicitante. Los tickets anteriores crean el suyo con la acción «Crear issue en Linear» del panel.
- Comentarios de Linear → nota interna o respuesta pública, según el producto. La respuesta pública pasa por
  `ReplyToCustomer` y solo vale si el autor es de la mesa de ayuda dueña del ticket; si no, entra como nota interna.
- Los mensajes públicos y las notas internas salen a Linear solo con su interruptor del producto encendido (apagados
  por defecto). Los adjuntos nunca se suben: van sus nombres enlazados al ticket.
- Solo se sincroniza la creación de los comentarios, no sus ediciones ni borrados.
- Los estados se sincronizan en los dos sentidos con una tabla por producto; si una regla de Tasuke impide el cambio,
  el ticket no cambia y queda una nota interna. Un cambio hecho por una automatización de Linear, sin una persona
  detrás, lo aplica el actor de la integración, que el ticket muestra como «Linear».
- Al mover un ticket a otro producto, el issue deja de sincronizarse y recibe un último comentario; el ticket nuevo crea
  su propio issue si su producto está vinculado, y muestra el anterior como «Issue anterior» (desvinculado).
- Webhooks firmados, con inbox idempotente; los cambios propios de Tasuke se ignoran al volver.
- Al borrar los datos de una persona, el issue de su ticket se vacía o se elimina ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §7)
  y deja de sincronizarse.

## Monitoreo (Tasuke Shirase)

New Relic, Datadog, Grafana, Alertmanager o cualquier herramienta que pueda llamar a una dirección web avisa a Tasuke cuando una
alerta se dispara o se recupera ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6). Tasuke no consulta a la
herramienta. **Una señal prepara un borrador; publicar y cerrar es siempre de una persona.**

- **Una conexión por herramienta, no una por servicio.** Es de la organización. La crea, la cambia y la revoca su
  administrador, y la ve quien publica. Hasta 20 en uso.
- **La herramienta envía** `POST <PUBLIC_URL>/v1/monitoring/signals` con la clave de su conexión en la cabecera
  `X-Monitoring-Key` ([09](09-autenticacion.md#herramientas-de-monitoreo-adr-0173)). Tiene que poder llegar a esa dirección: una
  instalación cerrada solo recibe señales de su propia red.
- **Se leen dos formatos,** que se reconocen por su forma y no por la herramienta elegida.

**El formato propio,** para toda herramienta que permita editar el cuerpo:

```json
{ "externalId": "INC-4821", "signal": "fired", "services": ["auth-api"] }
```

| Campo | Qué lleva |
|---|---|
| `externalId` | El identificador de la alerta en la herramienta: el mismo al dispararse, al repetirse y al recuperarse |
| `signal` | Qué pasó, con la palabra de la herramienta |
| `services` | Los servicios afectados, en una lista o en un solo texto. De los primeros 1000 se leen hasta 100 distintos, de 200 caracteres |

**El formato original de Alertmanager y Grafana,** sin tocar nada: el identificador es `groupKey`, lo que pasó es `status`, y cada
alerta nombra su servicio en una etiqueta, que se elige en la conexión (`service` por defecto). De un grupo que falla se leen
los servicios de las alertas activas; de uno que se recuperó, los de todas.

| Qué significa | Palabras, sin distinguir mayúsculas |
|---|---|
| Se disparó | `fired`, `firing`, `activated`, `triggered`, `re-triggered` |
| Se recuperó | `recovered`, `resolved`, `closed` |

**Qué responde**

| Respuesta | Cuándo |
|---|---|
| 202, sin cuerpo | Toda señal que llega con una clave que sirve, también si se ignora. El motivo se ve en el panel, porque lo arregla quien configura la conexión |
| 401 `AUTHENTICATION_FAILED` | La clave falta o no sirve, sin decir por qué |
| 413 `MONITORING_SIGNAL_TOO_LARGE` | El mensaje pasa de 256 KiB. No se lee, y el panel muestra que llegó y por qué no sirvió |
| 429 `RATE_LIMITED`, con `Retry-After` | Más de 120 señales en un minuto de una misma conexión. No se guardan |

- **La señal se guarda y se procesa aparte.** La herramienta recibe su respuesta antes de que Tasuke haga lo que la señal pide. Si no se
  pudo guardar, recibe un error y la manda otra vez; si falla lo que viene después, Tasuke lo reintenta solo. Las señales de una
  organización se procesan de a una, en el orden en que llegaron.
- **Cada señal se guarda 7 días,** solo con lo que se leyó: nunca el mensaje entero. Quien publica ve la hora, la palabra, los
  servicios y, si se ignoró, el motivo.
- **Se ignora** una palabra que no está en la tabla (por ejemplo, `CREATED` de New Relic), una que se disparó y no nombra ningún
  servicio (suele ser la prueba de la herramienta), un mensaje que no se entiende y uno que pasa de 256 KiB. Para que un grupo
  enorme no llegue a ese tamaño, se limita cuántas alertas manda la herramienta por mensaje: `max_alerts` en Alertmanager y «Max
  Alerts» en Grafana.

**Qué hace una señal que sirve** (todas las reglas, en
[03](03-modelo-de-dominio.md#la-conexión-con-el-monitoreo-adr-0173-6-y-7)):

| Señal | Qué pasa |
|---|---|
| Se disparó | Prepara un incidente en borrador y avisa a quien publica. Si ya hay uno abierto con esos componentes, o con una alerta del mismo servicio, se suma a él. Mientras nadie guardó el borrador, agrega sus componentes y rehace el texto; en uno que escribió o publicó una persona, los sugiere |
| Se disparó otra vez, con el mismo identificador | Se cuenta en el mismo incidente: no crea otro |
| Se recuperó | Su incidente lo dice. Con todas recuperadas, uno publicado sugiere «En observación», y un borrador se descarta solo 24 horas después |

Si alguien descarta el borrador, sus alertas no preparan otro hasta que se recuperan y vuelven a fallar, o hasta que pasan 24 horas
sin repetirse. Si una misma falla llegó como varios borradores, una persona los junta en uno, o los suma a un incidente publicado, y
sus alertas siguen ahí. La página de la conexión muestra qué hizo cada señal.

**Qué componentes afecta cada servicio** lo dice quien publica, en Shirase › «Monitoreo» › «Servicios». Una alerta que se dispara
agrega allí los servicios que nadie conocía, en «Sin componente». También se pueden escribir antes, uno por línea y con el mismo
nombre que usa la herramienta (las mayúsculas no cuentan). Ese nombre nunca llega a un cliente.

**Cómo se configura cada una.** El panel, en Shirase › «Monitoreo» › «Conectar una herramienta», da los mismos pasos con la
dirección y la clave ya escritas, y avisa solo cuando llega la primera señal.

- **New Relic:** un destino «Webhook» con la dirección y la cabecera, elegido en un workflow con las notificaciones «Activated» y
  «Closed» encendidas, y este cuerpo:

  ```
  { "externalId": {{ json issueId }}, "signal": {{ json state }}, "services": {{ json accumulations.policyName }} }
  ```

  Así, cada política de alertas es un servicio, y en «Servicios» se escribe con el nombre que tiene en New Relic. Si una misma
  política vigila muchas aplicaciones, conviene que el servicio sea cada entidad: se cambia `accumulations.policyName` por
  `entitiesData.names`. Sirve solo si las alertas están asociadas a una entidad, porque New Relic
  [no guarda un cuerpo](https://docs.newrelic.com/docs/alerts/get-notified/message-templates/) al que le falta un dato anidado.

- **Datadog:** un webhook de su integración con la dirección, la cabecera y este cuerpo. Datadog solo repite un envío si la
  respuesta es 5XX: una señal rechazada con 429 no vuelve.

  ```json
  { "externalId": "$ALERT_CYCLE_KEY", "signal": "$ALERT_TRANSITION", "services": ["$TAGS[service]"] }
  ```

- **Grafana:** un punto de contacto «Webhook» con la dirección y la cabecera. El cuerpo no se cambia.
- **Alertmanager:** un receptor con la dirección y la cabecera, y una ruta que le mande las alertas que un cliente notaría.

  ```yaml
  receivers:
    - name: tasuke
      webhook_configs:
        - url: https://desk.tuempresa.com/v1/monitoring/signals
          send_resolved: true
          http_config:
            http_headers:
              X-Monitoring-Key:
                secrets: ['<la clave de la conexión>']
  ```

El formato original se probó con Alertmanager 0.35.1 y Grafana 13.3.2. Los cuerpos de New Relic y Datadog salen de su
documentación y falta probarlos con una cuenta real.

## Widget y SDK

- Widget en Web Components (Lit), embebible en cualquier producto con `product-key`, o con `group-key` para un grupo de
  productos ([ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md)).
- El host entrega un JWT del usuario firmado por su producto (ADR-0023) para resolver el contacto.
- El SDK en TypeScript es la única forma en que los clientes (incluido el panel) hablan
  con la API. Modos: `bearer` (panel vía BFF, widget, fronts) y `apiKey` (solo servidores).
- Autenticación de cada actor: ver [09 Autenticación](09-autenticacion.md).

### Widget para clientes

El paquete `@tasuke/widget` (detalle técnico en su [README](../packages/widget/README.md)) ofrece cinco elementos que
un producto inserta en sus páginas: cuatro para que su usuario escriba a soporte sin salir del producto, y la academia,
con los artículos publicados, que va en un archivo aparte (ver «La academia»). La API sirve el archivo del widget en el
mismo origen que el producto pone en `api-url` ([ADR-0113](adr/0113-distribuir-el-widget-desde-la-api.md)):

```html
<!-- Sigue a la instalación -->
<script type="module" src="https://desk.example.com/v1/widget/tasuke-widget.js"></script>

<!-- Fijado a una versión, con integridad de subrecurso -->
<script type="module" src="https://desk.example.com/v1/widget/0.10.0/tasuke-widget.js"
        integrity="sha384-…" crossorigin="anonymous"></script>
```

- **Dirección estable** (`/v1/widget/tasuke-widget.js`): entrega el archivo de la versión que corre; se guarda en caché
  5 minutos y se revalida con su `ETag`.
- **Dirección versionada** (`/v1/widget/<versión>/tasuke-widget.js`): solo existe para la versión que corre y no cambia
  nunca, así que se guarda en caché un año. El valor de `integrity` es el archivo `tasuke-widget.js.sha384` de la GitHub
  Release de esa versión. Después de una actualización, la dirección de la versión anterior responde 404
  (`WIDGET_BUNDLE_NOT_FOUND`) hasta que la página pase a la nueva. Una instalación sin `TASUKE_VERSION` solo tiene la
  estable.
- Las dos son públicas (sin token ni `product-key`), responden `Access-Control-Allow-Origin: *` y se entregan con brotli
  o gzip si el navegador lo acepta. El archivo servido no trae mapa de fuentes; el mapa se adjunta a la Release.
- **CSP de la página:** `script-src` con el origen de la API (el archivo), `connect-src` con el mismo origen (las
  llamadas), `img-src` con el origen público de la API (los logos, y Tasu si la marca eligió una categoría) y
  `img-src data: blob:` (el Tasu que trae el widget y las imágenes de una respuesta). Si los artículos llevan videos, también `media-src` con la dirección de su almacén
  ([13](13-instalacion/03-configuracion.md#videos-de-los-artículos)).

Los elementos son:

| Elemento | Qué hace |
|---|---|
| `<tasuke-launcher>` | Botón flotante que abre «Soporte» en un panel de unos 380 px (pantalla completa en teléfonos) con las tres vistas de abajo. Escape o «Cerrar» lo cierran y el foco vuelve al botón. |
| `<tasuke-my-tickets>` | «Mis consultas»: las consultas del cliente en ese producto (o en los productos del grupo, cada una con la etiqueta de su alias), de la más reciente a la más antigua, cada una con su asunto y su estado, con las anteriores a pedido. |
| `<tasuke-ticket-thread>` | Una consulta como correspondencia: su número, estado y asunto (con el sello de resuelto), las cartas de «Tú» y de «Soporte» con su fecha, y la caja de respuesta. |
| `<tasuke-new-ticket>` | «Nueva consulta»: tema opcional del producto (en cascada, hasta tres niveles, cualquier nivel), los campos personalizados del producto para ese tema, asunto opcional de una línea y mensaje. En el widget de un grupo, primero un alias obligatorio («Elige un tema») y después, opcionales, hasta dos niveles de temas bajo él. Si el producto lo activó, ofrece hasta tres artículos que podrían servir (ver «Artículos sugeridos»). |
| `<tasuke-academy>` | La academia, desde su propio archivo, con su propio menú: un inicio con el buscador y el paso que sigue, los cursos con el avance del cliente, las rutas si hay alguna, los artículos por tema (por alias, en un grupo) y «Mis certificados». Un artículo se abre en lugar de la lista y termina en «¿Te sirvió?» y «Marcar como leído», o en su examen si tiene uno. |

- **Qué ve el cliente:** solo lo que la vista de cliente de la API devuelve: número, fecha de apertura, origen, su asunto
  en sus propias palabras, una etiqueta fija por categoría de estado (Recibido, En curso, Esperamos tu respuesta, En pausa,
  Resuelto, Cerrado; ADR-0043) y los mensajes públicos. Soporte habla con una sola voz: nunca aparecen nombres de agentes,
  notas internas ni nombres de estados internos. El sello de resuelto aparece solo en la cabecera de una consulta
  resuelta, como parte de la capa de marca.
- **Identidad:** el producto indica `api-url`, `product-key` y una función `getToken` que entrega un JWT firmado por el
  producto para su usuario (ADR-0023). El widget pide uno nuevo antes de que venza y, si la API lo rechaza, pide otro y
  repite la llamada una vez.
- **Grupo de productos (ADR-0116):** en lugar de `product-key`, la página indica `group-key` y el token lo firma el emisor
  del grupo. El cliente no ve los productos: elige un alias, y el ticket se abre en el producto al que apunta. Los dos
  atributos a la vez son un error de configuración: el widget lo dice y no envía nada. Los orígenes permitidos y la
  apariencia son los del grupo ([09](09-autenticacion.md#widget-de-un-grupo-de-productos-adr-0116)).

```html
<tasuke-launcher api-url="https://desk.example.com" group-key="ID-DEL-GRUPO" lang="es"></tasuke-launcher>
```

- **Página de origen y datos técnicos (ADR-0118):** al enviar una consulta nueva, el widget manda la página desde la que
  se abrió (`origin + pathname` y el título, **nunca** el query string ni el fragmento), el navegador y el sistema
  resumidos («Chrome 131 · Windows», nunca el user agent completo), el tamaño de la ventana, el idioma del navegador y la
  versión del widget. Los ve el agente en el detalle del ticket, nunca el cliente. El producto puede reemplazar la página
  con el atributo `source-page` en `<tasuke-launcher>` o `<tasuke-new-ticket>` (una dirección o una ruta, como
  `/obras/:id/planos`), que pasa por la misma limpieza. La API descarta una página cuyo origen no está entre los
  orígenes permitidos, sin rechazar la consulta.

```html
<tasuke-launcher api-url="https://desk.example.com" product-key="..." source-page="/obras/:id/planos"></tasuke-launcher>
```

- **Campos personalizados (ADR-0118):** después del tema y antes del asunto, «Nueva consulta» muestra los campos que el
  producto definió en «Formulario», en el orden del catálogo, con su nombre, su ayuda y la marca «(obligatorio)». El
  formulario se lee de `GET /v1/me/form` (en el widget de un grupo, `GET /v1/me/form?aliasId=…`, el del producto del alias
  elegido) y se recalcula en el navegador en cada cambio de tema o de valor, con el mismo resolvedor que la API: un campo
  aparece, desaparece o pasa a ser obligatorio según el tema y las condiciones. Solo se envían los valores de los campos
  visibles. En la consulta, «Datos de tu consulta» lista los campos que el cliente puede ver («Sin completar» si están
  vacíos) y «Editar datos» los cambia con las mismas validaciones, mientras la consulta no esté resuelta, cerrada ni
  descartada. Los errores de la API se muestran junto al campo que nombran. Una selección múltiple se muestra como un
  grupo de casillas. Solo los campos con `sharedWithIntegrations` llegan a Slack, como se describe arriba (regla de oro 7).
- **Artículos sugeridos (ADR-0170 §4):** apagados por defecto en cada producto; los activa su administrador en Tasuke Dojo,
  «Sugerir artículos en el widget». `GET /v1/me/form` dice en `suggestsArticles` si el producto los ofrece: mientras diga
  `false`, el widget no pide nada y se ve igual que siempre. Con el ajuste activo, al elegir un tema muestra «Quizás esto
  te sirva» con hasta tres artículos publicados y los vuelve a ordenar con lo que el cliente escribe, tras una pausa. Los
  pide a `POST /v1/me/article-suggestions` con el tema, el idioma y, en el widget de un grupo, el alias. El texto que el
  cliente escribió y no envió va en el cuerpo, nunca en la dirección, sirve solo para comparar y no se guarda ni se
  registra. El artículo (`GET /v1/me/articles/:id`) se abre en lugar del formulario, que conserva todo lo escrito, y
  termina en «¿Resolvió tu consulta?»: «Sí» cierra el formulario sin enviar nada y «No, continuar» vuelve a él. Las
  sugerencias nunca bloquean «Enviar consulta»: si tardan o fallan, el widget no dice nada. Bajo las sugerencias, el
  widget avisa «El equipo de soporte puede ver cuáles abres.»: cada artículo abierto, y la respuesta si la hay, se
  registran con `PUT /v1/me/articles/:id/reading` y `place: "REQUEST"`. También cuenta qué artículos mostró, cada uno una
  vez por consulta, con `POST /v1/me/article-suggestions/shown`: la API solo suma, sin guardar a quién. Nada espera esos
  registros, y si fallan el widget no dice nada.
- **Incidentes y mantenciones ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §4):** mientras hay un incidente publicado
  en Tasuke Shirase que afecta algo de lo que muestra este widget, el inicio lo avisa en una tarjeta, antes de «Nueva consulta», con
  su última actualización y «Ver novedades», que abre la historia completa. Una mantención es una línea después de los incidentes, con
  su día y su horario en la hora de quien lee, y también se abre. En «Nueva consulta», cada comunicado es una línea que se abre ahí
  mismo y ofrece «Escribo por este problema» (o «por esta mantención»): la consulta nace vinculada a ese comunicado, a uno como
  máximo (`bulletinId` en `POST /v1/tickets`). Quien la abre con «Abrir una consulta», desde la historia del comunicado, ya la
  encuentra marcada. Si mientras escribe el comunicado deja de ser para ese cliente, la consulta se abre igual, sin vínculo.
  Nunca impiden escribir. Lo que terminó queda 24 horas como una línea en el inicio. De un incidente abierto, el cliente
  puede decir «Me pasa lo mismo», en la tarjeta o en su historia: se cuenta una vez, no abre una consulta, y en lugar del botón
  queda una línea que le pide seguir las novedades ahí (`PUT /v1/me/bulletins/:bulletinId/affected`). El widget lo lee de
  `GET /v1/me/bulletins` al abrirse y una vez por minuto mientras está a la vista; si la lectura falla, no dice nada. Qué ve cada
  cliente lo decide la API con el widget de su token y con la empresa que Tasuke tiene de ese contacto, así que los de un sistema
  nunca ven los comunicados de otro. Un producto que prefiera su propia banda lee lo mismo con `customerBulletinsList` del SDK, y
  cuenta a su cliente con `customerBulletinsMarkAffected`.
- **Idioma de los artículos ([ADR-0172](adr/0172-articulos-en-varios-idiomas.md)):** en el widget y en la academia, el cliente
  lee cada artículo en el primero de estos idiomas: el que eligió en el selector, el que pasa el producto en `lang` o, si no
  pasa ninguno, el del navegador. El que no está en ese idioma se muestra en el original, con la bandera y la marca «En
  español» o «En inglés». El selector, un botón que abre la lista de idiomas, aparece en el artículo abierto cuando está
  publicado en los dos. La elección vale para todos y queda en
  ese navegador, por producto o por grupo; no cambia el idioma de los botones.
- **La academia (ADR-0170 §8):** el producto le da una página y carga ahí su archivo, aparte para que el botón de ayuda no
  pese más en las demás:

```html
<script type="module" src="https://desk.example.com/v1/widget/tasuke-academy.js"></script>

<tasuke-academy api-url="https://desk.example.com" product-key="..." lang="es"></tasuke-academy>
```

  - **Lo que pide** es lo mismo que el widget: `api-url`, `product-key` o `group-key`, `getToken`, el origen de la página
    entre los permitidos y la misma CSP. Su archivo tiene también una dirección versionada y su `.sha384`.
  - **Lo que muestra** es todo lo publicado en el producto, o en los productos del grupo, tenga o no encendido «Sugerir
    artículos en el widget» (`GET /v1/me/academy` y `GET /v1/me/academy/sections/:id`). El «Nombre de la academia» lo pone
    el administrador del producto en Tasuke Dojo.
  - **El menú** queda a la vista mientras la página se mueve. Si la página tiene un encabezado fijo arriba, dice su alto en la
    propiedad CSS `--tasuke-academy-top` (por ejemplo, `3.5rem`) para que no lo tape.
  - **Los cursos y las rutas** ([ADR-0177](adr/0177-cursos-secciones-y-rutas-de-cursos.md)): un curso es una lista ordenada de
    artículos, que puede estar dividida en secciones, y una ruta es una lista ordenada de cursos (`GET /v1/me/courses/:id` y
    `GET /v1/me/learning-paths/:id`). El orden orienta y no bloquea nada. «Rutas» está en el menú solo si hay una publicada.
    Cada artículo, curso y ruta dice cuánto lleva, y el curso para quién es, si su editor lo escribió
    ([ADR-0178](adr/0178-duracion-de-los-cursos-y-para-quien-son.md)).
  - **Al pie de un artículo de un curso** queda una barra pegada al borde de lo que se desplaza. Mientras se ve, el botón
    «Ayuda» de la misma página sube sobre ella. La academia pide el tema del artículo con el artículo mismo
    (`section`, o `null` si la academia no lo ofrece en ningún tema), para decir dónde está y ofrecer otros del mismo.
  - **El buscador** manda lo que el cliente escribe en el cuerpo de `POST /v1/me/article-search`. Sirve solo para comparar:
    no se guarda ni se registra, y tampoco aparece en la dirección de la página ni en un evento de la academia. Compara también con
    lo que dicen los videos ([ADR-0187](adr/0187-cursos-y-videos-en-el-buscador-de-la-academia.md)).
  - **Qué se registra:** cada artículo abierto y la respuesta a «¿Te sirvió?», con `PUT /v1/me/articles/:id/reading` y
    `place: "ACADEMY"`. La academia lo dice al pie de su menú y arriba de cada artículo, porque un enlace puede abrir uno
    directamente: «El equipo de soporte puede ver qué artículos abres y si te sirvieron.».
  - **El avance** se guarda cuando el cliente pulsa «Marcar como leído» (`PUT /v1/me/articles/:id/completion`). Junto al
    botón, antes de la primera vez, la academia le avisa que el equipo del producto y su empresa pueden ver qué completó. Es
    de la persona que nombra el token, no del navegador: lo encuentra en su próxima visita mientras `sub` no cambie.
  - **El examen** de un artículo o de un curso, si un editor lo puso, se hace en la misma página (`GET /v1/me/exams/:id` y
    `POST /v1/me/exams/:id/attempts`). Se corrige en la API: ni la página ni el navegador reciben las respuestas correctas, y
    un evento de la academia no dice qué respondió el cliente. La academia le avisa que el equipo del producto y su empresa
    pueden ver qué aprobó, y que solo el equipo ve cuántos intentos hizo.
  - **Los certificados** que da un artículo, un curso o una ruta, si un editor lo pidió, están en «Mis certificados»
    (`GET /v1/me/certificates`), y en el portal, en «Mi avance». Llevan el nombre que manda el claim `name` del token del cliente. Si estaba mal, se corrige en el
    producto: cuando el token trae el nuevo, la academia le ofrece actualizarlo. Con un correo en `name` no se emite ninguno.
    Cada elemento de la lista trae `name` (o `null`), `logo`, `design` (encabezado, marco, medalla y título), `signature` y
    `publicLink`; al abrir uno, la respuesta trae además `qr`
    (`size` y `path` del QR de `publicLink.url`, sin margen blanco; `null` sin dirección, o si se anuló).
  - **El enlace público de un certificado** lo decide cada cliente en el suyo, si el administrador del producto encendió
    «Certificados con enlace público» en Tasuke Dojo. La academia le da el enlace para copiar, «Compartir en LinkedIn», que
    abre LinkedIn con ese enlace, y los datos que pide su perfil. La academia y la página del enlace muestran el certificado como la misma hoja, con
    el encabezado, el marco, la medalla y el título que el administrador del producto eligió, la firma con la que se emitió y,
    mientras es público, un QR que abre la página del enlace, que además se puede imprimir. El título de la hoja es también el de la página y el de la vista
    previa del enlace. Ni la academia ni la API le mandan nada a LinkedIn. Dentro de
    un `<iframe>` de otro origen, los botones de copiar necesitan `allow="clipboard-write"`; sin él, avisan que no pudieron.
  - **El avance de una empresa** lo ve, en «Avance de tu empresa», quien sigue la capacitación de su gente
    (`GET /v1/me/company-progress/people`, y `/subjects` por ruta, curso y artículo). Hacen falta tres cosas: que el administrador del
    producto encienda «Las empresas ven el avance de su gente» en Tasuke Dojo; que el token traiga `companyScope: true`
    ([ADR-0023](adr/0023-identidad-del-cliente-en-el-widget.md)), y que esa persona tenga una empresa en Tasuke Desk, por el claim
    `company`, por el dominio de su correo o porque alguien la vinculó
    ([ADR-0032](adr/0032-contactos-resolucion-y-administracion.md)). Si el token trae `company`, tiene que ser el nombre de una
    empresa como está en Tasuke Desk: con uno que no está registrado, la marca no abre nada y quien cambió de empresa sigue en la
    lista de la anterior. Quién lleva la marca lo decide el producto en cada
    token: debe firmarla solo para quien pueda ver el nombre y el avance de todas las personas de esa empresa. Ni el correo, ni la
    nota, ni los intentos llegan a la página, y ningún evento de la academia nombra a nadie.
  - **El video de un artículo** va arriba del título. Se pide recién cuando el cliente lo pulsa, y el navegador lo toma directo
    del almacén de la instalación, con una dirección temporal. Empieza en el idioma de quien lee: con su audio o, si no lo
    tiene, con sus subtítulos. Debajo se eligen el audio, los subtítulos y la calidad, si hay de dónde elegir. «Automática»
    elige la calidad según la conexión y pasa a una más liviana si el video se corta.
  - **El enlace a un artículo** es la dirección de esa página con `?tasuke-article=<id>`. También tienen
    enlace un curso (`?tasuke-course=<id>`), una ruta, un tema, un certificado y las páginas del menú
    ([ADR-0188](adr/0188-direccion-propia-de-cada-pagina-de-la-academia.md)). La academia lo lee al empezar y nunca escribe
    la dirección: avisa con `tasuke:place-changed` en qué lugar está el cliente, y la página decide. El README del paquete
    trae el ejemplo completo. Lo que el cliente busca no está en ese aviso.
  - **El equipo también arma esos enlaces**, con «Insertar artículo» en una respuesta, cuando el administrador del producto
    guardó la dirección de la página en Tasuke Dojo. El cliente puede llegar desde un correo sin haber iniciado sesión: la
    página tiene que conservar la dirección completa, con todo lo que empieza con `tasuke-`, después de pedírsela.
  - **También puede estar en un sitio propio,** sin programar una página para ella: el [portal de la
    academia](#portal-de-la-academia). Un producto puede tener las dos. Solo ahí un artículo termina en «Hazlo ahora», que abre en otra
    pestaña la pantalla del producto que explica ([ADR-0189](adr/0189-de-un-articulo-a-la-pantalla-que-explica.md)).
- **Opciones y contexto del producto (ADR-0118 §7, §8):** el token del cliente puede traer dos claims opcionales, con
  claves planas también en el token de un grupo:

```json
{
  "tasuke_fields": { "projectId": { "options": [{ "value": "prj_123", "label": "Obra Las Condes" }] } },
  "tasuke_context": { "plan": "enterprise" }
}
```

  `tasuke_fields` da las opciones de los campos «Del sitio» (hasta 200 por campo, `value` de hasta 100 caracteres, `label`
  de hasta 120, hasta 20 claves y 16 KiB en total); `tasuke_context`, el valor de los campos de contexto «Token firmado»
  (texto de hasta 200 caracteres o número). Un claim que no cumple rechaza el token con el 401 genérico. Son datos, nunca
  permisos (regla de oro 9). El widget no lee el token: `GET /v1/me/form` devuelve las opciones que firmó. La página
  preselecciona un valor con el atributo `field-values` o `setFieldValues(...)` (el cliente lo ve y puede cambiarlo) y
  manda el contexto «Página» con el atributo `context` o `setContext(...)`, que el cliente no ve:

```html
<tasuke-launcher api-url="https://desk.example.com" product-key="..." field-values='{"projectId":"prj_123"}' context='{"appVersion":"4.2.1"}'></tasuke-launcher>
```
- **Respuestas a consultas cerradas:** si la consulta estaba cerrada, la respuesta abre un seguimiento (ADR-0035) y el
  widget pasa a esa consulta y lo dice. Si la conversación ya no recibe mensajes (`CONVERSATION_CLOSED`), el texto queda
  en la caja y se ofrece escribir una consulta nueva.
- **Eventos para el producto:** `tasuke:ticket-created`, `tasuke:ticket-selected`, `tasuke:new-ticket-requested` y
  `tasuke:reply-sent`, con identificadores solamente (nunca el texto ni datos de la persona).
- **Apariencia:** el producto la ajusta con siete variables CSS (`--tasuke-accent`, `--tasuke-font`,
  `--tasuke-font-heading`, `--tasuke-radius`, `--tasuke-ink`, `--tasuke-surface`, `--tasuke-edge`) y con `::part`.
  `--tasuke-edge` es el borde de campos, selectores y etiquetas de estado; si el producto cambia `--tasuke-ink` o
  `--tasuke-surface`, debe mantener ese borde con un contraste de al menos 3:1 contra el fondo (WCAG 1.4.11), como ya debe
  mantener su acento con al menos 4.5:1 contra el blanco. Sin variables se ve con
  los colores y el radio de Tasuke y con la tipografía de la página que lo inserta: el widget no carga fuentes de interfaz,
  así que sin `--tasuke-font` hereda la de la página (los títulos usan `--tasuke-font-heading`, si no `--tasuke-font`). La capa de marca (Tasu en estados vacíos y de error, el sello de resuelto) se apaga con
  `brand="off"`. Cómo va vestido Tasu se elige en «Marca», en el panel, y no en la página: el widget trae al de siempre y pide los demás a la API
  (`GET /v1/widget/tasu/:category/:file`, pública; [ADR-0185](adr/0185-tasu-por-categoria-de-empresa.md)). Si una de esas imágenes no llega, muestra
  al de siempre.
- **Idioma de la interfaz:** `lang="en"` o `en-*` es inglés, y cualquier otro valor, español. Sin `lang` sigue al primer idioma
  del navegador (ADR-0172 §2). Hasta la versión 0.40.0 era siempre español, y `lang="es"` lo conserva.
- **Orígenes (ADR-0044):** el producto lista en su configuración los orígenes de las páginas que pueden usar el widget; la
  API responde CORS solo para ellos y solo en las rutas del cliente. Una página de otro origen no puede usar el widget.
  La excepción es el archivo del widget, que es el mismo para todos y no lleva datos de nadie (ADR-0113 §2): cualquier
  página puede descargarlo, pero sus llamadas siguen limitadas a los orígenes del producto.
- **Adjuntos:** la vista del cliente lista los archivos de sus mensajes visibles y la API los descarga con el token del
  cliente (`GET /v1/tickets/{id}/attachments/{attachmentId}`, ADR-0049 §4). El widget todavía no los muestra.
- **Pendiente:** las respuestas públicas de Soporte desde la API (`ReplyToCustomer`, fase posterior) y la subida de
  archivos del cliente.

### Portal de la academia

La academia de un producto, o de un grupo, en un sitio propio: el cliente entra con la cuenta que ya tiene en el producto
([ADR-0176](adr/0176-portal-de-la-academia.md)). Es la misma academia que `<tasuke-academy>`, con el mismo avance y los mismos
certificados. No hace falta usar el widget para tenerlo.

| Quién | Qué hace, una sola vez |
|---|---|
| Quien opera la instalación | Agrega el dominio, con su registro DNS y su certificado ([Configuración](13-instalacion/03-configuracion.md#dominios-para-los-portales-de-la-academia)) |
| El administrador del producto | Configura «Identidad de clientes», si el producto todavía no la tiene |
| Quien programa el producto | Crea la página de ingreso, con el ejemplo de abajo |
| El administrador del producto | En Tasuke Dojo › Configuración › Portal de la academia elige el dominio, escribe la bienvenida, mira la vista previa y lo enciende |

El de un grupo lo configura el administrador de la organización, en la pestaña «Portal de la academia» del grupo, y la identidad
es la del grupo.

**Cómo entra el cliente**

1. En el portal pulsa «Entrar con …». El portal lo lleva a la **página de ingreso** y agrega `?nonce=…` a su dirección.
2. Esa página, si no hay sesión en el producto, la pide y vuelve a la misma dirección, con su `nonce`.
3. Con la sesión iniciada, firma un token para esa persona y lo entrega en un formulario a la **dirección de regreso**, que es
   el dominio del portal con `/sign-in/return`. Dojo la muestra para copiar.
4. El portal comprueba el token y abre la academia, o el artículo del enlace con el que llegó.

**Qué lleva el token**

| Claim | Valor |
|---|---|
| `aud` | `tasuke-portal`, y ninguna otra |
| `nonce` | El que llegó en la dirección, sin cambiarlo |
| `jti` | Un identificador nuevo en cada token: cada uno sirve una vez |
| `iat`, `exp` | Entre uno y otro, 5 minutos como máximo |
| `iss`, `sub`, `email`, `name` | Los mismos que en el token del widget. **El `sub` tiene que ser el mismo**, o la persona tendrá dos avances |
| `company`, `companyScope` | Opcionales, para que alguien vea el avance de su empresa ([ADR-0170](adr/0170-academia-para-clientes.md) §10) |

Lo firma la misma clave que el del widget, con un algoritmo de los permitidos (`EdDSA`, `ES256` o `RS256`) y su `kid`.

**La página de ingreso, lista para copiar.** Node 20 o posterior, sin dependencias. En otro lenguaje, lo que cambia es la
librería que firma el JWT.

```js
// enter-portal.mjs
import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto';

const PORTAL = 'https://academy.tuempresa.com'; // el dominio elegido en Tasuke Dojo
const ISSUER = 'https://app.tuempresa.com'; // el emisor guardado en «Identidad de clientes»
const KEY_ID = 'tasuke-1'; // el kid de la clave pública guardada ahí
const privateKey = createPrivateKey(process.env.TASUKE_PRIVATE_KEY); // la clave privada, en PEM

const SCRIPT = 'document.forms[0].submit()';
const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'none'",
    `script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}'`,
    `form-action ${PORTAL}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '),
};

function signToken(user, nonce) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'EdDSA', kid: KEY_ID, typ: 'JWT' };
  const claims = {
    iss: ISSUER,
    aud: 'tasuke-portal',
    sub: user.id, // el mismo que en el token del widget
    email: user.email,
    name: user.name,
    nonce,
    jti: randomUUID(),
    iat: now,
    exp: now + 60,
  };
  const content = [header, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  return `${content}.${sign(null, Buffer.from(content), privateKey).toString('base64url')}`;
}

/** La respuesta de la página de ingreso. `user` es quien tiene la sesión iniciada en el producto. */
export function enterPortal(nonce, user) {
  if (typeof nonce !== 'string' || !/^[\w-]{20,128}$/.test(nonce)) {
    return { status: 400, headers: HEADERS, body: '<p>Vuelve a la academia y entra otra vez.</p>' };
  }
  const body = `<!doctype html>
<html lang="es">
  <title>Entrando a la academia</title>
  <form method="post" action="${PORTAL}/sign-in/return">
    <input type="hidden" name="token" value="${signToken(user, nonce)}">
    <button>Continuar a la academia</button>
  </form>
  <script>${SCRIPT}</script>
</html>`;
  return { status: 200, headers: HEADERS, body };
}
```

Con Express, la ruta que se guarda como «Página de ingreso» queda así:

```js
app.get('/academia/entrar', (request, response) => {
  if (!request.user) return response.redirect(`/login?next=${encodeURIComponent(request.originalUrl)}`);
  const { status, headers, body } = enterPortal(request.query.nonce, request.user);
  return response.status(status).set(headers).send(body);
});
```

**Qué cuidar**

- **La página exige la sesión del producto.** Los datos del token salen de esa sesión, nunca de la dirección ni del navegador.
- **El inicio de sesión vuelve solo a direcciones del propio producto.** `next` no puede aceptar otro sitio.
- **El token no va en una dirección** ni en un registro.
- **La dirección del portal está escrita en el código.** Si llegara como parámetro, cualquiera podría pedir que el token se
  entregue en su sitio.
- **Quien pierde el acceso al producto** puede seguir leyendo la academia hasta que venza su sesión del portal: 8 horas.

**Si el producto todavía no firma tokens,** hay que crear un par de claves:

```bash
openssl genpkey -algorithm ed25519 -out tasuke-private.pem
node -e "const { createPublicKey } = require('node:crypto'); const pem = require('node:fs').readFileSync('tasuke-private.pem'); console.log(JSON.stringify({ kid: 'tasuke-1', ...createPublicKey(pem).export({ format: 'jwk' }) }))"
```

La segunda línea escribe la clave **pública**: se pega en «Identidad de clientes» › «Pegar las claves públicas», con el emisor del
ejemplo y el algoritmo `EdDSA`. El archivo `tasuke-private.pem` es el secreto del producto (`TASUKE_PRIVATE_KEY`) y no se comparte
con nadie, tampoco con Tasuke Desk. Con el portal no hace falta agregar ningún origen permitido: son solo para el widget y la
academia dentro del producto.

**Si un cliente no logra entrar,** el portal le dice solo que no se pudo. La causa está en el registro de la API, sin datos de la
persona, en la línea `academy_portal_sign_in_failed reason=…`:

| `reason` | Qué revisar |
|---|---|
| `INVALID_CLAIMS` | Un claim de la tabla falta o no sirve: `aud`, el `iss` guardado, `nonce`, `jti`, `email` o `name`; o pasan más de 5 minutos entre `iat` y `exp` |
| `TOKEN_EXPIRED` | El token venció antes de llegar, o el reloj del servidor del producto está atrasado |
| `BAD_SIGNATURE`, `UNKNOWN_KEY`, `ALGORITHM_NOT_ALLOWED` | La clave, su `kid` o su algoritmo no son los guardados en «Identidad de clientes» |
| `MALFORMED_TOKEN` | Lo que llegó en el campo `token` del formulario no es un JWT |
| `TOKEN_REPLAYED` | El mismo `jti` llegó dos veces: se recargó la página de ingreso, o no se crea uno por token |
| `ANOTHER_VISIT` | El `nonce` no es el que mandó el portal, o el cliente terminó en otro navegador |
| `VISIT_EXPIRED`, `UNKNOWN_CODE` | Pasaron más de 15 minutos desde «Entrar con …», o el cliente volvió atrás. Entra otra vez |
| `IDENTITY_NOT_CONFIGURED`, `NO_PORTAL`, `PORTAL_CHANGED` | La identidad de clientes o el portal se apagó o cambió |
| `JWKS_…` | La API no pudo leer la dirección de las claves públicas del producto |

## API externa

Para que otros sistemas internos creen tickets. Autenticación por API key asociada a un
producto; idempotencia mediante `externalId`.

Las respuestas de error (4xx y 5xx) son `application/problem+json` (RFC 9457) con `type`,
`title`, `status`, `detail`, `instance`, el código estable `code` y `traceId`; los fallos de
validación incluyen `errors` con `pointer` y `detail` por campo. Los servicios en otros
lenguajes deben decidir a partir de `status` y `code`, no del texto de `title` o `detail`
(ver ADR-0014).

Campos personalizados (ADR-0118): `POST /v1/tickets` acepta `customFields`, un objeto `key → value` (texto, número,
fecha `YYYY-MM-DD`, booleano o el `value` de una opción), con los mismos campos y reglas que el widget para el tema del
ticket; los obligatorios se exigen al abrir. El cliente lee su formulario con `GET /v1/me/form` (`?aliasId=` en un widget de
grupo) y edita los valores de su ticket con `PUT /v1/me/tickets/{id}/custom-fields`; el agente, con
`PUT /v1/tickets/{id}/custom-fields`. En ambas, `null` borra un valor y las claves que no se nombran no cambian. Una clave
que no es un campo disponible para el tema responde 422 `CUSTOM_FIELD_NOT_AVAILABLE`, y un valor que no corresponde o un
obligatorio vacío, 422 `CUSTOM_FIELD_INVALID`; ambos nombran cada clave en el miembro `customFieldErrors`
(`[{ key, reason }]`), nunca el valor. Con una API key, un campo `HOST` va como `{ value, label }` (una lista de ellos en una
selección múltiple); el cliente manda solo el `value`, y una selección múltiple estática es una lista de `value`. Una API key manda el contexto
del producto en `context` (objeto `key → value`), para campos `PAGE` y `TOKEN`; una clave de contexto en `customFields` es
`NOT_AVAILABLE`. La vista del agente trae cada valor con su `type`, su `fill` y, en un `CONTEXT`, su `trust`; la del
cliente nunca trae contexto. `GET /v1/tickets` filtra por valor con `customField=` y pide columnas con
`customFieldColumn=` (ver [04](04-casos-de-uso.md)).

## RabbitMQ

Relay del outbox, correos, notificaciones a Slack y sincronización con Linear. Quorum
queues, publisher confirms, DLQ por consumidor, consumidores idempotentes. No se usa
para retrasos (ver ADR-0006).
