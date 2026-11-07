# ADR-0104: Conversación pública de los tickets en los clientes MCP

- Estado: Propuesta
- Implementación: Pendiente (propuesta sin aceptar)
- Decidida por: pendiente de aceptación. El dueño del producto decidió el 2026-11-07 la dirección: enmendar la regla de
  oro 7 solo para los clientes MCP, en los términos de este ADR, punto por punto; este ADR propone cómo. El mismo día
  decidió el permiso por cliente, la excepción de `TENANT_ADMIN` y los mensajes importados (preguntas abiertas 2 a 4).
- Fecha: 2026-11-07
- Modifica a: la regla de oro 7 de `CLAUDE.md` (**solo al aceptarse este ADR**; hasta entonces la regla vigente no
  cambia), [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§3: «hechos, nunca texto escrito por
  personas» y «ni adjuntos ni sus nombres», solo para `get_ticket_conversation`; la pregunta abierta 2, que descartó el
  texto de los mensajes públicos), [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§1: una cuarta herramienta;
  §3: el alcance `mcp:conversation`; §6: el permiso `conversation` de cada cliente; pregunta abierta 3: el
  texto en `search_tickets`), [ADR-0026](0026-sin-autoadministracion-de-roles.md) (excepción acotada: `TENANT_ADMIN`
  enciende o apaga la conversación de un producto sin ser miembro, punto 7) y
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (§6: el índice de los mensajes gana la visibilidad y el producto; la
  búsqueda del MCP no da la señal `truncated`, punto 6)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (`TENANT_ADMIN`, `PRODUCT_ADMIN`),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack es opcional),
  [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (precedente de un interruptor de contenido; §2:
  nombres de adjuntos; §6: reemplazo exacto del correo), [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§2:
  firma y cita del correo del cliente), [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (mensajes importados),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§9: el texto sin marcas de un cuerpo
  `MARKDOWN`), [07](../07-requisitos-no-funcionales.md) (registro de terceros), [12](../12-modelo-de-producto.md) (IA
  local)

## Contexto
[ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) §3 decidió que el MCP devuelve **hechos, nunca texto
escrito por personas**: el agente sabe en qué está un ticket y si algo lo bloquea, pero no puede leer la conversación.
La pregunta abierta 2 de ese ADR descartó devolver el texto de los mensajes públicos porque exigía cambiar la regla de
oro 7 y que lo procese el LLM de un tercero. [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) suma Claude como
cliente; su pregunta abierta 3, la búsqueda de texto en `search_tickets`, se resuelve aquí (punto 6).

El 2026-11-07 el dueño del producto decidió que la conversación pública **sí** puede llegar a los clientes MCP, con
control por producto y sin tocar lo interno. Preguntar a la IA «qué pidió el cliente» o «qué le respondimos» es el caso
que los hechos no cubren.

Lo que ya existe y este ADR respeta (verificado en main, 2026-11-07):

| Pieza | Hoy | Fuente |
|---|---|---|
| Regla de oro 7 | El texto escrito por personas llega solo a canales internos de Slack | `CLAUDE.md`, ADR-0070 §10 |
| Regla de oro 2 | Lo `INTERNAL` nunca sale por un canal del cliente ni por un canal `external` | `CLAUDE.md` |
| Salida del MCP | Hechos y el asunto de trabajo; nunca correo, teléfono, adjuntos ni sus nombres | ADR-0077 §3 |
| Asunto de trabajo | El asunto o, sin asunto, el extracto del primer mensaje | `slack/infrastructure/ticket-digests.ts` |
| Reemplazo exacto | El correo exacto del contacto se reemplaza por «[correo del cliente]» en el texto que llega a Slack. Hoy vive en el contexto de Slack. Los contactos no tienen campo de teléfono | ADR-0070 §6, `ticket-digests.ts`, `contacts/domain/contact.ts` |
| Firma y cita | Slack omite la firma detectada de un correo del cliente (desde `signatureStart`, que va antes de la cita, `quoteStart`); el corte se hace del lado de ticketing | ADR-0073 §2 |
| Autores | `CONTACT`, `AGENT`, `AUTOMATION` (nunca público: una regla solo deja notas internas) e `IMPORTED` (solo el nombre que mostraba en la mesa de origen). Una respuesta entregada tiene `reply.status = SENT` | `ticketing/domain/message.ts` |
| Configurar un producto | `TENANT_ADMIN` no configura un producto del que no es miembro | ADR-0026, `shared/kernel/product-configuration.policy.ts` |
| Búsqueda de texto | Un índice `$text` compuesto de los tickets (número, asunto, extracto, nombre del contacto); cuerpos de los mensajes `PUBLIC` **e `INTERNAL`**; `messages_search` de Atlas indexa solo la organización y el cuerpo, sin la visibilidad; los mensajes no tienen producto propio; tope de 1.000 mensajes candidatos | ADR-0082 §6, `ticket.schema.ts`, `message-search-index.ts`, `mongo-text-ticket-search.ts` |
| Interruptor de contenido | Uno por organización, apagado por defecto, solo `TENANT_ADMIN`, con auditoría | ADR-0070 §5 y §8 |
| Clientes MCP | Lista `mcpClients` en `integration_settings`, apagada por defecto | ADR-0103 §6 |

## Decisión
**En una línea:** los mensajes **públicos** de la conversación de un ticket pueden llegar a un cliente MCP que la
organización habilitó y al que permite recibir la conversación, solo en los productos que la encienden, por una
herramienta nueva con su propio alcance; lo `INTERNAL` y el diálogo de la derivación nunca salen. Los nombres marcados
*(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Regla de oro 7 | Se enmienda solo para los clientes MCP que pueden recibir la conversación, al aceptarse (punto 1) |
| Lo que nunca sale | Contenido `INTERNAL`, mensajes de automatizaciones y diálogo de la derivación (punto 2) |
| Alcance de tickets | Sin cambios: los del agente, con los mismos casos de uso (punto 3) |
| Protecciones | Solo lo que escribió el cliente (sin cita ni firma), texto plano, correo exacto reemplazado fuera del contexto de Slack, nombres de adjuntos acotados, sin texto en registros (punto 4) |
| Herramienta | `get_ticket_conversation`, con el alcance `mcp:conversation` y comprobaciones en orden fijo (punto 5) |
| Búsqueda | Número, asunto de trabajo y nombre del contacto siempre; cuerpos públicos filtrados en la consulta de candidatos; notas internas nunca; sin señal de truncado (punto 6) |
| Quién la enciende | Permiso por cliente y interruptor por producto, los dos apagados por defecto; `TENANT_ADMIN` en cualquier producto (excepción a ADR-0026); `PRODUCT_ADMIN` si la organización lo permite (punto 7) |
| Aviso de tercero | Al encenderla, con un aviso propio para Slackbot por los canales `external` (punto 8) |

### 1. Enmienda de la regla de oro 7, solo para los clientes MCP
- **Decisión:** los mensajes públicos de la conversación de un ticket (punto 5) pueden llegar a un cliente MCP
  habilitado para la organización ([ADR-0103](0103-servidor-mcp-para-varios-clientes.md) §6) **al que la organización
  permite recibir la conversación**, solo en los productos que tienen la conversación encendida (punto 7). Ninguna otra
  integración cambia: Slack, Linear y los avisos internos siguen como dice ADR-0070.
- **Redacción propuesta** de la regla de oro 7 en `CLAUDE.md`, que se aplica **solo al aceptarse este ADR**:

> 7. Integrations receive minimal personal data. The customer's email and phone never appear in what Tasuke Desk composes
>    for Slack messages, Linear issues or internal notifications, whatever the configuration. Text written by people
>    reaches only internal Slack channels: ticket messages as today, and escalation dialogue only when the organization
>    turns on message content in integrations (ADR-0070). The one other destination is an MCP client enabled for the
>    organization that the organization allows to receive the conversation: it may receive the public messages of a
>    ticket's conversation, only for products where the conversation is turned on, with the customer's exact email
>    replaced, and never internal content or escalation dialogue (ADR-0104). Attachments are never uploaded to an
>    integration; at most their file names, linking to the ticket in the panel.

- **Razón:** el agente ya lee esa conversación en el panel; el cliente MCP lee como él. Lo que cambia es que el texto
  sale hacia el LLM de un tercero, y por eso se decide por cliente y por producto, se avisa y se audita.

### 2. Nunca contenido `INTERNAL` ni el diálogo de la derivación
- **Decisión:** las notas internas del ticket y todo contenido `INTERNAL` **nunca** salen por el MCP, se encienda lo que
  se encienda. La regla de oro 2 no cambia.
  - Los mensajes de `AUTOMATION` nunca aparecen: una regla solo deja notas internas (ADR-0085 §3).
  - El **diálogo de la derivación** (motivos, resúmenes, preguntas, respuestas, textos de cierre y notas de la
    derivación) tampoco sale: no es parte de la conversación pública del ticket, sino trabajo interno entre la mesa de
    ayuda y los equipos (ADR-0055). La configuración de ADR-0070 no lo cambia para el MCP.
  - `get_ticket` sigue devolviendo la derivación como hechos (ADR-0077 §3).
- **Razón:** el MCP no sabe dónde termina la respuesta de la IA (ADR-0077 §3); lo interno no puede depender de eso.

### 3. Alcance de los tickets: sin cambios
- **Decisión:** el agente ve solo los tickets de sus productos, por los mismos casos de uso y políticas que el panel
  (ADR-0077 §1). Un ticket que no puede leer devuelve el mismo resultado fijo que «no existe».
- **Razón:** la conversación es un dato más del ticket; no hace falta otra regla de visibilidad.

### 4. Protecciones
- **Decisión:** todo texto que sale pasa, en este orden, por:
  1. **Solo lo que escribió el cliente:** cada correo del cliente se corta en el primero de `quoteStart` y
     `signatureStart` (ADR-0073 §2): sin historial citado ni firma, que suele traer el teléfono, el cargo y la
     dirección.
  2. **Texto plano:** nunca HTML. Un cuerpo `MARKDOWN` sale como su texto sin marcas, igual que el reflejo en Slack
     (ADR-0087 §9).
  3. **Correo del cliente:** las apariciones exactas del correo del contacto del ticket (el que guardó el ticket y el
     que tiene hoy el contacto) se reemplazan por «[correo del cliente]» (ADR-0070 §6). Los contactos no tienen campo de
     teléfono: un número escrito en el texto no se detecta (Consecuencias).
  4. **Recorte** al largo del punto 5.
  - **Fuera del contexto de Slack:** hoy el reemplazo vive en `slack/infrastructure/ticket-digests.ts`. Pasa a un
    lector compartido del lado de ticketing y contactos *(propuesto)*, que usan Slack y el MCP, como ya pedía ADR-0070
    §6. El MCP no depende del puerto `TicketDigests`, que es del contexto de Slack: Claude funciona sin Slack (ADR-0037,
    ADR-0103 §1).
  - **Adjuntos:** nunca se envían; a lo sumo sus nombres (escapados, hasta 100 caracteres cada uno, hasta **5 por
    mensaje** y «y N más»), con el enlace al ticket en el panel. ADR-0070 §2 admite 10; aquí son 5 para dejar margen
    en el tamaño (punto 5). El nombre de un archivo se trata como texto escrito por una persona (ADR-0049) y pasa por
    el mismo reemplazo del correo. Esto relaja, solo para esta herramienta, el «ni adjuntos ni sus nombres» de ADR-0077
    §3.
  - **Registros y trazas:** nunca contienen el texto de un mensaje ni el texto buscado (ADR-0077 §10, ADR-0082).
  - **Resultados acotados:** cada herramienta conserva un tope fijo (punto 5).
- **Razón:** son las mismas redes de seguridad que ya protegen a Slack, en un lugar que no depende de Slack.

### 5. Herramienta nueva: `get_ticket_conversation` *(propuesto)*
- **Decisión:** una cuarta herramienta, aparte de `get_ticket`, declarada con `title` y `readOnlyHint: true`
  (ADR-0103 §1).

| Aspecto | Decisión |
|---|---|
| Argumento | Número del ticket (`IBU-1042`), esquema cerrado en `packages/contracts` |
| Alcance | `mcp:conversation` (ADR-0103 §3); sin él, `403 insufficient_scope` y el cliente lo pide |
| Mensajes | Los **20** públicos más recientes *(propuesto)*, en orden cronológico: los del cliente, las respuestas **entregadas** (`reply.status = SENT`; regla de oro 4: una respuesta en la ventana para deshacer todavía no es parte de la conversación) y los públicos importados (ADR-0078). Nunca `AUTOMATION` (punto 2) |
| Cada mensaje | Tipo de autor con el vocabulario del código: `CONTACT`, `AGENT` o `IMPORTED`, este sin el nombre que mostraba en la mesa de origen. Fecha y hora. Texto (punto 4) recortado a **2.000 caracteres** *(propuesto)* con la marca «(continúa en Tasuke Desk)». Nombres de adjuntos (punto 4) |
| Además | Cuántos mensajes públicos anteriores no se incluyen y el enlace al ticket en el panel |
| Tamaño | Como máximo 20 × (2.000 + 5 × 100) = 50 000 caracteres de texto: del orden de 12 500 a 17 000 tokens (estimación, a 3 o 4 caracteres por token). Deja margen para la estructura por debajo de los 25 000 tokens de Claude Code y de los 150 000 caracteres de Claude (ADR-0103, «Lo verificado») |

  - **Orden fijo de las comprobaciones:**
    1. La política: ¿el agente puede leer el ticket? Los mismos casos de uso que el panel (punto 3).
    2. El permiso de conversación del cliente que llama (punto 7).
    3. El interruptor del producto del ticket (punto 7).
    - Cualquier fallo devuelve el mismo texto fijo: «no existe», «no permitido» y «no disponible» se ven iguales, así
      que la respuesta no dice qué falló ni si el ticket existe.
  - **Visibilidad en `tools/list`:** la herramienta solo se lista cuando el cliente puede recibir la conversación **y**
    al menos uno de los productos del agente la tiene encendida.
  - **Caso de uso:** lee con la vista del agente de `GetTicket` filtrada a `PUBLIC` en el lado de ticketing, nunca en el
    adaptador; la política comprueba en el orden de arriba.
- **Razón:** una herramienta aparte, con su propio alcance, deja `get_ticket` igual para todos y hace visible, en el
  consentimiento y en la lista de herramientas, que existe una que lee texto.

### 6. Búsqueda: `search_tickets` con texto
- **Decisión:** `search_tickets` gana un argumento de texto que usa la búsqueda de
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md), con estos campos:

| Campo | Cuándo se busca |
|---|---|
| Número | Siempre |
| Asunto de trabajo: el asunto o, sin asunto, el extracto del primer mensaje | Siempre: ya sale como asunto de trabajo, como hoy en Slack, así que buscarlo no revela nada nuevo |
| Nombre del contacto | Siempre: ya está en la salida |
| Cuerpos de los mensajes públicos | Solo si el cliente puede recibir la conversación, y solo en los productos que la tienen encendida |
| Notas internas | **Nunca** |

  - **El extracto se trata como parte del asunto,** y es siempre buscable, también cuando el ticket tiene asunto: el
    índice `$text` de los tickets es uno solo, compuesto, y no puede dejar fuera un campo por producto. Solo los
    cuerpos de los mensajes siguen el interruptor de la conversación.
  - **Por qué nunca las notas internas:** la búsqueda se volvería un oráculo sobre el contenido `INTERNAL`. Si un agente
    busca una palabra que solo aparece en una nota interna, los tickets que coinciden la revelan, aunque el resultado no
    muestre el texto. En el panel eso no importa (quien busca ya ve las notas, ADR-0082 §6); en el MCP, la pregunta y la
    lista de coincidencias pasan por el LLM de un tercero.
  - **Por qué los cuerpos públicos solo con la conversación encendida:** por el mismo oráculo, buscar en cuerpos de un
    producto apagado revelaría texto que ese producto no dejó salir.
  - **Requisitos de implementación:**
    - **El filtro va en la consulta de candidatos, no después.** Los mensajes ganan el producto de su ticket
      *(propuesto)*, con una migración hacia adelante para los existentes (staging tiene datos), y se actualiza cuando
      el ticket recibe o cambia de producto (ADR-0018). La visibilidad y el producto entran en los dos adaptadores:
      como campos de filtro de `messages_search` en Atlas (hay que reconstruir el índice) y como condiciones de la misma
      consulta `$text` en el motor de texto. La consulta del MCP filtra `visibility: PUBLIC` y los productos permitidos.
    - **Sin señal de truncado:** el motor de texto lee como máximo 1.000 mensajes candidatos, contados en toda la
      organización antes del alcance del agente, y al llegar al tope el caso de uso responde `truncated`. Esa señal
      revelaría volumen fuera del alcance del agente. El MCP **nunca dice si hay más coincidencias** que las filas que
      devuelve; solo da el enlace «ver todo en el panel» (ADR-0077 §2).
    - El puerto `TicketSearch` gana la restricción por consulta de campos, visibilidad y productos. La búsqueda del
      panel sigue igual.
- **Razón:** resuelve la pregunta abierta 3 de ADR-0103 sin abrir un canal nuevo para lo interno.

### 7. Quién la enciende
- **Decisión:** la conversación sale por un cliente solo con **dos llaves**, las dos apagadas por defecto: que la
  organización permita a ese cliente recibirla **y** que el producto del ticket la tenga encendida.
  - **Permiso por cliente** (pregunta abierta 2, decidida): en la configuración del MCP de la organización (ADR-0103 §6,
    página «Asistentes de IA»), `TENANT_ADMIN` decide por separado para cada cliente si puede recibir la conversación
    (Slackbot sí o no, Claude sí o no). Es la marca `conversation` de su entrada en `mcpClients`, apagada por defecto,
    auditada con `installation.mcp-clients-configured` (ADR-0103 §6).
  - **Interruptor por producto**, «Conversación en los clientes MCP» *(propuesto)*, apagado por defecto.
  - **`TENANT_ADMIN`** puede encender o apagar el interruptor en cualquier producto, **aunque no sea miembro** (pregunta
    abierta 3, decidida). Es una excepción explícita a [ADR-0026](0026-sin-autoadministracion-de-roles.md) y a
    `ProductConfigurationPolicy`: no está operando el producto, sino autorizando una salida de datos de la organización
    hacia un tercero, como el interruptor de ADR-0070. Todo otro ajuste del producto sigue exigiendo membresía.
  - **`PRODUCT_ADMIN`** puede encenderlo o apagarlo en sus propios productos si la organización lo permite: una marca de
    la organización que decide `TENANT_ADMIN`, apagada por defecto.
  - Si `TENANT_ADMIN` retira ese permiso, los productos ya encendidos quedan como están; solo cambia quién puede
    cambiarlos.
  - Si un cliente se deshabilita o pierde el permiso de conversación, ninguna conversación sale por él, aunque el
    producto la tenga encendida. Encender un producto sin clientes con permiso no tiene efecto hasta dárselo a uno.
  - Las políticas viven en los casos de uso, `ConfigureProductMcpConversation` y `ConfigureMcpConversationDelegation`
    *(propuestos)*, nunca en la interfaz (regla de oro 9, [ADR-0017](0017-roles-y-permisos.md)). La excepción de
    `TENANT_ADMIN` vive en la política de `ConfigureProductMcpConversation`; `ProductConfigurationPolicy` no cambia.
- **Auditoría:** cada cambio emite un evento con el actor (ADR-0021):
  - `products.mcp-conversation-configured` *(propuesto)* con `{ productId, enabled }`.
  - `installation.mcp-conversation-delegation-configured` *(propuesto)* con `{ productAdminsMayConfigure }`.
  - El permiso por cliente, con `installation.mcp-clients-configured` (ADR-0103 §6).
- **Dónde se guarda** (sin cambiar la forma de ningún documento existente: staging tiene datos):
  - En el documento del producto (`products`), `mcpConversation: boolean` *(propuesto)*: sin el campo, apagado.
  - En `integration_settings` (ADR-0070 §8), `mcpConversationByProductAdmins` *(propuesto)*, como subdocumento
    `{ value, updatedAt, updatedBy }` (ADR-0103 §6): sin el campo, apagado.
  - El permiso por cliente, en la entrada de `mcpClients` (ADR-0103 §6).
- **Razón:** la conversación es del producto y quien lo administra la conoce mejor; la organización decide qué clientes
  la reciben y si delega la decisión del producto, porque responde por la salida de datos hacia terceros.

### 8. Aviso de tercero
- **Decisión:**
  - **Al encender la conversación en un producto,** el panel muestra un aviso fijo: el texto de la conversación lo
    procesa el LLM de un tercero (Anthropic o Slack, según los clientes con permiso) y su retención no está verificada
    (ADR-0103, pregunta abierta 4).
  - **Al permitir la conversación a Slackbot,** el panel avisa además que la respuesta puede terminar en un canal de
    Slack, también en un canal `external` (Slack Connect) compartido con otra empresa: Tasuke no conoce el canal
    (ADR-0077 §3). Lo `INTERNAL` no sale de todos modos (punto 2).
  - Al habilitar después un cliente nuevo, el aviso de ADR-0103 §6 menciona además los productos con la conversación
    encendida.
  - **Versión alojada:** el registro de terceros que procesan datos ([07](../07-requisitos-no-funcionales.md)) anota que
    el texto de la conversación pública llega a ese proveedor.
- **Razón:** quien enciende la salida tiene que saber a quién llega; la promesa de IA local de
  [12](../12-modelo-de-producto.md) sigue siendo sobre la IA que opera Tasuke Desk.

## Consecuencias
- Los agentes pueden preguntar a la IA qué pidió el cliente y qué se le respondió, sin abrir el panel, en los productos
  y los clientes que lo deciden.
- **Texto escrito por el cliente sale de Tasuke** hacia un LLM externo, bajo la retención del proveedor, que no está
  verificada. Con Slackbot, puede terminar en un canal `external` de Slack.
- **Datos personales que no se detectan:** solo se reemplaza el correo exacto del contacto. Un teléfono escrito en el
  texto, u otros datos que el cliente escriba (documentos de identidad, direcciones), salen tal cual. El corte de la
  firma lo reduce, pero la firma se detecta por heurística (ADR-0073 §2).
- **El extracto es siempre buscable:** una coincidencia puede venir del comienzo del primer mensaje público de un
  producto con la conversación apagada. Se acepta: es texto público del cliente, el mismo que Slack ya muestra como
  asunto cuando no hay otro, y nunca `INTERNAL`.
- **Más riesgo de prompt injection:** el texto lo escribe el cliente, no un agente. Está acotado porque ninguna
  herramienta de Tasuke escribe, pero un mensaje puede inducir al LLM a usar otro servidor MCP que el agente tenga
  conectado (por ejemplo, uno que envía correos). Tasuke no lo puede impedir; el aviso del punto 8 y el consentimiento
  de ADR-0103 §7 lo dicen.
- La lista de herramientas depende del agente; un cliente que guarde la lista puede ofrecer la herramienta después de un
  apagado, y la llamada responde «no disponible».
- El reemplazo del correo y el corte de la firma salen del contexto de Slack a un lector compartido.
- `TicketSearch` gana una restricción de campos, visibilidad y productos por consulta. Los mensajes ganan el producto de
  su ticket (con su migración), y `messages_search` se reconstruye. La búsqueda del panel no cambia.
- `TENANT_ADMIN` gana una excepción acotada a ADR-0026.
- La regla de oro 7 cambia de redacción al aceptarse, y ADR-0077 §3 queda con una excepción.

## Rollout
Después de los slices de [ADR-0103](0103-servidor-mcp-para-varios-clientes.md):
1. **Slice 1:** el lector compartido (corte de la cita y la firma, texto plano, reemplazo del correo) del lado de
   ticketing y contactos; Slack pasa a usarlo sin cambios visibles.
2. **Slice 2:** permiso por cliente, interruptor por producto, marca de delegación, políticas (con la excepción de
   `TENANT_ADMIN`), eventos y avisos.
3. **Slice 3:** `get_ticket_conversation`, el alcance `mcp:conversation` y su visibilidad en `tools/list`.
4. **Slice 4:** el producto en los mensajes (con su migración), la visibilidad y el producto en los dos índices
   (reconstruir `messages_search`), la restricción en `TicketSearch` y el texto en `search_tickets`, sin `truncated`.

## Fuera de alcance
- Notas internas y todo contenido `INTERNAL`.
- El diálogo de la derivación.
- El contenido de los adjuntos.
- Detectar teléfonos u otros datos personales escritos en el texto.
- Herramientas que escriben.
- Una elección por agente: el agente no puede apagar la conversación solo para sí (puede revocar el cliente, ADR-0103
  §7).

## Alternativas consideradas
- **Un solo interruptor por organización, como ADR-0070:** más simple, pero la conversación es del producto y algunos
  productos tienen datos más sensibles que otros.
- **Un solo permiso para todos los clientes:** trata igual a Slackbot, cuya respuesta puede terminar en un canal
  `external`, y a Claude (pregunta abierta 2).
- **Solo `TENANT_ADMIN`:** obliga a pasar por la organización para algo que conoce el administrador del producto.
- **`PRODUCT_ADMIN` siempre:** quita a la organización la decisión sobre una salida de datos a terceros.
- **`TENANT_ADMIN` solo con membresía:** obliga a pedir un rol en cada producto solo para autorizar una salida de datos
  (pregunta abierta 3).
- **El texto dentro de `get_ticket`:** cambia una herramienta que hoy es igual para todos y esconde que se lee texto.
- **Buscar en todos los cuerpos:** las notas internas y los cuerpos de productos apagados se revelarían por las
  coincidencias (punto 6).
- **Sacar el extracto de la búsqueda en los productos apagados:** exige partir el índice `$text` de los tickets, y el
  extracto ya sale como asunto de trabajo cuando no hay otro.

## Preguntas abiertas
1. **Número de mensajes y largo del recorte:** 20 mensajes, 2.000 caracteres y 5 nombres de adjuntos por mensaje son una
   propuesta; se ajustan en el spike con conversaciones reales.
2. **Slackbot frente a Claude.** **Decidida (dueño del producto, 2026-11-07):** en la configuración del MCP de la
   organización, `TENANT_ADMIN` decide por separado para cada cliente si puede recibir la conversación, apagado por
   defecto en cada uno; la conversación sale solo si el cliente lo permite **y** el producto la tiene encendida.
   Permitírsela a Slackbot muestra un aviso: la respuesta puede terminar en un canal de Slack, también en uno `external`
   compartido con otra empresa (puntos 7 y 8). Descartado: un solo permiso para todos los clientes, y dejar a Slackbot
   sin conversación.
3. **`TENANT_ADMIN` sin membresía.** **Decidida (dueño del producto, 2026-11-07):** `TENANT_ADMIN` enciende o apaga la
   conversación de cualquier producto aunque no sea miembro, como excepción explícita a ADR-0026, porque autoriza una
   salida de datos de la organización y no opera el producto; todo otro ajuste del producto sigue exigiendo membresía
   (punto 7). Descartado: exigirle membresía, como al resto de la configuración del producto.
4. **Mensajes importados.** **Decidida (dueño del producto, 2026-11-07):** los mensajes públicos `IMPORTED`
   (ADR-0078) entran en la conversación marcados con el tipo de autor `IMPORTED`, sin el nombre que mostraban en la mesa
   de origen; `AUTOMATION` nunca aparece, porque nunca es público (punto 5). Descartado: dejar fuera los importados, y
   mostrarlos con el nombre del autor de origen.
