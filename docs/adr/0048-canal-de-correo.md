# ADR-0048: Canal de correo: casilla de Gmail, hilado, contenido entrante y respuestas al cliente

- Estado: Propuesta (2026-10-11)
- Modifica: [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§3, el correo a un ticket
  `DISCARDED` solo se hila con un remitente autenticado)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (scheduler), [ADR-0008](0008-envio-diferido.md)
  (envío diferido), [ADR-0018](0018-triage-y-numeracion.md) (triage y número en el asunto),
  [ADR-0024](0024-descarte-de-tickets.md) (filtro de correo automático), [ADR-0030](0030-workspace-multi-tenant.md)
  (§3, directorio global), [ADR-0031](0031-perfiles-de-instalacion.md) (roles de la imagen),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (contactos), [ADR-0034](0034-nucleo-de-tickets.md)
  (ingreso idempotente y mensajes), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el
  panel como espacio de trabajo), [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (acuse de recibo)
- Resuelve: conflicto C9 de [11](../11-oportunidades-y-paridad.md) para el buzón de correo de este adaptador, y
  conflicto C10
- Fecha: 2026-10-11

## Contexto
El piloto autohospedado de una organización necesita que los clientes escriban por correo y que los agentes respondan
desde el panel. La casilla de soporte de la empresa vive en Google Workspace (Gmail). [06](../06-integraciones.md) fija
las reglas generales del correo (una casilla por producto, hilado, número en el asunto, idempotencia por `Message-ID`) y
[ADR-0024](0024-descarte-de-tickets.md) el filtro de correo automático, pero falta decidir el transporte, cómo se
autentica a quien responde en un hilo, qué se hace con el HTML, las citas y los cuerpos largos, y cómo sale la
respuesta: remitente, firma, asunto, idioma y fallos de entrega.

[12](../12-modelo-de-producto.md) pide además que la instalación propia no exija una URL pública ni webhooks entrantes
(C9 de [11](../11-oportunidades-y-paridad.md)): un buzón IMAP no entrega el veredicto de spam que ADR-0024 lee, y
[07](../07-requisitos-no-funcionales.md) exige firma en el correo entrante, pensada para un webhook. Por último, la
paridad con Help Scout propone quitar el número del asunto, que ADR-0018 fija (C10).

## Decisión

### 1. Puerto `Mailbox`, independiente del proveedor
- El transporte de correo es un puerto de infraestructura del adaptador de correo, `Mailbox`: leer los cambios desde un
  cursor, obtener un mensaje (cabeceras, partes y veredictos del proveedor), marcarlo como procesado y enviar un mensaje
  dentro de un hilo. El dominio y los casos de uso no lo conocen (regla de oro 8): el adaptador traduce cada correo a
  `OpenTicket`, `AddCustomerMessage` o `AddInternalNote` con un actor identificado (regla de oro 3).
- El primer adaptador es Gmail (punto 2). Un adaptador genérico IMAP/SMTP llega después, con su propia fuente de
  veredicto de spam (por ejemplo, la carpeta de correo no deseado del servidor o una cabecera de su filtro), que se
  decide cuando se implemente.

### 2. Adaptador de Gmail
- **Credencial:** una cuenta de servicio de Google con delegación de todo el dominio (domain-wide delegation), con el
  único alcance `https://www.googleapis.com/auth/gmail.modify`. El adaptador solo suplanta las casillas que el
  directorio tiene configuradas (punto 3). La clave JSON de la cuenta de servicio es un secreto de la organización: se
  sella con la clave maestra existente (`SECRET_SEALING_KEYS`, como el secreto de cliente de ADR-0046), nunca se
  devuelve por la API ni se registra, y una edición sin clave conserva la guardada.
- **Límite conocido:** Google no permite acotar la delegación a una casilla: la cuenta de servicio puede suplantar a
  cualquier usuario del dominio con ese alcance. La restricción a las casillas de soporte la impone Tasuke. Por eso la
  conexión con Google y el mapa de casillas solo los configura el administrador de la organización (`TENANT_ADMIN`,
  ADR-0030), con auditoría sin el secreto, y la guía de instalación recomienda un proyecto de Google Cloud y una
  cuenta de servicio dedicados a Tasuke.
- **Solo Google Workspace:** la delegación de dominio no existe para cuentas personales de Gmail. Una organización sin
  Workspace (ADR-0047) espera el adaptador IMAP/SMTP.
- **Ingreso por sondeo:** `users.history.list` desde el último `historyId` guardado por casilla, cada 15 s por defecto
  (configurable). No hay endpoint público ni notificaciones push: funciona detrás de un firewall y no necesita
  verificar firmas de webhooks, porque la autenticidad del origen la da la llamada autenticada a la API de Google.
  Si Google ya no conserva el `historyId` (respuesta 404), el adaptador hace una resincronización acotada: lista los
  mensajes de la bandeja de entrada de los últimos 7 días que no tienen la etiqueta de Tasuke.
- **Quién sondea:** una tarea recurrente del scheduler (ADR-0006) por casilla, reclamada con lease: con varias réplicas,
  una sola sondea cada casilla. En el perfil liviano corre dentro del proceso de la API (ADR-0031).
- **Veredicto de spam (ADR-0024):** un mensaje con la etiqueta `SPAM` de Gmail es el veredicto del proveedor
  (`SPAM_VERDICT`) y se ignora. Si una persona lo saca del spam en Gmail, el historial lo informa y el adaptador lo
  procesa entonces: el falso positivo se recupera desde Gmail mientras Gmail lo conserve.
- **Etiqueta de procesado:** cada mensaje evaluado (aceptado o ignorado por el filtro) recibe la etiqueta
  `Tasuke/Procesado`. Sirve para la resincronización y para que una persona vea en Gmail qué leyó Tasuke; la
  idempotencia no depende de ella (punto 4).
- **Salida:** `users.messages.send` con el `threadId` de Gmail del ticket y las cabeceras `In-Reply-To` y `References`
  correctas. Sale de la casilla del producto, así que Google firma DKIM con el dominio de la organización; la guía de
  instalación cubre SPF, DKIM y DMARC del dominio. Workspace limita los envíos por usuario y por día (del orden de
  2.000): suficiente para el piloto; un rechazo por cuota es un fallo transitorio (punto 9).

### 3. Casilla y producto
- El directorio global (ADR-0030 §3) guarda cada casilla de ingreso: dirección normalizada (única en toda la
  instalación), organización, producto y alias opcionales de la misma casilla. Una casilla pertenece a un producto; un
  producto tiene a lo sumo una casilla. Una casilla puede configurarse sin producto: todo lo que recibe va a triage.
- **Los destinatarios deciden el producto:** el adaptador mira `To` y `Cc` completos (ADR-0018). Si nombran casillas de
  un solo producto, es ese producto. Si nombran casillas de varios productos, es triage (ambiguo). Si no nombran
  ninguna casilla configurada (copia oculta, reenvío, grupo de Google), decide la casilla en la que llegó.
- Un correo dirigido a dos casillas llega a las dos: las dos lo leen, pero la clave idempotente de ADR-0034 (punto 4)
  abre un solo ticket.

### 4. Hilado e idempotencia
- **Idempotencia:** la clave de ingreso es `{ productId, EMAIL, Message-ID }` (ADR-0034 §1; `productId` nulo en triage).
  Un `Message-ID` ya visto no crea nada, tampoco al sondear dos veces o desde dos casillas. Un correo sin `Message-ID`
  recibe uno derivado del id de Gmail del mensaje.
- **Cómo se encuentra el ticket:** primero por `In-Reply-To` y `References` contra los `Message-ID` guardados de los
  mensajes del ticket (entrantes y salientes); si no hay coincidencia, por el número del ticket en el asunto
  (`[IBU-1042]`). El ticket debe ser del producto que decidió el punto 3 (o de triage); un número de otro producto no
  hila.
- **Autenticación del remitente para hilar:** un correo que apunta a un ticket existente solo se agrega a ese ticket si
  1. el remitente pasó SPF o DKIM **alineado** con el dominio de su `From` (el mismo criterio que DMARC, en modo
     relajado), según la cabecera `Authentication-Results` que agrega el servidor de Google al recibirlo (la de
     `mx.google.com`, la más reciente; las demás se ignoran porque cualquiera las puede escribir); y
  2. el remitente es participante del ticket: su contacto, o una dirección que estaba en `To` o `Cc` de un mensaje del
     cliente ya aceptado en el ticket. Los participantes se guardan bajo `pii` del ticket.

  Si falla cualquiera de las dos, el correo abre un **ticket nuevo** (con su propio contacto) en vez de entrar a uno
  ajeno: nadie puede escribir en el ticket de otra persona falsificando su dirección. La alineación precisa la regla
  «SPF o DKIM»: un SPF que pasa para el dominio del remitente del sobre, distinto del de `From`, no prueba nada sobre
  `From`.
- **Ticket nuevo de un remitente no autenticado:** se abre igual (el filtro de spam es el de Gmail), pero el ticket y el
  mensaje guardan `senderAuthenticated: false` y el panel lo muestra como «remitente no verificado».
- **Persona en copia:** una persona en copia que responde al correo original del cliente se hila por `References` y,
  si cumple las dos condiciones, su mensaje entra como mensaje del cliente con su propio contacto como autor; el
  contacto del ticket no cambia.
- **Remitente interno:** un correo autenticado cuyo remitente es un agente activo de la organización, dentro de un hilo
  de cliente, se guarda como nota interna de ese agente (`AddInternalNote`, con su política) y nunca se reenvía al
  cliente ([06](../06-integraciones.md)). Si la política lo rechaza, el correo se ignora con un log sin datos
  personales.
- **Estados del ticket:** un ticket `SOLVED` o `CLOSED` sigue [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md)
  §1 y §2. Un correo hilado a un `DISCARDED` se guarda sin reabrirlo (ADR-0035 §3); como solo se hila con remitente
  autenticado, el aviso del sistema de `NOT_SUPPORT` solo llega a un remitente autenticado. Es la modificación de
  ADR-0035 §3 que declara este ADR: un correo no autenticado que apunta a un descartado abre un ticket nuevo, que la
  mesa de ayuda puede descartar de nuevo.

### 5. Filtro previo (ADR-0024)
Antes de todo lo anterior el adaptador aplica el filtro de ADR-0024 (`Auto-Submitted`, `Precedence`, notificaciones de
estado de entrega y el veredicto de spam del punto 2). También ignora el correo cuyo remitente es una casilla
configurada en el directorio, para que Tasuke nunca se responda a sí mismo.

### 6. Contenido entrante
- **Texto:** si hay parte `text/plain`, es el cuerpo. Si solo hay HTML, se convierte a texto sanitizado (sin scripts,
  estilos, imágenes remotas ni enlaces ocultos; los enlaces quedan como texto visible con su URL). El cuerpo se
  normaliza a NFC y sin NUL, como cualquier mensaje (ADR-0034 §4).
- **HTML original:** se conserva como adjunto derivado (ADR-0049), visible solo para los agentes y sujeto a los límites
  de tamaño de ADR-0049; si los supera, no se guarda y el mensaje lo indica.
- **Cita del mensaje anterior:** el cuerpo guarda el texto completo. El adaptador marca dónde empieza la cita
  (`quoteStart`) con una biblioteca de recorte de respuestas, y el panel la oculta tras «Mostrar texto citado». El
  original nunca se pierde y un recorte equivocado se corrige mirando la cita.
- **Cuerpo largo:** si el texto supera `MAX_MESSAGE_BODY` (20.000 caracteres, el límite de ADR-0034 §4), el cuerpo se
  trunca en ese límite, sin partir un carácter, con una marca de truncado, y el texto completo se guarda como adjunto
  derivado `.txt`. El correo nunca se rechaza por largo.
- **Asunto:** el asunto del primer correo es el asunto del ticket (ADR-0039), sin prefijos `Re:`/`Fwd:` y sin el número
  de ticket.
- **Adjuntos:** los del correo, también las imágenes en línea (`cid:`), se guardan según ADR-0049. Un adjunto rechazado
  (tipo o tamaño) no detiene el mensaje: el mensaje registra su nombre, tamaño y motivo para los agentes.

### 7. Actor del correo
El adaptador resuelve el contacto del remitente con la cadena de ADR-0032 (pasos 2 a 4: por correo y por dominio). Un
contacto nuevo toma el nombre de la cabecera `From` solo al crearse; ese nombre nunca actualiza un contacto existente
(ADR-0032). Con el contacto resuelto, el adaptador llama a los casos de uso del cliente con un actor `CONTACT` construido
a partir de él, en el producto que decidió el punto 3, con fuente `EMAIL`. No existe un actor «casilla de correo».

### 8. Respuesta al cliente por correo
- **Puerto de salida:** `ReplyToCustomer` (ADR-0008, reglas de oro 1 y 4) crea el mensaje `PUBLIC` en `SCHEDULED` con
  la ventana del producto (10 s por defecto; 0 la desactiva). El scheduler lo reclama (`SCHEDULED → SENDING`) y lo
  entrega por el puerto de aplicación `CustomerReplyChannel`, cuyo adaptador de correo usa la `Mailbox` del producto.
  Los efectos secundarios ocurren solo en `ReplyDelivered`. Solo ese puerto lleva respuestas al cliente; el aviso del
  sistema usa el suyo (ADR-0035 §4, ADR-0050).
- **Qué sale:** el cuerpo que escribió el agente, la firma del producto y, debajo, la cita del último mensaje `PUBLIC`
  del cliente con una línea de encabezado en el idioma del producto. Nunca una nota interna ni un adjunto de una nota
  interna (regla de oro 2): el adaptador arma el correo solo con el mensaje que entrega.
- **Destinatarios:** `To`, el contacto del ticket; `Cc`, los participantes del ticket (punto 4). En el piloto el agente
  no agrega destinatarios. `Reply-To` es la casilla del producto ([06](../06-integraciones.md)).
- **Remitente (`From`):** la dirección es siempre la casilla del producto. El nombre visible lo elige el
  `PRODUCT_ADMIN` por producto, y el panel muestra el compromiso de cada opción como texto de ayuda:
  - `AGENT_AND_PRODUCT` (por defecto): «Ana Pérez · Producto X». Más cercano: el cliente sabe quién lo atiende. A
    cambio, muestra el nombre visible del agente fuera de la organización y el cliente puede esperar que siempre le
    responda la misma persona.
  - `PRODUCT_ONLY`: «Soporte Producto X» (el nombre del equipo dueño o del producto). Uniforme y sin exponer a las
    personas. A cambio, se siente menos personal.
- **Firma:** una sola por producto, que configura el `PRODUCT_ADMIN`; no hay firmas personales. Es texto plano con
  campos inteligentes, y solo estos: `{{agent.displayName}}`, `{{product.name}}`, `{{team.name}}` (el equipo dueño del
  ticket) y `{{ticket.number}}`. Nunca el correo personal del agente: las respuestas deben volver a la casilla del
  ticket. Un campo desconocido se rechaza al guardar. La firma se resuelve cuando `ReplyToCustomer` crea el mensaje y se
  guarda junto a él, aparte del cuerpo, para que lo que se ve en el panel sea lo que sale. Solo se aplica a respuestas
  al cliente, nunca a notas internas.
- **Asunto:** `Re: <asunto del ticket> [IBU-1042]`. El número va siempre en el asunto, con ese formato fijo. Resuelve
  C10: se mantiene ADR-0018; un formato configurable queda como posible extensión futura, no para el piloto.
- **Idioma del cliente:** un ajuste del producto (`es` por defecto, `en`) fija los textos del sistema que ve el cliente:
  el encabezado de la cita, el texto por defecto del acuse (ADR-0050) y el aviso de ADR-0035. El cuerpo lo escribe el
  agente.
- **`Message-ID`:** el adaptador genera el de cada respuesta, lo guarda en el mensaje antes de enviar y, después del
  envío, guarda el que Gmail informa para el mensaje enviado. Es lo que permite hilar la respuesta del cliente.

### 9. Fallos de entrega
- **Transitorios** (red, 5xx, 429, cuota): hasta 3 reintentos con espera creciente (1, 5 y 15 minutos), cada uno como
  tarea del scheduler. Antes de reintentar un intento de resultado incierto (timeout o lease vencido en `SENDING`), el
  adaptador busca el `Message-ID` en los enviados de la casilla (`rfc822msgid:`); si está, el envío cuenta como hecho y
  no se duplica.
- **Permanentes** (destinatario inválido, mensaje rechazado, credencial revocada) o reintentos agotados: el mensaje pasa
  a `FAILED` y se emite `ReplyFailed`, con ids y un código de motivo de un conjunto cerrado, sin dirección ni contenido
  (regla de oro 7). No hay efectos secundarios: no hubo `ReplyDelivered`.
- **Reenvío:** el panel muestra la respuesta fallida en el ticket y ofrece «Reenviar» a los miembros de la mesa de ayuda
  dueña del ticket, con la misma política que `ReplyToCustomer`. Reenviar devuelve el mismo mensaje a `SCHEDULED` con
  envío inmediato (sin ventana: el texto ya se revisó). Es una transición nueva `FAILED → SCHEDULED` del estado de
  entrega.
- **Rebotes del correo saliente:** un rebote que llega después de un `SENT` lo ignora el filtro de ADR-0024
  (`DELIVERY_STATUS`). Correlacionarlo con la respuesta y avisar al agente es un trabajo posterior.

## Consecuencias
- El piloto funciona con una casilla de Google Workspace, sin URL pública ni webhooks, y con el veredicto de spam de
  Gmail: C9 queda resuelto para el buzón de correo de este adaptador; los demás puntos de C9 (Socket Mode, migraciones,
  idiomas sembrados) siguen abiertos.
- La cuenta de servicio con delegación de dominio es una credencial poderosa: su clave sellada, el alcance único y la
  configuración solo de `TENANT_ADMIN` son las defensas; la guía de instalación debe decirlo. Algunas organizaciones de
  Google Cloud prohíben crear claves de cuentas de servicio por política; la guía debe indicar cómo comprobarlo.
- La latencia de ingreso es la del sondeo (15 s por defecto), aceptable para soporte por correo.
- Un correo no autenticado nunca entra a un ticket existente: un cliente con un dominio mal configurado (sin SPF ni DKIM
  alineados) abre un ticket por cada respuesta. El panel lo marca como «remitente no verificado» y el agente puede
  unirlo a mano cuando exista esa acción; mientras tanto, lo divide o descarta.
- `ticketing` gana: participantes del ticket bajo `pii`, `Message-ID` por mensaje, `quoteStart`, `senderAuthenticated`,
  la firma guardada con la respuesta, `FAILED → SCHEDULED` y `ReplyFailed`. [03](../03-modelo-de-dominio.md) debe
  sumar la transición nueva del estado de entrega cuando este ADR se acepte. `products` gana la casilla, el nombre del
  remitente, la firma y el idioma del cliente.
- El número en el asunto se mantiene (C10 resuelto) y el remitente con nombre del agente pasa a ser una opción por
  producto; la firma es del producto, no personal.

## Alternativas consideradas
- **Notificaciones push de Gmail (Pub/Sub):** menos latencia, pero exige un endpoint público o una suscripción de
  Pub/Sub, otra pieza que configurar en una instalación propia.
- **OAuth con el consentimiento de la propia casilla de soporte (refresh token):** acota el acceso a esa casilla, pero
  el token depende de una cuenta de usuario y Google lo revoca, por ejemplo, al cambiar la contraseña; la integración se
  cae sin aviso. Queda como opción si la delegación de dominio resulta inaceptable para una organización.
- **IMAP/SMTP primero:** sirve para cualquier proveedor, pero no trae veredicto de spam (C9) y Gmail exige contraseñas de
  aplicación u OAuth igualmente. Llega después.
- **Hilar por `References` sin autenticar al remitente:** es lo habitual, pero permite escribir en el ticket de otra
  persona falsificando su dirección.
- **Sacar el número del asunto (Help Scout):** el hilado por `References` falla en clientes de correo que no lo
  conservan, y el número es el identificador que el cliente ve (ADR-0018).
- **Firmas personales por agente:** cada agente mantiene la suya, aparece el correo personal y se pierde la
  uniformidad; los campos inteligentes dan lo mismo sin esos riesgos.
- **Remitente con el correo personal del agente:** las respuestas del cliente saldrían de Tasuke.
