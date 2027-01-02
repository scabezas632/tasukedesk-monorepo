# ADR-0048: Canal de correo: casilla de Gmail, hilado, contenido entrante y respuestas al cliente

- Estado: Aceptada (2026-10-11)
- Implementación: Completa
- Modifica: [ADR-0018](0018-triage-y-numeracion.md) (el número del ticket deja de ir en el asunto de las respuestas),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (§3, el correo a un ticket `DISCARDED` solo
  se hila con un remitente autenticado)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (scheduler), [ADR-0008](0008-envio-diferido.md)
  (envío diferido), [ADR-0018](0018-triage-y-numeracion.md) (triage y número del ticket),
  [ADR-0024](0024-descarte-de-tickets.md) (filtro de correo automático), [ADR-0030](0030-workspace-multi-tenant.md)
  (§3, directorio global), [ADR-0031](0031-perfiles-de-instalacion.md) (roles de la imagen),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (contactos), [ADR-0034](0034-nucleo-de-tickets.md)
  (ingreso idempotente y mensajes), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el
  panel como espacio de trabajo), [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (acuse de recibo)
- Modificada por: [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (§8: el correo de una respuesta puede llevar
  el enlace para completar los campos), [ADR-0061](0061-rebotes-del-correo-saliente.md) (§8: desde el segundo envío, el `Message-ID` de una
  respuesta lleva el número de envío; §9: un rebote autenticado se correlaciona con la respuesta y la lleva de `SENT` a
  `FAILED`), [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§6: el cuerpo se limpia de artefactos de Gmail y
  se marca dónde empieza la firma; §8: la cita del último mensaje del cliente es configurable por producto, por defecto
  sin cita), [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§8: la firma pasa a markdown del
  subconjunto, con imágenes propias; una respuesta `MARKDOWN` sale como `multipart/alternative`, y una `PLAIN` guardada
  antes sigue solo en `text/plain`), [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md) (§6: el enlace se
  sigue guardando como texto visible con su URL, pero el panel lo muestra con su texto y sale por `/redirect`),
  [ADR-0137](0137-tablas-del-correo-entrante-en-columnas.md) (§6: si el HTML trae una tabla de datos, el cuerpo sale
  del HTML aunque haya parte `text/plain`, con las columnas alineadas), [ADR-0167](0167-historial-del-correo-como-conversacion.md)
  (§6: el historial citado se separa en mensajes y el panel los muestra como conversación),
  [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (§2: al borrar un ticket, sus correos van a la papelera)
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
paridad con Help Scout propone quitar el número del asunto, que ADR-0018 fija (C10). Gmail y Outlook separan una
conversación cuando cambia el asunto: agregar el número en la primera respuesta parte el hilo que ve el cliente.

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
- **Credencial: consentimiento OAuth de la propia casilla.** La instalación tiene un cliente OAuth propio, de tipo
  interno (*Internal*), creado en el proyecto de Google Cloud de la empresa; su id y su secreto son configuración de la
  instalación. Un `TENANT_ADMIN`, o un `PRODUCT_ADMIN` del producto de la casilla, conecta la casilla desde el panel:
  inicia sesión con la cuenta de la casilla de soporte y concede el único alcance
  `https://www.googleapis.com/auth/gmail.modify`. Tasuke comprueba que la cuenta que consintió es la dirección
  configurada (`users.getProfile`) y rechaza otra. El refresh token se sella con la clave maestra existente
  (`SECRET_SEALING_KEYS`, como el secreto de cliente de ADR-0046), nunca se devuelve por la API ni se registra. Conectar
  y desconectar se audita sin el token.
- **Alcance real:** con ese token Tasuke solo llega a esa casilla; ninguna otra cuenta del dominio queda expuesta. El
  regreso del consentimiento va al panel, que solo tiene que alcanzar el navegador del administrador: no hace falta una
  URL pública.
- **Desconexión:** Google revoca los refresh tokens con alcances de Gmail cuando cambia la contraseña de la casilla (y
  cuando alguien revoca el acceso). El adaptador marca la casilla como **desconectada**, el panel lo muestra a los
  administradores y pide reconectar. Mientras tanto el ingreso se pausa y las respuestas fallan como transitorias
  (punto 9). No se pierde correo: al reconectar, el sondeo sigue desde el último `historyId` o hace la resincronización
  acotada.
- **Solo Google Workspace:** un cliente interno solo admite cuentas de la organización de Workspace. Una organización sin
  Workspace (ADR-0047) espera el adaptador IMAP/SMTP.
- **Ingreso por sondeo:** `users.history.list` desde el último `historyId` guardado por casilla, cada 15 s por defecto
  (configurable). No hay endpoint público ni notificaciones push: funciona detrás de un firewall y no necesita
  verificar firmas de webhooks, porque la autenticidad del origen la da la llamada autenticada a la API de Google.
  Si Google ya no conserva el `historyId` (respuesta 404), el adaptador hace una resincronización acotada: lista los
  mensajes de la bandeja de entrada de los últimos 7 días que no tienen la etiqueta de Tasuke.
- **Quién sondea:** una tarea recurrente del scheduler (ADR-0006) por casilla, reclamada con lease: con varias réplicas,
  una sola sondea cada casilla. En el perfil liviano corre dentro del proceso de la API (ADR-0031). No sondea una
  casilla desconectada.
- **Veredicto de spam (ADR-0024):** un mensaje con la etiqueta `SPAM` de Gmail es el veredicto del proveedor
  (`SPAM_VERDICT`) y se ignora. Si una persona lo saca del spam en Gmail, el historial lo informa y el adaptador lo
  procesa entonces: el falso positivo se recupera desde Gmail mientras Gmail lo conserve.
  > Precisión de [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §7 (2027-01-01): uno que pasa del spam a la papelera no se
  > procesa.
- **Papelera:** al borrar un ticket (ADR-0191 §7), el adaptador mueve sus correos a la papelera de la casilla (`threads.trash` y
  `messages.trash`, que `gmail.modify` permite). Por eso el registro de envíos guarda también la casilla desde la que salió cada uno.
- **Etiqueta de procesado:** cada mensaje evaluado (aceptado o ignorado por el filtro) recibe la etiqueta
  `Tasuke/Procesado`. Sirve para la resincronización y para que una persona vea en Gmail qué leyó Tasuke; la
  idempotencia no depende de ella (punto 4).
- **Salida:** `users.messages.send` con el `threadId` de Gmail del ticket y las cabeceras `In-Reply-To` y `References`
  correctas. Sale de la casilla del producto, así que Google firma DKIM con el dominio de la organización; la guía de
  instalación cubre SPF, DKIM y DMARC del dominio. Workspace limita los envíos por usuario y por día (del orden de
  2.000): suficiente para el piloto; un rechazo por cuota es un fallo transitorio (punto 9).

### 3. Casilla y producto
- El directorio global (ADR-0030 §3) guarda cada casilla de ingreso: dirección normalizada (única en toda la
  instalación), organización, producto, alias opcionales de la misma casilla y la opción de `Reply-To` con
  subdirección (punto 8). Al comparar destinatarios con las casillas se ignora la subdirección (`+…`). Una casilla
  pertenece a un producto; un producto tiene a lo sumo una casilla.
- **Casilla por defecto (decisión del usuario P8):** una casilla configurada sin producto es la casilla por defecto de
  la organización; todo lo que recibe va a triage (ADR-0018), sin opción de enviarlo directo a un producto.
- **Los destinatarios deciden el producto:** el adaptador mira `To` y `Cc` completos (ADR-0018). Si nombran casillas de
  un solo producto, es ese producto. Si nombran casillas de varios productos, es triage (ambiguo). Si no nombran
  ninguna casilla configurada (copia oculta, reenvío, grupo de Google), decide la casilla en la que llegó.
- Un correo dirigido a dos casillas llega a las dos: las dos lo leen, pero la clave idempotente de ADR-0034 (punto 4)
  abre un solo ticket.

### 4. Hilado e idempotencia
- **Idempotencia:** la clave de ingreso es `{ productId, EMAIL, Message-ID }` (ADR-0034 §1; `productId` nulo en triage).
  Un `Message-ID` ya visto no crea nada, tampoco al sondear dos veces o desde dos casillas. Un correo sin `Message-ID`
  recibe uno derivado del id de Gmail del mensaje.
- **Cómo se encuentra el ticket**, en este orden:
  1. `In-Reply-To` y `References`: contra los `Message-ID` guardados de los mensajes del ticket (entrantes y
     salientes), o el número incluido en un `Message-ID` generado por Tasuke (punto 8) con el dominio de la casilla.
  2. Un destinatario con la subdirección del ticket (`soporte+IBU-1042@…`, punto 8).

  El asunto **nunca** une un correo a un ticket: un número que aparezca en el asunto solo se muestra al agente como
  posible ticket relacionado. El ticket debe ser del producto que decidió el punto 3 (o de triage); un número de otro
  producto no hila.
- **Autenticación del remitente para hilar:** un correo que apunta a un ticket existente solo se agrega a ese ticket si
  1. el remitente pasó SPF o DKIM **alineado** con el dominio de su `From` (el mismo criterio que DMARC, en modo
     relajado), según la cabecera `Authentication-Results` que agrega el servidor de Google al recibirlo (la de
     `mx.google.com`, la más reciente; las demás se ignoran porque cualquiera las puede escribir); y
  2. el remitente es participante del ticket: su contacto, o una dirección que estaba en `To` o `Cc` de un mensaje del
     cliente ya aceptado en el ticket. Los participantes se guardan bajo `pii` del ticket.

  Si falla cualquiera de las dos, el correo abre un **ticket nuevo** (con su propio contacto) en vez de entrar a uno
  ajeno: nadie puede escribir en el ticket de otra persona falsificando su dirección, aunque adivine el número o la
  subdirección. La alineación precisa la regla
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

  > Modificado por la [actualización del 2026-10-19](#actualización-2026-10-19-el-solicitante-que-también-es-agente):
  > si el remitente es el solicitante del ticket (el correo del contacto del ticket), su correo entra como mensaje del
  > cliente aunque esa dirección sea la de un agente activo.

  > Modificado por [ADR-0150](0150-correo-de-un-agente-en-el-hilo-de-un-ticket.md): el correo de un agente activo que no
  > es el solicitante es una respuesta pública de ese agente si el cliente lo recibió, y una nota interna si no; en los
  > dos casos se guarda aunque el agente no pueda trabajar el ticket en el panel.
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
  > Modificado por [ADR-0137](0137-tablas-del-correo-entrante-en-columnas.md) (solo correo nuevo): si el HTML trae una
  > tabla de datos, el cuerpo sale del HTML aunque haya parte `text/plain`, con las columnas alineadas, y el adaptador
  > marca dónde está cada tabla (`tables`) para que el panel la muestre en columnas. Sin tabla de datos, nada cambia.
- **HTML original:** se conserva como adjunto derivado (ADR-0049), visible solo para los agentes y sujeto a los límites
  de tamaño de ADR-0049; si los supera, no se guarda y el mensaje lo indica.
- **Cita del mensaje anterior:** el cuerpo guarda el texto completo. El adaptador marca dónde empieza la cita
  (`quoteStart`) con una biblioteca de recorte de respuestas, y el panel la oculta tras «Mostrar texto citado». El
  original nunca se pierde y un recorte equivocado se corrige mirando la cita.
  > Modificado por [ADR-0167](0167-historial-del-correo-como-conversacion.md): si los mensajes citados se pueden separar, el
  > panel los muestra en la sección «Historial del correo».
- **Cuerpo largo:** si el texto supera `MAX_MESSAGE_BODY` (20.000 caracteres, el límite de ADR-0034 §4), el cuerpo se
  trunca en ese límite, sin partir un carácter, con una marca de truncado, y el texto completo se guarda como adjunto
  derivado `.txt`. El correo nunca se rechaza por largo.
- **Asunto:** el asunto del primer correo es el asunto del ticket (ADR-0039), sin prefijos `Re:`/`Fwd:` y sin el número
  de ticket.
- **Adjuntos:** los del correo, también las imágenes en línea (`cid:`), se guardan según ADR-0049. Un adjunto rechazado
  (tipo o tamaño) no detiene el mensaje: el mensaje registra su nombre, tamaño y motivo para los agentes.
> Modificado por [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) §1-2 (solo correo nuevo): antes de guardar,
> el cuerpo pierde los enlaces y teléfonos repetidos de la parte `text/plain` y las marcas `[image: …]` de imágenes
> remotas dentro de la firma; el adaptador marca dónde empieza la firma (`signatureStart`) y dónde va cada imagen en
> línea (`inlineImages`). El cuerpo sigue guardando el texto completo, también la firma, y el HTML original sigue como
> adjunto derivado.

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
  > Modificado por [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) §3: la cita es un ajuste del producto
  > (`quoteMode`). Por defecto, `NONE`: la respuesta sale sin cita ni su encabezado. Con `LAST_CUSTOMER_MESSAGE`, la cita
  > se corta antes de la firma detectada del cliente.
- **Destinatarios:** `To`, el contacto del ticket; `Cc`, los participantes del ticket (punto 4). En el piloto el agente
  no agrega destinatarios.

  > Modificado por [ADR-0141](0141-agregar-y-quitar-personas-en-copia.md): la mesa de ayuda agrega y quita
  > direcciones en copia, desde el compositor y desde la fila «En copia»; el contacto sigue siendo el único `To`.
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
  > Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5 y §7: la firma es markdown del
  > subconjunto permitido, con imágenes propias, y los campos se insertan como texto literal escapado; la respuesta sale
  > `MARKDOWN` como `multipart/alternative` (`text/plain` y `text/html`); una `PLAIN` guardada antes, solo como `text/plain`.
- **Asunto:** el asunto original del cliente con solo `Re:` delante (sin repetirlo si ya lo tiene), nunca el número
  del ticket: Gmail y Outlook separan la conversación si el asunto cambia. Resuelve C10 como Help Scout y modifica
  ADR-0018, que usaba el número en el asunto del correo.
- **Dónde viaja el número del ticket** (decisión del usuario P7):
  1. En el `Message-ID` que genera Tasuke: `<IBU-1042.<aleatorio>@<dominio de la casilla>>`. El cliente de correo lo
     devuelve en `In-Reply-To` y `References`.
  2. En un `Reply-To` con subdirección, `soporte+IBU-1042@<dominio>`: una opción por casilla, encendida por defecto en
     Gmail (Google Workspace y Microsoft 365 entregan las subdirecciones a la casilla). Apagada, el `Reply-To` es la
     casilla y el hilado depende del `Message-ID`. En ningún caso es la casilla personal de un agente
     ([06](../06-integraciones.md)).
     *Modificado por la decisión del usuario del 2026-10-12: el `Reply-To` con `+` viene apagado por defecto* en toda
     casilla (de producto y por defecto); se enciende por casilla. Encendido, el hilado sobrevive a programas de correo
     que pierden `In-Reply-To`/`References`; apagado, el cliente solo ve la dirección real de la casilla.
  3. Visible al pie de la respuesta: una línea con el número en el idioma del cliente, además de lo que la firma
     muestre con `{{ticket.number}}`.
- **Idioma del cliente:** un ajuste del producto (`es` por defecto, `en`) fija los textos del sistema que ve el cliente:
  el encabezado de la cita, el texto por defecto del acuse (ADR-0050) y el aviso de ADR-0035. El cuerpo lo escribe el
  agente.
- **`Message-ID`:** el adaptador genera el de cada respuesta con el formato del punto anterior, lo guarda en el mensaje
  antes de enviar y, después del envío, guarda el que Gmail informa para el mensaje enviado. La implementación (SP-4)
  debe comprobar que `users.messages.send` conserva el `Message-ID` propio; si Gmail lo reemplaza, se guarda el que
  Gmail asignó y el hilado se apoya en él y en la subdirección.
> Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): cada respuesta tiene un número de envío (1 en el
> primer envío; cada reenvío lo incrementa). El `Message-ID` del primer envío no cambia; desde el segundo lleva el
> sufijo `-{n}` antes de la arroba, de modo que un rebote de un envío anterior no afecta al reenvío. Sigue cumpliendo la
> forma que lee el hilado.

### 9. Fallos de entrega
- **Transitorios** (red, 5xx, 429, cuota, casilla desconectada): 3 reintentos después del primer intento, es decir, 4
  intentos en total, con espera creciente (1, 5 y 15 minutos), cada uno como tarea del scheduler. Antes de reintentar un intento de resultado incierto (timeout o lease vencido en `SENDING`), el
  adaptador busca el `Message-ID` en los enviados de la casilla (`rfc822msgid:`); si está, el envío cuenta como hecho y
  no se duplica.
- **Permanentes** (destinatario inválido, mensaje rechazado) o reintentos agotados: el mensaje pasa
  a `FAILED` y se emite `ReplyFailed`, con ids y un código de motivo de un conjunto cerrado, sin dirección ni contenido
  (regla de oro 7). No hay efectos secundarios: no hubo `ReplyDelivered`.
  > Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): esta línea vale para los fallos del envío. Un
  > rebote (motivo `BOUNCED`) llega después de un `ReplyDelivered`, cuyos efectos no se deshacen.
- **Reenvío:** el panel muestra la respuesta fallida en el ticket y ofrece «Reenviar» a los miembros de la mesa de ayuda
  dueña del ticket, con la misma política que `ReplyToCustomer`. Reenviar devuelve el mismo mensaje a `SCHEDULED` con
  envío inmediato (sin ventana: el texto ya se revisó). Es una transición nueva `FAILED → SCHEDULED` del estado de
  entrega.
- **Rebotes del correo saliente:** un rebote que llega después de un `SENT` lo ignora el filtro de ADR-0024
  (`DELIVERY_STATUS`). Correlacionarlo con la respuesta y avisar al agente es un trabajo posterior.
  > Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): un rebote autenticado del destinatario principal se
  > correlaciona con el envío actual de la respuesta y la lleva de `SENT` a `FAILED` con el motivo `BOUNCED`; se emite
  > `ReplyBounced` y se avisa al autor y al asignado (`REPLY_BOUNCED`). Una demora solo guarda `deliveryDelayedAt`. Las
  > transiciones del estado de entrega pasan a ser `SCHEDULED → SENDING → SENT | FAILED`, `SENT → FAILED` (rebote),
  > `SCHEDULED → CANCELLED` y `FAILED → SCHEDULED`.

## Consecuencias
- La casilla por defecto depende del triage de ADR-0018: el equipo de triage de la organización y el flujo
  `TriageTicket` (tarea SP-9 del piloto) tienen que existir antes de configurarla.
- El piloto funciona con una casilla de Google Workspace, sin URL pública ni webhooks, y con el veredicto de spam de
  Gmail: C9 queda resuelto para el buzón de correo de este adaptador; los demás puntos de C9 (Socket Mode, migraciones,
  idiomas sembrados) siguen abiertos.
- La credencial solo abre la casilla de soporte. A cambio, un cambio de contraseña de la casilla desconecta el canal
  hasta que alguien reconecta: el panel debe hacerlo evidente, y la guía de instalación explica cómo crear el cliente
  OAuth interno y conectar la casilla.
- La latencia de ingreso es la del sondeo (15 s por defecto), aceptable para soporte por correo.
- Un correo no autenticado nunca entra a un ticket existente: un cliente con un dominio mal configurado (sin SPF ni DKIM
  alineados) abre un ticket por cada respuesta. El panel lo marca como «remitente no verificado» y el agente puede
  unirlo a mano cuando exista esa acción; mientras tanto, lo divide o descarta.
- `ticketing` gana: participantes del ticket bajo `pii`, `Message-ID` por mensaje, `quoteStart`, `senderAuthenticated`,
  la firma guardada con la respuesta, `FAILED → SCHEDULED` y `ReplyFailed`. [03](../03-modelo-de-dominio.md) ya
  incluye la transición nueva del estado de entrega. `products` gana la casilla, el nombre del
  remitente, la firma, el idioma del cliente, el estado de conexión de la casilla y la opción de subdirección.

  > Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): `ticketing` gana además `SENT → FAILED` (rebote),
  > `ReplyBounced`, `sendNumber` y `deliveryDelayedAt`.
- El número sale del asunto (C10 resuelto como Help Scout) y viaja en el `Message-ID`, la subdirección y el pie; el
  remitente con nombre del agente pasa a ser una opción por producto; la firma es del producto, no personal.
- Un cliente que escribe un correo nuevo con el número en el asunto abre un ticket nuevo; el panel le muestra al agente
  el posible ticket relacionado.

## Nota de implementación (SP-4, piloto)

Lo implementado sigue esta decisión; estas precisiones no la cambian:

- **Contexto propio.** Las casillas viven en un contexto `email` (no en `products`): la casilla de un producto es una
  casilla con `productId`, y la casilla por defecto, una sin producto. El cursor de historial de cada casilla se guarda
  aparte (`mailbox_sync`), fuera del agregado, porque cambia en cada lectura.
- **Idempotencia en el mensaje.** La clave única es el `Message-ID` del mensaje en la organización (índice parcial
  `{tenantId, email.messageId}`), no el `externalId` del ticket: un `Message-ID` puede pasar de 200 caracteres y la misma
  clave cubre también los correos que se agregan a un ticket existente. Un correo con copia a dos casillas abre un solo
  ticket.
- **Primera conexión.** El cursor empieza en el historial actual de la casilla: el correo anterior a la conexión no se
  importa.
- **Resincronización acotada.** Cuando Google ya no conserva el historial desde el cursor, se relee solo la bandeja de
  entrada de los últimos 7 días sin la etiqueta `Tasuke/Procesado`. No se garantiza que no se pierda correo: lo anterior
  a esos 7 días no se lee (se registra `mailbox_resynchronized`).
- **Casilla desconectada.** El sondeo se pausa una hora por vez y despierta al reconectar; las respuestas esperan en
  `SENDING` sin gastar intentos.
- **Reintento de un envío dudoso.** Antes de reenviar, el canal busca el envío en su registro (`email_sent_replies`, con
  el id que Gmail informó) y luego en los enviados por `rfc822msgid:`. Si Gmail reescribió el `Message-ID` y además se
  perdió la respuesta del envío, el reintento puede duplicar la respuesta (se registra `email_message_id_replaced` cuando
  se detecta la reescritura).
  > Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): `email_sent_replies` guarda una fila por envío
  > (respuesta y número de envío), con un índice por `messageIdHeader`; el reintento dudoso de un reenvío ya no encuentra
  > el envío anterior.
- **Archivos derivados.** El HTML original y el texto completo de un correo largo se guardan como adjuntos derivados,
  solo para agentes; el cliente nunca los ve ni los descarga.
- **Sin métricas todavía.** Los descartados por motivo, la resincronización y las desconexiones se ven en el log.
- *Modificado por la decisión del usuario del 2026-10-12: modo solo lectura por casilla.* Una casilla es `ACTIVE` (por
  defecto) o `READ_ONLY`. En `READ_ONLY` el ingreso no cambia, y nada se envía al cliente de un ticket cuya casilla de
  ingreso o la de su producto esté en solo lectura: la regla vive en los casos de uso (`ReplyToCustomer`, `ResendReply`
  responden 409 `MAILBOX_READ_ONLY`; `DeliverReply` falla con ese motivo una respuesta que esperaba, en vez de
  retenerla, para que volver a `ACTIVE` no envíe nada retroactivamente). El acuse (ADR-0050) y el aviso de ADR-0035
  deben consultar la misma verificación (`CustomerChannelCheck`).
- **Casilla con cuenta propia.** La conexión exige que la cuenta que da el consentimiento sea la dirección registrada
  (`users.getProfile`): la casilla de soporte es una cuenta de Google Workspace con su propia bandeja. Conectar un alias
  o grupo de otra cuenta queda como seguimiento.
- **Resuelto después:** el aviso del sistema de ADR-0035 a un correo a un ticket descartado como `NOT_SUPPORT`
  (`SendSystemNotice`).

**A comprobar con Gmail real durante el piloto** (las pruebas usan un falso de Google): que `messages.send` conserve
el `Message-ID` que pone Tasuke (de eso depende el hilado por `In-Reply-To` y la búsqueda `rfc822msgid:`); la forma de
`Authentication-Results` de `mx.google.com`; que sacar un correo del spam aparezca en el historial como `labelRemoved`;
la sintaxis de búsqueda de la resincronización (`in:inbox -label:tasuke-procesado newer_than:7d`); la subida multipart
de mensajes grandes; y que las respuestas lleguen al cliente en su mismo hilo.

## Alternativas consideradas
- **Notificaciones push de Gmail (Pub/Sub):** menos latencia, pero exige un endpoint público o una suscripción de
  Pub/Sub, otra pieza que configurar en una instalación propia.
- **Cuenta de servicio con delegación de todo el dominio:** no depende de la contraseña de la casilla, pero Google no
  permite acotarla a una casilla (puede suplantar a cualquier usuario del dominio con ese alcance) y muchas
  organizaciones de Google Cloud prohíben por política crear claves de cuentas de servicio.
- **IMAP/SMTP primero:** sirve para cualquier proveedor, pero no trae veredicto de spam (C9) y Gmail exige contraseñas de
  aplicación u OAuth igualmente. Llega después.
- **Hilar por `References` sin autenticar al remitente:** es lo habitual, pero permite escribir en el ticket de otra
  persona falsificando su dirección.
- **Mantener el número en el asunto (ADR-0018):** agregarlo en la primera respuesta cambia el asunto y Gmail y Outlook
  separan la conversación del cliente; el `Message-ID`, la subdirección y el pie cubren lo mismo sin ese costo.
- **Unir por el número en el asunto:** cualquiera que escriba un número ajeno en el asunto apuntaría a ese ticket; el
  asunto queda solo como pista para el agente.
- **Firmas personales por agente:** cada agente mantiene la suya, aparece el correo personal y se pierde la
  uniformidad; los campos inteligentes dan lo mismo sin esos riesgos.
- **Remitente con el correo personal del agente:** las respuestas del cliente saldrían de Tasuke.

## Actualización (2026-10-19): el solicitante que también es agente

Decisión del responsable de producto, a partir del piloto. Una persona que también es agente puede abrir un ticket por
correo como cualquier cliente: el ticket nace con su propio contacto como solicitante. Con la regla del «Remitente
interno», cada respuesta suya en ese hilo se guardaba como nota interna de ese agente, o el correo quedaba en
cuarentena cuando su rol no le permite ver el ticket, y su propia conversación se cortaba.

Desde esta actualización, con el ticket encontrado y el remitente autenticado, el orden es:

1. **El solicitante gana:** si la dirección del remitente es la del contacto del ticket (comparadas normalizadas,
   [ADR-0032](0032-contactos-resolucion-y-administracion.md)), el correo entra como mensaje del cliente de ese contacto,
   aunque esa dirección sea la de un agente activo.
2. **Remitente interno:** si no, un agente activo de la organización deja una nota interna, como antes. Vale también
   para un agente que está en To/Cc de un correo aceptado del cliente pero no es el solicitante: un especialista que
   responde a todos desde su casilla sigue dejando una nota. Precisión sobre lo construido: si la política rechaza la
   nota, el correo no se ignora en silencio sino que queda en cuarentena, con un log sin datos personales, para que se
   pueda revisar. Reemplazado por [ADR-0150](0150-correo-de-un-agente-en-el-hilo-de-un-ticket.md) §1: respuesta pública si
   el cliente recibió el correo, nota si no, sin la política del panel.
3. **Persona en copia:** si no, quien está en To/Cc de un correo aceptado del cliente agrega un mensaje del cliente con
   su propio contacto.

Un remitente no autenticado y la repetición de un `Message-ID` siguen igual. Queda fuera, sin construir: abrir desde el
panel o Slack un ticket en nombre de un cliente real (pregunta abierta de
[ADR-0033](0033-creacion-de-tickets-desde-slack.md)).
