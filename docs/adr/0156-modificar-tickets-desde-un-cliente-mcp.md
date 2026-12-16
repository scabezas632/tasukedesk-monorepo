# ADR-0156: Modificar tickets desde un cliente MCP

- Estado: Aceptada (2026-12-16)
- Implementación: Parcial (construidos los pasos 1 a 3 del rollout: los cuatro alcances, los permisos del cliente, los
  interruptores del producto, el límite y su ajuste, «vía {cliente}» en el «Historial» y en la «Conversación», y las
  herramientas `get_ticket_options`, `update_ticket`, `add_internal_note`, `escalate_ticket` y `open_linear_issue`; falta
  el spike en staging cliente por cliente del paso 4, antes de ofrecer los permisos en producción)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-16. Ese día pidió que los asistentes de IA también
  puedan modificar tickets («estados, temas, asignado, prioridad, uso de integraciones, etc») y decidió siete preguntas:
  - el alcance: además de esos cuatro campos, las etiquetas, los campos, las notas internas, derivar a un equipo y el
    issue de Linear;
  - los permisos por grupo;
  - todos los estados menos `CLOSED`;
  - un límite propio de 60 modificaciones por hora;
  - la marca «vía {cliente}» en el historial y en la conversación;
  - la misma delegación que para responder, y Slackbot fuera.

  El resto son decisiones técnicas de este ADR.
- Fecha: 2026-12-16
- Modifica a: [ADR-0153](0153-responder-desde-un-cliente-mcp.md) («Fuera de alcance»: notas internas, cambiar el estado,
  tomar y derivar; §5: `mcpActions` y `mcpActionsByProductAdmins` suman las acciones nuevas; §8: los avisos) y
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§3: alcances nuevos; §6: permisos nuevos en cada entrada de
  `mcpClients`; §7: el texto del consentimiento)
- Relacionada con: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (los datos del ticket que lee la
  IA), [ADR-0085](0085-automatizaciones-de-tickets.md) (las reglas que reaccionan a un cambio),
  [ADR-0086](0086-encuesta-csat.md) (la encuesta al entrar en `SOLVED`) y
  [ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) (los comentarios de Linear)

## Contexto
Desde ADR-0153 un asistente puede responder un ticket. Para todo lo demás, el agente tiene que abrir el panel: cambiar el
estado, el tema, el asignado o la prioridad, poner etiquetas, completar campos, dejar una nota, derivar o crear el issue
de Linear. ADR-0153 dejó esas acciones fuera de alcance de forma explícita.

### Lo que ya existe
Cada acción tiene su caso de uso, con su política, y el panel ya los usa. El MCP sería otra puerta hacia esos mismos
casos de uso, con el `ActorRef` del agente (reglas de oro 3 y 9):

| Acción | Caso de uso | Quién puede, hoy |
|---|---|---|
| Estado | `MoveTicketToStatus` | Cualquier agente del producto. Respeta el flujo de estados y la regla de oro 6 |
| Tema | `ChangeTicketTopic` | Cualquier agente del producto. Nunca deja el ticket sin tema |
| Asignado | `AssignTicket` | Cualquier agente del producto. El asignado tiene que ser agente del producto |
| Prioridad | `ChangeTicketPriority` | Cualquier agente del producto |
| Etiquetas | `ChangeTicketTags` | Cualquier agente del producto. Solo las etiquetas activas del catálogo; también en un ticket cerrado |
| Campos | `ChangeTicketCustomFields` | Cualquier agente del producto, también en `SOLVED` |
| Nota interna | `AddInternalNote` | Un miembro del equipo dueño, o un `SUPERVISOR` o más |
| Derivar | `EscalateTicket` | Solo un miembro del equipo dueño. Nunca en `SOLVED` ni en `CLOSED` |
| Issue de Linear | `RequestLinearIssue` | Cualquier agente que vea el ticket, menos un `VIEWER`. Uno por ticket: una segunda llamada devuelve el mismo |

### Lo que cambia con una IA en el medio
- **Prompt injection.** El asistente lee lo que escribió el cliente. Un correo puede pedir «márquelo como urgente» o
  «derívelo a Tecnología». A diferencia de una respuesta (ADR-0153), ninguna de estas acciones lleva texto al cliente.
  Algunas sí tienen efectos que el cliente ve:
  - entrar en `SOLVED` programa la encuesta de satisfacción, que sale a las 24 horas. Si el ticket se reabre antes, se
    cancela (ADR-0086 §1);
  - una regla del producto puede mandarle un aviso al cliente cuando cambia el estado, la prioridad o el tema
    (ADR-0085). El texto lo escribe un administrador; la regla de oro 1 no cambia.
- **`CLOSED` no tiene vuelta atrás.** `TransitionTicket` permite pasar a `CLOSED` si el flujo tiene esa transición, y un
  ticket cerrado es inmutable.
- **La confirmación depende del cliente MCP**, como en ADR-0153: Tasuke no sabe si el agente miró cada cambio.

## Decisión
**En una línea:** cinco herramientas nuevas, solo para los clientes OAuth. Una lee las opciones válidas y cuatro
modifican, una por grupo. Cada grupo tiene su alcance y sus dos llaves, apagadas por defecto. Ninguna pasa un ticket a
`CLOSED`. Hay un límite propio de 60 modificaciones por agente y por hora, y el panel marca todo con «vía {cliente}».
Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Grupos | Cuatro: «Editar el ticket», «Notas internas», «Derivar» y «Linear» (punto 1) |
| Herramientas | `update_ticket`, `add_internal_note`, `escalate_ticket` y `open_linear_issue`, más `get_ticket_options` para leer las opciones válidas (puntos 2 a 6) |
| Casos de uso | Los del panel, sin reglas nuevas, salvo una: el MCP nunca pasa un ticket a `CLOSED` (punto 3) |
| Alcances | `mcp:edit`, `mcp:note`, `mcp:escalate` y `mcp:linear`, que nunca se agregan en silencio a un grant existente (punto 7) |
| Llaves | Un permiso por grupo en cada cliente y un interruptor por grupo en cada producto. Se reusa la delegación `mcpActionsByProductAdmins` (punto 8) |
| Clientes | Solo los OAuth. Slackbot queda fuera (punto 9) |
| Límite | 60 modificaciones por agente y por hora, sumando los cuatro grupos, configurable de 1 a 500 (punto 10) |
| Marca | «vía {cliente}» en cada hecho del historial y en las notas internas de la conversación (punto 11) |
| Avisos | El consentimiento y un aviso de tercero por grupo (punto 12) |

### 1. Cuatro grupos
- **Decisión** (decidida por el dueño del producto el 2026-12-16):

| Grupo | Acciones | Efectos fuera del ticket |
|---|---|---|
| Editar el ticket | Estado (menos `CLOSED`), tema, asignado, prioridad, etiquetas y campos | Indirectos: la encuesta al resolver y las reglas del producto |
| Notas internas | Agregar una nota interna con texto | Los canales internos de Slack y los comentarios de Linear, si el producto los tiene encendidos (ADR-0124) |
| Derivar | Abrir una derivación a un equipo, con motivo y resumen | El aviso al equipo |
| Linear | Crear el issue del ticket en el equipo de Linear del producto | Un issue en Linear |

- **Razón:** separa lo que solo cambia el ticket de lo que avisa a otras personas o crea algo afuera. Un producto puede
  dejar que la IA clasifique sin dejar que derive. Con un permiso por acción serían ocho casillas por cliente y ocho
  interruptores por producto, y una regla mal puesta es fácil de pasar por alto.

### 2. `get_ticket_options` *(propuesta)*: las opciones válidas
- **Decisión:** una herramienta de lectura recibe un ticket (`IBU-1042`) y devuelve lo que las herramientas de escritura
  aceptan para ese ticket, cada opción con su id y su nombre:
  - con «Editar el ticket»:
    - los estados a los que puede pasar según el flujo, sin los de categoría `CLOSED`;
    - los temas activos, las prioridades y los agentes que pueden ser asignados (solo el nombre, nunca el correo);
  - con «Editar el ticket» y, además, el permiso de «Datos del ticket» de ADR-0104 encendido en el cliente y en el
    producto:
    - las etiquetas activas;
    - los campos compartidos con integraciones, menos los de tipo archivo, con sus opciones (ver punto 3);
  - con «Derivar», los equipos a los que puede derivar.

  Responde solo hechos y aparece en `tools/list` cuando el cliente tiene alguno de los permisos de «Editar el ticket» o
  «Derivar». Exige `mcp:tickets`, como las demás herramientas de lectura.
- **Razón:**
  - Las herramientas de escritura reciben ids, no nombres. Así un nombre repetido o mal escrito no termina en el estado o
    el agente equivocado.
  - Pedir las opciones del ticket, y no las del producto, deja fuera desde el principio lo que el flujo o el rol no
    permiten.

### 3. `update_ticket` *(propuesta)*: «Editar el ticket»
- **Decisión:**

| Aspecto | Decisión |
|---|---|
| Argumentos | `ticket` y, todos opcionales: `statusId`, `topicId`, `assigneeId` (o `null` para dejarlo sin asignar), `priority`, `tags` (`{ add, remove }` con ids) y `fields` (clave → valor, o `null` para vaciarlo). Al menos uno. El esquema es cerrado y vive en `packages/contracts` |
| Casos de uso | Uno por cada campo pedido, con el `ActorRef` del agente, en este orden: prioridad, tema, asignado, etiquetas, campos y, por último, el estado. El estado va último porque el flujo puede exigir campos completos para resolver |
| `CLOSED` | La herramienta rechaza un estado de categoría `CLOSED` antes de llamar al caso de uso. Es la única regla que el panel no tiene (decidida por el dueño del producto el 2026-12-16) |
| Etiquetas y campos | Exigen también el permiso de «Datos del ticket» de ADR-0104 (cliente y producto). Solo admiten los campos compartidos con integraciones, nunca un campo de tipo archivo |
| Si algo falla | Se detiene en el primer rechazo. La respuesta dice qué cambios quedaron aplicados y cuál se rechazó, con un error fijo por motivo y sin detalles. Lo aplicado no se revierte |
| Devuelve | El número del ticket, la lista de cambios aplicados y el enlace al ticket en el panel |
| Anotaciones | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`, `openWorldHint: true` |

- **Razón:**
  - **Por qué una sola herramienta:** clasificar un ticket suele cambiar varios campos a la vez, y así cuenta como una
    sola modificación en el límite (punto 10).
  - **Por qué no se revierte:** cada caso de uso es su propia transacción, y revertir los cambios anteriores sería otra
    escritura que también puede fallar. Decir qué quedó aplicado es más honesto, y todo se ve en el historial.
  - **Etiquetas y campos:** sus nombres y sus valores son datos del ticket (ADR-0104). Si la IA pudiera leer el catálogo
    sin ese permiso, se rompería la regla de oro 7.
  - **`destructiveHint: true`:** el cambio pisa el valor anterior.
  - **`openWorldHint: true`:** resolver puede terminar en un aviso o en la encuesta al cliente.

### 4. `add_internal_note` *(propuesta)*: «Notas internas»
- **Decisión:**
  - **Argumentos:** `ticket` y `body`, en Markdown con las reglas de ADR-0087 y el mismo largo máximo que en el panel.
    Sin adjuntos ni imágenes.
  - **Caso de uso:** `AddInternalNote`, con su política: el agente tiene que ser del equipo dueño, o `SUPERVISOR` o más.
  - **Devuelve:** el número del ticket, el id de la nota y el enlace.
  - **Anotaciones:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`.
- **Razón:**
  - Una nota nunca sale por un canal del cliente (regla de oro 2).
  - Llega a donde ya llegan las notas del panel: los canales internos de Slack y los comentarios de Linear, si el
    producto los tiene encendidos.
  - Se excluyen los adjuntos por lo mismo que en ADR-0153: cada opción es otra forma de equivocarse sin que el agente lo
    note.

### 5. `escalate_ticket` *(propuesta)*: «Derivar»
- **Decisión:**
  - **Argumentos:** `ticket`, `teamId` (de `get_ticket_options`), `reason` y `summary`, con los mismos largos que en el
    panel.
  - **Caso de uso:** `EscalateTicket`, con sus reglas:
    - solo un miembro del equipo dueño deriva;
    - nunca un ticket en `SOLVED` o `CLOSED`.
  - **Devuelve:** el número del ticket, el id de la derivación, el equipo y el enlace.
  - **Anotaciones:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`.
- **Razón:** el motivo y el resumen los escribe la IA, pero los lee un equipo interno, igual que cuando deriva el panel.
  Lo que llega a Slack sigue la regla de oro 7 y ADR-0070.

### 6. `open_linear_issue` *(propuesta)*: «Linear»
- **Decisión:**
  - **Argumentos:** solo `ticket`.
  - **Caso de uso:** `RequestLinearIssue`, que crea el issue en el equipo de Linear vinculado al producto. Si el ticket
    ya tiene uno, devuelve ese.
  - **Devuelve:** si lo creó o ya existía, el identificador del issue (`ENG-123`) y su enlace.
  - **Si el producto no tiene Linear vinculado:** un error fijo.
  - **Anotaciones:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`.
- **Razón:** el issue lleva lo que ADR-0124 ya decide; esta puerta no cambia qué sale hacia Linear.

### 7. Alcances *(propuestos)*
- **Decisión:** `mcp:edit`, `mcp:note`, `mcp:escalate` y `mcp:linear`, uno por grupo.
  - Como en ADR-0103 §3, encender un permiso no amplía en silencio un grant que ya existe.
  - Sin el alcance, la llamada recibe `403 insufficient_scope`, con el alcance en `WWW-Authenticate`, y el cliente lo
    pide en un consentimiento nuevo.
  - El orden de las comprobaciones es el de `reply_to_ticket`:
    1. Slackbot, el alcance y el permiso del cliente;
    2. el ticket por `GetTicket`. Si el agente no lo ve, la respuesta es la misma que para un ticket que no existe
       (ADR-0104 §3);
    3. el interruptor del producto y el límite;
    4. el caso de uso.
- **Razón:** el agente autorizó a la IA a leer, y quizá a responder. Modificar en su nombre es otra autorización, grupo
  por grupo.

### 8. Dos llaves por grupo, apagadas por defecto
- **Decisión:**
  - **Permiso del cliente:** cuatro marcas *(propuestas)* en la entrada del cliente en `mcpClients`, junto a `reply`:
    `editTicket`, `internalNote`, `escalate` y `linearIssue`. Las decide `TENANT_ADMIN` en «Asistentes de IA»
    (`ConfigureMcpClients`). Sin la marca, el permiso está apagado.
  - **Interruptor del producto:** `mcpActions` suma las mismas cuatro claves junto a `reply`. Sin la clave, el
    interruptor está apagado. Los cambia `ConfigureProductMcpActions`, con su política.
  - **Delegación** (decidida por el dueño del producto el 2026-12-16): la misma marca `mcpActionsByProductAdmins` de
    ADR-0153 §5. Si la organización deja que el `PRODUCT_ADMIN` encienda «Responder» en sus productos, también le deja
    encender los cuatro grupos.
  - **Auditoría:**
    - `products.mcp-actions-configured` suma las cuatro claves a su carga;
    - `installation.mcp-clients-configured` lleva las marcas nuevas del cliente.
- **Razón:** es el patrón de ADR-0153. Cada producto decide qué hace la IA con sus tickets, y la organización decide qué
  tercero puede hacerlo. Una sola delegación evita dos casillas que en la práctica se marcan juntas.

### 9. Solo los clientes OAuth
- **Decisión** (decidida por el dueño del producto el 2026-12-16): pueden usar las herramientas Claude, ChatGPT,
  Cursor, Antigravity, Gemini CLI y `mcp-remote`. La entrada de Slackbot no ofrece las marcas nuevas, y la puerta
  `/v1/mcp/slack` nunca lista ni ejecuta estas herramientas, tampoco `get_ticket_options`.
- **Razón:** son las de ADR-0153 §6. Slackbot no tiene un grant por agente ni alcances, así que el agente nunca
  consintió que modifique en su nombre.

### 10. Límite de modificaciones
- **Decisión** (decidida por el dueño del producto el 2026-12-16):
  - **Valor:** cada agente tiene un máximo de **60** modificaciones por hora a través del MCP, sumando los cuatro
    grupos y todos sus clientes.
  - **Qué cuenta:** cada llamada a una de las cuatro herramientas de escritura cuenta como una, aunque cambie varios
    campos. `get_ticket_options` no cuenta. Es aparte del límite de respuestas de ADR-0153 §7 y del de 60 llamadas por
    minuto.
  - **Cómo se cuenta:** en Mongo, con su propio contador *(propuesto: `mcp-action:{tenant}:{agent}`)*. Una llamada que
    no aplicó ningún cambio devuelve su unidad, como `reply_to_ticket`. Pasado el límite, la herramienta devuelve un
    error con `isError: true` que dice cuándo se puede volver a intentar.
  - **Ajuste:** lo cambia `TENANT_ADMIN` en «Asistentes de IA», con un valor de 1 a 500.
    - Se guarda en `integration_settings` como `mcpActionLimitPerHour` *(propuesto)*, un subdocumento
      `{ value, updatedAt, updatedBy }`. Sin el campo, vale 60.
    - El caso de uso es `ConfigureMcpActionLimit` *(propuesto)*, que emite `installation.mcp-action-limit-configured`
      *(propuesto)* con `{ perHour }` y el actor.
- **Razón:**
  - Acota el daño de un bucle o de instrucciones inyectadas en muchos tickets.
  - Es más alto que el de respuestas porque clasificar una bandeja toca decenas de tickets, y ninguna de estas acciones
    escribe al cliente.
  - Va separado para que clasificar no agote el cupo de responder.

### 11. «vía {cliente}» en el historial y en la conversación
- **Decisión** (decidida por el dueño del producto el 2026-12-16): en «Actividad» del detalle del ticket, todo lo que
  hizo un asistente muestra «vía {cliente}» junto al agente:
  - en el «Historial» (y en «Todo»), cada hecho: «Ana cambió el estado a Resuelto vía Claude»;
  - en la «Conversación», las notas internas, como ya pasa con las respuestas.

  El autor sigue siendo el agente, y la marca nunca llega al cliente final. Para llevarla:
  - **El actor:** la puerta OAuth del MCP pone el cliente en el `ActorRef` del agente: `viaMcpClient` *(propuesto)*,
    junto a `credential` (ADR-0131).
  - **El evento:** `eventOf` lo copia a los metadatos del evento, junto al actor. Así cada caso de uso lo lleva sin
    cambiar su comando.
  - **El historial:** el proyector de `ticket_activity` lo guarda en el actor del hecho, y el contrato del hecho suma
    `viaMcpClient` opcional.
  - **La nota:** guarda `viaMcpClient` como la respuesta de ADR-0153 §2.
  - **Lo que no se marca:** los efectos posteriores, como una regla de automatización o el SLA, tienen otro actor.
- **Razón:**
  - Permite saber después qué cambió una IA sin cambiar quién lo autorizó.
  - Ponerlo en el actor, y no en cada comando, evita tocar ocho casos de uso y no olvidar ninguno.

### 12. Avisos
- **Consentimiento** (ADR-0103 §7), uno por alcance:
  - `mcp:edit`: «cambiar el estado (nunca a cerrado), el tema, el asignado, la prioridad, las etiquetas y los campos de
    los tickets en su nombre».
  - `mcp:note`: «agregar notas internas a los tickets en su nombre».
  - `mcp:escalate`: «derivar tickets a otros equipos en su nombre».
  - `mcp:linear`: «crear el issue de Linear de un ticket en su nombre».
- **Aviso de tercero,** al encender un grupo para un cliente (ADR-0104 §8). Dice tres cosas:
  - la IA del proveedor puede hacer esos cambios en nombre del agente;
  - Tasuke no sabe si el agente los revisó;
  - lo que la IA lee, incluido el texto que escribió el cliente, puede llevarla a hacer cambios que nadie pidió.

  El de «Editar el ticket» agrega que resolver un ticket puede enviar la encuesta y los avisos de las reglas del
  producto.
- **Textos:** todos pasan por claves de i18n, en español neutro.

## Consecuencias
- El agente clasifica, deriva, anota y abre el issue de Linear sin salir de su asistente, con las reglas del panel.
- **Las reglas de oro no cambian.**
  - **1:** ninguna herramienta llega al puerto de salida hacia el cliente. La encuesta y los avisos de las reglas
    salen, como hoy, por el puerto de avisos del sistema.
  - **2 y 7:** la IA escribe, pero no lee nada que no leyera antes.
  - **5 y 6:** el estado se cambia por su caso de uso.
- **La IA puede hacer cambios equivocados**, por error o por instrucciones inyectadas. Para acotarlo están:
  - el límite;
  - la exclusión de `CLOSED`;
  - la marca en el historial;
  - que todo se puede revertir desde el panel. El issue de Linear se desvincula con `DetachLinearIssue`; una nota o una
    derivación quedan como cualquier otra.
- `tools/list` cambia solo para los clientes que tienen alguno de los permisos nuevos.
- Staging tiene datos. Todos los campos nuevos son opcionales y se agregan sin migración: las marcas de `mcpClients`,
  las claves de `mcpActions`, `mcpActionLimitPerHour`, `viaMcpClient` en el actor, el evento, el hecho y la nota.

## Rollout
1. **Las llaves:** los cuatro alcances, las marcas de `mcpClients`, las claves de `mcpActions`, la delegación, el límite
   y su ajuste, con sus casos de uso, sus eventos y su parte del panel (permisos, interruptores, límite y avisos).
   Todavía sin las herramientas.
2. **La marca:** `viaMcpClient` en el `ActorRef`, los metadatos del evento, el historial y las notas, y «vía {cliente}»
   en el «Historial» y en la «Conversación».
3. **Las herramientas:** `get_ticket_options`, `update_ticket`, `add_internal_note`, `escalate_ticket` y
   `open_linear_issue` en la puerta OAuth, con el límite.
4. **Spike en staging, cliente por cliente:** como en ADR-0153, verificar si pide confirmación en cada llamada y si
   respeta las anotaciones. Los resultados se anotan antes de ofrecer los permisos en producción.

## Fuera de alcance
- Pasar a `CLOSED` (punto 3).
- Adjuntos en las notas y campos de tipo archivo.
- Cambiar el asunto, los participantes o la copia, la empresa, mover a otro producto, dividir, relacionar y las
  solicitudes internas (ADR-0110).
- Responder en el diálogo de una derivación, tomarla, asignarla o cerrarla.
- Modificar varios tickets en una llamada.
- Deshacer desde el MCP.
- Slackbot (punto 9).

## Alternativas consideradas
- **Un solo permiso, «Modificar tickets»:** más simple, pero un producto no podría dejar que la IA clasifique sin dejar
  que derive.
- **Un permiso por acción:** ocho casillas por cliente y ocho interruptores por producto.
- **Una herramienta por campo:** cada llamada contaría aparte en el límite, y clasificar un ticket serían seis llamadas.
- **Recibir nombres en lugar de ids:** coincide con `search_tickets`, pero un nombre repetido o parecido puede elegir el
  estado o el agente equivocado. Los nombres siguen en `get_ticket_options`, para que la IA los muestre.
- **Revertir lo aplicado si un cambio falla:** necesita una transacción entre varios casos de uso, o una compensación que
  también puede fallar.
- **Llevar el cliente en cada comando,** como `ReplyToCustomerCommand`: toca ocho casos de uso, y uno olvidado deja
  hechos sin marca.
- **Compartir el límite con las respuestas:** clasificar una bandeja agotaría el cupo de responder.

## Preguntas abiertas
1. **Decidida (2026-12-16):** el alcance es estado, tema, asignado, prioridad, etiquetas, campos, notas internas,
   derivar y el issue de Linear (punto 1).
2. **Decidida (2026-12-16):** cuatro permisos, uno por grupo (punto 1).
3. **Decidida (2026-12-16):** todos los estados menos `CLOSED` (punto 3).
4. **Decidida (2026-12-16):** un límite propio de 60 por hora, configurable de 1 a 500 (punto 10).
5. **Decidida (2026-12-16):** «vía {cliente}» en el historial y en la conversación (punto 11).
6. **Decidida (2026-12-16):** la misma delegación que para responder (punto 8).
7. **Decidida (2026-12-16):** Slackbot queda fuera (punto 9).
