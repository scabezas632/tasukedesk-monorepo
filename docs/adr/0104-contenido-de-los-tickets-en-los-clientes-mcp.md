# ADR-0104: Contenido de los tickets en los clientes MCP

- Estado: Aceptada (2026-11-25)
- Implementación: Completa (los seis slices del Rollout construidos: el lector compartido `TicketTexts` del lado de ticketing y contactos, que usan Slack y `get_ticket`, y los tickets relacionados en `get_ticket`; los cuatro permisos por cliente en `mcpClients`, los interruptores `mcpContent` por producto con `ConfigureProductMcpContent` y su política, la marca de delegación `mcpContentByProductAdmins` con `ConfigureMcpContentDelegation`, sus eventos, el panel con los avisos de tercero y el puerto de lectura `McpContentAccess`; `get_ticket_conversation` en las dos puertas, con el caso de uso `GetTicketConversation` del lado de ticketing, los alcances `mcp:conversation` y `mcp:internal-notes` en el consentimiento y en `403 insufficient_scope`, y su visibilidad en `tools/list`; `get_escalation_dialogue` en las dos puertas, con el caso de uso `GetTicketEscalationDialogue` del lado de derivaciones, el alcance `mcp:escalation-dialogue` en el consentimiento y en `403 insufficient_scope`, y su visibilidad en `tools/list`; los datos del ticket en `get_ticket` con el lector `StoreTicketData` del lado de ticketing, `list_ticket_fields`, los filtros exactos de etiquetas y campos en `search_tickets` (resueltos a ids en el caso de uso contra el catálogo del producto y listados en `tools/list` solo con los datos del ticket), y el alcance `mcp:ticket-data` en el consentimiento y en `403 insufficient_scope`; el producto en los mensajes (`productId`, puesto al escribir cada mensaje desde su ticket y en todos los mensajes de un ticket al clasificarlo desde triage, con la migración `2026-11-26-001-message-product-id` para los existentes y la tarea `ticketing.restamp-message-products`, cada hora durante un día, para los que escriba una réplica de la versión anterior durante la actualización), la restricción por consulta de `TicketSearch` (los campos del ticket y solo los mensajes `PUBLIC` de los productos dados, en la consulta de candidatos de los dos motores), `productId` y `visibility` como filtros de `messages_search`, y el argumento `text` de `search_tickets`, sin `truncated`; y el registro de terceros que procesan datos de la versión alojada en [07](../07-requisitos-no-funcionales.md), punto 8)
- Decidida por: el dueño del producto, que la aceptó el 2026-11-25. El dueño del producto decidió el 2026-11-07 la dirección: enmendar la regla de
  oro 7 solo para los clientes MCP, en los términos de este ADR, punto por punto; este ADR propone cómo. El mismo día
  decidió el permiso por cliente, la excepción de `TENANT_ADMIN` y los mensajes importados (preguntas abiertas 2 a 4).
  El 2026-11-25 amplió el contenido a cuatro tipos (la conversación pública, las notas internas, el diálogo de la
  derivación y los datos del ticket), cada uno con su propio permiso por cliente y su propio interruptor por producto;
  decidió los tickets relacionados como hechos, que la búsqueda nunca mire las notas internas ni el diálogo de la
  derivación, un aviso por permiso y enmendar también la regla de oro 2 (pregunta abierta 5). El mismo día confirmó que
  solo los campos con `sharedWithIntegrations` llegan al MCP, una sola marca de delegación para los cuatro
  interruptores, y las etiquetas y los campos solo como filtros, con una herramienta que lista sus valores válidos
  (pregunta abierta 6).
- Fecha: 2026-11-07 (revisada el 2026-11-25)
- Modifica a: las reglas de oro 2 y 7 de `CLAUDE.md` (aplicadas en `CLAUDE.md` al aceptarse, el 2026-11-25), [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§3: «hechos, nunca texto escrito por
  personas», «ningún contenido `INTERNAL`» y «ni adjuntos ni sus nombres», para las herramientas del punto 5; la
  pregunta abierta 2, que descartó el texto de los mensajes públicos), [ADR-0103](0103-servidor-mcp-para-varios-clientes.md)
  (§1: tres herramientas nuevas y más datos en `get_ticket`; §3: cuatro alcances de contenido; §6: cuatro permisos en
  cada entrada de `mcpClients`; §7: el texto del consentimiento; pregunta abierta 3: el texto en `search_tickets`),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (§6: las etiquetas pueden llegar a un cliente MCP con el permiso
  de los datos del ticket), [ADR-0118](0118-campos-personalizados-del-ticket.md) (§12: los valores, también el texto de
  un `TEXT`, que es dato personal bajo `pii`, pueden llegar a un cliente MCP con ese permiso),
  [ADR-0026](0026-sin-autoadministracion-de-roles.md) (excepción acotada: `TENANT_ADMIN` enciende o apaga el contenido de
  un producto sin ser miembro, punto 7) y [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (§6: el índice de los
  mensajes gana la visibilidad y el producto; la búsqueda del MCP no da la señal `truncated`, punto 6)
- Modificada por: [ADR-0128](0128-paginacion-y-conteos-en-el-mcp.md) (aceptada el 2026-12-01: §6, el MCP da `nextCursor` calculado dentro del alcance del
  agente; `truncated` sigue sin llegar y la búsqueda con texto avisa que es aproximada),
  [ADR-0153](0153-responder-desde-un-cliente-mcp.md) (aceptada el 2026-12-15: §1, las herramientas del MCP ya no solo
  leen, porque `reply_to_ticket` llega al cliente por `ReplyToCustomer`; «Fuera de alcance»: herramientas que escriben)
  y [ADR-0157](0157-adjuntos-en-los-clientes-mcp.md) (aceptada el 2026-12-16: §2, un quinto tipo, «Adjuntos», y el
  contenido de los adjuntos deja de estar en «Lo que nunca sale» para ese tipo; §5, `get_ticket_conversation` da los
  ids de los adjuntos; §7, una marca más en el cliente y en el producto; §8, un aviso más; reglas de oro 2 y 7)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (`TENANT_ADMIN`, `PRODUCT_ADMIN`),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack es opcional),
  [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§4 y §6: el diálogo de la derivación y lo que ve el
  especialista), [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (una derivación con varios tickets),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (precedente de un interruptor de contenido; §2:
  los pasos con texto y los nombres de adjuntos; §6: reemplazo exacto del correo; su interruptor no gobierna el MCP),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§2: firma y cita del correo del cliente),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (tickets relacionados),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (mensajes importados),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (§3: las reglas solo dejan notas internas),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§9: el texto sin marcas de un cuerpo
  `MARKDOWN`), [07](../07-requisitos-no-funcionales.md) (registro de terceros), [12](../12-modelo-de-producto.md) (IA
  local)

## Contexto
[ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) §3 decidió que el MCP devuelve **hechos, nunca texto
escrito por personas** y nunca contenido `INTERNAL`: el agente sabe en qué está un ticket y si algo lo bloquea, pero no
puede leer la conversación. La pregunta abierta 2 de ese ADR descartó devolver el texto de los mensajes públicos porque
exigía cambiar la regla de oro 7 y que lo procese el LLM de un tercero. [ADR-0103](0103-servidor-mcp-para-varios-clientes.md)
suma Claude como cliente; su pregunta abierta 3, la búsqueda de texto en `search_tickets`, se resuelve aquí (punto 6).

El 2026-11-07 el dueño del producto decidió que la conversación pública **sí** puede llegar a los clientes MCP, con
control por producto. El 2026-11-25 sumó las notas internas, el diálogo de la derivación y los datos del ticket
(etiquetas y campos personalizados), cada uno por separado: preguntar a la IA «qué pidió el cliente», «qué anotó el
equipo», «qué contestó el especialista» o «de qué obra es» son casos que los hechos no cubren.

Lo que ya existe y este ADR respeta (verificado en main, 2026-11-07; las filas de etiquetas, campos y relacionados, el
2026-11-25):

| Pieza | Hoy | Fuente |
|---|---|---|
| Regla de oro 7 | El texto escrito por personas llega solo a canales internos de Slack | `CLAUDE.md`, ADR-0070 §10 |
| Regla de oro 2 | Lo `INTERNAL` nunca sale por un canal del cliente ni por un canal `external` | `CLAUDE.md` |
| Salida del MCP | Hechos y el asunto de trabajo; nunca correo, teléfono, adjuntos ni sus nombres; nada `INTERNAL` | ADR-0077 §3 |
| Asunto de trabajo | El asunto o, sin asunto, el extracto del primer mensaje | `slack/infrastructure/ticket-digests.ts` |
| Reemplazo exacto | El correo exacto del contacto se reemplaza por «[correo del cliente]» en el texto que llega a Slack. Hoy vive en el contexto de Slack. Los contactos no tienen campo de teléfono | ADR-0070 §6, `ticket-digests.ts`, `contacts/domain/contact.ts` |
| Firma y cita | Slack omite la firma detectada de un correo del cliente (desde `signatureStart`, que va antes de la cita, `quoteStart`); el corte se hace del lado de ticketing | ADR-0073 §2 |
| Autores | `CONTACT`, `AGENT`, `AUTOMATION` (nunca público: una regla solo deja notas internas) e `IMPORTED` (solo el nombre que mostraba en la mesa de origen). Una respuesta entregada tiene `reply.status = SENT` | `ticketing/domain/message.ts` |
| Diálogo de la derivación | Motivo y resumen al abrir, pregunta, respuesta, motivo de redirección o devolución, texto de cierre y notas de la derivación; en Slack, solo en canales internos y con el interruptor de ADR-0070 | ADR-0055 §4, ADR-0070 §2 |
| Etiquetas | Marcas internas del ticket y de la empresa por producto; nunca en una integración ni en un canal `external` | ADR-0091 §6 |
| Campos personalizados | Un valor llega a Slack solo con `sharedWithIntegrations`, un `TEXT` además con el interruptor de ADR-0070; el texto de un `TEXT` y el contexto del sistema son datos personales bajo `pii`; un `CONTEXT` con `trust: PAGE` y el contexto del sistema nunca salen | ADR-0118 §2, §12 y fase 3 |
| Tickets relacionados | Relaciones directas entre tickets de una misma mesa de ayuda, leídas con `ListRelatedTickets` | ADR-0076 §1, `list-related-tickets.ts` |
| Configurar un producto | `TENANT_ADMIN` no configura un producto del que no es miembro | ADR-0026, `shared/kernel/product-configuration.policy.ts` |
| Búsqueda de texto | Un índice `$text` compuesto de los tickets (número, asunto, extracto, nombre del contacto); cuerpos de los mensajes `PUBLIC` **e `INTERNAL`**; `messages_search` de Atlas indexa solo la organización y el cuerpo, sin la visibilidad; los mensajes no tienen producto propio; tope de 1.000 mensajes candidatos; los valores de los campos no se indexan | ADR-0082 §6, ADR-0118 §13, `ticket.schema.ts`, `message-search-index.ts`, `mongo-text-ticket-search.ts` |
| Interruptor de contenido | Uno por organización, apagado por defecto, solo `TENANT_ADMIN`, con auditoría | ADR-0070 §5 y §8 |
| Clientes MCP | Lista `mcpClients` en `integration_settings`, apagada por defecto; cada entrada es hoy `{ client }` | ADR-0103 §6, `mongo-integration-settings.ts` |

## Decisión
**En una línea:** cuatro tipos de contenido del ticket (la conversación pública, las notas internas, el diálogo de la
derivación y los datos del ticket) pueden llegar a un cliente MCP que la organización habilitó, cada uno solo si la
organización permite ese tipo a ese cliente **y** el producto del ticket lo enciende, por herramientas y alcances
propios. Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Reglas de oro | Se enmiendan la 2 y la 7 solo para los clientes MCP, al aceptarse; la 1 no cambia (punto 1) |
| Tipos de contenido | Conversación pública, notas internas, diálogo de la derivación y datos del ticket; dos llaves por tipo (punto 2) |
| Alcance de tickets | Sin cambios; los tickets relacionados salen siempre como hechos, solo los que el agente puede leer (punto 3) |
| Protecciones | Sin cita ni firma del cliente, texto plano, correo exacto reemplazado fuera del contexto de Slack, nombres de adjuntos acotados, sin contenido en registros (punto 4) |
| Herramientas | `get_ticket_conversation` (mensajes públicos y notas internas), `get_escalation_dialogue`, `list_ticket_fields` (valores válidos de los filtros) y más datos en `get_ticket`, con comprobaciones en orden fijo (punto 5) |
| Búsqueda | Cuerpos públicos solo con la conversación; notas internas y diálogo de la derivación nunca; etiquetas y campos solo como filtros exactos con los datos del ticket, nunca texto libre en los valores; sin señal de truncado (punto 6) |
| Quién lo enciende | Cuatro permisos por cliente y cuatro interruptores por producto, apagados por defecto; `TENANT_ADMIN` en cualquier producto (excepción a ADR-0026); `PRODUCT_ADMIN` si la organización lo permite (punto 7) |
| Aviso de tercero | Uno por permiso; para Slackbot, las notas internas y el diálogo avisan del canal `external` (punto 8) |

### 1. Enmienda de las reglas de oro 2 y 7, solo para los clientes MCP
- **Decisión:** el contenido del punto 2 puede llegar a un cliente MCP habilitado para la organización
  ([ADR-0103](0103-servidor-mcp-para-varios-clientes.md) §6), tipo por tipo, cuando la organización permite ese tipo a
  ese cliente y el producto del ticket lo tiene encendido (punto 7). Ninguna otra integración cambia: Slack, Linear y los
  avisos internos siguen como dicen ADR-0070, ADR-0091 y ADR-0118.
- **Regla de oro 2:** las notas internas, el diálogo de la derivación y los datos del ticket son internos (las etiquetas
  se apoyan en la regla 2, ADR-0091 §6). Un cliente MCP no sabe dónde termina su respuesta: la de Slackbot puede quedar
  en un canal `external` (ADR-0077 §3). Por eso, con esos permisos, la regla 2 deja de valer para el MCP, y el aviso del
  punto 8 lo dice. Redacción aplicada en `CLAUDE.md` el 2026-11-25:

> 2. Messages have `visibility: PUBLIC | INTERNAL`. Internal content never leaves through a customer channel or an
>    `external` Slack channel. The one exception is an MCP client enabled for the organization that the organization
>    allows to receive internal notes, escalation dialogue or ticket data (tags and custom field values): it may receive
>    that content, only for products where it is turned on, even though Tasuke Desk cannot know whether the client's
>    answer lands in an `external` Slack channel (ADR-0104).

- **Regla de oro 7.** Redacción aplicada en `CLAUDE.md` el 2026-11-25:

> 7. Integrations receive minimal personal data. The customer's email and phone never appear in what Tasuke Desk composes
>    for Slack messages, Linear issues or internal notifications, whatever the configuration. Text written by people
>    reaches only internal Slack channels: ticket messages as today, and escalation dialogue only when the organization
>    turns on message content in integrations (ADR-0070). The one other destination is an MCP client enabled for the
>    organization: for each kind of content the organization allows that client to receive (the public messages of a
>    ticket's conversation, internal notes, escalation dialogue, and ticket data: tags and custom field values), and
>    only for products where that kind is turned on, it may receive that content, with the customer's exact email
>    replaced (ADR-0104). Attachments are never uploaded to an integration; at most their file names, linking to the
>    ticket in the panel.

- **Regla de oro 1: sin cambios.** Las herramientas del MCP solo leen; ninguna llega al puerto de salida hacia el
  cliente, y un cliente MCP no es un canal del cliente: lo usa un agente identificado.
- **Razón:** el agente ya lee ese contenido en el panel; el cliente MCP lee como él. Lo que cambia es que sale hacia el
  LLM de un tercero, y por eso se decide por tipo, por cliente y por producto, se avisa y se audita.

### 2. Cuatro tipos de contenido, cada uno con dos llaves
- **Decisión:** cada tipo tiene su propio permiso en cada cliente y su propio interruptor en cada producto, los dos
  apagados por defecto. Un tipo sale solo con **sus** dos llaves encendidas; encender uno no enciende otro. En el código,
  `McpContentKind` *(propuesto)*:

| Tipo | Qué incluye | Herramienta (punto 5) | Alcance OAuth *(propuesto)* | Marca (cliente y producto) *(propuesta)* |
|---|---|---|---|---|
| Conversación pública | Mensajes `PUBLIC`: los del cliente, las respuestas entregadas y los públicos importados | `get_ticket_conversation`; cuerpos en `search_tickets` | `mcp:conversation` | `conversation` |
| Notas internas | Mensajes `INTERNAL` del ticket, también los de `AUTOMATION` (ADR-0085 §3) y los internos importados | `get_ticket_conversation` | `mcp:internal-notes` | `internalNotes` |
| Diálogo de la derivación | Motivo y resumen, preguntas, respuestas, motivos de redirección y devolución, textos de cierre y notas de la derivación (ADR-0055 §4, ADR-0070 §2), también las que vienen de Linear | `get_escalation_dialogue` | `mcp:escalation-dialogue` | `escalationDialogue` |
| Datos del ticket | Etiquetas del ticket y de la empresa (ADR-0091) y valores de los campos personalizados (ADR-0118) | `get_ticket`; `list_ticket_fields`; filtros en `search_tickets` | `mcp:ticket-data` | `ticketData` |

  - **Lo que nunca sale**, se encienda lo que se encienda: el contenido de los adjuntos; los nombres de adjuntos del
    diálogo de la derivación; el correo exacto del cliente (punto 4).
  - **Campos personalizados** (decidido por el dueño del producto el 2026-11-25): solo llegan al MCP los campos con
    `sharedWithIntegrations` (ADR-0118 §2), la misma marca que ya gobierna Slack; el contexto del sistema y los campos
    `CONTEXT` con `trust: PAGE` (ADR-0118 §8) nunca salen. El administrador del producto decide campo por campo qué es
    compartible, una sola vez para todas las integraciones.
  - `get_ticket` sigue devolviendo la derivación como hechos (ADR-0077 §3) para todos.
  - El interruptor de ADR-0070 no gobierna el MCP: el diálogo de la derivación sale por el MCP solo con sus dos llaves,
    esté encendido o no el de Slack.
- **Razón:** cada tipo tiene otra sensibilidad y otro público (el texto del cliente, el trabajo interno de la mesa, el
  de los especialistas, los datos del negocio); la organización y el producto pueden querer uno sin los otros.

### 3. Alcance de los tickets y tickets relacionados
- **Decisión:** el agente ve solo los tickets de sus productos, por los mismos casos de uso y políticas que el panel
  (ADR-0077 §1). Un ticket que no puede leer devuelve el mismo resultado fijo que «no existe». Las notas internas y el
  diálogo de la derivación siguen lo que el agente ve en el panel: un especialista lee las notas del ticket vinculado y
  el diálogo de las derivaciones de su equipo (ADR-0055 §6).
- **Tickets relacionados** (ADR-0076): `get_ticket` devuelve siempre, sin permiso nuevo, hasta **10**
  relacionados (la relación más nueva primero, como `ListRelatedTickets`), cada uno como hechos: número, estado y su
  categoría, producto y el enlace al panel. Cada uno pasa la misma política de lectura que el propio `get_ticket`; uno
  que el agente no puede leer se omite en silencio. Se comprueban en orden y en tandas, con hasta 30 lecturas por
  llamada, y se para al llegar a 10. En lugar de «y N más», `moreRelated` dice solo si puede haber más: un número
  revelaría cuántos no puede leer.
- **Razón:** el contenido es un dato más del ticket; no hace falta otra regla de visibilidad. Los relacionados son
  hechos, como la derivación, y omitir los ilegibles no revela que existen.

### 4. Protecciones
- **Decisión:** todo texto que sale (mensajes, notas, pasos de la derivación, valores `TEXT`, nombres de etiquetas y de
  adjuntos) pasa, en este orden, por:
  1. **Solo lo que escribió el cliente:** cada correo del cliente se corta en el primero de `quoteStart` y
     `signatureStart` (ADR-0073 §2): sin historial citado ni firma, que suele traer el teléfono, el cargo y la
     dirección.
  2. **Texto plano:** nunca HTML. Un cuerpo `MARKDOWN` sale como su texto sin marcas, igual que el reflejo en Slack
     (ADR-0087 §9).
  3. **Correo del cliente:** las apariciones exactas del correo del contacto del ticket (el que guardó el ticket y el
     que tiene hoy el contacto) se reemplazan por «[correo del cliente]» (ADR-0070 §6), también en una nota interna,
     un paso de la derivación o un valor `TEXT`. Los contactos no tienen campo de teléfono: un número escrito en el
     texto no se detecta (Consecuencias).
  4. **Recorte** al largo del punto 5.
  - **Fuera del contexto de Slack:** hoy el reemplazo vive en `slack/infrastructure/ticket-digests.ts`. Pasa a un
    lector compartido del lado de ticketing y contactos *(propuesto)*, que usan Slack y el MCP, como ya pedía ADR-0070
    §6. El MCP no depende del puerto `TicketDigests`, que es del contexto de Slack: Claude funciona sin Slack (ADR-0037,
    ADR-0103 §1).
  - **Adjuntos de los mensajes:** nunca se envían; a lo sumo sus nombres (escapados, hasta 100 caracteres cada uno,
    hasta **5 por mensaje** y «y N más»), con el enlace al ticket en el panel. ADR-0070 §2 admite 10; aquí son 5 para
    dejar margen en el tamaño (punto 5). El nombre de un archivo se trata como texto escrito por una persona (ADR-0049)
    y pasa por el mismo reemplazo del correo. Esto relaja, solo para `get_ticket_conversation`, el «ni adjuntos ni sus
    nombres» de ADR-0077 §3.
  - **Registros y trazas:** nunca contienen el texto de un mensaje, de un paso, de una etiqueta o de un valor, ni el
    texto buscado ni los filtros por nombre (ADR-0077 §10, ADR-0082, ADR-0118 §12); sí ids y el tipo de contenido.
  - **Resultados acotados:** cada herramienta conserva un tope fijo (punto 5).
- **Razón:** son las mismas redes de seguridad que ya protegen a Slack, en un lugar que no depende de Slack.

### 5. Herramientas
- **Decisión:** tres herramientas nuevas, declaradas con `title` y `readOnlyHint: true` (ADR-0103 §1), y más datos en
  `get_ticket`. Los argumentos son esquemas cerrados en `packages/contracts`; el ticket va por su número (`IBU-1042`).
  - **Mensajes en una herramienta, el diálogo en otra.** Las notas internas son mensajes del mismo agregado `Ticket` y de
    la misma línea de tiempo que la conversación pública: una nota suele explicar la respuesta siguiente. Van en
    `get_ticket_conversation`, cada mensaje con su `visibility`. El diálogo de la derivación es de otro agregado, puede
    abarcar varios tickets (ADR-0066), tiene su propia política (la mesa de ayuda y el equipo destino) y su propio
    tamaño; va en `get_escalation_dialogue`. Así cada respuesta cabe en su presupuesto y la lista de herramientas muestra
    qué lee cada una.

**`get_ticket_conversation`** *(propuesto)*:

| Aspecto | Decisión |
|---|---|
| Alcance | `mcp:conversation` o `mcp:internal-notes`; con uno solo, solo ese tipo. Sin ninguno, `403 insufficient_scope` con los dos en `WWW-Authenticate` (ADR-0103 §3) |
| Mensajes | Los **20** más recientes *(propuesto)* de los tipos que pasan las comprobaciones, en orden cronológico. Públicos: los del cliente, las respuestas **entregadas** (`reply.status = SENT`; regla de oro 4: una respuesta en la ventana para deshacer todavía no es parte de la conversación) y los públicos importados (ADR-0078). Internos: las notas del ticket, también de `AUTOMATION` y las importadas |
| Cada mensaje | `visibility` (`PUBLIC` o `INTERNAL`). Tipo de autor con el vocabulario del código: `CONTACT`, `AGENT`, `AUTOMATION` (solo en notas) o `IMPORTED`, este sin el nombre que mostraba en la mesa de origen. Fecha y hora. Texto (punto 4) recortado a **2.000 caracteres** *(propuesto)* con la marca «(continúa en Tasuke Desk)». Nombres de adjuntos (punto 4) |
| Además | Cuántos mensajes anteriores de los tipos incluidos no se incluyen y el enlace al ticket en el panel. Nunca dice si hay mensajes de un tipo que no pasó |
| Tamaño | Como máximo 20 × (2.000 + 5 × 100) = 50 000 caracteres de texto: del orden de 12 500 a 17 000 tokens (a 3 o 4 caracteres por token). Las notas no cambian la cuenta: comparten los 20 mensajes. Deja margen para la estructura por debajo de los 25 000 tokens de Claude Code y de los 150 000 caracteres de Claude (ADR-0103, «Lo verificado») |

**`get_escalation_dialogue`** *(propuesto)*:

| Aspecto | Decisión |
|---|---|
| Alcance | `mcp:escalation-dialogue`; sin él, `403 insufficient_scope` |
| Derivaciones | Las vinculadas al ticket que el agente puede leer con los casos de uso del panel (`ListTicketEscalations` y la vista de la derivación), hasta **5** *(propuesto)*: las abiertas primero, luego las más recientes. Cada una con los hechos de `get_ticket` (estado, equipo destino, nivel) |
| Pasos | Por derivación, los **8** pasos con texto más recientes *(propuesto)*, en orden cronológico: tipo de paso (`OPENED`, `INFORMATION_REQUESTED`, `INFORMATION_PROVIDED`, `REDIRECTED`, `RESOLVED`, `RETURNED`, `ESCALATION_NOTE`), lado que lo escribió (la mesa de ayuda o el equipo), fecha y hora, y texto (punto 4) recortado a **1.000 caracteres** *(propuesto)* con la marca. Sin nombres de adjuntos |
| Además | Cuántas derivaciones y pasos no se incluyen, y el enlace al ticket en el panel |
| Tamaño | Como máximo 5 × 8 × 1.000 = 40 000 caracteres de texto: del orden de 10 000 a 13 300 tokens |

**`get_ticket`**, con los datos del ticket:

| Aspecto | Decisión |
|---|---|
| Alcance | `mcp:tickets`, como hoy. Los datos del ticket exigen además `mcp:ticket-data`; sin él, la respuesta no los trae, sin error |
| Tickets relacionados | Siempre, como hechos (punto 3) |
| Etiquetas | Los nombres vigentes de las etiquetas del ticket y de las de su empresa en el producto, hasta **20** de cada una *(propuesto)*, recortados a 60 caracteres, y «y N más» |
| Campos | Hasta **20** valores *(propuesto)* de campos con `sharedWithIntegrations`: el `label` del campo y el valor (el `label` de la opción en un `SELECT` o `MULTI_SELECT`), recortado a 500 caracteres; nunca el contexto del sistema ni un `CONTEXT` con `trust: PAGE` (punto 2) |
| Tamaño | Suma como máximo unos 14 000 caracteres a los hechos de hoy (2 × 20 × 60 de etiquetas, 20 × (60 + 500) de campos y 10 relacionados): del orden de 3 500 a 4 700 tokens |

**`list_ticket_fields`** *(propuesto)*: los valores válidos de los filtros de `search_tickets` (punto 6), para que el
cliente los descubra antes de buscar en lugar de adivinarlos.

| Aspecto | Decisión |
|---|---|
| Alcance y llaves | `mcp:ticket-data` (sin él, `403 insufficient_scope`) y las dos llaves de los datos del ticket |
| Argumento | El producto, por su prefijo de tickets (`IBU`), como `search_tickets`; uno solo por llamada |
| Etiquetas | Las **activas** del catálogo del producto (ADR-0091 §1), que sirven para el ticket y para la empresa: el nombre, recortado a 60 caracteres, hasta **100** *(propuesto)* y «y N más». Las archivadas no se listan: no se aplican a tickets nuevos |
| Campos | Los activos con `sharedWithIntegrations` (punto 2), hasta 20 (el límite de ADR-0118 §2): `key`, `label`, `type` y los operadores de filtro que admite (ADR-0118, fase 3). Un `TEXT` se lista sin operadores, porque no filtra |
| Opciones | En un `SELECT` o `MULTI_SELECT` con `source: STATIC`, cada opción con su `value` y su `label` (recortado a 60), hasta **50** por campo y **200** en total *(propuestos)*, con «y N más». Un campo `HOST` no trae opciones: las firma el producto en el token de cada cliente (ADR-0118 §7) y Tasuke no tiene una lista; se filtra con los valores que muestra `get_ticket` |
| Además | El enlace a la configuración del formulario del producto en el panel |
| Tamaño | Como máximo 100 × 60 de etiquetas, 20 × 160 de campos y 200 × (100 + 60) de opciones: unos 41 000 caracteres, del orden de 10 300 a 13 700 tokens. Los topes de opciones dejan entrar un campo `STATIC` completo de 50 opciones y varios medianos sin pasar el presupuesto de Claude Code |

  - **Orden fijo de las comprobaciones**, para cada tipo de contenido, después del alcance que mira la puerta OAuth
    (ADR-0103 §3; la puerta de Slackbot no tiene alcances, ADR-0077 §5):
    1. La política: ¿el agente puede leer el ticket (y, para el diálogo, cada derivación; para `list_ticket_fields`, los
       tickets del producto)? Los mismos casos de uso que el panel (punto 3).
    2. El permiso de ese tipo en el cliente que llama (punto 7).
    3. El interruptor de ese tipo en el producto del ticket (punto 7).
    - En `get_ticket_conversation`, `get_escalation_dialogue` y `list_ticket_fields`, si ningún tipo de la herramienta
      pasa, la respuesta es el mismo texto fijo: «no existe», «no permitido» y «no disponible» se ven iguales, así que no
      dice qué falló ni si el ticket o el producto existen. Si pasa uno, sale solo ese.
    - En `get_ticket`, los datos del ticket que no pasan se omiten sin decir por qué; el resto de la respuesta no cambia.
  - **Visibilidad en `tools/list`:** cada herramienta nueva se lista solo cuando el cliente tiene al menos uno de sus
    permisos **y** al menos uno de los productos del agente tiene encendido ese tipo; `list_ticket_fields`, con
    `ticketData`. Los filtros de datos del ticket de `search_tickets` siguen la misma regla.
  - **Primer consentimiento:** el `401` sin token nombra siempre la misma lista fija, `mcp:tickets` y todos los alcances
    de contenido que existen, igual para toda organización (ADR-0103 §8), para que el primer consentimiento pida los
    alcances de contenido; un alcance otorgado para un tipo que la organización no permite responde el mismo texto
    fijo de «no disponible».
  - **Casos de uso:** leen con la vista del agente de `GetTicket` (mensajes filtrados a los tipos permitidos) y de la
    derivación, del lado de ticketing y de derivaciones, nunca en el adaptador; la política comprueba en el orden de
    arriba.
- **Razón:** herramientas aparte, con alcances propios, dejan los hechos igual para todos y hacen visible, en el
  consentimiento y en la lista de herramientas, qué contenido lee cada una.

### 6. Búsqueda: `search_tickets` con texto y filtros
- **Decisión:** `search_tickets` gana un argumento de texto que usa la búsqueda de
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) y filtros por etiquetas y campos:

| Campo | Cuándo se busca o filtra |
|---|---|
| Número | Siempre |
| Asunto de trabajo: el asunto o, sin asunto, el extracto del primer mensaje | Siempre: ya sale como asunto de trabajo, como hoy en Slack, así que buscarlo no revela nada nuevo |
| Nombre del contacto | Siempre: ya está en la salida |
| Cuerpos de los mensajes públicos | Solo con la conversación: el permiso del cliente y solo en los productos que la tienen encendida |
| Notas internas | **Nunca**, aunque el cliente y el producto las permitan |
| Diálogo de la derivación | **Nunca**, aunque el cliente y el producto lo permitan |
| Etiquetas del ticket y de la empresa | Como filtro por nombre, solo con los datos del ticket |
| Campos personalizados | Como filtro por `key`, solo con los datos del ticket y en campos con `sharedWithIntegrations`, con los operadores de la bandeja (ADR-0118, fase 3): nunca `TEXT` ni el contexto con `trust: PAGE` |

  - **El extracto se trata como parte del asunto,** y es siempre buscable, también cuando el ticket tiene asunto: el
    índice `$text` de los tickets es uno solo, compuesto, y no puede dejar fuera un campo por producto. Solo los
    cuerpos de los mensajes siguen el interruptor de la conversación.
  - **Por qué nunca las notas internas ni el diálogo, aunque estén permitidos:** la búsqueda se volvería un oráculo sobre
    el contenido interno. Una coincidencia es una afirmación sobre el texto («estos tickets dicen X en una nota») para
    muchos tickets a la vez, sin pasar por la lectura de cada uno, y la pregunta y la lista pasan por el LLM de un
    tercero, que en Slackbot puede responder en un canal `external`. Leer las notas o el diálogo de un ticket ya pedido
    queda en las herramientas del punto 5. Además, el filtro de candidatos queda en una sola condición,
    `visibility: PUBLIC`, sin combinaciones por tipo y producto. En el panel nada cambia (quien busca ya ve las notas,
    ADR-0082 §6).
  - **Por qué los cuerpos públicos solo con la conversación encendida:** por el mismo oráculo, buscar en cuerpos de un
    producto apagado revelaría texto que ese producto no dejó salir.
  - **Etiquetas y campos, solo como filtros exactos, nunca texto libre en los valores** (decidido por el dueño del
    producto el 2026-11-25): el LLM traduce la pregunta en lenguaje natural («los tickets de la obra Las Condes») a un
    filtro exacto con los valores de `list_ticket_fields`; el texto de un `TEXT` es dato personal bajo `pii` (ADR-0118,
    fase 3) y no se vuelve buscable; y no hay que indexar los valores ni reconstruir un índice (ADR-0118 §13). Los
    filtros exigen el producto en el esquema, como la bandeja (ADR-0118, fase 3); los nombres se resuelven a ids en el
    caso de uso contra el catálogo de ese producto. Un nombre o una `key` que no existen, o un producto sin los datos del
    ticket encendidos, responden como una búsqueda sin resultados. Sin `mcp:ticket-data`, una llamada con esos filtros
    responde `403 insufficient_scope`. Las filas de la búsqueda siguen siendo hechos, sin etiquetas ni campos.
  - **Requisitos de implementación:**
    - **El filtro va en la consulta de candidatos, no después.** Los mensajes ganan el producto de su ticket
      *(propuesto)*, con una migración hacia adelante para los existentes (staging tiene datos), y se actualiza cuando
      el ticket recibe o cambia de producto (ADR-0018). La visibilidad y el producto entran en los dos adaptadores:
      como campos de filtro de `messages_search` en Atlas (hay que reconstruir el índice) y como condiciones de la misma
      consulta `$text` en el motor de texto. La consulta del MCP filtra `visibility: PUBLIC` y los productos con la
      conversación permitida.
    - **Sin señal de truncado:** el motor de texto lee como máximo 1.000 mensajes candidatos, contados en toda la
      organización antes del alcance del agente, y al llegar al tope el caso de uso responde `truncated`. Esa señal
      revelaría volumen fuera del alcance del agente. El MCP **nunca dice si hay más coincidencias** que las filas que
      devuelve; solo da el enlace «ver todo en el panel» (ADR-0077 §2).
    - El puerto `TicketSearch` gana la restricción por consulta de campos, visibilidad y productos. La búsqueda del
      panel sigue igual.
- **Razón:** resuelve la pregunta abierta 3 de ADR-0103 sin abrir un canal de búsqueda para lo interno.

### 7. Quién lo enciende
- **Decisión:** cada tipo sale por un cliente solo con **dos llaves**, las dos apagadas por defecto: que la organización
  permita ese tipo a ese cliente **y** que el producto del ticket lo tenga encendido.
  - **Permisos por cliente** (pregunta abierta 2, decidida; pregunta abierta 5): en la configuración del MCP de la
    organización (ADR-0103 §6, página «Asistentes de IA»), `TENANT_ADMIN` decide por separado, para cada cliente, cada
    uno de los cuatro tipos. Son las marcas `conversation`, `internalNotes`, `escalationDialogue` y `ticketData`
    *(propuestas)* de su entrada en `mcpClients`, apagadas por defecto.
  - **Interruptores por producto**, uno por tipo: «Conversación pública», «Notas internas», «Diálogo de la derivación» y
    «Datos del ticket» en los clientes MCP *(propuestos)*, apagados por defecto, en una sección del producto.
  - **`TENANT_ADMIN`** puede encender o apagar cualquiera de los cuatro en cualquier producto, **aunque no sea miembro**
    (pregunta abierta 3, decidida). Es una excepción explícita a [ADR-0026](0026-sin-autoadministracion-de-roles.md) y a
    `ProductConfigurationPolicy`: no está operando el producto, sino autorizando una salida de datos de la organización
    hacia un tercero, como el interruptor de ADR-0070. Todo otro ajuste del producto sigue exigiendo membresía.
  - **`PRODUCT_ADMIN`** puede encenderlos o apagarlos en sus propios productos si la organización lo permite: una sola
    marca de la organización para los cuatro (decidido por el dueño del producto el 2026-11-25, pregunta abierta 6),
    que decide `TENANT_ADMIN`, apagada por defecto.
  - Si `TENANT_ADMIN` retira ese permiso, los productos ya encendidos quedan como están; solo cambia quién puede
    cambiarlos.
  - Si un cliente se deshabilita o pierde el permiso de un tipo, ese tipo no sale por él, aunque el producto lo tenga
    encendido. Encender un tipo en un producto sin clientes con ese permiso no tiene efecto hasta dárselo a uno.
  - Las políticas viven en los casos de uso, `ConfigureMcpClients` (ADR-0103 §6, con las marcas nuevas),
    `ConfigureProductMcpContent` y `ConfigureMcpContentDelegation` *(propuestos)*, nunca en la interfaz (regla de oro
    9, [ADR-0017](0017-roles-y-permisos.md)). La excepción de `TENANT_ADMIN` vive en la política de
    `ConfigureProductMcpContent`; `ProductConfigurationPolicy` no cambia.
- **Auditoría:** cada cambio emite un evento con el actor (ADR-0021), con marcas y nunca contenido:
  - `products.mcp-content-configured` *(propuesto)* con
    `{ productId, conversation, internalNotes, escalationDialogue, ticketData }`.
  - `installation.mcp-content-delegation-configured` *(propuesto)* con `{ productAdminsMayConfigure }`.
  - Los permisos por cliente, con `installation.mcp-clients-configured` (ADR-0103 §6), cuyos `clients` llevan las
    cuatro marcas.
- **Dónde se guarda** (sin cambiar la forma de ningún documento existente: staging tiene datos):
  - En el documento del producto (`products`), `mcpContent` *(propuesto)*:
    `{ conversation?, internalNotes?, escalationDialogue?, ticketData? }`, booleanos. Sin el campo o sin una marca,
    apagado.
  - En `integration_settings` (ADR-0070 §8), `mcpContentByProductAdmins` *(propuesto)*, como subdocumento
    `{ value, updatedAt, updatedBy }` (ADR-0103 §6): sin el campo, apagado.
  - Los permisos por cliente, en cada entrada de `mcpClients`, que pasa de `{ client }` a
    `{ client, conversation?, internalNotes?, escalationDialogue?, ticketData? }`: sin una marca, apagado. Las entradas
    que ya existen se leen igual, sin migración.
- **Razón:** el contenido es del producto y quien lo administra lo conoce mejor; la organización decide qué clientes
  reciben cada tipo y si delega la decisión del producto, porque responde por la salida de datos hacia terceros.

### 8. Avisos de tercero
- **Decisión:** cada permiso muestra su propio aviso fijo al encenderse, con el nombre del proveedor (Anthropic o
  Slack); la retención no está verificada (ADR-0103, pregunta abierta 4):
  - **Conversación pública:** el texto que escribió el cliente y las respuestas los procesa el LLM del tercero.
  - **Notas internas** y **diálogo de la derivación:** el trabajo interno de la mesa de ayuda y de los equipos lo
    procesa el LLM del tercero.
  - **Datos del ticket:** las etiquetas y los valores de los campos, que pueden traer datos personales en un `TEXT`, los
    procesa el LLM del tercero.
  - **Para Slackbot**, cada aviso agrega que la respuesta puede terminar en un canal de Slack. Los de **notas internas**
    y **diálogo de la derivación** dicen además, de forma explícita, que **la pregunta y la respuesta pueden ocurrir en
    un canal `external` (Slack Connect) compartido con otra empresa**, porque Tasuke no conoce el canal (ADR-0077 §3):
    lo interno puede quedar a la vista de personas de esa empresa.
  - **Al encender un tipo en un producto,** el panel muestra el aviso de ese tipo con los clientes que tienen el
    permiso. Al habilitar después un cliente nuevo, el aviso de ADR-0103 §6 menciona además los productos con algún tipo
    encendido.
  - **Versión alojada:** el registro de terceros que procesan datos ([07](../07-requisitos-no-funcionales.md)) anota qué
    tipos de contenido llegan a cada proveedor.
- **Razón:** quien enciende una salida tiene que saber qué sale y a quién llega; la promesa de IA local de
  [12](../12-modelo-de-producto.md) sigue siendo sobre la IA que opera Tasuke Desk.

## Consecuencias
- Los agentes pueden preguntar a la IA qué pidió el cliente, qué anotó la mesa, qué contestó el especialista o de qué
  obra es un ticket, sin abrir el panel, en los productos y los clientes que lo deciden, tipo por tipo.
- **Contenido interno procesado por terceros:** con las notas internas o el diálogo de la derivación, texto que nunca
  salía de Tasuke llega al LLM de Anthropic o de Slack, bajo una retención que no está verificada.
- **Exposición en Slack Connect:** con Slackbot, las notas internas, el diálogo de la derivación y los datos del ticket
  pueden terminar en un canal `external` compartido con otra empresa. Tasuke no lo puede impedir ni detectar; solo lo
  avisa (punto 8) y la regla de oro 2 lo admite para el MCP.
- **Datos personales que no se detectan:** solo se reemplaza el correo exacto del contacto. Un teléfono escrito en el
  texto (de un mensaje, una nota, un paso o un valor `TEXT`), u otros datos que alguien escriba (documentos de
  identidad, direcciones), salen tal cual. El corte de la firma lo reduce, pero la firma se detecta por heurística
  (ADR-0073 §2), y las notas y el diálogo no tienen firma que cortar.
- **El extracto es siempre buscable:** una coincidencia puede venir del comienzo del primer mensaje público de un
  producto con la conversación apagada. Se acepta: es texto público del cliente, el mismo que Slack ya muestra como
  asunto cuando no hay otro, y nunca `INTERNAL`.
- **Más riesgo de prompt injection:** el texto lo escribe el cliente, y también llega lo que los agentes copian en una
  nota o un paso. Está acotado porque ninguna herramienta de Tasuke escribe, pero un texto puede inducir al LLM a usar
  otro servidor MCP que el agente tenga conectado (por ejemplo, uno que envía correos) y llevar contenido interno a
  otro lado. Tasuke no lo puede impedir; los avisos del punto 8 y el consentimiento de ADR-0103 §7 lo dicen.
- La lista de herramientas depende del agente; un cliente que guarde la lista puede ofrecer una herramienta después de
  un apagado, y la llamada responde «no disponible».
- El reemplazo del correo y el corte de la firma salen del contexto de Slack a un lector compartido, que también cubre
  las notas, los pasos de la derivación y los valores `TEXT`.
- `TicketSearch` gana una restricción de campos, visibilidad y productos por consulta. Los mensajes ganan el producto de
  su ticket (con su migración), y `messages_search` se reconstruye. La búsqueda del panel no cambia.
  - **La reconstrucción no ocurre sola al desplegar:** una organización que ya eligió Atlas Search ve el índice como
    `outdated` (ADR-0082, fase C) y sus búsquedas, las del panel también, usan `$text` hasta que alguien vuelve a elegir
    Atlas («Reintentar» en el panel), que envía la definición nueva.
  - **Un mensaje sin producto no coincide nunca en la búsqueda del MCP:** los de un ticket en triage, los que la migración
    todavía no alcanzó y los que una réplica de la versión anterior escriba durante una actualización gradual. Es un cierre
    por defecto: solo pierde coincidencias por cuerpo, nunca muestra de más.
- `TENANT_ADMIN` gana una excepción acotada a ADR-0026, para los cuatro interruptores.
- **El catálogo sale entero:** con los datos del ticket, `list_ticket_fields` revela al tercero los nombres de todas las
  etiquetas activas y las opciones estáticas de los campos compartidos del producto, aunque ningún ticket que el agente
  pidió las use. Un valor `HOST` solo se puede filtrar si la IA ya lo vio en un ticket.
- Las reglas de oro 2 y 7 cambian de redacción al aceptarse; ADR-0077 §3, ADR-0091 §6 y ADR-0118 §12 quedan con una
  excepción para los clientes MCP.

## Rollout
Después de los slices de [ADR-0103](0103-servidor-mcp-para-varios-clientes.md):
1. **Slice 1:** el lector compartido (corte de la cita y la firma, texto plano, reemplazo del correo) del lado de
   ticketing y contactos; Slack pasa a usarlo sin cambios visibles. Los tickets relacionados en `get_ticket`, que no
   dependen de ningún permiso.
2. **Slice 2:** las cuatro marcas por cliente, `mcpContent` por producto, la marca de delegación, las políticas (con la
   excepción de `TENANT_ADMIN`), los eventos y los avisos.
3. **Slice 3:** `get_ticket_conversation` con los mensajes públicos y las notas internas, los alcances
   `mcp:conversation` y `mcp:internal-notes` y su visibilidad en `tools/list`.
4. **Slice 4:** `get_escalation_dialogue` y el alcance `mcp:escalation-dialogue`.
5. **Slice 5:** los datos del ticket en `get_ticket`, `list_ticket_fields`, sus filtros en `search_tickets` y el
   alcance `mcp:ticket-data`.
6. **Slice 6:** el producto en los mensajes (con su migración), la visibilidad y el producto en los dos índices
   (reconstruir `messages_search`), la restricción en `TicketSearch` y el texto en `search_tickets`, sin `truncated`.

## Fuera de alcance
- El contenido de los adjuntos, y los nombres de adjuntos del diálogo de la derivación.
- El contexto del sistema y los campos `CONTEXT` con `trust: PAGE`.
- Buscar por texto en los valores de los campos (ADR-0118 §13).
- Detectar teléfonos u otros datos personales escritos en el texto.
- Herramientas que escriben.
- Una elección por agente: el agente no puede apagar un tipo solo para sí (puede revocar el cliente, ADR-0103 §7).

## Alternativas consideradas
- **Un solo interruptor por organización, como ADR-0070:** más simple, pero el contenido es del producto y algunos
  productos tienen datos más sensibles que otros.
- **Un solo permiso para todos los clientes:** trata igual a Slackbot, cuya respuesta puede terminar en un canal
  `external`, y a Claude (pregunta abierta 2).
- **Un solo permiso para todo el contenido:** obliga a sacar las notas internas para tener la conversación pública, o
  a renunciar a las dos.
- **Niveles acumulativos** (hechos < conversación < notas < diálogo): parece más simple, pero se pierden combinaciones
  útiles, como los datos del ticket sin la conversación o el diálogo de la derivación sin las notas.
- **Notas internas solo para Claude:** descartado por el dueño del producto. Slackbot también puede recibirlas, con el
  aviso explícito del canal `external` (punto 8).
- **Las notas internas en una herramienta propia:** parte una misma línea de tiempo y la IA pierde el orden entre una
  nota y la respuesta que sigue.
- **El diálogo de la derivación dentro de `get_ticket_conversation`:** mezcla dos agregados con políticas distintas y
  rompe el presupuesto de tamaño.
- **Usar el interruptor de ADR-0070 para el diálogo en el MCP:** es de toda la organización y solo para Slack; no
  distingue clientes ni productos.
- **Una marca de delegación por tipo:** permitiría delegar la conversación pública y quedarse con las notas internas,
  pero cuadruplica la configuración de la organización. Se eligió una sola marca: es más simple, al costo de que
  `TENANT_ADMIN` no puede delegar un tipo sin delegar los otros (pregunta abierta 6).
- **Buscar por texto dentro de los valores de los campos:** exige indexar texto bajo `pii` y reconstruir un índice; los
  filtros exactos con `list_ticket_fields` cubren la pregunta.
- **Que la IA adivine los valores de los filtros:** un nombre mal escrito responde como una búsqueda sin resultados y la
  IA no sabe por qué; por eso existe `list_ticket_fields`.
- **Solo `TENANT_ADMIN`:** obliga a pasar por la organización para algo que conoce el administrador del producto.
- **`PRODUCT_ADMIN` siempre:** quita a la organización la decisión sobre una salida de datos a terceros.
- **`TENANT_ADMIN` solo con membresía:** obliga a pedir un rol en cada producto solo para autorizar una salida de datos
  (pregunta abierta 3).
- **El texto dentro de `get_ticket`:** cambia una herramienta que hoy es igual para todos y esconde que se lee texto.
- **Buscar en todos los cuerpos, o en las notas cuando están permitidas:** lo interno y los cuerpos de productos
  apagados se revelarían por las coincidencias (punto 6).
- **Sacar el extracto de la búsqueda en los productos apagados:** exige partir el índice `$text` de los tickets, y el
  extracto ya sale como asunto de trabajo cuando no hay otro.

## Preguntas abiertas
1. **Topes:** 20 mensajes de 2.000 caracteres con 5 nombres de adjuntos; 5 derivaciones con 8 pasos de 1.000
   caracteres; 20 etiquetas de cada clase, 20 campos de 500 caracteres y 10 relacionados en `get_ticket`; 100 etiquetas
   y 50 opciones por campo (200 en total) en `list_ticket_fields` son una propuesta; se ajustan en el spike con tickets reales.
2. **Slackbot frente a Claude.** **Decidida (dueño del producto, 2026-11-07; ampliada el 2026-11-25):** en la
   configuración del MCP de la organización, `TENANT_ADMIN` decide por separado para cada cliente cada tipo de contenido,
   apagado por defecto; un tipo sale solo si el cliente lo permite **y** el producto lo tiene encendido. Para Slackbot,
   cada permiso avisa del canal `external` (puntos 7 y 8). Descartado: un solo permiso para todos los clientes, y dejar
   a Slackbot sin contenido.
3. **`TENANT_ADMIN` sin membresía.** **Decidida (dueño del producto, 2026-11-07; vale para los cuatro interruptores
   desde el 2026-11-25):** `TENANT_ADMIN` enciende o apaga el contenido de cualquier producto aunque no sea miembro,
   como excepción explícita a ADR-0026, porque autoriza una salida de datos de la organización y no opera el producto;
   todo otro ajuste del producto sigue exigiendo membresía (punto 7). Descartado: exigirle membresía, como al resto de
   la configuración del producto.
4. **Mensajes importados.** **Decidida (dueño del producto, 2026-11-07):** los mensajes `IMPORTED` (ADR-0078) entran
   marcados con el tipo de autor `IMPORTED`, sin el nombre que mostraban en la mesa de origen, los públicos con la
   conversación y los internos con las notas (punto 5). Descartado: dejar fuera los importados, y mostrarlos con el
   nombre del autor de origen.
5. **Contenido más allá de la conversación pública.** **Decidida (dueño del producto, 2026-11-25):** cuatro tipos
   (conversación pública, notas internas, diálogo de la derivación y datos del ticket), cada uno con su permiso por
   cliente y su interruptor por producto (punto 2); los tickets relacionados siempre como hechos, solo los legibles
   (punto 3); la búsqueda nunca mira las notas internas ni el diálogo de la derivación, y los datos del ticket filtran
   solo con su permiso (punto 6); un aviso por permiso, con el canal `external` explícito para Slackbot (punto 8); se
   enmienda también la regla de oro 2 y la 1 no cambia (punto 1). Descartado: un solo permiso para todo, niveles
   acumulativos y las notas internas solo para Claude.
6. **Campos, delegación y filtros.** **Decidida (dueño del producto, 2026-11-25):** solo los campos con
   `sharedWithIntegrations` llegan al MCP, y nunca el contexto del sistema ni un `CONTEXT` con `trust: PAGE` (punto 2);
   una sola marca, `mcpContentByProductAdmins`, delega los cuatro interruptores al `PRODUCT_ADMIN` (punto 7); las
   etiquetas y los campos son solo filtros exactos de `search_tickets`, con `list_ticket_fields` para descubrir sus
   valores (puntos 5 y 6). Descartado: una marca de delegación por tipo, y buscar por texto dentro de los valores.
