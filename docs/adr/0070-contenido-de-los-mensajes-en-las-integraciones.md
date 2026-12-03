# ADR-0070: Contenido de los mensajes de la derivación en las integraciones

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-19, punto por punto)
- Modifica a: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§8: datos mínimos en Slack) y la
  descripción de los pasos de la derivación en [06](../06-integraciones.md) («como hecho y sin textos»)
- Complementa: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§8: los eventos de la derivación llevan ids
  solamente) y [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§3: reflejo de las notas; §4: botones de la mesa de
  ayuda en el hilo del ticket)
- Relacionada con: [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría desde el outbox),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)
  (el panel es el espacio de trabajo completo), [ADR-0049](0049-adjuntos.md) (adjuntos y su retención)
- Fecha: 2026-10-19

## Contexto
En el piloto, la mesa de ayuda lee en el hilo del ticket «El equipo especialista pidió información a la mesa de ayuda»
sin la pregunta, y el especialista no ve en Slack el texto de la respuesta. Para saber qué se pidió o qué se contestó hay
que abrir el panel, aunque el hilo ya tiene el botón **«Responder a la derivación»** (ADR-0056 §4).

Lo que publican hoy los hilos de Slack (`MrkdwnThreadComposer`, `apps/api/src/slack/infrastructure/threads/mrkdwn-thread-composer.ts`,
y `PostSlackThreadUpdate`, `apps/api/src/slack/application/post-slack-thread-update.ts`):

| Paso | Canal interno | Canal `external` |
|---|---|---|
| Padre del hilo | número, asunto de trabajo, nombre del contacto, empresa, estado, enlace | número, estado, enlace |
| Asignado, cambio de estado, reabierto, descartado, clasificado | el hecho (y el nombre del asignado) | solo estado y reapertura |
| Descripción del ticket (el primer mensaje, [ADR-0138](0138-descripcion-del-ticket-en-el-hilo-de-slack.md)) | primera respuesta de cada hilo nuevo del producto o de triage, como un mensaje del cliente: autor y **texto** (hasta 3.000 caracteres) y los adjuntos | nada, ni el hecho |
| Mensaje del cliente (`CUSTOMER_MESSAGE`) | autor y **texto** (hasta 3.000 caracteres, `MAX_MIRRORED_CHARACTERS`) y el **número** de adjuntos | el hecho, sin texto |
| Nota interna del ticket (`INTERNAL_NOTE`) | autor y **texto**, número de adjuntos | nada |
| Respuesta entregada (`REPLY_SENT`) | autor y **texto**, número de adjuntos | el hecho, sin texto |
| Nota de la derivación (`ESCALATION_NOTE`, ADR-0056 §3) | autor y **texto**, en el hilo del producto y en el del equipo destino actual | nada |
| Pasos de la derivación (`ESCALATION`: `OPENED`, `TAKEN`, `INFORMATION_REQUESTED`, `INFORMATION_PROVIDED`, `REDIRECTED`, `RESOLVED`, `RETURNED`, `RELEASED`) | **solo el hecho**, con los botones de ADR-0056 §4 en los pasos abiertos | nada |

Detalles que este ADR tiene en cuenta:

- Los pasos de la derivación se publican **solo en el hilo del ticket en el canal del producto**: `execute` busca el
  canal del producto para todo lo que no es `TEAM_THREAD` ni `ESCALATION_NOTE`. El hilo del canal del equipo destino
  recibe el padre (con los botones de la derivación) y las notas de la derivación, pero **ningún paso**: el especialista
  no se entera en su canal de que la mesa de ayuda respondió.
- Los eventos de la derivación llevan ids solamente (ADR-0055 §8). `escalations.information-requested` y
  `escalations.information-provided` llevan `requestId` (`apps/api/src/escalations/domain/escalation.ts`), pero el
  manejador de Slack (`slack-thread-events.handler.ts`) solo pasa `escalationId` y el paso. El texto de una nota ya se lee
  aparte, al publicar, con `TicketDigests.escalationNoteOf`.
- Los textos de la derivación: motivo (hasta 1.000 caracteres), resumen, pregunta, respuesta y texto de cierre (hasta
  5.000), notas. Son personales: lo que la gente escribió puede nombrar al cliente (comentario `PERSONAL DATA` del
  agregado). Las preguntas, respuestas y notas de la derivación **no tienen adjuntos**; los adjuntos son de los mensajes
  del ticket ([ADR-0049](0049-adjuntos.md)).
- Lo escrito por personas ya se escapa (`escapeMrkdwn`: `&`, `<`, `>`), así que no se puede forjar `<!channel>`, una
  mención ni un enlace; `chat.postMessage` se llama con `mrkdwn: true` y sin `parse` ni `link_names`
  (`slack-poster.ts`).
- Slack rechaza un bloque `section` de más de 3.000 caracteres (`MAX_SECTION_CHARACTERS`); el texto de un mensaje admite
  40.000. Un paso con botones va en bloques, así que su texto cabe en una sección.
- La regla de oro 7 dice hoy «no customer email or phone in Slack messages, Linear issues or internal notifications».
  Los textos de los mensajes del ticket ya llegan a los canales internos y pueden contener ese correo o ese teléfono
  (por ejemplo, la firma de un correo del cliente): la regla se cumple en lo que agrega el sistema (el padre nunca lleva
  correo ni teléfono), no en lo que escriben las personas.
- No hay configuración por organización para esto. Las organizaciones viven en `tenants`, en la base del directorio
  (ADR-0030 §3), que no es dato de una organización. La única configuración por organización es `installation_settings`
  (`mongo-first-steps-dismissal.ts`), con una forma propia de «primeros pasos» (`dismissedAt`, `dismissedBy`).
- No existe adaptador de Linear en el código: [06](../06-integraciones.md) lo describe como plan («el issue lleva resumen
  y enlace, sin datos personales»). Los avisos de la campana no llevan texto (`agent-notification.ts`, ADR-0056 §2) y no
  hay avisos por correo a los agentes.

## Decisión
Una configuración de la organización, **«Mostrar el contenido de los mensajes en las integraciones»**, apagada por
defecto. Apagada, todo sigue como hoy. Encendida, los hilos de Slack en canales **internos** (el del producto, el de
triage y los de los equipos especialistas) muestran el texto de los pasos de la derivación. Los nombres marcados
*(propuesto)* todavía no existen en el código.

Lo que no cambia, se encienda o no:

- **Regla de oro 2.** Un canal `external` no recibe nada de la derivación, ni el hecho, ni el texto; la audiencia se sigue
  preguntando a Slack antes de cada publicación (`ChannelAudiences`).
- **Correo y teléfono del cliente.** Ningún mensaje que arma el sistema los incluye (punto 6 para lo que escriben las
  personas).
- **Adjuntos.** Nunca se suben a Slack (punto 2).
- **Eventos.** Siguen llevando ids solamente (ADR-0055 §8); el texto se lee al publicar.

### 1. Alcance: qué integraciones
- **Decisión:** solo los **hilos de Slack en canales internos**.
- **Linear:** fuera de alcance. No está construido y [06](../06-integraciones.md) ya fija que su issue lleva resumen y
  enlace; el ADR que lo construya decidirá si respeta esta configuración. El nombre general de la configuración lo
  permite sin renombrarla.
- **Avisos internos:** fuera de alcance. La campana es parte de Tasuke Desk, no una integración, y por diseño no lleva
  texto: el panel abre el ticket (ADR-0056 §2). No hay avisos por correo a los agentes; si se agregan, su ADR decidirá.
- **Razón:** Slack es donde el piloto encontró el problema; extender a superficies que no existen sería decidir sin caso.

### 2. Qué pasos llevan texto, y cómo
- **Decisión**, con la configuración encendida:

| Paso | Texto | Hilo del producto | Hilo del equipo destino |
|---|---|---|---|
| `OPENED` | motivo y resumen | sí (como hoy, más el texto) | **nuevo:** una respuesta con motivo y resumen al abrirse el hilo |
| `TAKEN`, `RELEASED` | ninguno (no hay texto) | como hoy | sin cambios |
| `INFORMATION_REQUESTED` | la pregunta | sí, con sus botones | **nuevo:** sí, sin botones |
| `INFORMATION_PROVIDED` | la respuesta | sí | **nuevo:** sí |
| `REDIRECTED` | el motivo | sí | **nuevo:** en el hilo del equipo nuevo, con el motivo y el resumen de la derivación (como `OPENED`) y además el motivo de la redirección (aclarado 2026-10-20 por decisión del usuario) |
| `RESOLVED` | el texto de cierre | sí | sin cambios |
| `RETURNED` | el motivo | sí | sin cambios |
| `ESCALATION_NOTE` | ya tiene texto (ADR-0056 §3) | sin cambios | sin cambios |
| Mensajes del ticket | ya tienen texto | sin cambios en el texto; adjuntos por nombre | no se publican (punto 7) |

  Con la configuración apagada, el hilo del equipo destino tampoco recibe pasos nuevos: todo queda como hoy.
- **Lectura del texto:** un lector nuevo `TicketDigests.escalationStepOf` *(propuesto)*, igual que `escalationNoteOf`,
  devuelve el texto del paso; el manejador pasa a la actualización el `requestId` que ya traen los eventos de información,
  para leer la pregunta o la respuesta exacta y no «la última». Si el texto ya no existe o la derivación no es del ticket,
  se publica el hecho solo.
- **Largo:** el texto se escapa y se recorta entre caracteres, nunca dentro de un escape ni de un par sustituto (como
  `escapedCut`), con la marca «(continúa en Tasuke Desk)» y el enlace al ticket. Un paso con botones va en una sección: el
  presupuesto es `MAX_SECTION_CHARACTERS` menos el encabezado, la marca y el enlace (unos 2.500 caracteres escapados). Un
  paso sin botones usa el mismo tope que los mensajes reflejados (`MAX_MIRRORED_CHARACTERS`, 3.000).
- **Adjuntos de los mensajes del ticket:** con la configuración encendida, en lugar de «3 adjuntos en Tasuke Desk» se
  listan los **nombres** (escapados, hasta 100 caracteres cada uno, hasta 10 y «y N más»), cada uno con un enlace **al
  ticket en el panel**, nunca al archivo ni a una URL de descarga. Apagada, el número, como hoy. Los archivos no se suben a
  Slack: no habría copias fuera de los permisos de Tasuke Desk (la descarga pasa por la API y el BFF, ADR-0049) ni de su
  retención (el anonimizador borra contenido y nombre, ADR-0049 §8; está pendiente una retención de adjuntos configurable,
  90 días por defecto). El nombre de un archivo puede ser personal: se trata como texto escrito por una persona.
- **Razón:** se completa el diálogo de la derivación, que es lo que falta, y el especialista ve en su canal lo que le
  importa (lo que le pidieron, la respuesta y la redirección hacia él) sin entrar al canal del producto.

### 3. Menciones y formato
- **Decisión:** todo texto escrito por una persona pasa por `escapeMrkdwn` (como hoy) y va citado (`> `). Se agrega
  `link_names: false` *(propuesto)* explícito al publicar, para que un `@channel` o `@here` escrito como texto nunca
  notifique, aunque cambie el valor por defecto de Slack, con una prueba del adaptador que lo fije. El formato de mrkdwn
  que no es entidad (`*negrita*`, `_cursiva_`, `` `código` ``) se deja: no puede mencionar ni enlazar.
- **Razón:** el escape ya cierra `<!channel>`, `<@U…>` y los enlaces forjados; lo nuevo es solo cerrar la variante en
  texto plano.

### 4. Cambios de la configuración y mensajes ya publicados
- **Decisión:** sin efecto retroactivo. Encenderla no edita los mensajes anteriores; apagarla no borra ni recorta lo ya
  publicado. La configuración se lee **al armar cada publicación**, no al ocurrir el evento: una publicación en cola sigue
  el valor vigente cuando sale.
- **Razón:** editar o borrar en Slack exigiría guardar el `ts` de cada respuesta (hoy solo se guarda el del padre) y
  recorrer hilos a 1 mensaje por segundo por canal (ADR-0054 §8). El panel avisa, al apagarla, que lo ya publicado sigue en
  Slack bajo la retención del workspace.

### 5. Quién la cambia y auditoría
- **Decisión:** solo `TENANT_ADMIN`, decidido en la política del caso de uso (regla de oro 9), con
  `ConfigureIntegrationContent` *(propuesto)*. Se ve y se cambia en la página de Slack de la organización en el panel; un
  `PRODUCT_ADMIN` la lee pero no la cambia.
- El cambio emite `installation.integration-content-configured` *(propuesto)* con `{ enabled }` y el actor, que la
  proyección de auditoría registra como todo evento del outbox (ADR-0021, `audit-projection.handler.ts`).
- **Razón:** afecta a todos los productos y equipos de la organización; un administrador de producto no debería abrir el
  contenido de los demás.

### 6. Red de seguridad para correo y teléfono en el texto
- **Decisión:** no se borran patrones genéricos (cualquier correo o número). Sí se reemplazan las apariciones **exactas**
  del correo y del teléfono **del contacto del ticket** por «[correo del cliente]» y «[teléfono del cliente]», en todo
  texto que se publica en Slack (los pasos de este ADR y los mensajes que ya se reflejan), se encienda o no la
  configuración. El reemplazo se hace en el lector de digests del lado de ticketing y contactos, antes de que el texto
  llegue al contexto de Slack, que sigue sin conocer esos datos.
- **Razón:** un patrón genérico rompe datos legítimos (el correo de soporte de un producto, un número de pedido) y da una
  falsa seguridad; el reemplazo exacto no tiene falsos positivos y cubre el caso real (la firma del correo del cliente). Lo
  demás que escriban las personas sigue siendo responsabilidad del agente; la redacción de logs se mantiene como respaldo
  (nunca se registra un texto).

### 7. Mensajes del cliente
- **Decisión:** sin cambios. Los mensajes públicos del cliente ya se reflejan con su texto en el hilo del canal del
  producto (o de triage) y esta configuración no los gobierna. No se publican en el hilo del equipo especialista: el
  especialista lee la conversación en el panel, en solo lectura (ADR-0055 §6).
- **Razón:** apagada debe ser exactamente lo de hoy; llevar la conversación del cliente al canal de un equipo es otra
  decisión, con más datos personales, sin pedido del piloto.
- **Complementado por [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) §2:** el reflejo de un correo del
  cliente omite la firma detectada (desde `signatureStart`); un mensaje sin firma detectada se refleja como hoy.
- **Complementado por [ADR-0138](0138-descripcion-del-ticket-en-el-hilo-de-slack.md):** el primer mensaje del cliente
  (la descripción del ticket) también se refleja, como la primera respuesta de cada hilo nuevo del canal del producto o
  de triage, con las mismas reglas que los mensajes posteriores. Sigue sin publicarse en el hilo del equipo
  especialista ni en un canal `external`.

### 8. Dónde se guarda
- **Decisión:** una colección nueva por organización, `integration_settings` *(propuesto)*, con un documento por
  organización (`tenantId` único, `contentInIntegrations: boolean`, `updatedAt`, `updatedBy`), dueña el contexto de
  instalación (que ya tiene las páginas de configuración de la organización) y leída por Slack con un puerto. **Sin
  documento, la configuración está apagada.**
- **Staging:** tiene datos, pero ningún documento existente cambia de forma: no hace falta migración. Se descarta guardar
  el valor en `installation_settings`, cuya forma es la de «primeros pasos» (cambiarla sí pediría migración), y en
  `tenants`, que vive en la base del directorio y no es dato de la organización (ADR-0030 §3).

### 9. Fuera de alcance: el rechazo de Slack que no explica por qué
- El mensaje efímero «No puedes hacer eso con esta derivación.» (`ESCALATION_ACTION_NOT_ALLOWED`,
  `slack-inbound-copy.ts`) debería decir por qué (no es del equipo destino, la derivación todavía no se tomó, ya se
  cerró). Es un cambio relacionado e independiente: necesita códigos de rechazo más finos del caso de uso, no esta
  configuración. Queda para su propio cambio.

### 10. Nueva redacción de la regla de oro 7
Redacción en `CLAUDE.md`:

> 7. Integrations receive minimal personal data. The customer's email and phone never appear in what Tasuke Desk composes
>    for Slack messages, Linear issues or internal notifications, whatever the configuration. Text written by people
>    reaches only internal Slack channels: ticket messages as today, and escalation dialogue only when the organization
>    turns on message content in integrations (ADR-0070). Attachments are never uploaded to an integration; at most their
>    file names, linking to the ticket in the panel.

## Fuera de alcance
- Linear y los avisos internos (punto 1).
- Llevar los mensajes del cliente al hilo del equipo especialista (punto 7).
- Editar o borrar mensajes ya publicados (punto 4).
- La retención configurable de adjuntos (pendiente aparte).
- El mensaje de rechazo de Slack (punto 9).

## Consecuencias
- La mesa de ayuda y el especialista leen en Slack la pregunta, la respuesta y el cierre de la derivación sin abrir el
  panel; el especialista recibe en su canal los pasos que le importan.
- Más contenido personal en Slack, bajo la retención del workspace de Slack y no de Tasuke Desk; por eso es opcional,
  apagada por defecto, y solo la cambia un `TENANT_ADMIN` con auditoría.
- `ThreadReplyView` gana el texto opcional de un paso y los nombres de los adjuntos; `TicketDigests` gana
  `escalationStepOf`; la actualización de un paso de información gana `requestId`. Los eventos no cambian.
- ADR-0054 §8 y [06](../06-integraciones.md) («como hecho y sin textos») se actualizan al aceptarse; la regla de oro 7
  cambia de redacción, no de intención.

## Alternativas descartadas
- **Texto siempre, sin configuración:** cambia lo que reciben las organizaciones existentes sin que lo decidan.
- **Configuración por producto o por canal:** más fina, pero más difícil de explicar y de auditar; el piloto no la pide.
- **Subir los adjuntos a Slack:** copias fuera de los permisos y la retención de Tasuke Desk.
- **Borrar patrones de correo y teléfono en todo texto:** falsos positivos y falsa seguridad (punto 6).
- **Editar los mensajes anteriores al cambiar la configuración:** costoso, y borrar en Slack no garantiza que nadie lo
  haya copiado.
