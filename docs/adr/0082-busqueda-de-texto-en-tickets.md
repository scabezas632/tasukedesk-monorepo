# ADR-0082: Búsqueda de texto en los tickets del panel

- Estado: Aceptada (2026-10-23)
- Implementación: Completa
- Decidida por: el dueño del producto (decisiones de producto del 2026-10-23, aceptadas el mismo día): el
  puerto con dos adaptadores (índices de texto de MongoDB y Atlas Search), el motor elegido desde el panel en ambos
  modos de instalación, el índice de texto siempre creado como respaldo, la excepción acotada a
  `TenantScopedCollection`, el texto en el cuerpo de un `POST`, las tres fases (asunto y número; cuerpos de mensajes,
  notas internas incluidas; nombre del contacto) y que el texto buscado nunca llega a logs ni telemetría. Lo que este
  ADR tuvo que decidir sin él está en «Preguntas abiertas»
- Fecha: 2026-10-23
- Concreta: [ADR-0031](0031-perfiles-de-instalacion.md) §3 (búsqueda detrás de un puerto)
- Modificada por: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (§6: `messages_search` gana el producto y la
  visibilidad como filtros; `TicketSearch` admite una restricción por consulta para el MCP, que nunca da la señal `truncated`; la
  búsqueda del panel no cambia)
- Relacionada con: [ADR-0015](0015-panel-exclusivo-de-tasuke.md) (el panel), [ADR-0018](0018-triage-y-numeracion.md)
  (números de ticket), [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones, índices que empiezan por `tenantId`,
  operador del servicio), [ADR-0039](0039-asunto-y-extracto-del-ticket.md) (asunto y extracto),
  [ADR-0052](0052-instalacion-sin-friccion.md) §5 (Plataforma › Instalación),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (búsqueda de contactos con el texto en el cuerpo),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (regla de lectura del ticket),
  [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (el MCP no busca texto libre),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) §5 (número de Zendesk de un ticket importado),
  [11](../11-oportunidades-y-paridad.md)

## Contexto
La bandeja del panel solo busca por **número exacto**. El buscador de `InboxFilters.vue`
(`apps/admin/app/components/inbox/InboxFilters.vue:111-119`) normaliza lo escrito a un número de Tasuke (`IBU-1042`,
ADR-0018) o al número de Zendesk de un ticket importado (ADR-0078 §5) y lo lleva a la ruta del panel como `?q=`
(`apps/admin/app/utils/ticket-query.ts:91,129`). De ahí pasa por el BFF (`GET /api/tickets`), el SDK (`ticketsList`) y
`GET /v1/tickets` a `TicketListFilters`, que el lector de Mongo aplica como igualdad sobre `number`
(`apps/api/src/ticketing/infrastructure/persistence/mongo-ticket-list.reader.ts:87`). Un texto que no tiene forma de
número se rechaza en el panel. [04](../04-casos-de-uso.md) dice que «la búsqueda de texto y el historial siguen
pendientes» y [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) deja al MCP sin texto libre.

ADR-0031 §3 (Aceptada) ya decidió el marco: la búsqueda va detrás de un puerto, por defecto con índices de texto de
MongoDB, con un adaptador opcional a un motor dedicado y sin exigirlo nunca. Falta concretarlo.

Lo que ya existe y este ADR reutiliza o respeta:
- **El texto buscado es dato personal** (decisión del dueño del producto del 2026-10-15): viaja en el cuerpo de un
  `POST`, nunca en una dirección, en la ruta del panel, en un log ni en el historial del navegador. El precedente es
  `POST /v1/contacts/search` (ADR-0057; `packages/contracts/src/contacts.ts:17,29`, [04](../04-casos-de-uso.md) líneas
  253 y 262, BFF `apps/admin/server/api/contacts/search.post.ts`).
- **El aislamiento por organización** pasa por `TenantScopedCollection`
  (`apps/api/src/shared/infrastructure/persistence/tenant-scoped-collection.ts:82-84`), que a propósito no ofrece
  pipelines de agregación: una etapa como `$lookup` o `$unionWith` podría leer sin el filtro del tenant. La auditoría
  de índices (`apps/api/test/tenant-index-audit.e2e-spec.ts`) exige que todo índice empiece por `tenantId` o tenga un
  motivo escrito.
- **Qué se puede buscar:** en el ticket, `number`, `pii.subject`, `pii.excerpt` y `contact.pii.displayName`
  (`ticket.schema.ts`); el ticket guarda solo el `companyId` de la empresa, no su nombre. En el mensaje, `pii.body` y
  `visibility` (`message.schema.ts`).
- **Qué ve cada agente en una lista:** `TicketAccessPolicy.listScopeOf`
  (`apps/api/src/ticketing/application/ticket-access.policy.ts:79`), aplicado dentro de la consulta por `visibleBy`
  (`mongo-ticket-list.reader.ts:34-40`): nada se lee para filtrarlo después.
- **Configuración de la instalación:** Plataforma › Instalación (ADR-0052 §5,
  `apps/admin/app/pages/platform/installation/index.vue`) es solo del administrador de la organización (`platformAdmin`,
  `TENANT_ADMIN` en el código) de una instalación propia; en el modo alojado la API responde 404. En el modo alojado
  hay varias organizaciones y, por encima de ellas, el operador del servicio (ADR-0030 §4), que nunca ve datos de una
  organización.
- El piloto de staging corre sobre **MongoDB Atlas**.

## Decisión
Los nombres marcados *(propuesto)* eran propuestas al decidir; ya existen en el código con esos nombres (ver «Puntos resueltos al implementar»).

### 1. Un puerto, dos adaptadores
- El contexto `ticketing` define el puerto `TicketSearch` *(propuesto)*: recibe el texto normalizado, el alcance de
  visibilidad del agente (`TicketVisibilityScope`), los filtros de la lista y un tope, y devuelve los ids de tickets
  ordenados por relevancia. No conoce el panel, la URL ni el motor; no devuelve fragmentos de texto.
- **Adaptador de índices de texto de MongoDB** (`$text`), que funciona en MongoDB Community y en Atlas:
  - Idioma por defecto español (`default_language: 'spanish'`), con raíces de palabras (`reembolsos` encuentra
    `reembolso`), sin distinguir mayúsculas ni acentos.
  - **Limitaciones, aceptadas:** busca palabras enteras; no hay prefijos (`reemb` no encuentra `reembolso`) ni
    tolerancia a errores de tipeo (`renbolso` no encuentra nada); la relevancia es la puntuación de `$text`, simple.
  - `language_override` apunta a un campo que ningún documento tiene, para que un campo `language` futuro no cambie el
    idioma de un documento ni haga fallar su escritura.
- **Adaptador de Atlas Search** (`$search`): búsqueda por prefijo, tolerancia a errores de tipeo (`fuzzy`) y relevancia
  de Lucene, con un analizador en español. Atlas mantiene su índice sincronizado con la colección por su cuenta: no
  hace falta outbox, relay ni proyección.
- **Forma del puerto pensada para un tercer adaptador:** entrada y salida no dependen de MongoDB (texto, alcance,
  filtros, tope; ids ordenados), así que un adaptador a Meilisearch u OpenSearch se agrega sin cambiar la API ni el
  caso de uso (ver Fuera de alcance).

### 2. La instalación dice qué motores hay; cada organización elige el suyo desde el panel
- Se separan dos cosas. **Qué motores existen es un hecho de la instalación**: los índices (de texto y de Atlas Search)
  cubren la colección entera, para todas las organizaciones, y nadie los crea por organización. **Cuál se usa es una
  elección de consulta**, y por eso puede ser de cada organización sin que una decida por las demás.
- El administrador de la organización (`platformAdmin`, `TENANT_ADMIN` en el código) lo elige desde el panel, en la
  configuración de su organización, en los dos modos de instalación, con dos opciones: «Índices de texto de MongoDB»
  (por defecto) y «Atlas Search». En la instalación propia hay una sola organización, así que equivale a elegirlo para
  la instalación; en el modo alojado cada organización elige el suyo y el operador del servicio no interviene.
- **Antes de ofrecer Atlas Search, la aplicación comprueba que existe** (una consulta de índices de búsqueda sobre la
  colección de tickets). En MongoDB Community la opción se muestra deshabilitada con el motivo («este servidor de
  MongoDB no tiene Atlas Search»), con una clave i18n.
- Al elegir Atlas Search, la aplicación crea o actualiza las definiciones de sus índices de búsqueda y **sigue usando
  `$text` hasta que Atlas los informa listos** (estado `READY`); el panel muestra «preparando el índice» mientras tanto.
  Volver a «Índices de texto» es inmediato.
- El cambio se audita con el actor y el motor elegido (ADR-0021), sin texto de ninguna búsqueda.

### 3. El índice de texto siempre existe
- El índice de texto de MongoDB se crea **siempre**, también cuando el motor elegido es Atlas Search: es barato y es el
  respaldo.
- Si Atlas Search falla al consultar (error del servidor, índice inexistente o no listo, tiempo agotado), la búsqueda
  **cae a `$text`** en la misma petición y la respuesta lo dice (`degraded: true` *(propuesto)*). El panel muestra un
  aviso: «la búsqueda funciona en modo reducido: solo palabras completas». Se registra una línea de log y una métrica
  con el motor y el motivo, nunca el texto (punto 7).

### 4. Aislamiento por organización: una excepción acotada en `TenantScopedCollection`
- `$text` es un filtro de `find`, así que el adaptador de índices de texto usa `TenantScopedCollection` sin cambios.
  Los índices son `{ tenantId: 1, <campos>: 'text' }`: empiezan por `tenantId` y la auditoría de índices los acepta
  sin motivo escrito. MongoDB exige igualdad sobre el campo previo a la parte de texto, y el filtro del tenant que
  agrega `TenantScopedCollection` es exactamente esa igualdad.
- Atlas Search solo existe como etapa de agregación. Se agrega **una única excepción** a `TenantScopedCollection`: un
  método `searchIds` *(propuesto)* que construye él mismo un pipeline fijo, exactamente
  `[$search, $project, $limit]`:
  - `$search` es un `compound` cuyo `filter` incluye siempre `equals` sobre el `tenantId` del contexto, que el llamador
    no puede nombrar, igual que en el resto de los métodos; el texto y las opciones van en un `must` construido por el
    propio método, no recibidos como etapa.
  - `$project` deja solo `_id` y la puntuación (`searchScore`).
  - `$limit` es el tope del punto 5.
  - **No acepta etapas del llamador**: ni `$lookup`, ni `$unionWith`, ni `$match` libres. Un test fija la forma exacta
    del pipeline y que el tenant no se puede quitar ni reemplazar.
- La definición de cada índice de Atlas Search declara `tenantId` (y `productId` en tickets) como **campos de filtro**
  (tipo `token`), para que el filtro del tenant sea parte del índice y no un post-filtro.
- **Por qué mantiene el aislamiento:** el pipeline solo lee la colección del tenant, el filtro del tenant está dentro
  de `$search` y no hay etapa que lea otra colección ni otro documento; lo que devuelve son ids que luego se leen otra
  vez con `find` de `TenantScopedCollection` (punto 5), que vuelve a aplicar el tenant, la visibilidad y los filtros.
  Un id de otro tenant, si apareciera, no se leería. Los índices de Atlas Search no aparecen en `listIndexes`, así que
  la auditoría de índices no los ve: los cubre el test del método y un test de contrato de su definición.

### 5. API y panel
- **API:** `POST /v1/tickets/search` *(propuesto)*, una lectura cuyo texto `q` viaja en el cuerpo JSON junto con los
  mismos filtros de `GET /v1/tickets` (producto, categorías de estado, asignados, prioridades, temas, empresa,
  `breached`, `slaAtRisk`, `discarded`, ...). Responde 200 con una página del **mismo ítem de lista** que
  `GET /v1/tickets`, con el mismo alcance (`listScopeOf` aplicado en la consulta por `visibleBy`) y la misma proyección.
  Solo agentes, nunca con un token de cliente ni una API key de producto. Cuerpo estricto; 422 `VALIDATION_FAILED` sin
  repetir el texto (Problem Details, RFC 9457).
- **Valores propuestos** (ver Preguntas abiertas):
  - `q`: de 3 a 200 caracteres, contados en NFC después de recortar; un texto más corto se rechaza con 422.
  - Orden por relevancia y, a igual relevancia, el ticket más nuevo primero. No se combina con el orden de la bandeja
    (`sort`), que se ignora en una búsqueda.
  - **Tope de 200 tickets** por búsqueda y páginas de 25 (hasta 50), con un cursor opaco sobre esa lista. Si hay más
    coincidencias, la respuesta lo dice (`truncated: true` *(propuesto)*) y el panel pide afinar el texto o los
    filtros. No hay recuento total.
- **Cómo se resuelve:** con índices de texto, una sola consulta `find` con `$text`, `visibleBy`, los filtros y el tope,
  ordenada por puntuación. Con Atlas Search, `searchIds` sobre los productos visibles (filtro `productId`) devuelve
  hasta 1.000 ids candidatos, y un `find` por `_id` con `visibleBy` y los filtros los reduce y los ordena según el
  orden de los candidatos. Que el tope de candidatos deje fuera coincidencias con filtros muy estrechos es un límite
  aceptado y la respuesta lo marca como `truncated`.
- **Número:** la búsqueda por número sigue igual. Si lo escrito tiene forma de número de Tasuke o de Zendesk
  (`normalizeSearch`), el panel hace la búsqueda exacta de hoy (`?q=` en la ruta, `number` en `GET /v1/tickets`).
  Si no, hace la búsqueda de texto. El número también está en el índice de texto, así que un número con otra forma
  (`1042`) encuentra el ticket por texto.
- **BFF:** `POST /api/tickets/search` *(propuesto)*, que reenvía el cuerpo al SDK (`ticketsSearch`, generado desde el
  OpenAPI). **El texto nunca entra en la ruta del panel ni en el historial del navegador:** la bandeja guarda en la
  ruta solo los filtros; el texto vive en el estado de la página y se pierde al recargar, como en la búsqueda de
  contactos.

### 6. Qué se busca, en tres fases
- **Fase A — asunto y número:** `pii.subject`, `pii.excerpt` (el extracto del primer mensaje, ADR-0039) y `number` del
  ticket.
- **Fase B — cuerpos de los mensajes, notas internas incluidas:** `pii.body` de los mensajes, `PUBLIC` e `INTERNAL`.
  - Quien busca es siempre un agente que puede leer el ticket, y quien lee un ticket ya ve sus notas internas
    ([04](../04-casos-de-uso.md): también el especialista que llega por una derivación ve «públicos y notas
    internas»). El resultado es el **ticket**, nunca un fragmento de la nota ni del mensaje: no hay un canal nuevo por
    el que salga contenido interno. La regla de oro 2 se mantiene: nada de esto llega a un canal del cliente.
  - Cómo: una consulta a los mensajes (por `$text`, o por `searchIds` en Atlas) devuelve los `ticketId`, y después la
    consulta de tickets de siempre con `visibleBy` y los filtros. Dos consultas, sin pipeline en Community.
  - Un ticket que coincide por asunto y por mensajes aparece una vez; la relevancia combinada es la mayor de las dos
    (al implementarla se reemplazó por un orden en dos niveles: ver «Puntos resueltos al implementar»).
- **Fase C — nombre del contacto:** `contact.pii.displayName` del ticket. Nunca el correo ni el teléfono.
- **El nombre de la empresa queda diferido:** el ticket solo guarda `companyId`. Buscarlo exigiría copiar el nombre al
  ticket o una consulta previa a las empresas, y se decide aparte.
- MongoDB admite **un solo índice de texto por colección**: pasar de la fase A a la C reconstruye el índice de texto de
  `tickets` con el campo nuevo (una tarea de despliegue, no una migración de datos).

### 7. Ni logs ni telemetría con el texto
- El texto buscado **nunca** aparece en un log, un span, una métrica, un evento, una entrada de auditoría ni un
  mensaje de error (regla de oro 7, skill `observability-logging`). Tampoco su hash: un texto corto se recupera de un
  hash por diccionario.
- Se puede registrar: el motor usado, si hubo caída a `$text`, la duración, la cantidad de resultados, `truncated` y el
  actor por su id.
- El BFF y la API no registran el cuerpo de `POST /v1/tickets/search` ni de `POST /api/tickets/search`; la redacción de
  logs cubre `q` como respaldo. Buscar no se audita y el texto no se guarda en ninguna parte.

## Puntos resueltos al implementar
Las fases A, B y C están implementadas (A y B el 2026-10-23, C el 2026-10-24). Los nombres marcados *(propuesto)* ya
existen con esos nombres. Lo que cambió respecto del texto de la decisión, o lo que este no decía:

- **Índice de Atlas Search** (`tickets_search`, `ticket-search-index.ts`): `tenantId` y `productId` son de tipo `uuid`,
  no `token` (punto 4): se guardan como UUID binarios y `token` solo indexa cadenas. `number` se indexa dos veces:
  `token`, para la igualdad con el número entero, y `string`, para sus palabras (`1042` de `IBU-1042`), como lo
  encuentra `$text`. El asunto y el extracto llevan el analizador `lucene.spanish` y un `autocomplete` para los
  prefijos.
- **Cláusulas de `searchIds`:** el texto no va en un `must` sino en un `should` con `minimumShouldMatch: 1` (texto con
  `fuzzy` sobre el asunto y el extracto, `autocomplete` por campo, texto sin `fuzzy` sobre `number` para que `1042` no
  encuentre `1043`, e igualdad con el número cuando lo escrito tiene su forma). El `filter` con el tenant y los
  productos visibles no cambia. `$project` deja además el `tenantId`, para que la relectura por `_id` vuelva a
  comprobarlo.
- **Lo que encuentra cada motor:** con `$text`, el stemmer en español quita primero un sufijo acentuado, así que
  `facturacion` (sin tilde) no encuentra «Facturación»; los demás acentos se pliegan bien. Con Atlas, que pliega los
  acentos antes, sí la encuentra. La tolerancia a errores de tipeo de Atlas es de una edición por palabra ya reducida
  a su raíz: `reembolzo` encuentra «Reembolso» y `renbolso` (dos ediciones) no.
- **Cuándo se usa Atlas:** solo cuando su índice está `READY` (o ya consultable) y con la definición declarada (fase
  C), un dato que se guarda 60 segundos por organización. La lectura del catálogo de índices tiene 1 segundo; si falla o no responde, no se vuelve a
  preguntar durante 10 segundos y esas búsquedas van directo a `$text`. La consulta a Atlas tiene 3 segundos.
- **Motivos de la caída a `$text`** (etiqueta `fallback` de la métrica y del log): `not_ready`, `outdated` (fase C),
  `catalog_failed`, `catalog_timeout`, `unavailable`, `timeout`, `failed` y `candidate_cap`. Este último resuelve el tope de 1.000
  candidatos del punto 5 de otra manera: si Atlas llegó al tope y, después de los filtros, quedaron menos tickets que
  los pedidos, la búsqueda se repite con `$text` (`degraded: true`) en lugar de responder una página corta marcada
  como `truncated`. `truncated` queda solo para más de 200 coincidencias.
- **Disponibilidad en tres estados:** la vista del motor (`GET|PUT /v1/ticket-search/engine`) dice `available: true`,
  `false` o `null` (no se sabe: el catálogo no se pudo leer justo después de guardar un cambio, con el estado del
  índice `unknown`). Solo `false` deshabilita la opción de Atlas en el panel; `null` la deja ofrecida y muestra un
  aviso.
- **Índice fallido:** elegir Atlas Search otra vez vuelve a enviar la definición de un índice en estado `FAILED` (el
  panel ofrece «Reintentar»). El índice se crea o se actualiza al elegir Atlas, en la ubicación de los datos de la
  organización, y volver a «Índices de texto» nunca lo borra.
- **Dónde se elige** (pregunta abierta 1): en **Plataforma › Búsqueda de tickets** (`/platform/search`), para
  `platformAdmin` en los dos modos de instalación, y no en Plataforma › Instalación. La API es
  `GET|PUT /v1/ticket-search/engine`, solo para el administrador de la organización (`TENANT_ADMIN`), sin el guard del
  modo propio; 409 `SEARCH_ENGINE_UNAVAILABLE` al elegir Atlas en un servidor que no lo tiene.
- **Auditoría:** el evento `ticketing.search-engine-chosen` lleva `{ from, to }`; elegir el motor que ya estaba no
  registra nada.
- **Número:** lo que tiene forma de número de Tasuke o de Zendesk (`IBU-1042`, `zendesk 12345`) sigue por el camino
  exacto de `?q=`. Solo dígitos (`1042`) es una búsqueda de texto, que encuentra el ticket por las palabras de su
  número.
- **Kanban:** mientras hay un texto buscado la bandeja se muestra como tabla, con un aviso; la vista elegida queda en
  la ruta y vuelve al borrar la búsqueda.
- **Observabilidad** (punto 7): métricas `tasuke_ticket_searches_total{engine,fallback,outcome}`,
  `tasuke_ticket_search_duration_seconds{engine,outcome}` y `tasuke_ticket_search_engine_view_failures_total{engine}`,
  y líneas de log `ticket_searched`, `ticket_search_fell_back`, `ticket_search_failed` y
  `ticket_search_engine_view_failed`, ninguna con el texto
  ([14 · Salud y métricas](../14-operacion/04-salud-y-metricas.md#catálogo), [14 · Logs](../14-operacion/03-logs.md#búsqueda-de-texto)).

Fase B (cuerpos de los mensajes, notas internas incluidas):

- **Qué mensajes cuentan** (pregunta abierta 4): los del cliente, las notas internas y las respuestas que salieron, están
  saliendo o fallaron (`SENDING`, `SENT`, `FAILED`). Una respuesta todavía `SCHEDULED`, que aún se puede deshacer, o
  `CANCELLED`, que se deshizo, nunca hace coincidir el ticket (regla de oro 4). Es una sola regla para todos los
  adaptadores (`SEARCHABLE_REPLY_STATUSES` en `ticket-search-ranking.ts`).
- **Nunca el texto de un mensaje:** la lectura de los mensajes proyecta solo `_id`, `ticketId` y la puntuación, nunca
  `pii`; el resultado sigue siendo la fila de la lista, sin fragmentos (regla de oro 2).
- **Orden en dos niveles, en lugar de «la mayor de las dos»** (punto 6): primero los tickets que coinciden por su asunto,
  su extracto o su número, en el orden del motor; después los que coinciden solo por un mensaje, por la puntuación de su
  mejor mensaje y, a igual puntuación, el más nuevo y luego el id mayor. Cada ticket una vez. Las puntuaciones de los
  tickets y de los mensajes no están en la misma escala, así que no se comparan. Es una función pura
  (`rankTicketMatches`) común a todos los adaptadores, y el puerto sigue devolviendo ids ordenados.
- **Los mensajes no tienen producto:** se buscan solo por el tenant (`searchIds` con `productIds: null`, un `filter` que
  tiene solo el `tenantId`), y el alcance, el producto y los filtros de la lista se aplican al releer los tickets que
  nombran (`ticketListFilter`), como en la fase A.
- **Tope de 1.000 mensajes candidatos**, contados en toda la organización antes del alcance y los filtros. Con índices de
  texto, la consulta de los mensajes se ordena por puntuación y luego `_id`, para que el tope deje siempre los mismos, y
  llegar a él marca la respuesta como `truncated`; un agente con un alcance estrecho puede llegar a él antes de ver
  muchas coincidencias propias. Con Atlas, llegar al tope en los tickets o en los mensajes se trata como el
  `candidate_cap` de la fase A.
- **Índices:** con `$text`, el índice de texto `message_text` (`{ tenantId: 1, 'pii.body': 'text' }`, español, el mismo
  `language_override` que los tickets), el único índice de texto de `messages`. La API lo crea al arrancar, también sobre
  los mensajes que ya existen. Con Atlas, un segundo índice de búsqueda, `messages_search` (`message-search-index.ts`):
  `tenantId` de tipo `uuid` y `pii.body` con `lucene.spanish`, solo con tolerancia a un error de tipeo y sin
  `autocomplete`, para que el índice no crezca con los prefijos de cada cuerpo; los prefijos siguen sirviéndose desde el
  asunto y el extracto.
- **Atlas listo con los dos índices:** las búsquedas usan Atlas solo cuando `tickets_search` y `messages_search` están
  listos, y la vista del motor muestra el peor de los dos estados (`failed`, luego `missing`, luego `building`, luego
  `ready`). Elegir Atlas Search asegura los dos índices cada vez, y repara el que esté `FAILED`.
- **Organizaciones que ya usaban Atlas:** al actualizar no tienen `messages_search`, así que el panel muestra el índice
  como incompleto (`missing`), ofrece **Reintentar** (que elige Atlas otra vez y crea el índice que falta) y, mientras
  tanto, las búsquedas siguen con los índices de texto.

Fase C (nombre del contacto):

- **Qué nombre:** el que el ticket guardó al abrirse (`contact.pii.displayName`), una foto del contacto que no cambia
  con él ([03](../03-modelo-de-dominio.md)): nada actualiza los tickets cuando se cambia el nombre de un contacto (el
  evento `contacts.contact-details-changed` no tiene consumidores). La búsqueda encuentra el ticket por el nombre con que
  se abrió. El correo y el teléfono no están en ningún índice, y buscar la dirección exacta no encuentra nada (regla de
  oro 7).
- **Orden:** coincidir por el nombre del contacto es coincidir por un campo del ticket, en el primer nivel del orden de
  la fase B, junto con el asunto, el extracto y el número.
- **Índices de texto:** el campo entra en `ticket_text`, el único índice de texto de `tickets`, con el mismo peso que los
  demás (ninguno tiene pesos), el mismo idioma y el mismo `language_override`. La consulta `$text` no cambia. Como con
  «Facturación», un final acentuado escrito sin tilde no se encuentra (`maria` no encuentra «María»); `perez` sí encuentra
  «Pérez».
- **Atlas Search:** `contact.pii.displayName` en `tickets_search` con el analizador `lucene.standard`, no
  `lucene.spanish`: un nombre no es una palabra del castellano, la raíz uniría apellidos distintos y las palabras vacías
  quitarían partículas como «de». Lleva el mismo `autocomplete` que el asunto (prefijos, acentos plegados). En
  `searchIds` suma dos cláusulas al `should`: texto con `fuzzy` (una edición) y `autocomplete`. `maria` encuentra
  «María».
- **Despliegue:** una base que ya tiene `ticket_text` con la definición de las fases A y B no acepta la nueva
  (`IndexOptionsConflict`, código 85) y la API no arranca; tampoco el comando `migrate`, porque los índices se crean al
  abrir la conexión, antes de las migraciones de datos. Ninguna versión publicada (hasta la 0.4.0) creó `ticket_text`,
  así que solo afecta a bases de desarrollo: se borra el índice antes de arrancar ([14](../14-operacion/05-diagnostico-y-limites.md#búsqueda-de-texto-y-atlas-search)).
- **Atlas ya elegido:** la definición nueva de `tickets_search` se envía solo al elegir Atlas Search. Una organización
  que ya lo tenía elegido conserva la definición anterior, y Atlas no encuentra por el nombre hasta que se envía la
  nueva. El catálogo compara la definición guardada con la declarada (la misma comparación que usa al asegurar el
  índice) y, si un índice consultable difiere, su estado es `outdated`: el panel avisa «Hay una versión nueva del
  índice de búsqueda» y ofrece **Reintentar**, que elige Atlas otra vez y envía la definición nueva (el estado pasa a
  `building` y después a `ready`). `outdated` no cuenta como usable: la definición anterior puede no tener un camino que la
  consulta usa (el `autocomplete` de `contact.pii.displayName`) y Atlas podría rechazarla, así que hasta la actualización
  las búsquedas caen a `$text` (`degraded: true`, motivo `outdated`). En el peor de los estados queda entre `building` y
  `ready`: si un índice está `outdated` y otro todavía se prepara, el motivo es `not_ready`. Mientras Atlas reconstruye
  el índice, con atlas-local 8.3.13 el estado pasó por `building` (búsquedas con `$text`) antes de `ready`.
- **Comparación de definiciones:** Atlas guarda la definición con valores propios dentro de cada campo (`indexOptions`,
  `store`, `norms`) y con los tipos de un campo en otro orden. La comparación, una sola para asegurar el índice y para
  su estado, va en los dos sentidos a cualquier profundidad y sin orden en las listas: cada clave declarada debe ser igual
  en la guardada y cada clave guardada debe estar declarada, salvo esos tres valores por defecto con el valor que Atlas
  les da (`indexOptions: offsets`, `store: true`, `norms: include`). Así, quitar una opción de un campo también es una
  diferencia. Antes comparaba solo las claves de primer nivel, y elegir Atlas reconstruía siempre `tickets_search`.

## Fuera de alcance
- **Meilisearch, OpenSearch u otro motor dedicado:** posible adaptador futuro, diferido. Necesitaría sincronizar su
  índice desde el outbox (a diferencia de Atlas) y su propio ADR; el puerto del punto 1 ya tiene la forma para
  agregarlo sin cambiar la API.
- **Búsqueda por el nombre de la empresa** (punto 6).
- **Notas de la derivación** ([ADR-0056](0056-notas-y-avisos-de-la-derivacion.md)) y nombres de archivos adjuntos.
- **Fragmentos resaltados** del texto que coincidió.
- **El MCP de ADR-0077:** sigue sin búsqueda de texto libre; este ADR no lo cambia.
- Búsquedas guardadas, operadores (`"frase exacta"`, `-palabra`) y búsqueda en el widget o para el cliente.

## Consecuencias
- La bandeja busca por asunto, extracto y número desde la fase A, por lo escrito en la conversación desde la fase B y
  por el nombre del contacto desde la fase C, con el mismo alcance que la lista.
- En MongoDB Community la búsqueda es por palabras completas; con Atlas, por prefijo y tolerante a errores de tipeo. El
  piloto de staging, sobre Atlas, puede usar Atlas Search.
- `TenantScopedCollection` deja de ser «sin agregación» en un único método de forma fija y probada; cualquier otra
  etapa sigue prohibida.
- Aparecen el puerto `TicketSearch`, dos adaptadores, `POST /v1/tickets/search`, `POST /api/tickets/search`, la
  configuración del motor y los índices de texto de `tickets` y `messages`, todos *(propuestos)*.
- **Aditivo:** índices nuevos, sin migración de datos del piloto. Crear un índice de texto sobre colecciones con datos
  lleva un tiempo de construcción en el despliegue.
- Al aceptarse se actualizan [04](../04-casos-de-uso.md) (consultas), [06](../06-integraciones.md) si corresponde, la
  guía de instalación y la fila de [11](../11-oportunidades-y-paridad.md).

## Alternativas consideradas
- **Solo índices de texto de MongoDB:** sin prefijos ni tolerancia a errores de tipeo, que son lo que más se nota al
  buscar; con Atlas disponible en el piloto, desaprovecharlo. Descartada por el dueño del producto.
- **Solo Atlas Search:** exigiría Atlas y contradice ADR-0031 §3 (nunca se exige un motor dedicado). Descartada.
- **Meilisearch u OpenSearch ahora:** una pieza más que instalar y sincronizar desde el outbox. Diferida.
- **`$regex` sobre los campos:** sin índice útil, recorre la colección y un patrón mal formado puede ser costoso.
  Descartada.
- **El texto en la query de `GET /v1/tickets`:** los proxies y los logs de acceso guardan las URLs; contradice la
  decisión del 2026-10-15. Descartada.
- **Un pipeline de agregación general en `TenantScopedCollection`:** abriría `$lookup` y `$unionWith`, que pueden leer
  sin el filtro del tenant. Descartada a favor del método de forma fija.
- **Fijar el motor por configuración del operador en el modo alojado** (`TICKET_SEARCH_ENGINE`): dejaría la elección
  fuera del panel. Descartada por el dueño del producto, que la quiere desde el panel en los dos modos.
- **Un motor único para toda la instalación:** en el modo alojado obligaría a que una organización elija por todas, o a
  un panel del operador que no existe. Descartada: como los índices cubren todas las organizaciones, la elección puede
  ser de cada una.
- **Excluir las notas internas de la fase B:** quien busca ya ve las notas, y el resultado no muestra su texto; dejarlas
  fuera haría que un agente no encuentre lo que su equipo escribió. Descartada por el dueño del producto.

## Preguntas abiertas
1. **Dónde vive la opción en el panel** (punto 2): el dueño del producto decidió que se elige desde el panel en los
   dos modos; este ADR la pone en la configuración de la organización y no en Plataforma › Instalación, que en el modo
   alojado responde 404 (ADR-0052 §5). Confirmar la pantalla exacta al implementarla. **Resuelta:** Plataforma ›
   Búsqueda de tickets (ver «Puntos resueltos al implementar»).

Confirmadas por el dueño del producto el 2026-10-23:
2. **Valores** (punto 5): largo mínimo de 3 y máximo de 200 caracteres, tope de 200 tickets por búsqueda, páginas de 25
   (hasta 50), 1.000 candidatos en Atlas, orden solo por relevancia y sin recuento total. El tope es un techo de
   coincidencias, no lo que se muestra de una vez; queda por debajo de otras herramientas del mercado (Zendesk, 1.000;
   Freshdesk, 300). Una búsqueda mientras se escribe (desplegable con pocos resultados) queda fuera de alcance.
3. **El extracto** (`pii.excerpt`) entra en la fase A junto con el asunto, porque ya está en el ticket y suele decir más
   que el asunto.
4. **Mensajes que no cuentan** (punto 6): una respuesta cuyo envío se deshizo en la ventana para deshacer (regla de
   oro 4) no hace coincidir el ticket.
5. **El texto no sobrevive a una recarga** (punto 5): no se guarda ni en `sessionStorage`, como la búsqueda de
   contactos.
6. **Aviso de modo reducido** (punto 3): se muestra a quien busca, no solo al administrador.
