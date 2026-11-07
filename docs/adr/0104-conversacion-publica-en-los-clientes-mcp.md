# ADR-0104: Conversación pública de los tickets en los clientes MCP

- Estado: Propuesta
- Implementación: Pendiente (propuesta sin aceptar)
- Decidida por: pendiente de aceptación. El dueño del producto decidió el 2026-11-07 la dirección: enmendar la regla de
  oro 7 solo para los clientes MCP, en los términos de este ADR, punto por punto; este ADR propone cómo.
- Fecha: 2026-11-07
- Modifica a: la regla de oro 7 de `CLAUDE.md` (**solo al aceptarse este ADR**; hasta entonces la regla vigente no
  cambia), [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§3: «hechos, nunca texto escrito por
  personas», y la pregunta abierta 2, que descartó el texto de los mensajes públicos) y
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§1: una cuarta herramienta; pregunta abierta 3: el texto en
  `search_tickets`)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (`TENANT_ADMIN`, `PRODUCT_ADMIN`),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones), [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (precedente de un interruptor de contenido; §6:
  reemplazo del correo y del teléfono), [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (búsqueda de texto),
  [07](../07-requisitos-no-funcionales.md) (registro de terceros), [12](../12-modelo-de-producto.md) (IA local)

## Contexto
[ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) §3 decidió que el MCP devuelve **hechos, nunca texto
escrito por personas**: el agente sabe en qué está un ticket y si algo lo bloquea, pero no puede leer la conversación.
La pregunta abierta 2 de ese ADR descartó devolver el texto de los mensajes públicos porque exigía cambiar la regla de
oro 7 y que lo procese el LLM de un tercero. [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) suma Claude como
cliente y deja abierta (pregunta 3) la búsqueda de texto en `search_tickets`.

El 2026-11-07 el dueño del producto decidió que la conversación pública **sí** puede llegar a los clientes MCP, con
control por producto y sin tocar lo interno. Preguntar a la IA «qué pidió el cliente» o «qué le respondimos» es el caso
que los hechos no cubren.

Lo que ya existe y este ADR respeta:

| Pieza | Hoy | Fuente |
|---|---|---|
| Regla de oro 7 | El texto escrito por personas llega solo a canales internos de Slack | `CLAUDE.md`, ADR-0070 §10 |
| Regla de oro 2 | Lo `INTERNAL` nunca sale por un canal del cliente ni por un canal `external` | `CLAUDE.md` |
| Salida del MCP | Hechos y el asunto de trabajo; nunca correo, teléfono, adjuntos ni sus nombres | ADR-0077 §3 |
| Reemplazo exacto | El correo y el teléfono exactos del contacto se reemplazan en el texto publicado | ADR-0070 §6 |
| Interruptor de contenido | Uno por organización, apagado por defecto, solo `TENANT_ADMIN`, con auditoría | ADR-0070 §5 y §8 |
| Búsqueda de texto | Asunto, extracto y número; cuerpos de los mensajes `PUBLIC` **e `INTERNAL`**; nombre del contacto | ADR-0082 §6 |
| Clientes MCP | Lista `mcpClients` en `integration_settings`, apagada por defecto | ADR-0103 §6 |

## Decisión
**En una línea:** los mensajes **públicos** de la conversación de un ticket pueden llegar a un cliente MCP habilitado
en la organización, solo en los productos que encienden la conversación, por una herramienta nueva; lo `INTERNAL` y el
diálogo de la derivación nunca salen. Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Regla de oro 7 | Se enmienda solo para los clientes MCP, al aceptarse (punto 1) |
| Lo que nunca sale | Contenido `INTERNAL` y diálogo de la derivación (punto 2) |
| Alcance de tickets | Sin cambios: los del agente, con los mismos casos de uso (punto 3) |
| Protecciones | Correo y teléfono reemplazados, sin adjuntos, sin texto en registros, resultados acotados (punto 4) |
| Herramienta | `get_ticket_conversation`, aparte de `get_ticket` (punto 5) |
| Búsqueda | Asunto, número y nombre del contacto siempre; cuerpos públicos solo con la conversación encendida; notas internas nunca (punto 6) |
| Quién la enciende | Interruptor por producto; `TENANT_ADMIN` siempre; `PRODUCT_ADMIN` si la organización lo permite (punto 7) |
| Aviso de tercero | Al encenderla, y en el registro de terceros de la versión alojada (punto 8) |

### 1. Enmienda de la regla de oro 7, solo para los clientes MCP
- **Decisión:** los mensajes públicos de la conversación de un ticket (mensajes del cliente y respuestas, con
  `visibility: PUBLIC`) pueden llegar a un cliente MCP habilitado para la organización
  ([ADR-0103](0103-servidor-mcp-para-varios-clientes.md) §6), solo en los productos que tienen la conversación encendida
  (punto 7). Ninguna otra integración cambia: Slack, Linear y los avisos internos siguen como dice ADR-0070.
- **Redacción propuesta** de la regla de oro 7 en `CLAUDE.md`, que se aplica **solo al aceptarse este ADR**:

> 7. Integrations receive minimal personal data. The customer's email and phone never appear in what Tasuke Desk composes
>    for Slack messages, Linear issues or internal notifications, whatever the configuration. Text written by people
>    reaches only internal Slack channels: ticket messages as today, and escalation dialogue only when the organization
>    turns on message content in integrations (ADR-0070). The one other destination is an MCP client enabled for the
>    organization: it may receive the public messages of a ticket's conversation, only for products where the
>    conversation is turned on, with the customer's exact email and phone replaced, and never internal content or
>    escalation dialogue (ADR-0104). Attachments are never uploaded to an integration; at most their file names, linking
>    to the ticket in the panel.

- **Razón:** el agente ya lee esa conversación en el panel; el cliente MCP lee como él. Lo que cambia es que el texto
  sale hacia el LLM de un tercero, y por eso se decide por producto, se avisa y se audita.

### 2. Nunca contenido `INTERNAL` ni el diálogo de la derivación
- **Decisión:** las notas internas del ticket y todo contenido `INTERNAL` **nunca** salen por el MCP, se encienda lo que
  se encienda. La regla de oro 2 no cambia.
  - El **diálogo de la derivación** (motivos, resúmenes, preguntas, respuestas, textos de cierre y notas de la
    derivación) tampoco sale: no es parte de la conversación pública del ticket, sino trabajo interno entre la mesa de
    ayuda y los equipos (ADR-0055). La configuración de ADR-0070 no lo cambia para el MCP.
  - `get_ticket` sigue devolviendo la derivación como hechos (ADR-0077 §3).
- **Razón:** el MCP no sabe dónde termina la respuesta de la IA (ADR-0077 §3); lo interno no puede depender de eso.

### 3. Alcance de los tickets: sin cambios
- **Decisión:** el agente ve solo los tickets de sus productos, por los mismos casos de uso y políticas que el panel
  (ADR-0077 §1). Un ticket que no puede leer devuelve el mismo resultado fijo que «no existe».
- **Razón:** la conversación es un dato más del ticket; no hace falta otra regla de visibilidad.

### 4. Protecciones que se mantienen
- **Decisión:**
  - **Correo y teléfono:** las apariciones exactas del correo y del teléfono del contacto del ticket se reemplazan por
    «[correo del cliente]» y «[teléfono del cliente]» en todo texto que sale (ADR-0070 §6), en el lector del lado de
    ticketing y contactos, antes de que llegue al adaptador `mcp`.
  - **Adjuntos:** nunca se envían; a lo sumo sus nombres (escapados, hasta 100 caracteres cada uno, hasta 10 y «y N
    más», como ADR-0070 §2), con el enlace al ticket en el panel. El nombre de un archivo se trata como texto escrito
    por una persona (ADR-0049).
  - **Registros y trazas:** nunca contienen el texto de un mensaje ni el texto buscado (ADR-0077 §10, ADR-0082).
  - **Resultados acotados:** cada herramienta conserva un tope fijo (punto 5).
- **Razón:** son las mismas redes de seguridad que ya protegen a Slack; el MCP no necesita otras.

### 5. Herramienta nueva: `get_ticket_conversation` *(propuesto)*
- **Decisión:** una cuarta herramienta, aparte de `get_ticket`, declarada con `title` y `readOnlyHint: true`
  (ADR-0103 §1).

| Aspecto | Decisión |
|---|---|
| Argumento | Número del ticket (`IBU-1042`), esquema cerrado en `packages/contracts` |
| Mensajes | Los **20** públicos más recientes *(propuesto)*, en orden cronológico; solo mensajes del cliente y respuestas **entregadas** (regla de oro 4: una respuesta en la ventana para deshacer todavía no es parte de la conversación) |
| Cada mensaje | Tipo de autor (`CUSTOMER` o `AGENT`), fecha y hora, texto recortado a **2.000 caracteres** *(propuesto)* con la marca «(continúa en Tasuke Desk)», nombres de adjuntos (punto 4) |
| Además | Cuántos mensajes públicos anteriores no se incluyen y el enlace al ticket en el panel (`PUBLIC_URL`) |
| Tamaño | Como máximo unos 40 000 caracteres de texto: del orden de 10 000 a 13 000 tokens (estimación), por debajo de los 25 000 tokens de Claude Code y de los 150 000 caracteres de Claude (ADR-0103, «Lo verificado») |

  - **Visibilidad en `tools/list`:** la herramienta solo se lista para un agente cuando el cliente está habilitado en la
    organización **y** al menos uno de sus productos tiene la conversación encendida.
  - **Producto apagado:** para un ticket de un producto con la conversación apagada, devuelve el mismo resultado fijo de
    «no disponible», sin decir si el ticket existe.
  - **Caso de uso:** lee con la vista del agente de `GetTicket` filtrada a `PUBLIC` en el lado de ticketing, nunca en el
    adaptador; la política comprueba el interruptor del producto y el cliente habilitado.
- **Razón:** una herramienta aparte deja `get_ticket` igual para todos y hace visible, en el consentimiento y en la
  lista de herramientas, que existe una que lee texto.

### 6. Campos de `search_tickets`
- **Decisión:** `search_tickets` gana un argumento de texto que usa la búsqueda de
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md), con estos campos:

| Campo | Cuándo se busca |
|---|---|
| Asunto y número | Siempre |
| Nombre del contacto | Siempre: ya está en la salida, buscarlo no revela nada nuevo |
| Cuerpos de los mensajes públicos (y el extracto del primer mensaje, que sale de uno) | Solo en los productos con la conversación encendida |
| Notas internas | **Nunca** |

  - **Por qué nunca las notas internas:** la búsqueda se volvería un oráculo sobre el contenido `INTERNAL`. Si un agente
    busca una palabra que solo aparece en una nota interna, los tickets que coinciden la revelan, aunque el resultado no
    muestre el texto. En el panel eso no importa (quien busca ya ve las notas, ADR-0082 §6); en el MCP, la pregunta y la
    lista de coincidencias pasan por el LLM de un tercero.
  - **Por qué los cuerpos públicos solo con la conversación encendida:** por el mismo oráculo, buscar en cuerpos de un
    producto apagado revelaría texto que ese producto no dejó salir.
  - **Requisito de implementación:** el puerto `TicketSearch` de ADR-0082 tiene que poder restringir por consulta los
    campos y la visibilidad (sin `INTERNAL`; cuerpos públicos solo de una lista de productos). Hoy el índice de los
    mensajes cubre los cuerpos `PUBLIC` e `INTERNAL` (ADR-0082 §6, fase B), y la búsqueda del panel sigue igual.
- **Razón:** resuelve la pregunta abierta 3 de ADR-0103 sin abrir un canal nuevo para lo interno.

### 7. Quién la enciende
- **Decisión:**
  - **Interruptor por producto**, «Conversación en los clientes MCP» *(propuesto)*, apagado por defecto.
  - `TENANT_ADMIN` puede encenderlo o apagarlo siempre, en cualquier producto.
  - En la configuración del MCP de la organización, `TENANT_ADMIN` decide si los `PRODUCT_ADMIN` pueden encenderlo o
    apagarlo en sus propios productos: una marca de la organización, apagada por defecto.
  - Si `TENANT_ADMIN` retira ese permiso, los productos ya encendidos quedan como están; solo cambia quién puede
    cambiarlos.
  - Si un cliente MCP se deshabilita en la organización, ninguna conversación sale por ese cliente, aunque el producto
    la tenga encendida. Encender un producto sin clientes habilitados no tiene efecto hasta habilitar uno.
  - Las políticas viven en los casos de uso, `ConfigureProductMcpConversation` y `ConfigureMcpConversationDelegation`
    *(propuestos)*, nunca en la interfaz (regla de oro 9, [ADR-0017](0017-roles-y-permisos.md)).
- **Auditoría:** cada cambio emite un evento con el actor (ADR-0021):
  - `products.mcp-conversation-configured` *(propuesto)* con `{ productId, enabled }`.
  - `installation.mcp-conversation-delegation-configured` *(propuesto)* con `{ productAdminsMayConfigure }`.
- **Dónde se guarda** (campos aditivos: staging tiene datos y ningún documento existente cambia de forma):
  - En el documento del producto (`products`), `mcpConversation: boolean` *(propuesto)*: sin el campo, apagado.
  - En `integration_settings` (ADR-0070 §8), `mcpConversationByProductAdmins: boolean` *(propuesto)*: sin el campo,
    apagado.
- **Razón:** la conversación es del producto y quien lo administra la conoce mejor; la organización decide si delega
  esa decisión, porque responde por la salida de datos hacia terceros.

### 8. Aviso de tercero
- **Decisión:** al encender la conversación en un producto, el panel muestra un aviso fijo: el texto de la conversación
  lo procesa el LLM de un tercero (Anthropic o Slack, según los clientes habilitados) y su retención no está verificada
  (ADR-0103, pregunta abierta 4). Al habilitar después un cliente nuevo, el aviso de ADR-0103 §6 menciona además los
  productos con la conversación encendida.
  - **Versión alojada:** el registro de terceros que procesan datos ([07](../07-requisitos-no-funcionales.md)) anota que
    el texto de la conversación pública llega a ese proveedor.
- **Razón:** quien enciende la salida tiene que saber a quién llega; la promesa de IA local de
  [12](../12-modelo-de-producto.md) sigue siendo sobre la IA que opera Tasuke Desk.

## Consecuencias
- Los agentes pueden preguntar a la IA qué pidió el cliente y qué se le respondió, sin abrir el panel, en los productos
  que lo deciden.
- **Texto escrito por el cliente sale de Tasuke** hacia un LLM externo, bajo la retención del proveedor, que no está
  verificada.
- **Más riesgo de prompt injection:** el texto lo escribe el cliente, no un agente. Está acotado porque ninguna
  herramienta de Tasuke escribe, pero un mensaje puede inducir al LLM a usar otro servidor MCP que el agente tenga
  conectado (por ejemplo, uno que envía correos). Tasuke no lo puede impedir; el aviso del punto 8 y el consentimiento
  de ADR-0103 §7 lo dicen.
- La lista de herramientas depende del agente; un cliente que guarde la lista puede ofrecer la herramienta después de un
  apagado, y la llamada responde «no disponible».
- `TicketSearch` gana una restricción de campos y visibilidad por consulta; la búsqueda del panel no cambia.
- La regla de oro 7 cambia de redacción al aceptarse, y ADR-0077 §3 queda con una excepción.

## Rollout
Después de los slices de [ADR-0103](0103-servidor-mcp-para-varios-clientes.md):
1. **Slice 1:** interruptor por producto, marca de delegación, políticas, eventos y aviso de tercero.
2. **Slice 2:** `get_ticket_conversation` y su visibilidad en `tools/list`.
3. **Slice 3:** restricción de campos y visibilidad en `TicketSearch` y el texto en `search_tickets`.

## Fuera de alcance
- Notas internas y todo contenido `INTERNAL`.
- El diálogo de la derivación.
- El contenido de los adjuntos.
- Herramientas que escriben.
- Una elección por agente: el agente no puede apagar la conversación solo para sí (puede revocar el cliente, ADR-0103
  §7).

## Alternativas consideradas
- **Un solo interruptor por organización, como ADR-0070:** más simple, pero la conversación es del producto y algunos
  productos tienen datos más sensibles que otros.
- **Solo `TENANT_ADMIN`:** obliga a pasar por la organización para algo que conoce el administrador del producto.
- **`PRODUCT_ADMIN` siempre:** quita a la organización la decisión sobre una salida de datos a terceros.
- **El texto dentro de `get_ticket`:** cambia una herramienta que hoy es igual para todos y esconde que se lee texto.
- **Buscar en todos los cuerpos:** las notas internas y los cuerpos de productos apagados se revelarían por las
  coincidencias (punto 6).

## Preguntas abiertas
1. **Número de mensajes y largo del recorte:** 20 mensajes y 2.000 caracteres son una propuesta; se ajustan en el spike
   con conversaciones reales.
2. **Slackbot frente a Claude.** ADR-0077 §3 razonó que una respuesta de Slackbot puede terminar en un canal `external`.
   Lo `INTERNAL` no sale de todos modos (punto 2); lo que queda es que texto público del cliente termine en un canal
   `external` de Slack. Falta decidir si Slackbot se trata distinto de Claude (por ejemplo, un interruptor por cliente o
   dejar a Slackbot sin conversación).
