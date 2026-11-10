# ADR-0106: Resincronización de los comentarios ya importados desde Zendesk

- Estado: Aceptada (2026-11-09)
- Implementación: Completa
- Decidida por: el dueño del producto, el 2026-11-09. Descartó borrar los tickets y volver a importarlos, y eligió
  resincronizar los comentarios ya importados (pregunta abierta 1 de ADR-0105). En la misma fecha decidió que la
  corra un operador por línea de comandos, por ser un arreglo de una sola vez (punto 1); que solo entren los tickets
  que nadie respondió en Tasuke (punto 2), y que sea silenciosa para los agentes (punto 6).
- Fecha: 2026-11-09
- Resuelve: la pregunta abierta 1 de [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md)
  (tickets ya importados)
- Modificada por: [ADR-0109](0109-recuperacion-de-los-archivos-de-los-comentarios-importados-desde-zendesk.md) (§4: con
  `--files`, un mensaje ya resincronizado se vuelve a revisar y se descargan los archivos que le faltan)
- Relacionada con: [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (§1: el comando `import zendesk`; §2: un
  ticket ya respondido en Tasuke no se vuelve a tocar; §8: adjuntos y retención),
  [ADR-0079](0079-importacion-desde-zendesk-en-el-panel.md) (corridas del panel, que este comando no usa),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (un ticket cerrado no cambia),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (formatos del cuerpo)

## Contexto

ADR-0105 corrigió cómo se importa un comentario de Zendesk: normaliza el espacio en blanco, toma el texto de
`plain_body`, `html_body` o `body`, pide las imágenes en línea y las muestra en su lugar. Los tickets importados antes de
ese cambio siguen con los cuerpos viejos y sin esas imágenes, porque una nueva pasada de importación solo suma los
comentarios que faltan y nunca reescribe un mensaje que ya existe (`ImportHistoricalTicket.refresh`).

Borrar esos tickets y volver a importarlos no es una opción:
- Tasuke no tiene cómo borrar un ticket. Hacerlo a mano en la base deja datos huérfanos (mensajes, archivos,
  conversaciones de correo, tareas de SLA, eventos).
- El ticket reimportado tendría otro número, y el hilo de correo con el cliente se cortaría.

### Lo que existe en el código (2026-11-09)
- `ZendeskTicketSource.ticketById` vuelve a leer un ticket por su id de Zendesk y entrega sus comentarios con el
  cuerpo y la disposición de ADR-0105, cada uno con su id de Zendesk.
- Un ticket importado guarda `externalId = zendesk:<ticketId>` y cada mensaje importado `externalId = zendesk:<commentId>`.
- El cuerpo de un mensaje no se edita nunca, salvo cuando vence un archivo (`Message.forgetFiles`, ADR-0072). Esa
  reescritura no registra un evento del mensaje y el extracto del ticket la sigue (`excerptFollows`).
- Un adjunto guardado no recuerda su id de Zendesk.

## Decisión

### 1. Un comando del operador: `import zendesk --resync`
- Es una variante del comando de ADR-0078 §1, con la misma conexión: las variables `ZENDESK_*` y el archivo de mapeo.
  No usa el token guardado en el panel ni crea una corrida del panel, así que nunca cuenta como una importación
  completa ni mueve el cursor del corte final (ADR-0079).
- Tiene modo de prueba (`--dry-run`): lee Zendesk y calcula qué cambiaría, sin descargar archivos ni escribir nada.
- Escribe un reporte (`--report <archivo>`) con una línea por ticket: su id de Zendesk, su número en Tasuke, el
  resultado, cuántos mensajes se reescribieron y cuántas imágenes se agregaron. También lista los archivos que no se
  guardaron, con su motivo. Igual que el reporte de ADR-0078, solo lleva ids, códigos, cantidades y nombres de archivo:
  nunca una dirección, un asunto ni un cuerpo.
- El actor es `SYSTEM` con motivo `import`. Respeta el límite de pedidos por minuto de la cuenta, como una importación.

### 2. Qué tickets entran
Un ticket importado desde Zendesk entra solo si cumple las mismas condiciones con las que una nueva pasada lo
actualizaría:
- **nadie escribió en él desde Tasuke**: todos sus mensajes son importados. Si hay una respuesta o una nota escrita en
  Tasuke, queda fuera (`answered_in_tasuke`) y no se toca nada (ADR-0078 §2);
- no está cerrado, en triage ni descartado (`not_modifiable`; ADR-0035).

Las dos condiciones se vuelven a comprobar dentro de la misma transacción que escribe, por si un agente respondió
mientras tanto.

### 3. Qué se reescribe
- Solo el cuerpo y el formato de los mensajes importados, y sus imágenes en línea. Nunca el estado, la prioridad, el
  asignado ni los demás datos del ticket.
- Cada mensaje se empareja con su comentario por el id de Zendesk. El cuerpo nuevo se calcula igual que en una
  importación nueva (ADR-0105 §1 a §4), y las imágenes en línea del comentario se descargan y quedan como adjuntos del
  mensaje.
- Un mensaje se reescribe solo si cambia algo: el cuerpo, el formato o las imágenes. Los archivos que el mensaje ya tenía
  cuentan para el límite de archivos y de tamaño del mensaje.
- El extracto del ticket sigue al primer mensaje, como cuando vence un archivo.

### 4. Cada mensaje se resincroniza una sola vez
- Un mensaje guarda con qué versión del importador se escribió su cuerpo. Los importados antes de ADR-0105 no tienen
  versión y cuentan como la primera; una importación nueva y una resincronización escriben la segunda.
- La resincronización solo toma los mensajes de una versión anterior. Volver a correrla, o reintentar después de un
  corte, no descarga las imágenes otra vez ni duplica adjuntos.

### 5. Lo que falta en Zendesk
- Un comentario que ya no está en Zendesk deja su mensaje como está: el reporte lo anota y una corrida posterior lo
  vuelve a intentar.
- Un ticket que ya no está en Zendesk queda igual y figura en el reporte.
- Si en Zendesk se redactó parte de un comentario después de importarlo, el cuerpo nuevo trae esa redacción.

### 6. Es silenciosa para los agentes
- No registra eventos en los mensajes ni en los tickets, igual que la importación (ADR-0078 §2). Ninguna integración,
  notificación ni automatización reacciona.
- El registro de lo que cambió es el reporte del operador.

### 7. Retención y datos personales
- Las imágenes nuevas cuentan su retención desde que se guardan, como en una importación (ADR-0078 §8).
- La regla de oro 7 no cambia: una imagen es un adjunto y nunca se sube a una integración.

## Consecuencias
- Los tickets importados antes de ADR-0105 que nadie respondió en Tasuke quedan iguales a uno importado hoy.
- Los que ya se respondieron en Tasuke conservan sus cuerpos viejos. Mientras Zendesk siga disponible, sus imágenes se
  pueden ver allá.
- Hace falta una conexión con Zendesk que funcione. Después de «Terminar migración», el operador usa las variables de
  entorno del comando, no el token del panel.
- Los mensajes guardan la versión del importador: un campo nuevo y opcional, sin migración de datos.
