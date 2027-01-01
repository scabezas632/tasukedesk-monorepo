# ADR-0121: Rol de producto «Lector», de solo lectura

- Estado: Aceptada (2026-11-25)
- Implementación: Completa (2026-11-25, en feat/viewer-role). Límites conocidos: el Inicio de Slack muestra a lo sumo 3
  productos de Lector y solo las categorías abiertas; «Asignadas a mí» sigue visible en la bandeja del Lector, siempre
  vacía; una regla de automatización no acepta a un Lector como agente avisado; el rol mínimo del informe de tiempo en
  estado no admite `VIEWER`. Ver «Notas de implementación».
- Decisiones del dueño del producto: 2026-11-25.
  - El equipo de Customer Success necesita ver qué pasa en la mesa de ayuda con los tickets de sus clientes. El rol se
    nombra de forma genérica, porque otros equipos pueden usarlo (§1).
  - Un rol de producto nuevo, **«Lector»** en la interfaz y `VIEWER` en el código, por debajo de `AGENT`:
    `VIEWER` < `AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`. Es de solo lectura pura: nunca responde al cliente ni escribe
    notas internas, nunca toma ni asigna, nunca deriva ni trabaja derivaciones, nunca cambia estado, prioridad, tema,
    asignado, etiquetas, campos ni asunto, nunca descarta, restaura, divide ni clasifica en triaje y nunca usa respuestas
    rápidas (§1, §3).
  - Los roles y las membresías salen siempre de Tasuke Desk (regla de oro 9) y la autorización vive en las políticas de
    los casos de uso. El administrador de la organización lo da y lo quita como cualquier rol de producto, con auditoría,
    y [ADR-0026](0026-sin-autoadministracion-de-roles.md) aplica (§1).
  - Ve las notas internas, en solo lectura. Las derivaciones las lee igual que un `AGENT`: como no pertenece a ningún
    equipo, no lee las derivaciones ni su diálogo (§2; revisado el mismo día, antes se proponía que las leyera todas).
  - Nunca ve el correo ni el teléfono del contacto: [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) §3 se mantiene
    (solo los miembros del equipo dueño). Un `VIEWER` nunca pertenece a un equipo (un miembro de equipo sigue necesitando
    al menos `AGENT`), así que nunca está en el equipo dueño (§2, §4).
  - Ve **todos** los tickets del producto, sin cartera por empresa. No es seguro que una cartera haga falta: queda fuera
    de alcance y, si se pide, sería un ADR futuro (§2).
  - Descarga los adjuntos de los mensajes que ve, como un `AGENT` (§2).
  - En los clientes MCP (Slackbot y Claude, [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) y
    [ADR-0103](0103-servidor-mcp-para-varios-clientes.md)) es un agente más: las mismas herramientas, las mismas reglas
    de salida y los mismos interruptores por organización;
    [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md), aceptada el 2026-11-25, aplica igual. Nuevo **para todos los
    agentes**: `search_tickets` suma dos filtros, la empresa (por su id o por su nombre exacto) y el correo del contacto por coincidencia **exacta**
    normalizada, que nunca se devuelve ni se registra (§6).
  - Bandeja: sí, en solo lectura (vistas y filtros, sin acciones por fila; «Asignadas a mí» no aplica). Informes: los
    gobierna el `reportMinimumRole` del producto ([ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md)),
    que suma el valor `VIEWER`; el valor por defecto sigue siendo `PRODUCT_ADMIN`. App de Slack: el Inicio muestra los
    tickets del producto con los mismos filtros, sin cola personal; en los hilos lee lo que su pertenencia al canal le
    permite (la decide Slack, no Tasuke), y botones como «Tomar» o «Responder» se rechazan en el caso de uso con un texto
    fijo, nunca solo se ocultan. El `VIEWER` nunca aparece como persona asignable (ticket o derivación), ni como miembro
    de un equipo, ni en métricas por agente (CSAT, tiempos) (§5, §7).
- Fecha: 2026-11-25
- Modifica (solo al aceptarse este ADR): [ADR-0017](0017-roles-y-permisos.md) («Tres ejes» y «Roles de producto»: un
  cuarto rol por debajo de `AGENT`), [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (§1: ver
  sigue siendo de todo rol, `VIEWER` incluido; §2 y §3: cambiar tema y prioridad y asignar exigen al menos `AGENT`, y el
  asignado también), [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) (§1 y §3: la
  lectura de la configuración y del directorio de agentes incluye al `VIEWER`),
  [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (§2: dos filtros nuevos en `search_tickets`),
  [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (§3: `reportMinimumRole` admite `VIEWER`),
  [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (§1: el Inicio del `VIEWER`),
  y las escrituras que hoy acepta «todo agente que lee el ticket»:
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (etiquetas), [ADR-0118](0118-campos-personalizados-del-ticket.md)
  (valores de los campos) y [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (abrir una solicitud a otro
  producto)
- Relacionada con: [ADR-0026](0026-sin-autoadministracion-de-roles.md) (nadie administra sus propios roles),
  [ADR-0030](0030-workspace-multi-tenant.md) (§4: el administrador de la organización),
  [ADR-0051](0051-triage-para-todos-los-agentes.md) (triaje para quien pertenece a un equipo),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (§3: quién ve el correo),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (texto escrito por personas en Slack),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (normalización del correo del contacto),
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (contenido de los tickets en los clientes MCP),
  [18 — Roles y permisos](../18-roles-y-permisos.md) (la columna «Lector» describe este rol)

## Contexto

El equipo de Customer Success de la organización acompaña a los clientes después de la venta. Necesita saber qué le pasa
a cada cliente con la mesa de ayuda: qué tickets abrió, en qué estado están, qué se le respondió y qué anotó internamente la mesa.
Hoy Tasuke Desk no tiene una forma de darle esa vista sin darle también la capacidad de cambiar los tickets:

- **Sin rol en el producto** no ve nada. La marca de administrador de la organización tampoco da acceso a los tickets
  ([ADR-0017](0017-roles-y-permisos.md), mínimo privilegio).
- **Con `AGENT`** ve todos los tickets del producto, pero además cambia la prioridad, el tema y el asignado de cualquiera
  de ellos ([ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) §2 y §3), sus etiquetas
  ([ADR-0091](0091-etiquetas-de-tickets-y-empresas.md)) y sus campos personalizados
  ([ADR-0118](0118-campos-personalizados-del-ticket.md)), abre solicitudes a otro producto desde el ticket
  ([ADR-0110](0110-solicitudes-internas-a-otro-producto.md)), aparece en el selector de asignado y, si es el asignado
  actual, trabaja el ticket (ADR-0063 §7). Un cambio hecho «para ver mejor» por alguien que no atiende el caso altera la
  operación de la mesa de ayuda.
- **Con `SUPERVISOR`** suma trabajar cualquier ticket, asignar derivaciones y el desglose por asignado del informe: más
  lejos todavía de una vista de consulta.

Las políticas de hoy expresan «tiene un rol en el producto» con `roleIn(actor, productId).isSome()`, y esa misma
condición habilita tanto lecturas (ADR-0063 §1, ADR-0038 §1 y §3, ADR-0057 §2) como algunas escrituras (ADR-0063 §2 y §3,
ADR-0091, ADR-0118, ADR-0110). Un rol nuevo por debajo de `AGENT` obliga a separar las dos cosas.

## Decisión

### 1. Un rol de producto nuevo: «Lector» (`VIEWER`)

- `ProductRole` suma `VIEWER`, el menor de la jerarquía: `VIEWER` < `AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`. Como en
  ADR-0017, cada rol incluye al anterior: todo lo que lee un `VIEWER` lo lee también un `AGENT`, sin excepciones.
- En la interfaz se llama **«Lector»**. El nombre es genérico a propósito: el pedido viene de Customer Success, pero otros
  equipos (ventas, dirección, calidad) pueden necesitar la misma vista.
- Es una membresía de producto como las demás (`{ productId, role: 'VIEWER' }`), una por producto. Un rol en un producto
  no da nada en otro.
- La otorga y la quita el administrador de la organización (`tenantAdmin`), con la misma auditoría que cualquier rol de
  producto ([ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md)). [ADR-0026](0026-sin-autoadministracion-de-roles.md)
  aplica igual: nadie se da ni se quita el rol a sí mismo.
- Los roles y las membresías salen siempre de Tasuke Desk, nunca de un claim de un token externo (regla de oro 9).

### 2. Qué lee

- **Todos los tickets del producto**, en lista y en detalle, como cualquier rol del producto (ADR-0063 §1). No hay
  cartera por empresa ni por cliente: si hiciera falta, sería un ADR futuro.
- **La conversación completa del ticket**: mensajes públicos y notas internas, entre agentes (la regla de oro 2 no
  cambia: un mensaje `INTERNAL` nunca sale por un canal del cliente).
- **Las derivaciones, igual que un `AGENT`:** la política de lectura de derivaciones no cambia (la mesa de ayuda dueña,
  el equipo destino y `SUPERVISOR` o más). El `VIEWER` no pertenece a ningún equipo, así que no lee las derivaciones ni
  su diálogo; que el ticket está en revisión interna lo sabe por su estado.
- **El historial de actividad del ticket**, los campos personalizados, las etiquetas y los tickets relacionados, en solo
  lectura.
- **La configuración del producto** (estados, temas, equipos, versiones del flujo, alias de grupos que apuntan al
  producto) y **el directorio de agentes del producto** (`id`, `displayName`, `active`), porque el panel los necesita para
  mostrar un ticket que solo trae ids ([ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md)
  §1 y §3). Lo que ADR-0038 §2 reserva a los administradores (`customerIdentity`, por ejemplo) sigue reservado.
- **Los contactos y las empresas**, con la proyección sin correo ni teléfono (§4).
- **Los adjuntos de los mensajes que ve**, que descarga como un `AGENT`. No sube adjuntos (§3).

### 3. Qué nunca hace

El `VIEWER` es de solo lectura pura. Toda escritura sobre un ticket, una derivación o la configuración exige al menos
`AGENT`, además de las reglas propias de cada acción, que no cambian. En concreto, un `VIEWER` nunca:

- responde al cliente, reenvía una respuesta ni envía una respuesta común (regla de oro 1: además, solo el equipo dueño);
- escribe notas internas, sube adjuntos ni divide un ticket;
- toma, asigna ni quita el asignado de un ticket, ni de una derivación;
- deriva, contesta una solicitud de información, ni toma, pide información, devuelve, redirige, resuelve o escribe notas
  en una derivación;
- cambia el estado, la prioridad, el tema, el asignado, las etiquetas, los campos personalizados ni el asunto;
- descarta, restaura, mueve a otro producto ([ADR-0095](0095-mover-un-ticket-a-otro-producto.md)), divide, relaciona ni
  abre una solicitud a otro producto ([ADR-0110](0110-solicitudes-internas-a-otro-producto.md));
- trabaja la bandeja de triaje: [ADR-0051](0051-triage-para-todos-los-agentes.md) la abre a quien pertenece al menos a un
  equipo, y un `VIEWER` nunca pertenece a uno (§4);
- usa ni administra respuestas rápidas (del producto, de un equipo ni personales);
- vincula al cliente con una empresa ni edita un contacto.

Un rechazo responde como hoy responde la misma acción para quien lee el ticket sin poder trabajarlo (ADR-0063 §5): el
código de error de la acción, nunca un dato nuevo sobre el ticket.

### 4. Equipos, correo y teléfono

- Un `VIEWER` **nunca pertenece a un equipo**. La regla de hoy no cambia: un miembro de equipo necesita al menos `AGENT`
  en el producto del equipo (`MEMBER_NOT_IN_PRODUCT`), y el `VIEWER` no lo alcanza.
- Por eso nunca está en el equipo dueño del ticket y **nunca ve el correo ni el teléfono del contacto**:
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) §3 se mantiene tal cual (solo los miembros del equipo dueño). Recibe
  la proyección sin correo, que no lo lleva en la respuesta, y busca contactos por nombre y empresa, nunca por correo.
- Tampoco es persona asignable: el asignado de un ticket pasa a ser «cualquier agente activo con al menos `AGENT` en el
  producto» (ADR-0063 §3), y el de una derivación ya exige pertenecer al equipo que la tiene.

### 5. Panel

- **Bandeja:** sí, en solo lectura. Ve las vistas y los filtros de la bandeja sobre todos los tickets del producto, sin
  acciones por fila ni en lote. «Asignadas a mí» no aplica, porque nunca es asignado.
- **Ticket:** el detalle se muestra en solo lectura; el panel oculta los controles de escritura según lo que marca la API,
  pero la decisión es siempre del caso de uso (regla de oro 9).
- **Informes:** el informe de satisfacción lo gobierna `reportMinimumRole`
  ([ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) §3), que suma el valor `VIEWER`. El valor por
  defecto sigue siendo `PRODUCT_ADMIN`; un producto que quiera mostrarle el informe al Lector lo elige. El desglose por
  persona asignada sigue exigiendo `SUPERVISOR`.
- **Métricas por agente:** el `VIEWER` nunca aparece en ellas (CSAT por asignado, tiempos), porque nunca es asignado ni
  responde.

### 6. Clientes MCP: un agente más, y dos filtros nuevos para todos

- En Slackbot y en Claude ([ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md),
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md)) el `VIEWER` es un agente más: las mismas herramientas, las mismas
  reglas de salida (hechos, sin correo ni teléfono, sin contenido `INTERNAL`) y los mismos interruptores por organización.
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md), aceptada el 2026-11-25, aplica igual que a
  cualquier agente. `list_my_escalations` no le devuelve filas, porque no tiene equipos.
- **Nuevo para todos los agentes** (modifica ADR-0077 §2): `search_tickets` suma dos filtros.
  - **Empresa, por su id o por su nombre exacto:** los tickets cuyo cliente está vinculado a esa empresa (`ListTickets`
    ya filtra por `companyId`). El nombre se compara como en la unicidad del registro de empresas
    ([ADR-0032](0032-contactos-resolucion-y-administracion.md)), sin coincidencia parcial; un nombre o un id que no
    existe da la misma respuesta vacía que una empresa sin tickets visibles.
  - **Correo del contacto, por coincidencia exacta:** Tasuke normaliza el correo como lo hace la resolución de contactos
    ([ADR-0032](0032-contactos-resolucion-y-administracion.md)), busca el contacto de la organización con ese correo y
    filtra sus tickets (`ListTickets` ya filtra por `contactId`). No hay coincidencia parcial ni por prefijo.
  - **Sin oráculo:** un correo que no es de ningún contacto y uno de un contacto sin tickets visibles para el agente dan
    exactamente la misma respuesta (una lista vacía, con el mismo texto y la misma forma).
  - **El correo nunca se devuelve** en ninguna respuesta (regla de oro 7), ni se registra ni se traza: ADR-0077 §10 ya
    prohíbe registrar los argumentos completos, y este argumento no se escribe tampoco en atributos de trazas ni en
    mensajes de error.
  - Los filtros solo quitan tickets: nunca amplían lo que el agente ve.

### 7. App de Slack

- **Inicio** ([ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md)): muestra los tickets del producto con los
  mismos filtros que la bandeja, sin cola personal. Las secciones de ADR-0074 §1 dependen de ser asignado o de pertenecer
  a un equipo, así que para un `VIEWER` quedarían vacías.
- **Hilos:** lee lo que su pertenencia al canal le permite. Quién está en un canal lo decide Slack, no Tasuke; Tasuke sigue
  publicando en cada canal lo que la regla de oro 7 y [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md)
  permiten para ese canal, sin mirar quién lo lee.
- **Botones** («Tomar», «Responder» y cualquier otro): el adaptador de Slack los traduce en el comando del caso de uso con
  el agente mapeado (regla de oro 3), y la política del caso de uso los rechaza con un texto fijo. Nunca se confía en
  ocultarlos.

## Alternativas consideradas

- **Ver solo la conversación pública** (sin notas internas): más conservador, pero Customer Success necesita entender
  por qué un caso se demora, y eso suele estar en las notas internas. Se descartó.
- **Leer las derivaciones de todos los tickets del producto:** daba más contexto, pero el Lector habría leído más que un
  `AGENT` sin equipo, que hoy no las lee. Se descartó: el Lector no recibe nada que un `AGENT` no tenga.
- **Ver el correo y el teléfono del contacto:** cómodo para cruzar con su CRM, pero rompe ADR-0057 §3 y el mínimo
  privilegio de ADR-0017. Para encontrar los tickets de un cliente basta el filtro por correo exacto de §6, que no lo
  devuelve. Se descartó.
- **Cartera por empresa** (cada Lector ve solo las empresas que acompaña): más fino, pero agrega un modelo de asignación de
  empresas a personas que nadie pidió todavía. No es seguro que haga falta; si se pide, sería un ADR futuro.
- **Filtros de empresa y correo en `search_tickets` solo para el Lector:** dos comportamientos de la misma herramienta según
  el rol, sin beneficio de seguridad, porque los filtros solo quitan tickets. Se dan a todos los agentes.
- **Llamarlo «Observador» o «Customer Success»:** «Customer Success» ata el rol a un equipo y a un uso; «Observador» suena a
  vigilancia. «Lector» dice lo que hace.
- **Usar `AGENT` sin equipo:** un `AGENT` cambia la prioridad, el tema y el asignado de cualquier ticket del producto
  (ADR-0063 §2 y §3), sus etiquetas y sus campos, abre solicitudes a otro producto y es asignable; si se le asigna un
  ticket, lo trabaja (ADR-0063 §7). No es una vista de solo lectura.
- **Usar `SUPERVISOR`:** suma trabajar cualquier ticket del producto y asignar derivaciones. Todavía más lejos.

## Consecuencias

- Customer Success, y cualquier equipo que lo necesite, ve lo que pasa con los tickets de sus clientes sin poder cambiar la
  operación de la mesa de ayuda.
- Todas las políticas que hoy aceptan «cualquier rol en el producto» se separan en dos: las **lecturas** aceptan al
  `VIEWER`; toda **escritura** exige `hasAtLeast(role, 'AGENT')`. Es un cambio en muchos casos de uso a la vez, y el
  riesgo es olvidar uno: una escritura que siga preguntando por `isSome()` le daría al `VIEWER` una acción.
- El Lector no lee las derivaciones ni su diálogo: ve por qué se demora un caso en las notas internas del ticket, pero
  no en lo que hablan la mesa de ayuda y el equipo especialista. Es el precio de no abrirle más que a un `AGENT`.
- Reglas de oro tocadas y preservadas:
  - **1:** el Lector nunca llega al puerto de salida hacia el cliente; `ReplyToCustomer` ya exige el equipo dueño y el
    Lector nunca pertenece a un equipo.
  - **2:** lee notas internas entre agentes, como hoy cualquier agente del producto; ningún mensaje `INTERNAL` sale por un
    canal del cliente ni por un canal `external` de Slack, y el MCP sigue sin devolver contenido `INTERNAL`.
  - **3:** Slack y el MCP siguen traduciendo cada acción en un comando con el agente identificado; el rechazo lo decide el
    caso de uso.
  - **7:** el correo y el teléfono del contacto nunca llegan al Lector, y el correo del filtro de §6 nunca se devuelve ni se
    registra.
  - **9:** el rol sale de Tasuke Desk y la autorización vive en las políticas.
- El filtro por correo exacto de §6 deja que quien ya conoce el correo de un cliente encuentre sus tickets, también un
  agente sin equipo dueño. No le revela un correo que no conoce ni confirma si una dirección es de un cliente sin tickets
  visibles para él, y ADR-0057 §3 no cambia en el panel: el directorio de contactos sigue sin comparar correos para quien no
  es de la mesa de ayuda.
- `ProductRole` suma un valor en `packages/contracts` y en el SDK. Los consumidores con `switch` exhaustivos sobre el rol
  (panel, widget si lo usa, integraciones) tienen que manejarlo, y `openapi.json` y el SDK se regeneran. No hay migración
  de datos: es un valor nuevo de un enum y ninguna membresía existente cambia.

## Notas de implementación

- **Auditoría de `roleIn`:** revisar cada llamada a `roleIn(...)` y cada `isSome()` sobre un rol de producto (hoy hay unas
  27 en archivos que no son pruebas, en `apps/api/src`). Cada una se clasifica como lectura (acepta `VIEWER`) o escritura
  (exige `hasAtLeast(role, 'AGENT')`). `ROLE_RANK` suma `VIEWER: 0` en `shared/kernel/actor-ref.ts`.
- **Pruebas por tabla:** cada política de rol por acción suma una fila `VIEWER`, con lectura permitida y cada escritura
  rechazada. Una prueba de paridad entre la política de tickets y el alcance de la lista sigue fijando que digan lo mismo
  (ADR-0063 §1).
- **Asignado:** `AssignTicket` comprueba que el asignado tenga al menos `AGENT` (`ASSIGNEE_NOT_IN_PRODUCT` también para un
  `VIEWER`). El directorio de agentes del producto (ADR-0038 §3) sigue listando a todos los que tienen un rol, porque el
  historial puede nombrarlos; el selector de asignado necesita distinguir a quién puede asignar, con un campo aditivo
  `assignable` *(propuesto)* o un filtro de la consulta *(propuesto)*.
- **Bajar un rol a `VIEWER`:** como un `VIEWER` no puede pertenecer a un equipo, bajar a alguien de `AGENT` o más a
  `VIEWER` lo saca de los equipos del producto, igual que hoy lo hace `identity.product-role-revoked`
  *(propuesto)*; los tickets que tenga asignados se liberan como en la limpieza de una cuenta desactivada *(propuesto)*.
- **Flujo de trabajo:** la condición `minimumRole` de una transición no admite `VIEWER`: un Lector nunca cambia el estado.
  Hoy el esquema de la transición reutiliza el enum de roles de `packages/contracts/src/workflows.ts`, así que la condición
  necesita su propio enum sin `VIEWER` *(propuesto)*.
- **Derivaciones:** `EscalationPolicy` no cambia (`canRead` y `canReadQueue`): el `VIEWER` no es de ningún equipo ni
  supervisa, así que no lee derivaciones. La prueba de la política suma una fila `VIEWER` que lo confirma.
- **Detalle del ticket:** `GET /v1/tickets/:id` marca al Lector con una marca de acceso aditiva *(propuesta)*, como hoy
  `productAccess` y `escalationAccess`, para que el panel muestre todo en solo lectura.
- **Slack:** el texto fijo del rechazo va por una clave de i18n en el idioma de la instalación. El Inicio del Lector reusa
  `ListTickets` con los filtros de la bandeja y el límite de filas de ADR-0074 §2.
- **MCP:** el esquema cerrado de `search_tickets` en `packages/contracts` suma los dos argumentos. El argumento de correo no
  pasa por el registro de la llamada ni por los atributos de las trazas; una prueba lo fija.
- **Avisos de la campana:** siguen la visibilidad del ticket, como hoy; los que se envían por asignación o por equipo nunca
  llegan al Lector, porque nunca es asignado ni miembro.

### Estado de la implementación (2026-11-25)

Las notas anteriores se escribieron antes de implementar; las marcadas *(propuesto)* se resolvieron así:

- **Rol y jerarquía:** `ProductRole` suma `VIEWER` en `packages/contracts/src/identity.ts` y `ROLE_RANK` en
  `apps/api/src/shared/kernel/actor-ref.ts`. El SDK y `openapi.json` se regeneraron.
- **Tickets:** `TicketAccessPolicy` (`apps/api/src/ticketing/application/ticket-access.policy.ts`) separa leer
  (`readerOf`, `listScopeOf`) de trabajar: `viewerOf` exige al menos `AGENT`, y `isProductWorker` gobierna prioridad, tema,
  asignado, etiquetas, campos y solicitudes a otro producto. Un `VIEWER` que los datos dejaran en un equipo o como asignado
  sigue sin trabajar nada. `GET /v1/tickets/:id` lleva la marca aditiva `readOnlyAccess` (`get-ticket.ts`), junto a
  `productAccess` o `escalationAccess`.
- **Asignado:** `AssignTicket` responde `ASSIGNEE_NOT_IN_PRODUCT` para un `VIEWER`; el directorio de agentes del producto
  suma el campo aditivo `assignable` (`list-product-agents.ts`), que usan los selectores del panel.
- **Bajar a `VIEWER`:** `product-role-changed.handler.ts` saca al agente de los equipos del producto, y la limpieza de
  `deactivated-agent-work` libera sus tickets y derivaciones.
- **Flujo de trabajo:** la condición `minimumRole` de una transición tiene su propio enum, sin `VIEWER`
  (`packages/contracts/src/workflows.ts`).
- **Derivaciones y respuestas rápidas:** `EscalationPolicy` y las escrituras de derivaciones exigen `AGENT`;
  `canned-response.policy.ts` también.
- **Contactos:** `ContactReadPolicy` cuenta la mesa de ayuda solo con al menos `AGENT` en el producto, así que un `VIEWER`
  recibe la proyección sin correo aunque una membresía de equipo quede mientras corre la limpieza del cambio de rol. Lo
  fijan las pruebas de la política.
- **Informes:** `reportMinimumRole` admite `VIEWER` (`packages/contracts/src/satisfaction-survey-settings.ts`); el rol
  mínimo del informe de tiempo en estado no lo admitía. Ese informe es ahora un tablero, que sí puede ser para un `VIEWER`
  ([ADR-0192](0192-tableros-de-informes.md) §4 y §8).
- **MCP:** `search_tickets` suma `company` y `contactEmail` (`packages/contracts/src/mcp.ts`,
  `apps/api/src/mcp/application/search-ticket-facts.ts`, `apps/api/src/contacts/application/company-lookup.ts`).
- **Slack:** el Inicio del Lector (`compose-slack-home.ts`) lista los tickets abiertos de cada producto donde es Lector, a lo
  sumo 3 productos por el presupuesto de bloques de ADR-0074 §2. Los botones de trabajo responden el texto fijo de solo
  lectura (`slack-inbound-copy.ts`), y el caso de uso los rechaza igual.
- **Panel:** `ticket-capabilities.ts` (según `readOnlyAccess`) y `navigation.ts` (según el rol) muestran el ticket y la
  bandeja en solo lectura; «Asignadas a mí» sigue en la bandeja, siempre vacía para el Lector.
- **Automatizaciones:** una regla no acepta a un `VIEWER` como agente asignado ni avisado
  (`automation-rule-references.ts`); es más estricto que el ADR, que no lo mencionaba.
- **Contrato `/v1`:** los cuatro valores `VIEWER` nuevos en respuestas se aceptaron en
  `.github/oasdiff/accepted-breaks-v0.13.0.txt` (ADR-0016).

## Preguntas abiertas

Ninguna. El dueño del producto respondió las tres del borrador el 2026-11-25: el Lector descarga adjuntos, la cartera
por empresa queda fuera de alcance porque no es seguro que haga falta, y el filtro de empresa acepta el id y el nombre
exacto.
