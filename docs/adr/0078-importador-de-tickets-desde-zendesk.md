# ADR-0078: Importador de tickets desde Zendesk

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión del 2026-10-22: las cuatro preguntas abiertas, que por ahora solo se
  migran tickets abiertos y la aceptación del ADR; ver «Preguntas abiertas»)
- Fecha: 2026-10-22
- Modificada durante la implementación (2026-10-23): el producto sale solo de la marca (§3); `groups` es opcional y un
  ticket sin grupo o con uno sin mapear va a la mesa de ayuda del producto (§3); el asignado exige además ser miembro del
  equipo dueño (§4); los archivos no importados solo figuran en el informe (§8); el alcance del modo de prueba (§1), el
  aviso de derivación en un ticket importado (§6) y la exportación en memoria (§10). Guía de operación en
  [Importar tickets desde Zendesk](../14-operacion/08-importar-tickets-desde-zendesk.md).
- Modificada por: [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) (el cuerpo de los
  comentarios se normaliza y sale de `plain_body`, `html_body` o `body`, en ese orden; §8: los adjuntos incluyen las
  imágenes en línea), [ADR-0109](0109-recuperacion-de-los-archivos-de-los-comentarios-importados-desde-zendesk.md) (§8: un
  archivo importado recuerda su id de Zendesk)
- Origen: [08](../08-roadmap.md) (Fase 6, «Importadores desde Zendesk, Freshdesk, Help Scout y Jira. Requieren un
  ADR») y [11](../11-oportunidades-y-paridad.md) (importadores, estado Nuevo: «el historial importado no pasa por
  `ReplyToCustomer`, tickets mapeados a categorías de estado, reglas de datos personales»).
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0018](0018-triage-y-numeracion.md) (numeración), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y
  auditoría), [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados y flujo),
  [ADR-0048](0048-canal-de-correo.md) (§6 hilado y §8 respuesta por correo), [ADR-0049](0049-adjuntos.md) (adjuntos),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (acuse de recibo), [ADR-0057](0057-lectura-de-contactos-en-el-panel.md)
  (contactos), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes de SLA),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (retención de adjuntos)

## Contexto
Una organización que hoy atiende en Zendesk necesita dos cosas para cambiarse a Tasuke Desk: llevarse el historial y
**seguir atendiendo en Tasuke los tickets que quedaron abiertos**, sin que los clientes noten el cambio. El riesgo no está
en el dominio, sino en el correo: una respuesta del cliente a un correo viejo de Zendesk tiene que caer en el ticket
correcto y no abrir un duplicado.

### Lo que existe en el código (2026-10-22)
- **Creación de tickets:** `Ticket.open` y `Ticket.openInTriage` (`apps/api/src/ticketing/domain/ticket.ts:252`, `:340`),
  llamados por `OpenTicket` (widget y API) y `ReceiveEmail` (correo). `createdAt` siempre es `ctx.now` del `Clock`
  (`ticket.ts:299`); no hay forma de cargar una fecha histórica. Lo mismo para `Message` (`message.ts:609`).
- **Origen:** `source` solo admite `WEB`, `EMAIL` y `API` (`ticket-vocabulary.ts:28-34`). `Ticket.externalId` ya existe
  (`ticket.ts:50`), con índice único `tenantId + productId + source + externalId` (`ticket.schema.ts:219-220`), y
  `OpenTicket` lo usa para la idempotencia (`open-ticket.ts:118-127`).
- **Numeración:** `TicketNumberSequence.next(prefix)` incrementa un contador por organización en `counters`
  (`mongo-ticket-number-sequence.ts:8-27`); el índice único `tenantId + number` impide duplicados. Un número cargado a mano
  no adelanta el contador, así que un `next()` posterior chocaría con él.
- **Autores:** un mensaje solo puede ser de `CONTACT` o `AGENT` (`message.ts:10-13`). Un agente desactivado sigue
  existiendo con `active=false` (`identity/domain/agent.ts:27`).
- **Contactos:** uno por correo y por organización; `ResolveContact` lo encuentra o lo crea
  (`contacts/application/resolve-contact.ts:59-81`).
- **Hilado del correo entrante:** `ReceiveEmail.threadTarget` (`receive-email.ts:210-222`) prueba, en orden, un
  `Message-ID` guardado (contra `In-Reply-To` y `References`), el número del ticket dentro de los `Message-ID` de Tasuke y
  la subdirección. La búsqueda por `Message-ID` mira **todos** los mensajes guardados, entrantes y salientes
  (`mongo-message.repository.ts:112-120`). Cada mensaje guarda un solo `email.messageId`, único por organización
  (`message.schema.ts:138`).
- **Efectos al abrir un ticket:** relojes de SLA, llamados directo desde `OpenTicket` (`open-ticket.ts:173`); acuse de
  recibo de ADR-0050 (`ticket-opened-acknowledgement.handler.ts`); hilo de Slack (`slack-thread-events.handler.ts`); avisos
  a agentes (`agent-notifications.handler.ts`); historial (`ticket-activity.handler.ts`); productos conocidos del contacto
  (`contact-known-products.handler.ts`). Todos reaccionan a `ticketing.ticket-opened` o a los eventos de mensaje.
- **Retención:** solo de adjuntos, 90 días desde `retentionStartsAt` en el modo por defecto `TICKET_RESOLVED` (ADR-0072).
  Un ticket importado como cerrado con su fecha original perdería los adjuntos en la próxima pasada.
- **Línea de comandos:** `apps/api/src/main.ts:18-25` despacha `migrate`, `doctor` y `attachments copy-store`. Las
  migraciones de datos viven en `shared/infrastructure/migrations/`.
- **Exportación (Fase 4):** no existe todavía en el código.

### Lo verificado de Zendesk (documentación oficial, 2026-10-22)
- **`Message-ID` de los correos salientes: sí.** `GET /api/v2/email_notifications` (filtros por `ticket_id`, `comment_id`
  o `notification_id`) devuelve `message_id`, «el valor de la cabecera Message-Id del correo», con el comentario y el
  ticket de origen ([referencia](https://developer.zendesk.com/api-reference/ticketing/tickets/email_notifications/)). La
  retención de esos registros no está documentada.
- **`Message-ID` de los correos entrantes del cliente: no documentado.** Ni comentarios ni auditorías exponen un campo
  ([auditorías](https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_audits/)); el «correo original»
  solo se descarga desde la interfaz.
- **Cómo hila Zendesk:** por `Message-ID`/`In-Reply-To`/`References`, por un identificador codificado entre corchetes en
  el cuerpo (ej. `[1G7EOR-0Q2J]`) y por una subdirección solo en direcciones alojadas en Zendesk. Conserva los datos de
  cabeceras **30 días**; después se apoya en el identificador codificado
  ([artículo](https://support.zendesk.com/hc/en-us/articles/4408821051034)). El identificador codificado es opaco: no hay
  un campo documentado que lo devuelva.
- **Remitente:** las notificaciones salen desde la dirección de soporte por la que entró el ticket; con una dirección
  externa (dominio propio) el `Reply-To` es esa dirección, sin código
  ([artículo](https://support.zendesk.com/hc/en-us/articles/4408893474202)).
- **Extracción masiva:** `GET /api/v2/incremental/tickets/cursor`, solo administradores, hasta 1000 tickets por página,
  10 pedidos por minuto (30 con el complemento High Volume); incluye tickets archivados y eliminados salvo
  `exclude_deleted=true`
  ([referencia](https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/)).
  Comentarios: `GET /api/v2/tickets/{id}/comments` con `public`, `author_id`, `attachments`, `created_at`, `html_body` y
  `plain_body` ([referencia](https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_comments/)). Límite
  general por minuto: 200 (Team), 400 (Professional), 700 (Enterprise), 2500 (Enterprise Plus)
  ([límites](https://developer.zendesk.com/api-reference/ticketing/account-configuration/usage_limits/)).
- **Estados:** `new`, `open`, `pending`, `hold`, `solved`, `closed`; con estados personalizados, `status` trae la
  categoría y `custom_status_id` el estado
  ([referencia](https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/)). Los tickets archivados (cerrados
  hace más de unos 120 días) se leen por ticket, no por listados
  ([artículo](https://support.zendesk.com/hc/en-us/articles/4408887617050-About-ticket-archiving)).

## Decisión

### 1. Un camino de importación propio, operado por línea de comandos
- La importación es un comando del API, `import zendesk`, con el mismo patrón que `migrate` y `attachments copy-store`.
  Lo corre quien opera la instalación, contra una organización, con una credencial de Zendesk (token de API de un
  administrador) que se pasa por variable de entorno y nunca se guarda ni se registra en logs.
- El extractor de Zendesk es un adaptador detrás de un puerto genérico de fuente de importación. Freshdesk, Help Scout y
  Jira serán otros adaptadores del mismo puerto, cada uno con su propio ADR si cambia alguna regla.
- El actor del comando es `SYSTEM` con motivo `import`. La regla de oro 3 no se debilita: el comando no traduce pedidos de
  personas, carga historial ya ocurrido; el autor original de cada mensaje queda como dato del mensaje (punto 4), no como
  actor de un caso de uso.
- Tiene modo de prueba (`--dry-run`): valida el mapeo, cuenta y lista lo que se importaría y lo que se rechazaría, sin
  escribir nada. Corre las mismas comprobaciones que la importación salvo las que escriben: no resuelve contactos, así
  que un ticket cuyo contacto la importación rechazaría figura como importable. Un ticket ya importado recibe la misma
  respuesta que le daría una pasada real (sin cambios, intocable o con cuántos comentarios nuevos).
- **Por defecto solo importa tickets abiertos** (`new`, `open`, `pending`, `hold`): es lo que decidió migrar la primera
  organización. Los resueltos y cerrados entran solo con `--include-closed`, que queda disponible por si esa decisión
  cambia; las reglas de este ADR valen igual para ellos (retención en el punto 8).
- Sin `--include-closed`, un ticket resuelto o cerrado en Zendesk se lee igual cuando una pasada anterior ya lo importó,
  solo para actualizarlo (punto 10): pasa a la categoría `SOLVED` o `CLOSED` y suma sus comentarios nuevos, con las
  mismas reglas de toda actualización. Antes de leer sus comentarios, el importador pregunta si ese ticket ya existe en
  Tasuke; si no existe, queda fuera (`not_open`) sin pedir nada más a Zendesk. Una actualización que lo resolvería
  mientras tiene derivaciones abiertas no se hace (regla de oro 6): el informe lo marca `skipped: open_escalations` y
  una pasada posterior lo resuelve cuando se cierren.

### 2. El historial no pasa por `ReplyToCustomer` ni dispara efectos
- Un caso de uso nuevo, `ImportHistoricalTicket`, crea el ticket con sus mensajes por fábricas nuevas del dominio
  (`Ticket.import`, `Message.import`) que **aceptan fechas históricas**: `createdAt` del ticket y de cada mensaje, y la
  fecha del último cambio de estado.
- `source` es `EMAIL`, no un valor nuevo: Zendesk le responde al cliente por correo, y en Tasuke el origen decide el canal
  de las respuestas (`deliver-reply.ts:137` solo envía correo a tickets `EMAIL`). La procedencia queda en un campo propio,
  `importedFrom` (`ZENDESK`), y `externalId` guarda el identificador de Zendesk con prefijo (`zendesk:12345`). Un ticket
  cuyo solicitante no tiene correo no se puede seguir atendiendo por correo: no se importa y figura en el informe. Así el
  contrato público `/v1` no suma un valor de `source`. El índice único que ya existe hace
  idempotente la importación: volver a correrla actualiza lo que cambió y no duplica tickets. Cada mensaje importado
  guarda el identificador de su comentario de Zendesk, así una nueva pasada suma solo los comentarios nuevos y actualiza
  el estado, el asunto y la prioridad del ticket. Un ticket importado que ya se respondió en Tasuke no se vuelve a tocar:
  desde ese momento Tasuke es la fuente de verdad.
- El ticket registra **un evento propio, `ticketing.ticket-imported`**, no `ticketing.ticket-opened`, y sus mensajes no
  registran eventos de mensaje. Así ningún manejador actual reacciona: no hay acuse de recibo (ADR-0050), ni relojes de
  SLA, ni hilo de Slack, ni avisos a agentes, ni correo al cliente. Los dos manejadores que sí deben reaccionar se suman de
  forma explícita: el historial (ADR-0067: «Importado desde Zendesk #12345») y los productos conocidos del contacto
  (ADR-0057).
- La regla de oro 1 no cambia: importar no es un canal hacia el cliente. Las reglas de oro 4 y 6 tampoco: nada se programa
  ni se entrega al importar, y un ticket importado no trae derivaciones.

### 3. Mapeo explícito
- Un archivo de mapeo, obligatorio, dice a qué producto va cada marca de Zendesk (los formularios de ticket no se usan)
  y, opcionalmente, a qué equipo cada grupo. Un ticket de una marca sin mapear no se importa y figura en el informe. Un
  ticket sin grupo, o de un grupo que el mapeo no nombra, va a la mesa de ayuda del producto, que es la dueña del ticket
  ([ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)); un grupo mapeado a un equipo que no es del producto rechaza el ticket.
- El mapeo también dice, por producto, la dirección de su casilla de soporte en Tasuke (la dirección o un alias). Tiene
  que ser la casilla conectada de ese producto, porque es la casilla desde la que salen sus respuestas (§6). Si no lo es
  (no existe, es de otro producto o la predeterminada, o no está conectada), el ticket no se importa y el informe lo
  lista con el motivo `unknown_mailbox`.
- Estados, por categoría (regla de oro 5): `new` → `NEW`, `open` → `OPEN`, `pending` → `WAITING_CUSTOMER`, `hold` →
  `ON_HOLD`, `solved` → `SOLVED`, `closed` → `CLOSED`. Cada categoría va al estado por defecto de esa categoría en el
  producto, salvo que el mapeo asocie un estado personalizado de Zendesk (`custom_status_id`) a un estado concreto.
- El ticket fija la versión del flujo vigente del producto al momento de importar.
- Comentario `public: true` → mensaje `PUBLIC`; `public: false` → `INTERNAL` (regla de oro 2).
- El solicitante y cualquier otro usuario final se resuelven como contactos por correo, con las reglas de `ResolveContact`.
- Prioridad, asunto y asignado se mapean cuando tienen equivalente; las etiquetas y los campos personalizados no se
  importan en esta versión (ver «Fuera de alcance»).

### 4. Autores de los mensajes
- Un agente de Zendesk se empareja por correo con un agente de Tasuke, activo o desactivado. Si existe, es el autor.
- Si no existe, el mensaje lleva un autor nuevo, `IMPORTED`, que guarda solo el nombre visible del autor original. No se
  crean cuentas de agente ni se dan permisos: un autor importado nunca es un actor.
- El asignado de un ticket abierto se importa solo si se emparejó con un agente **activo y miembro del equipo dueño**
  (la misma regla que cualquier asignación); si no, el ticket queda sin asignar en la cola del equipo.

### 5. Numeración: números nuevos de Tasuke
- Cada ticket importado recibe un número nuevo `{PREFIJO}-{secuencia}` del contador normal, en orden cronológico de
  creación en Zendesk. No hay choque con el contador ni huecos raros.
- El número de Zendesk se guarda en `externalId`, se muestra en el ticket («Zendesk #12345») y se puede buscar.

### 6. Los tickets abiertos se migran vivos
- Un ticket importado en una categoría abierta es un ticket normal desde el momento en que termina la importación:
  responderle pasa por `ReplyToCustomer` con su ventana para deshacer y sus efectos en `ReplyDelivered`.
- Para que esa respuesta salga por correo, la importación crea la conversación de correo del ticket, sin participantes en
  copia y sin hilo en ninguna casilla, una vez comprobado que la casilla que el mapeo asigna al producto es su casilla
  conectada (§3, ADR-0048). La primera respuesta de Tasuke abre un hilo nuevo en esa casilla y lleva en `In-Reply-To` el
  `Message-ID` importado más reciente y en `References` los importados, del más antiguo al más reciente y con el mismo
  límite de 20 de cualquier respuesta, así el programa de correo del cliente la muestra en la misma conversación. Las
  respuestas siguientes responden a la anterior de Tasuke, como en cualquier ticket.
- El aviso de derivación de [ADR-0053](0053-aviso-al-cliente-al-derivar.md) no sale en un ticket importado hasta que el
  cliente escribe por correo a Tasuke: el aviso exige un remitente autenticado en el correo que abrió la conversación, y
  un mensaje importado no trae uno. Queda omitido con el motivo `SENDER_NOT_AUTHENTICATED`.
- Los relojes de SLA no son retroactivos: un ticket importado arranca sin relojes, y el siguiente evento que los arranca
  según ADR-0058 (por ejemplo, un mensaje nuevo del cliente) los arranca como en cualquier ticket.

### 7. Hilado del correo después del cambio
- **Se importan los `Message-ID` de las notificaciones de Zendesk.** Por cada comentario público se consultan sus
  notificaciones (`email_notifications` por `comment_id`) y sus `message_id` se guardan en el mensaje importado. Un
  comentario puede tener varias notificaciones (una por destinatario), así que el mensaje suma un campo de primer nivel
  `knownMessageIds`, indexado, que la búsqueda de `threadTarget` consulta junto con `email.messageId`, con la misma regla:
  gana el primer identificador de `In-Reply-To`/`References` que coincida, comparado exacto y sin corchetes angulares.
  Un correo entrante cuyo propio `Message-ID` es uno importado (por ejemplo, una copia reenviada de esa notificación) se
  trata como ya recibido. Como Tasuke
  conserva esos identificadores sin vencimiento, una respuesta a un correo viejo de Zendesk se hila aunque Zendesk ya
  hubiera olvidado sus cabeceras a los 30 días.
- **La casilla:** la dirección de soporte tiene que llegar a la casilla de Tasuke (ADR-0048) antes del corte. Con una
  dirección de dominio propio, las respuestas a correos de Zendesk ya van a esa dirección. Con una dirección alojada en
  Zendesk (`@<subdominio>.zendesk.com`), el corte exige un reenvío desde Zendesk a la casilla de Tasuke mientras queden
  clientes respondiendo a esos correos.
- **Lo que no se hila:** si un cliente responde a un correo cuyo `Message-ID` no se pudo importar (correo entrante, o
  registros de notificación vencidos si Zendesk los purga), la respuesta abre un ticket nuevo, como hoy. La mesa de ayuda
  lo relaciona con el original (ADR-0076). No se intenta interpretar el identificador codificado `[XXXXXX-XXXX]` de
  Zendesk porque es opaco y no hay forma documentada de traducirlo a un ticket.
- **Respuesta de corte, opcional:** para mover los abiertos al hilo de Tasuke, un agente puede responder cada ticket
  abierto después del corte. Es una respuesta normal por `ReplyToCustomer` (o la respuesta común de ADR-0076), nunca un
  envío automático del importador.

### 8. Adjuntos y retención
- Los adjuntos se descargan con la credencial de Zendesk y se guardan en el almacén de adjuntos (ADR-0049, ADR-0072), con
  los mismos límites de cantidad, tamaño y tipo. Un adjunto que no se pudo descargar o que no cumple esos límites no
  se guarda y no deja marca en el mensaje: el informe de quien opera lista su nombre y el motivo, para recuperarlo a mano.
  Un comentario que solo tenía archivos y no conservó ninguno queda con el texto de un correo sin texto.
- Aplica a los tickets importados ya resueltos o cerrados (con `--include-closed`, punto 1) y a los que una pasada
  posterior resuelve. `retentionStartsAt` es **el momento de la importación o de esa actualización**, no la fecha
  original de Zendesk: la organización recibe la ventana de retención configurada desde que trae los datos, en lugar de perder los
  adjuntos en la primera pasada.

### 9. Datos personales (regla de oro 7)
- El importador no publica nada en Slack, Linear ni avisos internos.
- Los logs y el informe identifican tickets por número de Tasuke y de Zendesk, nunca por correo, teléfono ni contenido.
- La credencial de Zendesk solo vive en el entorno del proceso.

### 10. Corte en dos pasadas
- Primero una importación completa con días de anticipación, mientras se sigue atendiendo en Zendesk. Después, en el
  corte, una pasada incremental desde el último cursor que trae lo nuevo y actualiza lo cambiado (punto 2, idempotencia).
  Recién entonces se cambia la casilla.
- Un ticket importado en la primera pasada que se resolvió o cerró en Zendesk antes del corte se actualiza en la pasada
  del corte aunque no se use `--include-closed` (punto 1): no hay que resolverlo a mano en Tasuke.
- Estimación con los límites verificados: la exportación incremental trae hasta 10 000 tickets por minuto, pero cada
  ticket pide además sus comentarios y sus notificaciones, así que el cuello de botella es el límite general del plan.
  Con 400 pedidos por minuto, unos 100 000 tickets llevan del orden de 8 a 10 horas. Con solo los abiertos (punto 1),
  el volumen es una fracción de eso. El importador respeta `Retry-After` y se puede reanudar.
- El comando lee la exportación completa en memoria antes de importar, para numerar los tickets en el orden en que se
  crearon. Con solo los abiertos es poco; con `--include-closed` en una cuenta grande es un límite de esta versión.
- Un ticket rechazado también hace avanzar el cursor: después de corregir el mapeo se reimporta con una pasada desde
  `--start`, que no duplica lo ya importado.

## Preguntas abiertas
Ninguna. El dueño del producto decidió las cuatro el **2026-10-22**:

1. Numeración: números nuevos de Tasuke, con el de Zendesk visible y buscable (punto 5).
2. Los tickets abiertos se migran vivos (punto 6).
3. La retención de adjuntos arranca al importar (punto 8). Por ahora no se migran cerrados, pero la regla queda decidida
   para `--include-closed`.
4. Las conversaciones laterales quedan fuera de esta versión; el informe cuenta cuántos tickets las tenían.

## Verificación pendiente (spike antes de implementar)
- Si la retención de `email_notifications` permite recuperar los `message_id` de tickets viejos (no está documentada).
- Si `metadata` de comentarios o auditorías de un ticket real creado por correo trae el `Message-ID` entrante; si lo
  trae, se suma a `knownMessageIds`.
- Si `content_url` de los adjuntos exige autenticación.
- Si los comentarios de un ticket archivado se leen completos por `GET /api/v2/tickets/{id}/comments`.
- La forma exacta del `Message-ID` que pone Zendesk, para confirmar que un cliente que responde lo devuelve en
  `In-Reply-To` o `References`.

## Consecuencias
- Cambiarse desde Zendesk deja de ser empezar de cero: el historial se conserva y los tickets abiertos se siguen
  atendiendo en Tasuke.
- El autor `IMPORTED` suma una variante a la respuesta de los mensajes en `/v1`: el control de compatibilidad (oasdiff)
  la marca como ruptura y va a la lista de rupturas aceptadas de la versión, como las demás altas aditivas en 0.x.
- El dominio suma fábricas que aceptan fechas históricas, el campo `importedFrom`, el autor `IMPORTED`, el evento
  `ticketing.ticket-imported`, el identificador externo del mensaje y el campo `knownMessageIds`. Solo el caso de
  uso de importación puede usarlos.
- Staging ya tiene datos del piloto: los valores nuevos de enums van con su migración hacia adelante. El índice de
  `knownMessageIds` no necesita migración: lo construye el esquema al arrancar (`model.init()` de Mongoose al inicio y al
  preparar la base de cada organización), y como ningún mensaje guardado tiene el campo, el índice parcial nace vacío.
- El hilado deja de depender solo de lo que Tasuke envió: los identificadores importados también enganchan respuestas.
  Una respuesta que no se pueda hilar abre un ticket nuevo, que es el comportamiento actual.
- Los manejadores que reaccionan a la apertura de tickets no cambian; uno nuevo que deba enterarse de una importación se
  suma de forma explícita a `ticketing.ticket-imported`.

## Rollout
1. Spike de la verificación pendiente contra una cuenta de prueba de Zendesk.
2. Dominio y caso de uso (`ImportHistoricalTicket`) con pruebas, sin adaptador.
3. Adaptador de Zendesk, comando `import zendesk` con `--dry-run` e informe.
4. Hilado con `knownMessageIds`, cuyo índice crea el esquema al arrancar.
5. Prueba de punta a punta en staging con una cuenta de prueba, y guía de corte en
   [Importar tickets desde Zendesk](../14-operacion/08-importar-tickets-desde-zendesk.md).

## Fuera de alcance
- Macros, disparadores, automatizaciones, vistas, políticas de SLA, encuestas de satisfacción y centro de ayuda.
- Etiquetas y campos personalizados, hasta que exista su modelo (backlog de [08](../08-roadmap.md)).
- Una pantalla de importación en el panel: la primera versión es por línea de comandos.
- Freshdesk, Help Scout y Jira: comparten el puerto, no este adaptador.

## Alternativas consideradas
- **Importar por `OpenTicket` y `ReplyToCustomer`:** reutiliza código, pero fecha todo con el reloj actual y dispara
  acuses, SLA, Slack y correos al cliente. Descartada por las reglas de oro 1 y 4.
- **Conservar el número de Zendesk como número de Tasuke:** evita un número nuevo, pero el contador no conoce esos números
  y un `next()` posterior chocaría; además mezcla prefijos. Descartada a favor de `externalId` visible y buscable.
- **Hilar por el identificador codificado `[XXXXXX-XXXX]`:** sería un buen respaldo después de los 30 días, pero Zendesk no
  documenta cómo traducirlo a un ticket. Descartada mientras no exista esa traducción.
- **Exportación JSON completa de Zendesk:** hay que pedir que la habiliten, pierde los comentarios de tickets de más de
  1 MB y no trae los `Message-ID` de las notificaciones. Descartada a favor de la API.
