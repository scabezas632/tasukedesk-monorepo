# ADR-0138: Descripción del ticket en el hilo de Slack

- Estado: Aceptada (2026-12-03)
- Implementación: Pendiente (aceptada el 2026-12-03, en implementación)
- Decidida por: el dueño del producto. El 2026-12-03 notó que «no se ve la descripcion del ticket en slack» y
  eligió que aparezca como la primera respuesta del hilo, con las mismas reglas que los mensajes posteriores del
  cliente, y que también la lleven los hilos que se abren más tarde (ver «Decisiones ya tomadas»). La aceptó ese mismo
  día.
- Fecha: 2026-12-03
- Modifica a: [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (tabla de «Contexto» y §7: el
  primer mensaje del cliente también se refleja) y la descripción del hilo en [06](../06-integraciones.md)
- Relacionada con: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§8: el hilo de cada ticket),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§2: el reflejo omite la firma),
  [ADR-0118](0118-campos-personalizados-del-ticket.md) (§12: campos del padre),
  [ADR-0137](0137-tablas-del-correo-entrante-en-columnas.md) (tablas del correo en columnas)

## Contexto

El hilo de Slack de un ticket muestra todo lo que el cliente escribe **después** de abrirlo, pero nunca lo que escribió
para abrirlo. Quien sigue el canal ve el número, el asunto y el cliente, y para saber qué pidió tiene que ir al panel.

### Lo que hay hoy en el código

- **El padre del hilo** lleva número, asunto de trabajo, contacto, empresa, estado, los campos personalizados
  compartidos y el enlace al panel; en un canal `external`, solo número, estado y enlace
  (`apps/api/src/slack/application/post-slack-thread-update.ts:340-357`,
  `apps/api/src/slack/infrastructure/threads/mrkdwn-thread-composer.ts:187-199`). Así lo describe la tabla de
  «Contexto» de ADR-0070.
- **El primer mensaje no anuncia nada.** `Message.openingMessage` no registra `customer-message-added`: lo nombra el
  evento `ticket-opened` (`apps/api/src/ticketing/domain/message.ts:516-530`). El manejador de Slack convierte
  `ticket-opened` en `OPENED`, que solo abre el hilo
  (`apps/api/src/slack/infrastructure/messaging/slack-thread-events.handler.ts:124`,
  `post-slack-thread-update.ts:129`).
- **Los mensajes posteriores** (`CUSTOMER_MESSAGE`) se reflejan como respuesta del hilo en el canal del producto o de
  triage: «:speech_balloon: Nombre escribió:» y el texto citado, escapado, hasta 3.000 caracteres
  (`MAX_MIRRORED_CHARACTERS`), sin la firma detectada (ADR-0073 §2), con el correo y el teléfono exactos del contacto
  reemplazados (ADR-0070 §6), y los adjuntos por nombre o por cantidad (ADR-0070 §2)
  (`post-slack-thread-update.ts:384-396`). En un canal `external`, solo el hecho, sin texto. Nunca en el hilo del
  equipo especialista (ADR-0070 §7).
- **El hilo se abre una vez por canal**, con el primer aviso que no lo encuentra: la apertura del ticket, la
  clasificación desde triage (abre el hilo del producto) o cualquier aviso posterior si Slack se conectó después
  (`post-slack-thread-update.ts:93-131`). Una respuesta que Slack no confirma no se repite: se pierde con un aviso en
  el registro.

## Decisiones ya tomadas

1. (2026-12-03) La descripción aparece en el hilo de Slack **como su primera respuesta, con las mismas reglas que los
   mensajes posteriores del cliente**: solo en canales internos, hasta 3.000 caracteres y sin la firma.
2. (2026-12-03) **Todo hilo de producto o de triage empieza con la descripción**, también los que se abren más tarde:
   el del producto al clasificar un ticket desde triage y el primero después de conectar Slack (§3).

## Decisión

### 1. Qué se publica

Una respuesta en el hilo con el primer mensaje del ticket, igual que un `CUSTOMER_MESSAGE`: el mismo encabezado
(«:speech_balloon: Nombre escribió:»), el texto citado y escapado, el mismo corte, sin la firma detectada, con el correo
y el teléfono del contacto reemplazados, y los adjuntos por nombre mientras la organización muestre el contenido de los
mensajes (si no, su cantidad). Se lee por el mismo camino que los mensajes posteriores (`TicketDigests.messageOf`), así
que las reglas no pueden separarse.

### 2. Dónde

En los hilos donde hoy se reflejan los mensajes del cliente: el del canal del producto y el de triage. Nunca en el
hilo del equipo especialista (ADR-0070 §7). En un canal `external` no se publica nada: el padre ya dice que hay un
ticket, y «el cliente escribió» sin texto no agrega nada (regla de oro 2).

### 3. Cuándo

Cuando se abre el hilo del ticket en un canal del producto o de triage, justo después del padre. Eso pasa al abrir el
ticket, al clasificarlo desde triage (el equipo del producto nunca vio el hilo de triage) y con el primer aviso
después de conectar Slack («Decisiones ya tomadas», 2).

### 4. Una sola vez

Se publica una vez por hilo y, como cualquier respuesta, nunca se repite a ciegas: si Slack no confirma, se pierde con
un aviso en el registro, y el panel sigue teniendo el ticket entero. La implementación decide cómo encadenarla al padre
(por ejemplo, un aviso propio con el id del primer mensaje). Si otro aviso del mismo ticket se publica antes, la
descripción puede quedar segunda: es aceptable.

### 5. Lo que no cambia

- El padre del hilo: los mismos datos y botones. La descripción no va en el padre (alternativa B).
- Los mensajes posteriores, las notas, las respuestas entregadas y los pasos de la derivación.
- Los tickets que ya tienen hilo no reciben la descripción: el cambio aplica a los hilos que se abran después del
  despliegue.
- Los tickets importados ([ADR-0078](0078-importador-de-tickets-desde-zendesk.md)) siguen sin hilo.

### 6. Documentación

Al implementarse, la tabla de «Contexto» de ADR-0070 y su §7 suman la descripción, y
[06](../06-integraciones.md) dice que el hilo empieza con ella.

## Alternativas consideradas

### B. La descripción en el padre

El padre es un bloque `section` de 3.000 caracteres que ya comparte el asunto, el cliente y los campos
(`MAX_SECTION_CHARACTERS`); la descripción quedaría muy recortada. Además, el padre se vuelve a componer y se edita
cuando cambian los campos (ADR-0118 §12), y lleva los botones de la mesa de ayuda. Separarla en una respuesta deja el
padre como está.

### C. Solo un extracto

Las primeras líneas en el padre o en una respuesta. Ahorra espacio, pero obliga a decidir dónde cortar, y los mensajes
posteriores ya se publican enteros hasta 3.000 caracteres: dos reglas distintas para el mismo tipo de texto.

### D. No cambiar

En Slack se ve el asunto y el enlace, y la descripción se lee en el panel. Descartada el 2026-12-03 («Decisiones ya
tomadas», 1).

## Consecuencias

- El hilo se entiende sin abrir el panel.
- Un mensaje más por ticket en cada hilo de producto y de triage, como respuesta (no aparece suelto en el canal).
- Más texto escrito por personas en Slack, el mismo que ya llega con los mensajes posteriores; la regla de oro 7 lo
  permite en canales internos.
- Con ADR-0137, una tabla de la descripción llega a Slack como texto con espacios (su pregunta sobre Slack
  alcanza también a la descripción).

## Preguntas abiertas

Ninguna.

## Fuera de alcance

- Los hilos del equipo especialista (ADR-0070 §7).
- Los canales `external`.
- Publicar la descripción en los hilos que ya existen.
- Linear ([ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) decide lo suyo).
