# 02 — Arquitectura

## Vista general

```
                ┌────────────┐   ┌────────────┐   ┌──────────┐   ┌──────────┐
 Entradas       │  Widget    │   │  Correo    │   │  Slack   │   │  API     │
                │ (Lit / WC) │   │ (inbound)  │   │ (agentes)│   │ externa  │
                └─────┬──────┘   └─────┬──────┘   └────┬─────┘   └────┬─────┘
                      │                │               │              │
                ┌─────▼────────────────▼───────────────▼──────────────▼─────┐
                │            Adaptadores de entrada (infrastructure)        │
                ├────────────────────────────────────────────────────────────┤
                │             Casos de uso (application)                     │
                ├────────────────────────────────────────────────────────────┤
                │             Dominio (agregados, políticas, eventos)       │
                └─────┬──────────────────────┬───────────────────────┬──────┘
                      │                      │                       │
                 MongoDB              Outbox → RabbitMQ        Scheduler (Mongo)
                                             │
                     ┌───────────────┬───────┴──────┬────────────────┐
                     ▼               ▼              ▼                ▼
                Slack notifier   Correo saliente   Linear     Proyecciones (analytics)
```

## Monorepo

pnpm workspaces + Turborepo (ADR-0022):

```
apps/api        NestJS
apps/admin      Nuxt (panel administrativo)
packages/sdk    Cliente TS tipado (generado desde OpenAPI)
packages/widget Web Components (Lit) para embeber en cualquier producto
packages/contracts  Esquemas compartidos (zod)
```

Tasuke Desk es agnóstica al framework porque toda la lógica vive en la API y los
clientes la consumen mediante el SDK o el widget.

El panel vive por ahora dentro del monorepo para iterar más rápido, pero se trata como un
consumidor externo: una regla de lint solo le permite importar `@tasuke/sdk`. Se podrá
extraer a su propio repositorio cuando la API se estabilice (ver ADR-0009).

El SDK se genera desde el OpenAPI de la API, con una capa delgada para autenticación
(token o API key) y errores tipados (`TasukeApiError`, construido a partir de la respuesta
`application/problem+json`; ver «Manejo de errores»). Lo usan frontends y backends en Node que
consumen Tasuke Desk; servicios en otros lenguajes usan la API REST (ver ADR-0010).

## Backend: hexagonal + DDD

Bounded contexts: `ticketing`, `escalations`, `products`, `contacts`, `identity`,
`canned-responses`, `automations`, `analytics`, `audit`, `scheduling`, `knowledge`, `bulletins`, `shared`.

`knowledge` es la academia para clientes ([ADR-0170](adr/0170-academia-para-clientes.md) §11), que en el panel se llama
Tasuke Dojo. `knowledge` y `ticketing` no se importan entre sí, en ninguna capa: lo comprueba una regla de lint.

`bulletins` son los comunicados para los clientes ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md)), que en el
panel se llaman Tasuke Shirase. Es de la organización, no de un producto. Hoy tiene los componentes, sus grupos, en qué widgets se
ve cada uno, los incidentes y las mantenciones. A quién le pasa lo mismo que dice un incidente se guarda en `contacts`, detrás de
un puerto de `bulletins`: se borra con los datos de esa persona. El vínculo con un ticket es un campo del ticket y vive en
`ticketing`; `bulletins` solo cuenta los vinculados, detrás de otro puerto. También recibe las señales de las herramientas de
monitoreo, que llegan con una credencial propia (ver [06](06-integraciones.md#monitoreo-tasuke-shirase)), guarda qué componentes
afecta cada servicio que nombran y prepara con ellas borradores que publica una persona. Y tiene las páginas de estado, que
cualquiera abre con el enlace. Toman su apariencia de `products`, detrás de otro puerto.

`identity` agrupa al agente (identidades vinculadas, membresías por producto y marca de
administrador de plataforma), las API keys, el almacén de `jti` usados y el intercambio de
tokens. La pertenencia a equipos vive en `Team`, en `products` (ver ADR-0017).

Cada contexto se divide en `domain` (agregados, políticas, eventos, puertos),
`application` (un caso de uso por clase) e `infrastructure` (Mongo, HTTP, RabbitMQ,
Slack, correo, Linear). La regla de dependencia es `infrastructure → application → domain`;
el dominio no importa NestJS, Mongoose ni SDKs externos.

Detalle operativo para el desarrollo: `.claude/skills/tasuke-architecture/SKILL.md`.

**Contexto `email` (ADR-0048).** Las casillas de soporte, su conexión OAuth, el adaptador de Gmail del puerto `Mailbox`
(HTTPS con `fetch`), el sondeo como tarea recurrente del scheduler, el análisis MIME (`postal-mime`, `html-to-text`,
`email-reply-parser`) y el canal de salida. Traduce cada correo a `ReceiveEmail` de `ticketing` y enchufa su canal en el
`CustomerReplyChannel` de `ticketing` al arrancar: `ticketing` nunca importa al contexto de correo.

**Contexto `escalations` (ADR-0055, Fase 3).** El agregado `Escalation` (colección `escalations`), sus casos de uso
(`EscalateTicket`, `TakeEscalation`, `RequestEscalationInformation`, `ProvideEscalationInformation`, `ResolveEscalation`,
`ReturnEscalation`, `RedirectEscalation`, `AddEscalationNote`), sus consultas (una derivación, las de un ticket, la cola de un
equipo) y su API (`/v1/tickets/{id}/escalations`, `/v1/escalations`). Cómo se relaciona con los demás contextos:

- **Con `ticketing`, en la misma transacción.** El contexto pide a ticketing el ticket que ve el actor y la sincronización del
  ticket por el puerto `EscalatedTickets`, que implementa `SyncTicketWithEscalations` de ticketing. La ventana del ticket cuenta
  sus derivaciones y sus dependencias abiertas (solicitudes internas, ADR-0125 §2) con un solo cálculo, `EscalationWindow`, que
  usan `SyncTicketWithEscalations` y `TrackTicketDependency`: el primer elemento abierto abre la ventana (estado con el rol
  `INTERNAL_REVIEW`; el aviso de ADR-0053 solo si es una derivación) y el último que se cierra la cierra
  (`PENDING_COMMUNICATION` si algo se resolvió en la ventana; si no, `REOPEN`). Mientras está abierta, el turno (ADR-0125 §3)
  se recalcula sobre toda la ventana: `INTERNAL_REVIEW` ⇄ `INFORMATION_REQUESTED` según algún elemento espere a la mesa de
  ayuda. Lo disparan los eventos `escalations.information-requested` y `escalations.information-provided` (consumidor
  `ticketing-escalation-turn`, caso de uso `FollowEscalationTurn`) y el seguimiento de la dependencia. Cada apertura y cada cierre guardan el ticket
  aunque no se mueva, así que dos derivaciones del mismo ticket que se abren o cierran a la vez, o un paso a `SOLVED`, chocan en
  su versión y el perdedor se reintenta (regla de oro 6). Cada derivación guarda, por ticket, la clave de su ventana.
- **De `ticketing` hacia acá, por puertos de ticketing.** `OpenEscalationsReader` (validador `NO_OPEN_ESCALATIONS`, ventana de
  ADR-0053 y turno de ADR-0125 §3: `hasEscalationAwaitingInformation`) y `EscalatedTeamsReader` (lectura de solo lectura de cada equipo por el que pasó la derivación, ADR-0055 §6) los implementa
  `MongoEscalationTicketReader`. `EscalationStoreModule` es un módulo propio, como `TicketStoreModule`, para que ticketing lo
  importe sin formar un ciclo con `EscalationsModule`.
- **Con `products`.** El equipo destino (producto, nivel, miembros; nunca el nombre) por `EscalationTeamDirectory`.
- **Por eventos.** `escalations.*` (ids, equipo, nivel e instante; nunca el motivo, el resumen, las preguntas, las respuestas ni
  las notas) van por el outbox: los avisos personales del equipo destino (SP-17) y los hilos de Slack (SP-18, hilo del ticket en
  el canal del equipo y cada paso en el hilo del ticket, nunca en un canal compartido).
- Los textos de una derivación viven bajo subdocumentos `pii` (de la derivación, de cada tramo, de cada pregunta, de cada nota y
  del cierre) para el anonimizador de la Fase 4.

## Manejo de errores

Los fallos esperados del negocio (regla de dominio violada, acceso denegado, recurso no
encontrado, conflicto de concurrencia) no se lanzan como excepciones: los métodos de los
agregados y los casos de uso devuelven un `Result<T, E>` con una unión de errores específicos,
y los valores que pueden no existir se modelan con `Option<T>`. `throw` queda para fallos
inesperados (errores de programación, infraestructura caída). La implementación de `Result` y
`Option` vive en un único archivo del núcleo compartido, respaldada hoy por `oxide.ts`
(ver ADR-0014).

Toda respuesta de error de la API (4xx y 5xx) es `application/problem+json` según RFC 9457,
con `type`, `title`, `status`, `detail`, `instance` y los miembros de extensión `code` (código
estable del error de dominio), `traceId` y, en fallos de validación, `errors` con un puntero
JSON por campo. Los clientes traducen a partir de `code`, nunca analizando `title` ni `detail`,
que no contienen datos personales (regla de oro 7). Detalle en
`.claude/skills/errors-and-results/SKILL.md`.

## Persistencia (MongoDB)

- Colecciones separadas para `tickets` y `messages`; el ticket mantiene contadores
  desnormalizados.
- Concurrencia optimista con campo `version`.
- Id interno UUIDv7 como `_id` en BSON UUID (binario, subtipo 4); número legible por producto
  (ej. `IBU-1042`) mediante colección `counters` (`$inc` por prefijo de cada organización; admite saltos, ADR-0018).
- Índices compuestos que comienzan por `tenantId` (ADR-0030) y, tras él, por lo general por `productId`.
- Los tickets en triage no tienen `productId`; la cola de triage tiene su propio índice.
- Listados de tickets (slice 7b): paginación por cursor sobre `(createdAt, _id)` descendente y
  un índice por forma de consulta, cada uno terminado en ese orden: `productId`, `ownerTeamId`,
  `assigneeId` y `productId + statusCategory`. El alcance de visibilidad se aplica dentro de la
  consulta, nunca después de leer la página. La lectura usa el driver (Mongoose no compara
  UUID con `$lt`) y devuelve una proyección fija, sin cuerpos de mensajes.
- Listados de agentes y de claves de API (slice 8a): páginas por clave sobre `_id` (UUIDv7), el más nuevo primero, con el cursor y
  los límites compartidos (25 por defecto, de 1 a 100) y una lectura con su propia proyección, que no lee el correo del agente, el
  sujeto de una identidad ni el hash de una clave. El filtro por producto tiene un índice que termina en ese orden
  (`memberships.productId + _id` para los agentes, `productId + _id` para las claves).
- Listados de la configuración (slice 8b): productos, equipos, temas y empresas son páginas por clave sobre `_id` (el más nuevo primero, mismo cursor y mismos límites que los
  de 8a), cada uno con su puerto de lectura y su proyección (`ProductReader`, `TeamReader`, `TopicReader`, `CompanyReader`); el filtro por producto tiene un índice que
  empieza en el producto y termina en `_id` (`productId + _id` en equipos), y el registro de empresas, que no tiene producto, usa el índice del id. Los temas de un
  producto son un solo documento (`TopicTree`, ADR-0042: decenas o pocos cientos de temas): la página se corta de ese documento, leído por su `_id`, con el mismo orden y
  cursor, y cada fila dice su padre (`parentTopicId`) y su nivel (`depth`); un índice sobre `topics.id` encuentra el árbol de un tema. Como todos los temas de un producto comparten una versión, una escritura que pierde la carrera vuelve a leer el árbol, a decidir y a guardar (hasta tres intentos) antes de responder 409; un árbol guardado que no es un árbol (un ciclo) es un error 500 registrado, nunca filas mostradas como raíces. Las versiones del
  flujo van por **número de versión** (el orden del dominio, que guarda el índice único `productId + number` que ya protege la publicación), con un cursor que lleva ese
  número; la lista no trae las aristas (una versión puede tener mil) y una versión se lee entera por su número. El catálogo de estados es un solo agregado por producto y
  pequeño: se lee por su repositorio, sin página. Ningún contacto se lista ni se lee: su correo y su nombre son datos personales. Los controladores de la configuración viven
  en `ProductsHttpModule` y `ContactsHttpModule` (el contexto de identidad importa a los módulos de dominio por sus puertos, así que un controlador que usa sus guards no puede
  estar en ellos sin un ciclo).
- El ticket de producto guarda la categoría de estado desnormalizada (`statusCategory`) para
  filtrar y para evaluar las reglas sin consultar el catálogo; un ticket descartado guarda
  `discard` (motivo, fecha y lugar previo) y no tiene estado de flujo.
- Idempotencia de ingreso con índice único parcial `{ productId, source, externalId }` (ADR-0034).
- Eventos de dominio persistidos en `outbox` en la misma transacción que el agregado, desde la
  Fase 1; por eso Mongo corre siempre como réplica set (desarrollo, CI y producción; ADR-0021,
  ADR-0022). Los eventos no se borran al publicarse: uno entregado vence a los 90 días
  ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §6), salvo los que tienen clave de deduplicación (ADR-0075).
- **Migraciones de datos** (`shared/infrastructure/migrations`). Cada migración es un módulo de código con un id ordenable
  (`AAAA-MM-DD-NNN-descripción`), un destino (`directory`, la base del directorio, o `organization`, cada ubicación de
  datos de organizaciones: la base compartida y cada base propia que registra el directorio, ADR-0030 §2) y un `up`
  idempotente; no hay `down` (se vuelve atrás restaurando el respaldo). Al arrancar, después de abrir la conexión y de
  crear los índices y antes de que arranque cualquier otro módulo, el ejecutor toma un candado con vencimiento en el
  directorio (una sola instancia migra; las demás esperan un tiempo acotado), rechaza arrancar si alguna base registra
  un id que esta versión no conoce (una versión más nueva migró: vuelta atrás) y aplica las pendientes en orden de id,
  primero el directorio y después cada ubicación, registrando cada una en la colección `migrations` de esa base (`_id`,
  `appliedAt`, `durationMs`, `appVersion`). La primera falla detiene todo y el arranque falla. Corren después de los
  índices porque Mongoose los crea al abrir la conexión; una corrección de datos que necesita un índice único nuevo sale
  una versión antes que el índice. Operación en [14](14-operacion/01-actualizar.md).

- **Adjuntos (ADR-0049).** Los metadatos viven en la colección `attachments` (organización, ticket, mensaje, quién lo
  subió, tipo detectado, tamaño, SHA-256, estado del escaneo y, bajo `pii`, el nombre del archivo). Los bytes, en el
  puerto `AttachmentStore`: GridFS (`attachment_contents.files` y `.chunks` en la base de la organización; el adaptador es
  una excepción listada de la compuerta de organizaciones y filtra cada acceso por `metadata.tenantId`) o un bucket S3
  (`ATTACHMENT_STORE=s3`, decisión P10 del piloto). Las dos implementaciones pasan la misma suite de contrato. El almacén
  forma parte de la preparación de la API (`GET /v1/health/ready`): una prueba escribe, lee y borra un objeto propio al
  arrancar y cada cinco minutos de consulta, y mientras falla la API no está lista y el log nombra el permiso que falta.
  Subir y vincular son pasos separados (GridFS no entra en una transacción): el archivo queda pendiente y el caso de uso
  del mensaje lo vincula con una actualización condicional dentro de su transacción. La tarea recurrente
  `ticketing.purge-pending-attachments` borra los pendientes de más de 24 horas.
- **Antivirus de los adjuntos (ADR-0049 §5, [ADR-0193](adr/0193-antivirus-para-los-adjuntos.md)).** Es opcional y está detrás
  del puerto `MalwareScanner`. La instalación elige el adaptador con `MALWARE_SCANNER`: `none`, que no analiza (`NOT_SCANNED`), o
  `clamav`, que envía cada archivo por TCP a un `clamd` propio. Otro motor es otro adaptador del mismo puerto.
  Un antivirus que no responde nunca frena un mensaje: el correo, la importación y lo que sube un cliente entran con el archivo retenido
  (`PENDING`), y la tarea `ticketing.scan-held-attachments`, una por organización, lo analiza después
  ([ADR-0194](adr/0194-cuarentena-para-los-archivos-de-los-clientes.md)). Un agente que sube un archivo recibe un 503 y reintenta.
- **Videos de los artículos (ADR-0170 §1).** Son la excepción: no pasan por la API. El puerto `ArticleVideoStore`, de
  `knowledge`, entrega direcciones temporales con las que el navegador sube y mira cada versión directo en el almacén (S3 o
  un servicio compatible, `ARTICLE_VIDEO_STORE`). No forma parte de la preparación de la API, porque un video que no se ve no
  impide atender un ticket: lo revisa `doctor`.
- **Subtítulos de los videos (ADR-0179 §7).** El puerto `CaptionGenerator`, de `knowledge`, le pide a un servicio que los escriba
  (Amazon Transcribe, `ARTICLE_CAPTIONS_GENERATOR`). La tarea `knowledge.write-captions` lo mira cada diez segundos, guarda lo que
  escribió como un borrador junto al video y borra el trabajo del servicio.
- **Dirección para clientes (ADR-0170 §8).** Es un segundo nombre, opcional, de la misma API (`CUSTOMER_PUBLIC_URL`). Un
  middleware mira el `Host` antes que las rutas y ahí deja pasar solo las páginas públicas, las de los certificados y las de
  estado, con el logotipo que muestran; el proxy le manda ese nombre entero.
  - **El código del enlace de un certificado empieza con el id de la organización,** porque la página se pide sin saber de cuál es
    (ADR-0030 §3). Ese id no es un secreto; lo que no se puede adivinar son los 128 bits al azar que lo siguen.
  - **Una página de estado es de la organización de la instalación.** Donde hay varias, la dirección la nombra
    (`/v1/public/status/<organización>/<página>`): no es un enlace secreto, y lo que muestra es para todos los clientes.
- **Dominios de las páginas de estado (ADR-0173 §8).** Son más nombres de la misma API, opcionales (`STATUS_PUBLIC_URLS`). Ese
  middleware convierte ahí `/` y `/<final>` en la ruta de la página, deja pasar el logotipo y responde 404 a lo demás. El nombre
  con el que se la pidió es parte de su dirección, así que una página no responde en el dominio de otra. Un dominio no dice de qué
  organización es la página: por eso existen solo en la instalación propia (modo `single`).
- **Dominios de los portales de la academia (ADR-0176 §2).** Otros nombres de la misma API, opcionales (`ACADEMY_PUBLIC_URLS`); la
  dirección para clientes también puede ser uno. El mismo middleware convierte ahí `/`, `/sign-in`, `/sign-out` y `/token` en las
  rutas del portal, deja pasar lo que `<tasuke-academy>` pide y responde 404 a lo demás.

## Organizaciones (tenant)

La organización (`Tenant` en el código, ADR-0030) es el límite de aislamiento por encima del producto. Esta primera etapa
agrega el tenant a todo lo que actúa y a todo lo que se registra, sin cambiar el comportamiento ni la API:

- **Actor, contexto y eventos.** Todo `ActorRef` (también `SYSTEM`) lleva su `tenantId`. El `DomainContext` lo toma del
  actor, y cada evento de dominio, cada fila de `outbox`, cada sobre que reciben los manejadores y cada entrada de
  `audit_entries` lo guarda como metadato, nunca dentro del contrato del payload. El outbox rechaza un evento sin tenant y
  trata una fila guardada sin tenant como envenenada (falla sin reintentos).
- **`TenantContext`.** El tenant del trabajo en curso, disponible solo para la infraestructura (AsyncLocalStorage). Un
  middleware abre un contenedor vacío en cada petición; el guard que autentica a quien llama (agente, clave de API,
  cliente, y el guard que elige entre agente y cliente) lo completa una sola vez y pone el mismo tenant en el actor. Las
  rutas de sesión e intercambio de tokens, que no tienen guard, lo completan en el controlador. Lo que no es una petición
  corre dentro de un tenant conocido: el despachador ejecuta cada manejador en el tenant de la fila que entrega, y los
  seeders y las pruebas usan `run(tenantId, ...)`. Falla cerrado: leer sin tenant, completarlo fuera de una petición o con
  otro tenant lanza un error; nunca se usa un tenant por defecto de forma implícita.
- **Modo y tenant por defecto.** `TENANCY_MODE` (opcional: `single`, el valor por defecto, o `hosted`) define a qué
  organización pertenece una petición que no nombra ninguna. En modo `single`, el de la instalación propia, pertenece al
  tenant por defecto, de id fijo y oculto en la interfaz; la configuración actual sigue sirviendo sin cambios. En modo
  `hosted` (S9), el servicio con varias organizaciones, no existe tenant por defecto: no se crea al arrancar, el ingreso
  sin `tenant` (canje, apertura de sesión, inicio de OIDC) recibe el 401 genérico, las opciones de ingreso sin `tenant`
  son una lista vacía, y un refresh token que ninguna sesión tiene recibe la misma respuesta que en `single` (401, o 204
  al cerrar sesión). Como no hay organización por defecto, `AGENT_IDENTITY_PROVIDERS` y las variables
  `BOOTSTRAP_ADMIN_*` impiden arrancar en modo `hosted` (el error nombra solo las variables). Un valor desconocido impide
  arrancar. El modo `hosted` exige además `PANEL_BASE_URL` (F82, la URL base del panel alojado): el inicio de un ingreso
  OIDC solo acepta una dirección de retorno en el subdominio de la organización que nombra, aunque el proveedor haya
  registrado otras (ver [09](09-autenticacion.md)); si ese origen no se puede armar, el ingreso se rechaza (F84), nunca
  se omite la verificación.
- **Resolución por `slug` (S9).** El `slug` que nombra un ingreso (canje, apertura de sesión, inicio de OIDC, opciones de
  ingreso) y el que consulta el panel para su subdominio solo encuentran una organización `ACTIVE` cuyo `slug` no está
  reservado (`default` incluido, en ambos modos). Un `slug` reservado, desconocido o de una organización suspendida
  recibe la misma respuesta (401 genérico o lista vacía), así que nadie sabe qué organizaciones existen ni cuáles están
  suspendidas. La regla vive en un solo lugar (`OrganizationsBySlug`). El conjunto de claves de un proveedor
  (`/v1/auth/oidc/{tenant}/{provider}/jwks`) no es un ingreso y sigue resolviendo el `slug` tal cual.
- **Contexto `tenancy`.** El agregado `Tenant` (id, `slug`, estado `ACTIVE`/`SUSPENDED` y ubicación, hoy siempre las
  colecciones compartidas) vive en la colección `tenants` de la base del directorio global, que no pertenece a ningún tenant. El `slug` es una etiqueta DNS
  en minúsculas, única (índice único) y fuera de la lista de subdominios reservados (ADR-0030 §7). Al arrancar, un seeder
  crea el tenant por defecto si no existe; el seeder del primer administrador lo espera antes de crear al administrador,
  así un administrador nunca existe sin su organización.
- **Subdominios reservados.** La lista incluida en el código (los de ADR-0030 §7 y otros sensibles: acceso, correo,
  entornos y el nombre del producto) contiene siempre `default`, el `slug` del tenant por defecto: solo su seeder lo usa,
  a través de una fábrica propia del tenant por defecto, y ninguna otra creación puede tomarlo. Cada instalación puede
  agregar subdominios sin desplegar código con `TENANT_RESERVED_SLUGS` (opcional): etiquetas DNS en minúsculas separadas
  por comas, validadas al arrancar como el resto de la configuración; una entrada inválida impide arrancar y el error
  nombra la variable y la posición, nunca el valor. La configuración solo agrega: nunca quita un subdominio de la lista
  incluida.
- **Cambio de `slug`.** El `slug` de una organización solo lo cambia el operador del servicio, a pedido de la
  organización, y el anterior queda reservado (decisión Q6), para que un subdominio que ya circuló nunca pase a otra
  organización.
- **Persistencia por organización.** Los repositorios y lectores llegan a una colección que pertenece a una organización
  solo a través de `TenantScopedCollection`, el único punto de paso: envuelve el modelo de Mongoose y la colección del
  driver, agrega el `tenantId` del `TenantContext` a cada filtro, a cada condición de actualización y a cada upsert, lo
  estampa en cada inserción, comprueba que cada documento leído sea de esa organización y falla cerrado sin tenant. Quien
  llama nunca nombra el tenant en un filtro, una actualización, una proyección ni un documento: lo decide el contexto. Las
  firmas de los casos de uso y de los puertos no cambian.
- **Colecciones ya separadas.** Hoy pasan por ese punto `agents` (y el centinela de administradores, uno por
  organización), `api_keys`, `agent_sessions` (en la base del directorio), `products`, `teams`, `status_catalogs`,
  `workflows` y `topic_trees`. Todo documento guarda su `tenantId` y, en la base de las organizaciones, todo índice
  empieza por él, así que los índices únicos lo son por organización: el prefijo del producto, la identidad del agente
  (proveedor y sujeto, decisión Q1), el prefijo de la clave de API, el equipo de nivel 1 de un producto y el número de
  versión del flujo. El hash del refresh token es único en toda la instalación (ver el directorio global). Un administrador que pide «todos»
  los agentes, productos o claves ve todos los de su organización, y el último administrador activo se cuenta por
  organización.
- **Clientes y tickets por organización.** También pasan por ese punto `contacts`, `companies`, `tickets`, `messages` y
  `counters`, con las mismas reglas. Un contacto es único por correo y por identidad externa dentro de su organización, y
  una empresa por nombre y por dominio (ADR-0030 §6): la misma persona que escribe a dos organizaciones es dos contactos, y
  la resolución de contactos (identidad, correo y dominio de la empresa) nunca encuentra uno ni una empresa de otra
  organización. El número del ticket, la clave de ingreso idempotente y las claves de seguimiento y de división (ADR-0035)
  son únicos por organización, y los quince índices del listado de tickets y el del hilo de mensajes empiezan por el
  `tenantId`. El lector del listado sigue usando la colección del driver para el keyset sobre UUID, también a través del
  punto de paso.
- **Numeración por organización.** El contador de un prefijo es un documento por organización y prefijo, con clave
  `{tenantId}:{prefijo}` (ADR-0030 §5): cada organización numera `{PREFIJO}-{n}` y `TRI-n` desde 1, sin compartir contador
  con otra que use el mismo prefijo. El incremento se hace fuera de la transacción de la unidad de trabajo, así que un
  ticket que se revierte deja un salto (ADR-0018).
- **Excepciones con motivo.** El índice `_id` es global (los ids son únicos en toda la instalación; en `counters` la
  clave ya empieza por la organización). Ninguna colección de una organización responde ya preguntas entre
  organizaciones: lo que se pregunta antes de conocer la organización lo responde el directorio global.
- **Directorio global (ADR-0030 §3).** Una base chica propia en el mismo cluster y en el mismo cliente (`useDb`), con el
  nombre de la base principal más `_directory` (por ejemplo `tasuke` → `tasuke_directory`), así que la configuración
  actual no cambia. Guarda a qué organización pertenece cada clave única en la instalación: las organizaciones
  (`tenants`), los productos (con si están activos y los orígenes del widget), el emisor del token del cliente (único en
  toda la instalación, ADR-0030 §6), el hash del secreto de cada clave de API y las identidades de cada agente por
  organización (decisión Q1). También viven allí las sesiones del panel (`agent_sessions`, a través del punto de paso) y
  los tokens de proveedor ya usados (`agent_used_tokens`, rechazados en toda la instalación). Cada entrada se escribe en la
  misma unidad de trabajo que su agregado (una transacción que abarca las dos bases), con la organización del
  `TenantContext`, nunca la de un argumento: si el agregado se revierte, la entrada también, y una entrada de otra
  organización nunca se toma.
- **Ubicación de los datos de cada organización (ADR-0030 §2).** Una organización vive en las colecciones compartidas
  (`SHARED`, la de toda organización por defecto) o en una base de datos propia del mismo cluster (`DATABASE`, con el
  nombre de esa base), con el mismo código y el mismo campo `tenantId`. Su documento en `tenants` guarda la ubicación. El
  nombre de la base es válido para cualquier despliegue de MongoDB (de 1 a 63 caracteres entre minúsculas, dígitos, `_` y
  `-`, sin `admin`, `local` ni `config`) y nunca es la base compartida ni la del directorio. Todavía ninguna ruta la fija:
  solo quien crea una organización por encargo del operador (un seeder, una prueba) puede darle una base propia, hasta que
  la API del operador (S10) decida quién ubica una organización y cuándo; mover una organización entre ubicaciones (mover
  sus datos y actualizar el directorio) tampoco existe aún. Un cluster propio necesita su propio ADR.
  - *`TenantModels`.* Los módulos registran los modelos de los datos de las organizaciones en este registro y no en la
    conexión. Cada modelo que entrega se resuelve, en cada uso, al de la ubicación de la organización del
    `TenantContext`: la base compartida es la conexión misma, y una base propia es `useDb` sobre el mismo cliente. Así
    `TenantScopedCollection`, los repositorios y los lectores no cambian. El punto de paso, el escritor del outbox, el
    inbox y la auditoría preparan la ubicación antes de usar el modelo: la primera vez que aparece una organización se lee
    su ubicación en el directorio (una sola vez por proceso) y, si es una base propia que el proceso aún no usó, se crean
    sus colecciones e índices. Falla cerrado sin organización, con una organización que el directorio no conoce, con una
    ubicación no preparada y con una base que sea la compartida o la del directorio.
  - *Unidad de trabajo.* La transacción vive en el cliente y alcanza cualquier base, pero una unidad de trabajo nunca
    abarca dos ubicaciones: la primera que toca la fija y otra lanza `TenantIsolationError`. La base del directorio no es
    una ubicación de organización y se une como antes.
  - *Despachador.* Reclama el outbox de cada ubicación por turno (la compartida primero, luego cada base propia), con su
    propio lote por pasada para que ninguna deje sin servicio a otra. Entrega una fila solo desde la ubicación de su
    organización, así que el inbox y los efectos de los manejadores quedan junto a ella; una fila fuera de esa ubicación, o
    de una organización que el directorio no conoce, falla sin reintentos. Una ubicación que no se puede servir (su base no
    responde, o tiene un nombre que el código rechaza) queda en el log, solo con el nombre y el código del error, y no
    detiene la entrega en las demás. El scheduler (`scheduled_tasks`, ver [Trabajo programado](#trabajo-programado)) sigue
    la misma regla.
  - Una organización de la ubicación compartida, y el modo `single`, se comportan exactamente como antes.
- **Resolución de la organización de cada petición.** Los guards la obtienen del directorio a partir de lo que trae la
  petición y la estampan antes de leer cualquier dato de una organización: el `product-key` del cliente (el middleware de
  CORS y el guard comparten esa lectura), el hash del secreto de la clave de API y, para el agente, el tenant que nombra su
  token de acceso. Ese token lleva el claim `tid` con la organización en la que se emitió (decisión Q5): el directorio
  debe conocerla y el agente se carga en ella, así que un token cuyo `tid` no es la organización del agente se rechaza.
  `tid` no es un rol: los roles siguen saliendo de Tasuke (regla de oro 9). Un refresco o un cierre de sesión toma la
  organización de la sesión que tiene ese refresh token. Una clave que el directorio no conoce recibe la misma falla
  genérica de siempre (401), así que nadie distingue organizaciones preguntando. La verificación previa (preflight) del
  navegador no nombra producto ni organización: el directorio responde si algún producto activo de una organización
  activa permite el origen, solo un sí o un no. `RequestTenant` (en modo `single`, el tenant por defecto; en modo `hosted`, ninguno) queda solo para las
  rutas de ingreso sin guard (canje de token y apertura de sesión) que no nombran su organización y para un refresh token
  que ninguna sesión tiene. Esas dos rutas aceptan un `tenant` opcional, el slug de la organización (ADR-0046 §8), que el
  directorio resuelve con la regla de arriba; un slug que no encuentra organización recibe el 401 genérico.
- **Proveedores de identidad por organización (ADR-0046).** Los proveedores de agentes son datos de cada organización
  (`agent_identity_providers`, a través del punto de paso; índices únicos por organización: el slug para siempre, el emisor
  entre los no borrados). El verificador recibe los proveedores habilitados de la organización ya resuelta y compara el
  `iss` con ellos: la organización nunca sale del `iss`, y el directorio ya no indexa identidades por proveedor y sujeto.
  El token usado se recuerda por la huella (RFC 7638) de la clave que verificó la firma, el emisor y el `jti` en toda la instalación (`agent_used_tokens`). En modo `single`, las
  entradas de `AGENT_IDENTITY_PROVIDERS` se copian al arrancar a la organización por defecto como proveedores gestionados
  por el entorno. Los proveedores `OIDC` y `GOOGLE_WORKSPACE` guardan sus secretos sellados (puerto `SecretSealer`: cifrado
  de sobre AES-256-GCM con un llavero de la instalación, reemplazable por un KMS) y la API corre el flujo de código: los
  intentos de ingreso viven en la base del directorio (`agent_sign_in_attempts`, de un solo uso y con TTL) porque el retorno
  del navegador no nombra la organización; el intento sí. Detalle en [09](09-autenticacion.md).
- **Compuertas de aislamiento en CI.** Cuatro pruebas impiden que el aislamiento se rompa sin que nadie lo note:
  - *Auditoría de índices* (`test/tenant-index-audit.e2e-spec.ts`): arranca la aplicación, lee los índices reales de cada
    colección y falla si alguno no empieza por `tenantId` y no está en la lista de excepciones. Cada excepción nombra su
    colección, su clave y su motivo (los `_id`, los TTL, `counters`, el centinela de administradores, el outbox, el inbox y
    la auditoría, que aún no tiene lectura por HTTP). La misma auditoría corre sobre una base propia de una organización,
    que además debe tener todas las colecciones de la base compartida. La base del directorio no se audita: es global por
    diseño. Una excepción cuyo índice ya no existe también falla: la lista nunca sobrevive a sus motivos.
  - *Prueba de arquitectura* (`tenant-chokepoint.architecture.spec.ts`): recorre el código de `apps/api/src` y falla si un
    repositorio, lector o módulo guarda un modelo de Mongoose, una conexión o una colección del driver, abre una colección
    (`.collection`, `.models`, `useDb`) o entrega un modelo a algo que no sea `TenantScopedCollection`. Las excepciones son
    archivos con motivo: el propio punto de paso, el registro `TenantModels`, el despachador y el escritor del outbox, el
    inbox, la conexión, el directorio global, el repositorio de `tenants`, los tokens usados y la auditoría. También detecta
    un modelo que una llamada entrega (por ejemplo el de una ubicación) y que se consulta en el mismo lugar.
  - *Rutas entre organizaciones* (`test/cross-tenant-routes.e2e-spec.ts`): dos organizaciones en el mismo cluster y con el
    mismo directorio, cada una con su propia aplicación, primero con B en las colecciones compartidas con A y después con B
    en una base propia (la misma tabla debe cumplirse en ambos casos); los guards de ambas resuelven cada credencial con el directorio y
    solo las rutas de ingreso sin guard toman la organización de la aplicación (su `RequestTenant`). Una tabla con una fila por cada operación de `/v1`, tomada del documento OpenAPI de la aplicación (una ruta
    nueva sin fila hace fallar la prueba), intenta cada ruta desde A con los ids de B. El atacante es el administrador de A
    con el producto y el equipo de B falsificados en su membresía guardada. Cada intento debe recibir la respuesta
    documentada (404, o 422 cuando el id de B va en el cuerpo de un recurso de A), no mostrar ningún id ni nombre de B y
    dejar intactos todos los documentos de B. Las credenciales de B (token de agente, clave de API, token de cliente,
    refresh token) son de B en cualquier aplicación: no leen ni escriben nada de A, y lo que escriben es de B. Un cliente de
    B desde un origen que solo A permite recibe 403 antes de que corra nada (`test/customer-cors-tenant.e2e-spec.ts`): el
    producto que lee el middleware de CORS y reutiliza el guard es siempre de la organización de la petición.
  - *Base propia* (`test/tenant-database-location.e2e-spec.ts`): con B en una base propia, cada documento de B (también
    su outbox, su auditoría y su inbox, después de que el despachador entrega sus eventos) está en esa base y en ninguna
    otra, y ningún documento de A llega a ella.
  - *Membresías falsificadas* (`test/forged-membership.e2e-spec.ts`): un actor de A con el rol y los equipos de B
    falsificados en su `ActorRef` recibe «no existe» en cada caso de uso sobre recursos de B.
- **El tenant antes que el producto.** Las políticas comparan solo productos y equipos: los agregados no guardan su
  tenant. En su lugar, un único control falla cerrado cuando el tenant del actor (también el de un actor `SYSTEM`) no es
  el del trabajo en curso: la fábrica de `DomainContext` que usan los casos de uso lo rechaza antes de cualquier política,
  y el `AggregateWriter` rechaza escribir eventos de otro tenant que el del almacén (o, para los eventos sin agregado, que
  el del `TenantContext`). El error es `TenantIsolationError`, un fallo y nunca una entrada: llega como el 500 genérico,
  sin nombrar ningún tenant. Las lecturas que no construyen un `DomainContext` dependen del almacén por organización y de
  que el guard estampe el tenant del actor en la petición.

## Mensajería (RabbitMQ)

RabbitMQ es el broker estándar de la empresa. Llega en la Fase 2: hasta entonces un despachador
en proceso entrega los eventos del outbox a manejadores locales (ADR-0021). Se usa para distribuir eventos de dominio
(relay del outbox), envío de correos, notificaciones a Slack y sincronización con Linear.
Quorum queues, publisher confirms, consumidores idempotentes (entrega al menos una vez).

## Trabajo programado

Todo lo temporal (envío diferido, timers de SLA, recordatorios, cierre automático, reintentos de entrega, sondeo de casillas,
limpieza de adjuntos huérfanos) se modela como documentos en `scheduled_tasks` con `runAt`. Un scheduler consulta cada pocos
segundos y reclama las tareas con una actualización condicional atómica, lo que permite varias réplicas sin duplicados. No se
usan delays del broker (ver ADR-0006).

- **Puerto.** `Scheduler` (`shared/application`): `schedule({ type, payload, runAt, dedupeKey? })`, `cancel(id)` y
  `cancelByKey(dedupeKey)`. La tarea pertenece a la organización en contexto (la estampa la compuerta, ADR-0030) y, dentro de
  una unidad de trabajo, se une a su transacción: un mensaje y su tarea de entrega se confirman o se descartan juntos. El
  `payload` lleva solo ids y hechos (regla de oro 7) y nunca se escribe en los logs. Cancelar solo afecta a una tarea pendiente;
  una que ya está en ejecución sigue.
- **Clave de deduplicación.** Mientras una tarea está pendiente o en ejecución, su `dedupeKey` es única en la organización
  (índice único parcial que empieza por `tenantId`): programar otra con la misma clave devuelve la existente sin cambiarla. La
  clave queda libre cuando la tarea termina, falla o se cancela.
- **Manejadores.** Cada contexto registra el manejador de cada tipo de tarea (`<contexto>.<tarea>`) desde su `onModuleInit`; el
  ejecutor sella el registro al arrancar, así que un registro tardío hace fallar el arranque. El manejador responde
  `COMPLETED`; `RESCHEDULED` (tarea recurrente: vuelve a pendiente con otro `runAt`, los intentos en cero y la misma clave, por
  ejemplo el sondeo de una casilla); `DEFERRED` (pausa: vuelve a pendiente sin gastar un intento, para una casilla desconectada,
  ADR-0048) o `RETRY` (con un instante opcional, como un Retry-After). Lanzar un error equivale a `RETRY`;
  `PermanentHandlerError` hace fallar la tarea en el acto.
- **Reintentos.** Cada tipo declara su política (intentos y esperas); la predeterminada es de 4 intentos con esperas de 1, 5 y
  15 minutos (ADR-0048 §9). Agotados los intentos, la tarea queda `FAILED`: se conserva, no se reintenta y queda en el log con
  id, tipo, intento y nombre y código del error. Una tarea de un tipo sin manejador falla igual (`UnknownTaskType`).
- **Ejecutor.** Cuando no hay nada vencido, espera `SCHEDULER_POLL_INTERVAL_MS` (2000 por defecto). Reclama con un
  `findOneAndUpdate` atómico: una tarea `PENDING` vencida, o `RUNNING` con el lease vencido (su ejecutor murió), pasa a `RUNNING`
  con `claimedBy`, `leaseUntil` y un intento más, de modo que dos ejecutores nunca corren la misma tarea a la vez. El lease dura
  60 s y la ejecución en curso lo renueva cada 20 s; cada escritura posterior exige conservar ese mismo reclamo. Un reclamo que
  supera los intentos permitidos (el ejecutor murió en el último) falla sin volver a correr. Corre hasta
  `SCHEDULER_CONCURRENCY` tareas a la vez (4 por defecto). Recorre por turno cada ubicación de organización, como el despachador,
  y ejecuta cada manejador dentro de la organización de su tarea; una tarea fuera de la ubicación de su organización falla sin
  reintentos.
- **Apagado.** Deja de reclamar, espera hasta 10 s a las ejecuciones en curso y devuelve el lease de las que siguen (quedan
  pendientes, vencidas y con el intento devuelto) para que otro ejecutor las tome sin esperar el vencimiento.
- **Dónde corre.** En el perfil liviano, dentro del proceso de la API (ADR-0031). `SCHEDULER_ENABLED=false` lo apaga en un
  proceso (réplicas extra de la API, o cuando lo corra el rol `scheduler`). Apagarlo solo ahorra consultas: aun con varios
  ejecutores no hay ejecuciones duplicadas.
- **Retención.** Las tareas completadas y canceladas se borran a los 7 días (índice TTL sobre `purgeAt`); las fallidas se
  conservan.
- La ejecución es al menos una vez: si un ejecutor muere o pierde el lease, la tarea vuelve a correr. Los manejadores son
  idempotentes.

## Avisos personales (contexto `notifications`, SP-17)

- Se alimentan de eventos de ticketing por el despachador (consumidor `notifications-agent`, con inbox), no de llamadas directas.
- Ticketing responde lo que los avisos necesitan por un puerto que él implementa (`NotifiedTicketDirectory`): número, producto y
  asignado de un ticket, y qué tickets ve un agente con la misma cláusula de alcance que la bandeja (`TicketAccessPolicy`).
- `agent_notifications`: índice único `{tenantId, recipientId, sourceEventId}` (deduplicación junto al inbox), lista por
  `{tenantId, recipientId, _id}`, no leídos por `{tenantId, recipientId, readAt, ticketId}` y TTL de 90 días sobre `expiresAt`.
- Actualización en vivo: sondeo corto de `GET /v1/me/notifications/unread-count` cada 30 s desde el panel, a través del BFF.
  Se eligió sobre SSE porque un flujo a través del BFF (sesión, renovación de tokens, conexiones largas por pestaña) y un change
  stream compartido entre réplicas (que exigiría un ADR, ver relay) eran desproporcionados: el sondeo lee MongoDB y funciona con
  cualquier cantidad de réplicas de la API, sin estado en memoria.

## Auditoría

El timeline de auditoría es una proyección (`audit_entries`, contexto `audit`) alimentada por los
eventos del outbox, solo de escritura incremental (ADR-0021). Cada entrada vence por la fecha de su hecho, a los 24 meses o lo
que elija la organización ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §6). Lo que no cambia
ningún agregado (el intercambio de tokens, ADR-0016) registra sus eventos con un `EventRecorder`, que escribe en el
outbox con versión de agregado 0 y valida el contrato del evento antes de escribir.

El historial del ticket que ve un agente no se lee de la auditoría: es otra proyección, `ticket_activity`, alimentada por
los mismos eventos con un manejador idempotente, que reparte los hechos de una derivación a cada ticket vinculado y se
lee con `GET /v1/tickets/:id/activity`, filtrada por quién lee
([ADR-0067](adr/0067-actividad-del-ticket-conversacion-e-historial.md)). El panel la muestra en el área «Actividad» del
detalle del ticket.

## Límite de tasa

El intercambio de tokens (`POST /v1/auth/exchange`), el único endpoint que cualquiera alcanza antes de autenticarse, cuenta a sus
llamadores con el puerto `RateLimiter` (adaptador en memoria, ventana fija por clave, por proceso): el presupuesto de cada identidad
verificada (en el caso de uso, porque quien llama es el BFF y todas las sesiones salen de una dirección) y un freno por dirección de
cliente, en un guard, que gasta una unidad por intento y la devuelve cuando se emite un token. Ver [07](07-requisitos-no-funcionales.md). Compartir los
contadores entre réplicas es una decisión de despliegue que no está tomada.

## Lectura y estadísticas

Las estadísticas se calculan sobre proyecciones (CQRS liviano) alimentadas por eventos
de dominio, no con agregaciones sobre los tickets en cada request. Las excepciones son los tableros de informes
([ADR-0192](adr/0192-tableros-de-informes.md) §5) y los indicadores para otro sistema, los de soporte
([ADR-0164](adr/0164-indicadores-de-soporte-para-un-servidor.md) §4) y los de resolución
([ADR-0165](adr/0165-indicadores-de-resolucion-por-tema-para-un-servidor.md) §4): lo que ninguna proyección
tiene se pide, con consultas indexadas, al contexto dueño por un puerto de `analytics`.
