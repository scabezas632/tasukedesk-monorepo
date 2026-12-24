# ADR-0167: El historial que trae un correo, como conversación

- Estado: Aceptada (2026-12-24)
- Implementación: Completa
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24: pidió «que se pueda mostrar el historial de la cadena en el mismo ticket
  en modo de conversación y no en un archivo adjunto que es dificil de leer» y aprobó el boceto de la sección «Historial
  del correo».
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§6: el historial citado se separa en mensajes y el cuerpo puede salir del
  HTML), [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§2: la firma se busca antes del historial, y el reflejo
  en Slack omite el historial de una respuesta)
- Relacionada con: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (qué texto llega a un asistente),
  [ADR-0137](0137-tablas-del-correo-entrante-en-columnas.md) (el cuerpo que sale del HTML)

**En resumen:** cuando un correo trae una cadena anterior, el panel muestra cada mensaje citado con su autor, su fecha y su
texto, del más antiguo al más nuevo, encima del mensaje que llegó. El cuerpo guardado no cambia.

## Contexto

Un cliente suma la casilla de soporte a una conversación que ya existía. El correo trae la cadena completa en su texto, pero
el ticket la mostraba como un bloque plegado, y a veces ni eso: Outlook separa el historial con una línea de guiones bajos,
que se tomaba por el inicio de la firma, así que toda la cadena quedaba detrás de «Firma». Lo único legible era el adjunto
con el HTML original.

## Decisión

### 1. Los mensajes citados son marcas sobre el cuerpo

Al recibir el correo, el adaptador reconoce dos formas: la línea «El …, X escribió:» sobre una cita con `>` (Gmail, Apple
Mail, Thunderbird) y el bloque «De / Enviado / Para / Asunto» (Outlook y los reenvíos), en español, inglés, portugués,
francés y alemán, y también cuando están anidados. Por cada mensaje guarda posiciones en `email.quotedMessages`: dónde
empieza y termina, dónde empieza su texto, su nivel de cita, y qué parte del cuerpo dice el autor y la fecha.

- Son solo números: no se copia ningún nombre ni dirección fuera del cuerpo.
- Las marcas cubren el cuerpo desde el primer mensaje citado hasta el final, y son 50 como máximo.
- La fecha se muestra como la escribió el correo. No se interpreta: cada programa usa su idioma y su zona horaria.
- Un mensaje citado no es un mensaje del ticket: no crea contactos, no cuenta en las métricas y no se puede responder.

### 2. Dónde empieza el historial

- En una **respuesta**, `quoteStart` pasa al inicio del primer mensaje citado, con su línea separadora.
- En un **reenvío**, `quoteStart` queda como estaba: lo reenviado es el contenido del correo, no el historial de una
  respuesta. Lo dice el título sobre lo reenviado («Forwarded message»), el asunto (`RV:`, `FW:`, `Fwd:`, `ENC:`, `TR:`, `WG:`;
  Outlook no lo dice en otro lugar) o que no haya texto propio antes. Se guarda en `email.forwardsQuoted`.
- En ambos casos, la firma se busca solo en el texto propio, antes del historial.

### 3. El cuerpo sale del HTML si solo el HTML separa la cadena

Si en la parte `text/plain` no se reconoce ningún mensaje citado y en el HTML sí, el cuerpo se toma del HTML, con sus
imágenes en su lugar, como ya hace ADR-0137 con las tablas.

### 4. Qué sale del ticket

- **Respuesta:** el historial no va a Slack, ni a Linear, ni a un asistente. Linear y los asistentes ya cortaban en
  `quoteStart`. Slack mostraba la cita de Gmail y, por el error de la firma, no la de Outlook; desde ahora omite ambas. Slack
  corta en el primer mensaje separado, no en `quoteStart`: lo que el cliente responde entre las líneas de una cita sigue. Es
  lo que ADR-0073 §2 buscaba («Slack muestra solo lo que escribió el cliente») y reduce los datos de terceros que salen.
- **Correo de un agente que responde al cliente** ([ADR-0150](0150-correo-de-un-agente-en-el-hilo-de-un-ticket.md) §5): el cliente ya
  no recibía la cita; ahora tampoco el historial de Outlook.
- **Reenvío:** lo reenviado sigue saliendo como antes, ahora sin la firma de quien reenvía.

### 5. Si no se puede separar, nada cambia

Una cita con respuestas entre sus líneas, una cita sin autor o un formato desconocido no llevan marcas: se ven como siempre.
Si debajo hay mensajes que sí se separan, solo esos van al historial. Si una marca no calza con el cuerpo, se descartan
todas; nunca se rechaza un correo por ellas. Solo rige para correo nuevo: los mensajes guardados no se vuelven a procesar.

### 6. El panel

La sección «Historial del correo» va encima del mensaje que trajo la cadena. Nace abierta en el mensaje que abrió el ticket y
cerrada en los siguientes, cuyo historial suele estar ya en el ticket. Cada mensaje dice «citado» y la sección aclara que los
autores y las fechas vienen del texto del correo, sin verificar: cualquiera puede escribir una cita falsa.

## Consecuencias

- Quien atiende lee la cadena sin descargar un archivo. El HTML original se sigue guardando como adjunto.
- Un correo de texto simple con HTML puede tener ahora el cuerpo del HTML; las palabras son las mismas.
- Un bloque que imite los encabezados de un correo se puede tomar por un mensaje citado. Para acotarlo se exige remitente y
  fecha, y además una dirección de correo con asunto o destinatario, o bien un asunto con la hora de envío. Un formulario
  «De / Fecha / Asunto» sin hora ni dirección no lo es. El texto completo sigue a la vista en la sección.

## Alternativas consideradas

- **Crear mensajes reales a partir de la cadena:** se descarta porque mostraría como verificado lo que solo es texto, crearía
  contactos y alteraría las métricas y el SLA.
- **Buscar los correos anteriores en la casilla:** no están; la casilla se sumó después.
- **Separar la cadena al mostrarla, en el panel:** repite la lógica en cada cliente y no corrige la firma ni lo que sale a las
  integraciones.
- **Copiar autor, fecha y texto a campos propios:** duplica datos personales que el cuerpo ya tiene.
