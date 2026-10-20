# ADR-0074: App Home de Slack como bandeja personal del agente

- Estado: Propuesta
- Fecha: 2026-10-20
- Origen: decisión del dueño del producto del 2026-10-20: el App Home de Slack entra en el piloto autohospedado **antes que
  el widget para clientes**, porque los agentes de la organización del piloto trabajan en Slack y sus clientes llegan por
  correo ([08](../08-roadmap.md)). La prioridad está decidida; el diseño de este ADR es una propuesta.
- Modificaría, si se acepta: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§2: el manifiesto suma el
  App Home; §6: App Home deja de estar fuera del piloto)
- Complementa: [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (§7: vincular y desvincular desde Slack
  llegan con el App Home), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (§8: los vínculos se
  muestran en Slack con el App Home)
- Relacionada con: [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de
  trabajo completo), [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§1: quién actúa sobre una derivación; §7:
  Slack en el piloto), [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§2: avisos de la campana; §5: «Mis
  derivaciones»), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§4: insignia de SLA; §6: metas por nivel),
  [ADR-0062](0062-vistas-de-mis-derivaciones.md) (vistas de «Mis derivaciones»),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido en Slack),
  [ADR-0071](0071-asignar-una-derivacion.md) (§6: en Slack solo «Tomar»),
  [11](../11-oportunidades-y-paridad.md) (asistente de IA en la app de Slack de Tasuke, opción 2)

## Contexto
Hoy Slack es, en el piloto, un adaptador de **hilos**: un hilo por ticket en el canal del producto y uno por derivación en
el canal del equipo destino, con botones y modales (ADR-0054 §6, ADR-0055 §7). No hay un lugar en Slack donde un agente vea
**su** trabajo. Lo que existe en el código y en la documentación:

- **Manifiesto** (`apps/api/src/slack/application/slack-app-manifest.ts:7-33`): alcances `chat:write`, `channels:read`,
  `groups:read`, `channels:history`, `groups:history`, `users:read`, `users:read.email`; eventos `message.channels` y
  `message.groups`; interactividad y Socket Mode. Sin `features.app_home`. El comentario de las líneas 1-6 recuerda que
  sumar un alcance obliga a reinstalar la app.
- **Identidad**: `SlackUserDirectory` (`apps/api/src/slack/application/slack-user-directory.ts:15-32`) mapea el usuario de
  Slack a un agente **activo** por el correo de `users.info`, con una caché de 10 minutos; quien no se mapea recibe el texto
  `unmapped` (`apps/api/src/slack/infrastructure/inbound/slack-inbound-copy.ts:8`) y no se ejecuta nada (ADR-0054 §5,
  reglas de oro 3 y 9).
- **Lecturas que ya usa el panel**, todas con la autorización en el caso de uso:
  - Bandeja del agente: `ListTickets` (`apps/api/src/ticketing/application/list-tickets.ts:71`) con los filtros de
    `ticket-list-filters.ts`: `assignees` acepta `me` (líneas 52 y 200-201) y `breached` («Vencidos», línea 66). No hay
    un filtro «en riesgo»: el riesgo (menos del 25 % de la meta) solo se calcula para la insignia (ADR-0058 §4).
  - «Mis derivaciones» de la mesa de ayuda: `ListMyHelpDeskEscalations`
    (`apps/api/src/escalations/application/escalation-queries.ts:223`), con las vistas «Todas», «Asignadas a mí» y «Derivé
    yo» (ADR-0062).
  - Cola de un equipo: `ListTeamEscalations` (`escalation-queries.ts:178`), ordenada por el vencimiento más cercano de la
    meta por nivel; la leen sus miembros y los `SUPERVISOR` del producto (`EscalationPolicy.canReadQueue`,
    `apps/api/src/escalations/application/escalation.policy.ts:69`).
  - «Pendiente de comunicar» es un estado sembrado con el rol `PENDING_COMMUNICATION` y la categoría `OPEN`
    (`apps/api/src/products/domain/status-catalog.ts:62`), al que la sincronización lleva el ticket cuando se resuelve su
    última derivación (`apps/api/src/ticketing/application/sync-ticket-with-escalations.ts:92`). No hay un filtro de la
    bandeja por ese rol: `statusId` es uno solo y cada producto tiene el suyo.
- **Datos mínimos**: el resumen de ticket para Slack (`TicketDigests`, `apps/api/src/slack/application/ports/slack-threads.ts:5-16`)
  lleva asunto de trabajo, nombre del contacto y empresa, nunca correo ni teléfono, y el texto escrito por personas llega
  con el correo exacto del contacto ya reemplazado (ADR-0070 §6).
- **Hechos que esperan el App Home**: vincular y desvincular tickets a una derivación desde Slack (ADR-0066 §7) y mostrar
  esos hechos en Slack (ADR-0067 §8; el hilo los ignora a propósito).
- **Hechos que ya tienen destinatario personal**: la campana reacciona a `ticketing.ticket-assigned`,
  `ticketing.sla-at-risk`, `ticketing.sla-breached` y otros
  (`apps/api/src/notifications/infrastructure/messaging/agent-notifications.handler.ts:7-11`) y a los pasos de la
  derivación (ADR-0056 §2, ADR-0071 §5).
- **Slack**: `app_home_opened` no pide alcance; `views.publish` tampoco, publica una vista por usuario (`user_id`) con un
  límite de nivel 4 (100 o más por minuto) y acepta un `hash` contra carreras; una vista de inicio tiene como máximo 100
  bloques. La pestaña «Mensajes» del bot y la función de asistente piden `im:history` (evento `message.im`) y
  `assistant:write` (eventos `assistant_thread_started` y `assistant_thread_context_changed`).

[11](../11-oportunidades-y-paridad.md) anota un asistente de IA dentro de la app de Slack de Tasuke (opción 2) que
respondería solo a quien pregunta, por un mensaje efímero o directo: viviría en la pestaña «Mensajes» de esta misma app.
Para el piloto, el dueño del producto prefiere otra forma: **Slackbot**, la IA propia de Slack, como cliente MCP de un
servidor MCP de Tasuke. Según la documentación de Slack (consultada el 2026-10-20), eso se declara en el manifiesto de la
app (`mcp_servers`, con `auth_type: slack_identity_auth`), pide el alcance `mcp:connect` y un endpoint HTTPS público de
Streamable HTTP, que Socket Mode no sirve. Las dos formas necesitan su propio ADR; este solo decide qué se pide en el
manifiesto ahora (punto 7 y pregunta abierta 1).

## Decisión
**En una línea:** cada agente mapeado ve en la pestaña **Inicio** de la app de Slack de Tasuke su bandeja personal, leída
con los mismos casos de uso y políticas que el panel; desde ahí puede **tomar** derivaciones y **vincular o desvincular**
tickets, y todo lo demás abre el panel. Nada del Inicio llega al cliente. Los nombres marcados *(propuesto)* todavía no
existen en el código.

| Tema | Propuesta |
|---|---|
| Qué muestra | Cinco secciones, solo lo que el agente puede ver (punto 1) |
| Cuánto | Hasta 5 filas por sección, «Ver todo en el panel» (punto 2) |
| Acciones | «Tomar derivación», «Vincular a una derivación», «Desvincular»; nada que llegue al cliente (punto 3) |
| Sin agente | Un estado «No eres un agente de Tasuke Desk», sin datos (punto 4) |
| Actualización | Al abrir el Inicio y, después, republicación dirigida por eventos (punto 5) |
| Privacidad | Vista privada por usuario, sin correo ni teléfono, sin texto de la derivación (punto 6) |
| Manifiesto | Pestaña Inicio y evento `app_home_opened`, sin alcances nuevos (punto 7) |

### 1. Qué muestra el Inicio
- **Decisión:** cinco secciones, en este orden. Cada una es una lectura que ya existe o una variante con un filtro nuevo, hecha
  **como el agente** (un `ActorRef` armado desde Tasuke, igual que en el panel; regla de oro 9). Una sección vacía o que el
  agente no puede leer no se muestra, salvo que el Inicio quede sin ninguna (punto 2).

| # | Sección | Para quién | Lectura |
|---|---|---|---|
| 1 | **SLA en riesgo o vencido** | quien tiene tickets asignados | `ListTickets` con `assignees=me`, estados abiertos y un filtro nuevo `slaAtRisk` *(propuesto)* que incluye los vencidos; orden por vencimiento más cercano |
| 2 | **Mis tickets** | quien tiene tickets asignados | `ListTickets` con `assignees=me`, categorías abiertas; orden de la bandeja (prioridad y vencimiento, ADR-0058 §4) |
| 3 | **Pendientes de comunicar** | mesa de ayuda | `ListTickets` con `assignees=me` y un filtro nuevo por rol de sincronización, `syncRole=PENDING_COMMUNICATION` *(propuesto)* |
| 4 | **Mis derivaciones** | mesa de ayuda | `ListMyHelpDeskEscalations`, vista «Asignadas a mí» (ADR-0062): las que esperan a la mesa de ayuda primero |
| 5 | **Derivaciones de mi equipo** | miembros de un equipo especialista | `ListTeamEscalations` de cada equipo del agente, abiertas, por vencimiento de la meta por nivel; las que tiene el agente marcadas «Tuya» |

- Un ticket que está en la sección 1 no se repite en la 2: «Mis tickets» muestra los demás.
- **Supervisores:** ven sus propias secciones, como cualquier agente. La cola de un equipo del que no son miembros
  (que `canReadQueue` les deja leer) no se suma al Inicio: queda en el panel, para no llenar el Inicio con todos los
  equipos del producto.
- **Cada fila** lleva solo lo que ya muestran los hilos internos (`TicketDigests`): número del ticket, producto, asunto de
  trabajo recortado, nombre del contacto, insignia de SLA (ADR-0058 §4) y el enlace «Abrir en el panel». Una fila de
  derivación lleva además el estado, el equipo destino, el nivel, la insignia de la meta por nivel y «+N tickets» cuando
  tiene tickets vinculados (ADR-0066, ADR-0067 §8).
- **Razón:** son las preguntas que el agente del piloto se hace al abrir Slack (qué vence, qué es mío, qué tengo que
  contarle al cliente, qué me derivaron); [06](../06-integraciones.md) ya describía el App Home como «mis tickets,
  pendientes de comunicar, SLA en riesgo» y [04](../04-casos-de-uso.md) como la bandeja personal. Reusar los casos de uso
  del panel garantiza que Slack no ve más que el panel (ADR-0037 §1).
- **Alternativas:** una sola lista mezclada (más corta, pero obliga a leer cada fila para saber qué hacer); copiar las
  vistas del panel completas (no caben en 100 bloques y duplican el panel).

### 2. Cantidades, límites, enlaces y estados vacíos
- **Decisión:**
  - Hasta **5 filas por sección**. Si hay más, la sección termina con «Hay más: ver todo en el panel», que abre la vista
    equivalente del panel con sus filtros en la URL (por ejemplo la bandeja con `assignee=me`). Se lee una fila de más
    (`limit` 6) para saberlo; el Inicio no pide totales exactos, así no suma lecturas de conteo.
  - Arriba, una línea de contexto: «Actualizado a las HH:MM» (zona horaria de la instalación) y un botón **«Actualizar»**
    que vuelve a publicar (punto 5).
  - Abajo, siempre, **«Abrir Tasuke Desk»**: el panel es el espacio de trabajo completo (ADR-0037 §2).
  - Los enlaces usan la URL pública del panel (`PUBLIC_URL`, la misma de los hilos). Sin ella, las filas van sin enlace y el
    pie dice que el panel no está configurado.
  - **Estado vacío:** un agente mapeado sin nada en ninguna sección ve «No tienes trabajo pendiente en Tasuke Desk» y el
    enlace al panel. Una sección que falla al leerse muestra «No se pudo cargar esta sección» y el resto se publica igual.
  - El presupuesto de 100 bloques se reparte así: unos 3 de cabecera, 5 secciones de hasta 5 filas (una sección con
    acciones por fila), su título y su pie, y 2 de cierre: queda por debajo de 70.
  - Textos por claves de traducción, en el idioma de la instalación, como los hilos.
- **Razón:** el Inicio es para decidir qué hacer ahora, no para recorrer listas; la lista completa ya está en el panel.

### 3. Acciones desde el Inicio
- **Decisión:** tres acciones, cada una traducida a un caso de uso que ya existe, con el agente mapeado como actor (regla
  de oro 3). La política del caso de uso decide; el Inicio solo muestra el botón a quien probablemente pueda, como el panel.

| Acción | Dónde | Caso de uso | Quién (lo decide la política) |
|---|---|---|---|
| **Tomar derivación** | fila `PENDING` de «Derivaciones de mi equipo» | `TakeEscalation` | miembro activo del equipo del tramo actual (ADR-0055 §1) |
| **Vincular a una derivación** | fila de «Mis tickets» | `LinkTicketToEscalation` | mesa de ayuda dueña del ticket (ADR-0066 §1) |
| **Desvincular** | fila de «Mis derivaciones» con «+N tickets» | `UnlinkTicketFromEscalation` | mesa de ayuda dueña del ticket (ADR-0066 §5) |

  - «Vincular» abre un modal con un selector de las derivaciones abiertas que la mesa de ayuda ve en «Mis derivaciones»
    («Todas», ADR-0066 §7), del mismo producto. El modal dice que vincular puede mover el ticket de estado y enviar al
    cliente el aviso de derivación configurado (ADR-0053), como en el panel; el aviso lo envía el sistema por su propio
    puerto, nunca el Inicio.
  - «Desvincular» abre un modal con los tickets de la derivación y pide confirmar cuál.
  - Un rechazo (otro lo tomó antes, ya no es del equipo, la derivación se cerró) se informa con un mensaje efímero o en el
    modal, con los textos de hoy (`ESCALATION_ACTION_NOT_ALLOWED`); explicar por qué es el cambio aparte de ADR-0070 §9.
    Después de cualquier acción el Inicio se republica para ese agente.
- **Fuera del Inicio:** responder al cliente, cambiar el estado, asignar o reasignar tickets y derivaciones (ADR-0071 §6:
  Slack solo toma), soltar, derivar, solicitar información, resolver, devolver y redirigir. Las que ya existen en el hilo
  siguen ahí; las demás, en el panel. Nada del Inicio llega al cliente: el único camino sigue siendo `ReplyToCustomer`,
  desde el hilo o el panel (regla de oro 1).
- **Razón:** son las acciones que el roadmap y ADR-0066 §7 ya asignaron al App Home, más «Tomar», que es la única que
  ADR-0071 deja en Slack. Una acción más en el Inicio es una superficie más que mantener con la misma autorización.
- **Alternativas:** poner en el Inicio todos los botones del hilo (lo convierte en un segundo panel, en contra de ADR-0037);
  solo lectura, sin acciones (deja sin cumplir ADR-0066 §7).

### 4. Usuarios de Slack sin agente
- **Decisión:** al abrir el Inicio, el usuario se mapea con `SlackUserDirectory` como cualquier acción (ADR-0054 §5). Si no
  hay un agente activo con su correo, se publica una vista fija **«Tu usuario de Slack no corresponde a un agente activo de
  Tasuke Desk»**, con el texto de `unmapped` y el enlace al panel para iniciar sesión, sin ninguna sección, ningún dato de
  la organización ni botones.
  - No hay un «conectar cuenta» propio: el vínculo es el correo (ADR-0054 §5). Para quedar conectado, quien administra
    Tasuke Desk crea o activa al agente con ese correo, o el agente corrige su correo en Slack.
  - **Al desactivar un agente**, se republica para su usuario de Slack conocido (punto 5) la vista sin agente, sin esperar
    a que venza la caché de 10 minutos ni a que vuelva a abrir el Inicio. Desactivar en Tasuke corta también el Inicio
    ([09](../09-autenticacion.md)).
  - Ser administrador del workspace de Slack no da nada (regla de oro 9).
- **Razón:** el Inicio de una app la ve cualquier miembro del workspace; sin agente, no tiene nada que mostrarle.

### 5. Actualización
- **Decisión:**
  - **Al abrir:** `app_home_opened` (pestaña `home`) pasa por el inbox como todo envoltorio (ADR-0054 §1) y publica la vista
    leída en ese momento, con el `hash` de la vista anterior que trae el evento.
  - **Republicación dirigida** *(propuesto)*: un consumidor del outbox, `SlackHomeRefresher` *(propuesto)*, escucha los
    hechos que cambian el Inicio de alguien y agenda una republicación **por usuario**:

| Hecho | A quién se le republica |
|---|---|
| `ticketing.ticket-assigned` | el asignado nuevo y el anterior |
| `ticketing.sla-at-risk`, `ticketing.sla-breached` | el asignado del ticket |
| cambio de estado del ticket, entre ellos a «Pendiente de comunicar» | el asignado del ticket |
| pasos de la derivación (abrir, tomar, asignar, soltar, liberar, solicitar y dar información, redirigir, resolver, devolver) y avisos de la meta por nivel | los miembros del equipo del tramo actual (y del anterior al redirigir) y el asignado del ticket |
| `escalations.ticket-linked`, `escalations.ticket-unlinked` | el asignado del ticket y los miembros del equipo destino |
| desactivación de un agente | ese agente (vista sin agente, punto 4) |

  - Solo se republica a quien **abrió el Inicio en los últimos 14 días**: una colección `slack_home_views` *(propuesto)*
    guarda, por organización, el usuario de Slack, el agente y cuándo lo abrió por última vez, solo ids e instantes, con
    caducidad automática. Quien no lo abre no gasta llamadas; al volver a abrirlo se lee todo de nuevo.
  - **Agrupación:** la republicación es una tarea del scheduler (`scheduled_tasks`) con clave de deduplicación por usuario y
    unos **15 segundos** de espera: diez hechos seguidos dan una sola publicación, leída al correr, nunca con datos del
    evento.
  - **Límites de Slack:** las publicaciones pasan por un ritmo propio de `views.publish`, por debajo del nivel 4 (por
    ejemplo 1 por segundo por instalación); un `429` se reagenda en el instante que indica `Retry-After`, como los hilos
    (ADR-0054 §8). Las publicaciones de apertura y de «Actualizar» van primero.
  - **Desfase aceptable:** el Inicio puede ir hasta unos minutos atrasado con carga; lo dice la línea «Actualizado a las
    HH:MM» y lo corrige el botón «Actualizar». Una acción sobre algo que cambió falla en el caso de uso, nunca en el Inicio.
- **Razón:** solo al abrir, el Inicio queda viejo mientras el agente lo mira; republicar a todos ante cada evento choca con
  el límite de Slack. Agrupar por usuario y limitarlo a quien lo usa mantiene el costo bajo.
- **Alternativas:** republicar solo al abrir (simple, pero se vuelve viejo con la pestaña abierta); republicar a todos los
  agentes mapeados (gasta el límite en quien no mira); poner los datos del evento en la vista (saltea la autorización).

### 6. Privacidad
- **Decisión:**
  - El Inicio es **privado**: `views.publish` publica para un `user_id`, y cada vista se lee como ese agente. Nunca se
    publica un Inicio armado para otro.
  - Sin correo ni teléfono del cliente en ninguna parte (regla de oro 7): el contacto va por nombre y empresa, como en los
    hilos.
  - El asunto de trabajo y el nombre del contacto salen de `TicketDigests`, con el correo exacto del contacto reemplazado
    (ADR-0070 §6). El Inicio no es un canal: no aplica `external` (regla de oro 2), pero tampoco recibe contenido interno.
  - **Sin texto de la derivación ni de los mensajes:** el Inicio nunca muestra motivos, resúmenes, preguntas, respuestas,
    notas ni mensajes del ticket, se encienda o no la configuración de ADR-0070. Muestra hechos (estado, equipo, nivel,
    insignia) y el enlace.
  - Nada se guarda en Slack fuera de la vista publicada; `slack_home_views` guarda ids e instantes; los registros y trazas no
    llevan el contenido de la vista.
- **Razón:** el Inicio resume; leer el diálogo es trabajo del ticket, que está en el hilo y en el panel. Sin texto, el
  Inicio no necesita reglas propias de contenido.

### 7. Manifiesto y reinstalación
- **Decisión:** el manifiesto de ADR-0054 §2 suma la pestaña Inicio y su evento, sin alcances nuevos:

```yaml
features:
  app_home:
    home_tab_enabled: true          # la bandeja personal de este ADR
    messages_tab_enabled: false     # sin pestaña «Mensajes» hasta el asistente (pregunta abierta 1)
  bot_user:
    display_name: Tasuke Desk
    always_online: true
settings:
  event_subscriptions:
    bot_events:
      - message.channels
      - message.groups
      - app_home_opened             # no pide alcance
```

  - `app_home_opened` y `views.publish` no piden alcances, así que la lista de `oauth_config.scopes.bot` no cambia. Se
    espera que la organización solo tenga que editar el manifiesto de su app, sin reinstalarla: Slack pide reinstalar cuando
    cambian los alcances. Se comprueba en el rollout; si Slack la pidiera, es una vez y lo dice la página «Instalación».
  - La página «Instalación» muestra el manifiesto nuevo y avisa que una app creada antes no tiene Inicio hasta que se
    actualiza.
- **Lo que la IA pediría, si se sumara en el mismo cambio** (no se decide aquí; pregunta abierta 1):

| Para | Manifiesto | Alcances del bot | Requisito de la instalación |
|---|---|---|---|
| Asistente propio en la pestaña «Mensajes» (opción 2 de [11](../11-oportunidades-y-paridad.md)) | `messages_tab_enabled: true`, `assistant_view`; eventos `message.im`, `assistant_thread_started`, `assistant_thread_context_changed` | `im:history`, `assistant:write` | ninguno nuevo: llega por Socket Mode |
| Slackbot como cliente MCP de un servidor MCP de Tasuke (preferencia del dueño del producto para el piloto, [11](../11-oportunidades-y-paridad.md)) | `mcp_servers.<nombre>: { url, auth_type: slack_identity_auth }` | `mcp:connect` (el correo ya sale de `users:read.email`) | un endpoint **HTTPS público** de Streamable HTTP; Socket Mode no lo sirve |

  - Cualquiera de las dos suma alcances, así que convierte el cambio del Inicio en una **reinstalación**.
  - La segunda además rompe el supuesto de ADR-0054: la instalación autohospedada dejaría de funcionar sin conexiones
    entrantes, porque Slack llamaría al endpoint MCP de la instalación. Con `slack_identity_auth`, cada llamada
    `tools/call` lleva `_meta.slack` (`user_id`, `team_id`, `enterprise_id`) firmada con `X-Slack-Signature`, y Tasuke
    mapearía el usuario a un agente por `users.info`, como hoy; cada miembro conecta su cuenta una vez, y las llamadas no
    traen el canal desde el que se pregunta.
- **Razón:** el Inicio no necesita leer ni escribir nada más que hoy; ADR-0054 §2 pide solo lo que se usa.

## Consecuencias
- Los agentes del piloto ven y toman su trabajo sin salir de Slack; el panel sigue siendo el espacio de trabajo completo y
  todo enlace del Inicio lleva a él (ADR-0037).
- La API gana el manejador de `app_home_opened`, el armado de la vista, `SlackHomeRefresher`, la colección
  `slack_home_views`, el ritmo de `views.publish` y las acciones del Inicio *(todo propuesto)*; `ListTickets` gana los
  filtros `slaAtRisk` y `syncRole` *(propuestos)*, que también puede usar la bandeja del panel.
- Vincular y desvincular quedan disponibles en Slack, como pedía ADR-0066 §7; los vínculos se muestran como «+N tickets»
  en el Inicio, y el hilo los sigue ignorando (ADR-0067 §8).
- Republicar cuesta llamadas a Slack proporcionales a los agentes que usan el Inicio, no a todos.
- Al aceptarse se actualizan [06](../06-integraciones.md) (App Home dentro del piloto), [04](../04-casos-de-uso.md)
  (bandeja personal), [11](../11-oportunidades-y-paridad.md) (fila del App Home) y la nota de alcance de ADR-0054 §6.

## Rollout
1. **Slice 1:** manifiesto, `app_home_opened`, vista sin agente, secciones 2, 4 y 5 con lecturas que ya existen, botón
   «Actualizar». Sin republicación dirigida.
2. **Slice 2:** filtros `slaAtRisk` y `syncRole`, secciones 1 y 3.
3. **Slice 3:** acciones («Tomar», «Vincular», «Desvincular») con sus modales.
4. **Slice 4:** `SlackHomeRefresher`, `slack_home_views` y el ritmo de `views.publish`.

Cada slice se activa al desplegarse, sin configuración: sin Slack conectado no hay Inicio (ADR-0037). Staging tiene datos,
pero nada existente cambia de forma: `slack_home_views` es nueva y los filtros son aditivos.

## Fuera de alcance
- La IA en Slack, tanto el asistente propio en la pestaña «Mensajes» como Slackbot con un servidor MCP de Tasuke
  ([11](../11-oportunidades-y-paridad.md)): cada una necesita su propio ADR (pregunta abierta 1).
- Recordatorios por mensaje directo, el shortcut «Enviar al cliente» y `/tasuke` (ADR-0033, Propuesta): siguen fuera del
  piloto (ADR-0054 §6).
- Asignar, reasignar o soltar desde Slack (ADR-0071 §6).
- Responder al cliente o cambiar estados desde el Inicio.
- Preferencias por agente (qué secciones ver, en qué orden) y el Inicio de los supervisores con todos los equipos.

## Alternativas consideradas
- **Mantener el App Home fuera del piloto:** descartado por la decisión del dueño del producto del 2026-10-20.
- **Un canal o mensaje directo diario con el resumen:** necesita `im:write` y llena el canal; el Inicio se actualiza en
  su lugar.
- **El widget antes que el App Home:** los clientes del piloto llegan por correo; el widget no le sirve todavía a nadie.
- **Leer los datos del Inicio con una proyección propia de Slack:** más rápida, pero duplicaría las reglas de quién ve qué;
  los casos de uso del panel ya las tienen.

## Preguntas abiertas

1. **¿Se piden en la misma reinstalación que el Inicio los alcances de la IA?** Las dos formas y lo que piden están en la
   tabla del punto 7: el asistente propio en la pestaña «Mensajes» (`im:history`, `assistant:write` y sus eventos) y
   Slackbot como cliente MCP de un servidor MCP de Tasuke (`mcp:connect` y `mcp_servers` con `slack_identity_auth`), que el
   dueño del producto prefiere para el piloto. Ninguna de las dos está decidida: cada una necesita su propio ADR.
   - (a) Pedir ahora `mcp:connect` y declarar `mcp_servers`: Slackbot llegaría sin otra reinstalación, pero la instalación
     autohospedada necesitaría desde ya un endpoint HTTPS público, que hoy evita Socket Mode (ADR-0054 §1) y que el EKS
     del piloto no ofrece; y el Inicio, que sin alcances nuevos no reinstala, pasaría a reinstalar.
   - (b) Pedir ahora los alcances del asistente propio, con la pestaña apagada: no necesita endpoint público, pero el bot
     podría leer mensajes directos sin un uso decidido, y un token filtrado leería más.
   - (c) Nada de IA ahora: el Inicio va sin alcances nuevos y la IA que se elija pide lo suyo con su ADR, en una sola
     reinstalación.
   - **Recomendación:** (c). ADR-0054 §2 pide solo lo que se usa. `mcp:connect` sin el endpoint público no sirve, y
     abrir ese endpoint en la instalación autohospedada es una decisión de despliegue y de seguridad (red, TLS, firma,
     límites) que corresponde al ADR del MCP, no al del Inicio. Reinstalar una vez, con ese ADR, es un costo chico y
     conocido.
2. **¿Qué cuenta como «SLA en riesgo» en el Inicio?**
   - (a) Un filtro nuevo `slaAtRisk` con la regla de la insignia (menos del 25 % de la meta) más los vencidos.
   - (b) Sin filtro nuevo: «Mis tickets» ordenado por vencimiento, con la insignia, y los vencidos con `breached`.
   - **Recomendación:** (a). Es la misma regla que la insignia y que el aviso `ticketing.sla-at-risk`, y la bandeja del
     panel también puede usarla.
3. **¿«Pendientes de comunicar» muestra solo los míos o los de mi mesa de ayuda?**
   - (a) Solo los asignados a mí.
   - (b) Los de toda mi mesa de ayuda.
   - (c) Los míos y, en una línea aparte, cuántos de mi mesa no tienen asignado, con enlace al panel.
   - **Recomendación:** (a) en el piloto. Coincide con «Mis tickets» y con quien recibe los avisos (ADR-0058 §5); la mesa
     de ayuda completa se ve en el panel. (c) si el piloto muestra tickets resueltos sin asignado que nadie comunica.
4. **¿La republicación dirigida entra en el piloto o basta con abrir y «Actualizar»?**
   - (a) Solo al abrir y con «Actualizar» (slices 1 a 3).
   - (b) También la republicación dirigida (slice 4).
   - **Recomendación:** (b), después de los slices 1 a 3. Sin ella, un agente que deja el Inicio abierto no se entera de un
     ticket asignado ni de un SLA en riesgo; la campana del panel sí, y el piloto trabaja en Slack.
5. **¿El Inicio muestra el texto de la derivación cuando la organización enciende ADR-0070?**
   - (a) Nunca, solo hechos (punto 6).
   - (b) Lo mismo que el hilo interno con la configuración encendida.
   - **Recomendación:** (a). El Inicio es un resumen para decidir qué abrir; el diálogo está en el hilo y en el panel, y
     sin texto el Inicio no necesita su propia regla de contenido.
