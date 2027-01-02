# 08 — Roadmap

## Fase 1 — Núcleo

Hito interno, sin clientes reales: los agentes todavía no responden al cliente
(`ReplyToCustomer` llega en la Fase 2), por lo que solo se registran notas internas y
mensajes públicos entrantes del cliente.

- Monorepo, CI (GitHub Actions), Docker Compose con Mongo como réplica set, commitlint, reglas de
  dependencias entre capas (ADR-0022).
- Autenticación: proveedor de usuarios del producto, sesión BFF en Nuxt, API keys, token JWT del
  cliente firmado por el producto (ADR-0023).
- Administración de identidad por la API (agentes, roles, marca de plataforma y claves de API), `GET /v1/me` y el intercambio de
  tokens auditado y con límite de tasa; el panel que la consume, y la API de productos, equipos y flujos, vienen después.
  Pendientes de decisión: compartir los contadores del límite entre réplicas, rotar la clave que firma los tokens de agente y si un
  `PRODUCT_ADMIN` puede leer los agentes de su producto.
- `products`: producto con valores iniciales (estados, flujo simple, prioridades; ADR-0020), equipos con
  `level` (nivel 1 = mesa de ayuda, ADR-0019), estados con categorías, temas.
- Temas jerárquicos y cambio de tema del ticket (`ChangeTicketTopic`): árbol de hasta tres niveles por
  producto ([ADR-0042](adr/0042-temas-jerarquicos.md)).
- Outbox: eventos persistidos en la misma transacción que el agregado, con despachador en proceso
  (sin RabbitMQ todavía; ADR-0021).
- `ticketing`: `OpenTicket`, mensajes públicos/internos, transiciones, descartar y restaurar tickets
  (ADR-0024); reapertura de `SOLVED`, ticket de seguimiento de `CLOSED`, dividir tickets y «mis tickets»
  del cliente (ADR-0035; el aviso del sistema por correo llega con el ingreso por correo de la Fase 2).
- `audit`: auditoría como proyección de los eventos del outbox (ADR-0021).
- `contacts`: cadena de resolución de contacto.
- Ingreso por API y widget básico; SDK generado.
- Panel de administración como espacio de trabajo completo, sin depender de Slack
  ([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)): bandeja que se
  refresca sola, ticket, notas internas y configuración.

**Punto de decisión antes de la Fase 2 (resuelto el 2026-10-09):** [ADR-0030](adr/0030-workspace-multi-tenant.md)
(organizaciones como límite de aislamiento) y [ADR-0031](adr/0031-perfiles-de-instalacion.md) (perfiles de
instalación) están Aceptadas; resuelven los conflictos C2 a C5 de [11 §5](11-oportunidades-y-paridad.md).

## Fase 2 — Operación diaria

**Prioridad del piloto autohospedado (decisión del dueño del producto, 2026-10-11):** primero lo que permite
atender clientes reales por correo en una instalación propia de una organización: scheduler, `ReplyToCustomer`,
adjuntos, casilla de Gmail, acuse de recibo, migraciones de datos, kit de despliegue y creación de productos desde el
panel. El widget para clientes va después del correo. Lo rigen
[ADR-0048](adr/0048-canal-de-correo.md), [ADR-0049](adr/0049-adjuntos.md) y
[ADR-0050](adr/0050-acuse-de-recibo-configurable.md), aceptadas el 2026-10-11.

**El App Home de Slack, antes que el widget (decisión del dueño del producto, 2026-10-20):** los agentes de la
organización del piloto trabajan en Slack y sus clientes llegan por correo, así que el App Home (Fase 3) entra en el
piloto y el widget para clientes va después. El diseño lo rige [ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md) (Aceptada).

- Ingreso por correo con hilado y filtro de correo automático (ADR-0024), por una casilla de Gmail con sondeo y
  remitente autenticado para hilar ([ADR-0048](adr/0048-canal-de-correo.md)); IMAP/SMTP después.
- Correo, de [11](11-oportunidades-y-paridad.md): recorte de la cita del mensaje anterior (se guarda
  siempre el original completo), nombre del remitente configurable por producto (agente y producto, o solo producto)
  y prueba de que una persona en copia que responde al correo original se hila por `References`
  ([ADR-0048](adr/0048-canal-de-correo.md)). El número sale del asunto de las respuestas y viaja en el `Message-ID`, en
  un `Reply-To` con subdirección y al pie (conflicto C10 resuelto por ADR-0048, decisión del usuario 2026-10-11).
  Cuerpo limpio, firma del cliente plegada y cita configurable por producto (por defecto sin cita):
  [ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md).
- Adjuntos de entrada y de salida ([ADR-0049](adr/0049-adjuntos.md)).
- Acuse de recibo configurable por producto, apagado por defecto
  ([ADR-0050](adr/0050-acuse-de-recibo-configurable.md)).
- `ReplyToCustomer` con envío diferido y scheduler, disponible **en el panel y en Slack** (ADR-0037); fallos de
  entrega con reintentos, `FAILED` y reenvío desde el panel ([ADR-0048](adr/0048-canal-de-correo.md)).
- Notificaciones dentro del panel (tickets nuevos y asignados) para los agentes que no usan Slack;
  las notificaciones push de una PWA vienen después (Fase 6).
- Relay del outbox + RabbitMQ (los eventos ya se persisten desde la Fase 1; ADR-0021).
- Slack: hilo por ticket, notificaciones por producto, modal de respuesta, deshacer.
- Respuestas rápidas por producto, con alcance de producto, de equipo o personal
  ([ADR-0080](adr/0080-respuestas-rapidas-por-producto.md)). En esta entrega se usan desde el panel; el modal de Slack
  solo enlaza al ticket en el panel. El selector en el modal de Slack queda para una entrega posterior, con su propia
  decisión.
- Vista kanban de la bandeja por estado, con alternancia tabla/kanban en el panel
  ([ADR-0064](adr/0064-vista-kanban-de-la-bandeja.md), implementada): una columna por estado del producto, con su
  conteo; `SOLVED` y `CLOSED` empiezan colapsadas, y una columna vacía es una franja que sigue recibiendo tarjetas
  ([ADR-0159](adr/0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) §4). Arrastrar una tarjeta o usar «Cambiar estado» de su menú
  ([ADR-0081](adr/0081-menu-contextual-del-ticket-en-la-bandeja.md)) **es** una transición del
  flujo: solo las aristas de la versión del flujo del ticket, con sus validadores (regla de oro 6). Las columnas de
  una bandeja de varios productos se decidirán cuando esa bandeja exista.
- Rediseño de la tabla, el kanban y los filtros de la bandeja
  ([ADR-0159](adr/0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md), implementada): abre en «Activos», con
  pestañas por estado; filas de dos líneas con una columna para el SLA; una sola línea de filtros, con «En riesgo». Las
  vistas guardadas siguen en el backlog.
- Derivaciones con el diseño de la bandeja, y orden por columna en las dos
  ([ADR-0161](adr/0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md), implementada): «Derivaciones» y
  «Mis derivaciones» abren en «Abiertas», con pestañas por estado, «Vencidas» y «En riesgo»; todas las columnas de esas tablas
  y de la bandeja ordenan, también los campos personalizados.
- Edición masiva de tickets en la bandeja ([ADR-0084](adr/0084-edicion-masiva-de-tickets.md), aceptada el
  2026-10-23; implementada): una casilla por fila de la tabla y por tarjeta del kanban, `x` y Shift + clic, y una barra
  con «N seleccionados». Sobre hasta 100 tickets de un mismo producto se aplica **una** acción: asignar, prioridad,
  tema, estado por categoría, relacionar con un ticket principal, descartar con un motivo o, en la lista de
  descartados, restaurar. Antes de aplicar, un resumen y la palabra «confirmar»; sin deshacer. Cada ticket se cambia
  con su caso de uso de siempre y el resumen dice qué cambió, qué quedó igual y qué se rechazó, con su motivo. La
  API es `POST /v1/ticket-bulk-actions`. Responder en masa es relacionar y responder desde el ticket principal
  (ADR-0076); las macros siguen con su propio ADR.
- Área «Actividad» en el detalle del ticket, con las vistas «Conversación», «Historial» y «Todo»
  ([ADR-0067](adr/0067-actividad-del-ticket-conversacion-e-historial.md), aceptada el 2026-10-18; construida):
  una línea por hecho del ticket, de sus derivaciones (vincular y desvincular incluidos) y de los avisos
  automáticos, el SLA y los rebotes, leída de la proyección `ticket_activity` con `GET /v1/tickets/:id/activity`. El
  hilo de Slack la ignora hasta el App Home.
- Vista ampliada del ticket en pantallas anchas, «Ampliar» y «Reducir»
  ([ADR-0068](adr/0068-vista-ampliada-del-ticket.md), aceptada el 2026-10-18): en la misma ruta, con `full=1` en la
  dirección y la elección recordada por agente en el navegador; el detalle ocupa todo el espacio de trabajo en dos
  columnas («Actividad» y redactores a la izquierda; cabecera, datos y derivaciones a la derecha). Una página propia
  `/tickets/:id` puede llegar después y abriría esta vista.
- Ancho de los paneles laterales ([ADR-0146](adr/0146-ancho-de-los-paneles-laterales.md), aceptada el 2026-12-14;
  construida, sin publicar): el ticket junto a la lista, la columna lateral del ticket ampliado y el panel de la pizarra
  del flujo se ensanchan o angostan arrastrando su borde o con el teclado, y el navegador recuerda cada ancho.
- Firma de mensaje por producto, con campos inteligentes (nombre del agente, producto, equipo y número de ticket; sin
  firmas personales), junto con `ReplyToCustomer` ([ADR-0048](adr/0048-canal-de-correo.md)): se aplica solo a las
  respuestas al cliente, nunca a las notas internas.
- Mecanismo de migraciones de datos antes del primer despliegue: hasta la Fase 1 no hay entornos con
  datos, por lo que los cambios de esquema (por ejemplo, `statusCategory` en el ticket y el rol `REOPEN`
  del catálogo de estados) se hicieron sin migración.
- Organizaciones ([ADR-0030](adr/0030-workspace-multi-tenant.md)): `tenantId` en todo el modelo, directorio
  global, administrador de la organización, proveedores de identidad
  ([ADR-0046](adr/0046-proveedores-de-identidad-por-organizacion.md); cuentas personales de Google,
  [ADR-0047](adr/0047-cuentas-personales-de-google.md)) y subdominio por organización. Al crear
  un producto se siembra su equipo «Mesa de ayuda» (nivel 1) y quien lo crea queda como agente de ese equipo
  y `PRODUCT_ADMIN`, salvo que lo desmarque (decisión del dueño del producto, 2026-10-09).
- Formulario para crear un producto en el panel (nombre y prefijo), con la casilla «Ser administrador del producto
  y miembro de la mesa de ayuda» marcada por defecto: envía `ownerMembership` a `POST /v1/products` (decisión del
  dueño del producto, 2026-10-10). Disponible en **Organización › Productos**, solo para el administrador de la
  organización: valida el prefijo como la API, muestra junto al prefijo el 409 de uno ya usado y, si quien lo crea
  queda como administrador, lo lleva a la configuración del producto nuevo. La API y el SDK siguen sirviendo.
- Invitar personas a la organización y a la mesa de ayuda (decisión del dueño del producto, 2026-10-09;
  requiere un ADR propio): después de crear un producto, un paso que se puede omitir ofrece agregar agentes
  que ya están en la organización o invitar por correo con un **enlace de invitación** de un solo uso y con
  vencimiento, que el administrador comparte por el medio que quiera. La persona entra por el subdominio de la
  organización con su proveedor de identidad y, si el correo verificado coincide con el de la invitación,
  queda como agente y miembro del equipo. Cuando exista el correo saliente, el enlace se envía solo. El paso
  se puede retomar desde la configuración del equipo.
- Mover un ticket a otro producto: la mesa de ayuda corrige un ticket que llegó al producto equivocado con «Mover a
  otro producto». El ticket de origen se descarta con el motivo `MOVED` (no se restaura) y se abre uno nuevo en el
  producto destino, enlazado, con la conversación pública y las notas internas que el agente marca. «Dividir en un
  ticket nuevo» también puede abrir el ticket nuevo en otro producto. El cliente recibe «Aviso al mover» o «Aviso al
  dividir», dos reglas precreadas del destino, solo por correo. Lo rige
  [ADR-0095](adr/0095-mover-un-ticket-a-otro-producto.md) (Aceptada); construido en la API, el panel y el widget, sin
  publicar (0.10.0). Mover varios tickets a la vez y mover desde Slack quedan fuera.

## Fase 3 — Derivaciones

**Núcleo dentro del piloto autohospedado (decisión del dueño del producto, 2026-10-13):** derivar, tomar, solicitar
información y responder a la derivación, resolver, redirigir (hasta 2 veces) y devolver; la sincronización con el estado
del ticket, también con varias derivaciones abiertas; el validador de `SOLVED` con el lector real; la lectura del ticket
por el equipo destino, y en Slack tomar, derivar, solicitar información, devolver y redirigir. Lo rige
[ADR-0055](adr/0055-reglas-de-las-derivaciones-del-piloto.md). También entra en el piloto (decisión del dueño del
producto, 2026-10-18) vincular y desvincular varios tickets a una derivación desde el panel, que rige
[ADR-0066](adr/0066-vincular-varios-tickets-a-una-derivacion.md) (construido en el panel; en Slack llega con el
App Home, que entra en el piloto antes que el widget por decisión del dueño del producto del 2026-10-20,
[ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md), Aceptada). También entra en el piloto (decisión del
dueño del producto, 2026-10-21) la respuesta común a tickets relacionados, con los tickets relacionados sin derivación
([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md), Aceptada; construida en el panel, sin publicar,
v0.4.0), y consultar la mesa desde Slackbot con un servidor MCP de solo lectura
([ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md), Aceptada). Fuera del piloto: los borradores
compartidos, la sugerencia de derivaciones similares y resolver con derivaciones abiertas.

- Agregado `Escalation` (con instantánea del nivel y `ticketIds[]` desde el inicio): derivar, tomar, solicitar
  información, responder a la derivación (`ProvideEscalationInformation`), resolver, redirigir, devolver (en el piloto);
  vincular y desvincular tickets (`LinkTicketToEscalation`, `UnlinkTicketFromEscalation`, ADR-0066). Se operan **en el
  panel y en Slack** (ADR-0037); vincular y desvincular llegan a Slack con el App Home.
- Respuesta común a tickets relacionados (caídas generalizadas): se redacta una vez y se envía como un
  `ReplyToCustomer` por ticket, cada uno con su autorización, su ventana para deshacer y sus efectos en
  `ReplyDelivered` (reglas de oro 1 y 4), con un solo «Deshacer» para todo el envío. Va a los relacionados directos de
  un ticket (vínculo «relacionado», sin derivación, del mismo producto) o a los tickets vinculados a una derivación
  (ADR-0066); derivar un ticket con relacionados los vincula a la derivación. Lo rige
  [ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md) (Aceptada). En el piloto; construida en el panel
  (relacionar y desrelacionar, derivar con relacionados, la respuesta común con un solo «Deshacer»), sin Slack, que no
  cambia (ADR-0076 §6).
- «Escalado» no es un estado manual: el estado sembrado «En revisión interna» (rol `INTERNAL_REVIEW`) puede
  renombrarse «Escalado» y lo fijan las derivaciones; la regla de oro 6 no cambia.
- Sincronización con estados del ticket, también con varias derivaciones abiertas; validador de `SOLVED` con el
  lector real de derivaciones abiertas (en el piloto, ADR-0055 §5 y §8).
- Resolver un ticket con derivaciones abiertas desde el panel: cuando un agente mueve el ticket a un estado
  `SOLVED` y quedan derivaciones abiertas, el panel muestra un aviso y ofrece, detrás de una casilla de
  confirmación explícita previa al botón de la acción, cerrar primero las derivaciones abiertas y luego resolver
  el ticket. Requiere un ADR que decida quién puede cerrar la derivación de otro equipo, el motivo de cierre, el
  aviso al equipo derivado y la auditoría. La regla de oro 6 no cambia: las derivaciones se cierran antes de
  resolver. Fuera del piloto.
- Canales de Slack por equipo (un hilo por derivación en el canal del equipo destino, en el piloto, ADR-0054 §6).
- App Home de Slack: entra en el piloto antes que el widget para clientes (decisión del dueño del producto,
  2026-10-20). Bandeja personal de cada agente, con vincular y desvincular tickets a una derivación (ADR-0066 §7); el
  diseño lo rige [ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md) (Aceptada).
- Consultar la mesa desde Slackbot, la IA incorporada de Slack: un servidor MCP de solo lectura en `/mcp/slack`, con
  tres herramientas (buscar tickets, leer un ticket, mis derivaciones) que actúan como el agente que pregunta y devuelven
  solo hechos, nunca texto escrito por personas ni notas internas. Apagado por defecto, lo enciende el administrador de
  la organización, también en la versión alojada con Slack registrado como tercero. Empieza con un spike en una app de
  prueba. Lo rige [ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (Aceptada). En el piloto.
- Solicitudes internas a otro producto: un servicio transversal (TI) es un producto propio que «Recibe solicitudes
  internas»; desde un ticket se abre un ticket en ese producto, vinculado como dependencia con un bloqueo débil al
  resolver, y el asignado del ticket de origen conversa con el otro producto desde la tarjeta de la dependencia. Con
  avisos en la campana y la métrica del tiempo esperando a otro producto. Lo rige
  [ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md) (Aceptada); construido en el panel y la API, sin publicar.
  Desde Slack, en nombre de un cliente y la vista «Mis solicitudes» quedan fuera (ADR-0110 §8).
- Estado por turnos con otros equipos: las solicitudes internas mueven el ticket de origen como las derivaciones (una sola
  ventana), y el rol nuevo «Información solicitada» (`INFORMATION_REQUESTED`) marca cuándo el otro lado espera a la mesa de
  ayuda. Lo rige [ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) (Aceptada); §2 a §5 construidos,
  sin publicar; falta copiar el contexto al abrir la solicitud (§1).
- Borradores compartidos: el especialista propone y la mesa de ayuda revisa y envía con
  `ReplyToCustomer` (ADR-0003). Fuera del piloto.
- Sugerencia de derivaciones abiertas similares al derivar. Fuera del piloto.

## Fase 4 — Medición y automatización
- SLA con horario laboral y feriados por producto (pedido confirmado); metas internas por nivel de
  derivación (ADR-0019). En el piloto: el SLA básico del cliente (metas, calendario, insignia, orden y
  avisos en la campana) y las metas por nivel
  ([ADR-0058](adr/0058-relojes-de-sla-y-calendario-laboral.md)); los reportes de cumplimiento siguen en
  esta fase.
- Proyecciones y dashboards en el panel.
- Automatizaciones por evento y por tiempo; cierre automático
  ([ADR-0085](adr/0085-automatizaciones-de-tickets.md), aceptada): en el piloto — motor, API, panel por producto
  (lista, editor, historial, acuse y aviso al derivar como reglas precreadas); condiciones por categoría de estado y,
  opcionalmente, por el id de un estado concreto (nunca por nombre).
- Encuesta CSAT al resolver ([ADR-0086](adr/0086-encuesta-csat.md), aceptada): llega al cliente como aviso del
  sistema (regla de oro 1), con un clic y por canal (correo en esta fase; widget en 8d).
- Marca de la organización y del producto, y páginas públicas configurables
  ([ADR-0163](adr/0163-marca-y-paginas-publicas.md), Completa): el logotipo y los colores se cargan una vez y los
  usan el widget, la encuesta y el formulario de los campos que faltan; el cliente puede agregar archivos y reemplazar lo
  que envió mientras su enlace sirva.
- Academia para clientes ([ADR-0170](adr/0170-academia-para-clientes.md), aceptada, en cinco etapas; el equipo la escribe
  en Tasuke Dojo, una segunda aplicación del panel con sus propios roles):
  1. Artículos y sugerencias (completa): el widget sugiere artículos antes de abrir un ticket, apagado por defecto en cada
     producto; el agente ve qué leyó el cliente, junto a su ticket y en su ficha, y los editores, qué temas no tienen un
     artículo y cuáles conviene mejorar.
  2. Academia dentro del producto (completa): la página de la academia, con los artículos por tema, el buscador y «¿Te
     sirvió?»; «Insertar artículo» en la respuesta; los cursos con el avance de cada cliente; los videos; el examen y el
     certificado opcionales de un artículo o de un curso. El certificado lleva la marca del producto y el diseño que elige, y
     un enlace público con su código QR si la persona quiere; la dirección para clientes también es opcional.
  3. Avance por empresa (completa): quien sigue la capacitación de su empresa ve en la academia qué completó o aprobó cada
     persona, y quiénes hicieron cada ruta, cada curso y cada artículo, con el día, si el producto lo enciende.
  4. Academia pública y 5. asistente con IA
     ([ADR-0169](adr/0169-asistente-con-ia-en-el-widget.md), Propuesta): sin empezar.
- Artículos de la academia en varios idiomas ([ADR-0172](adr/0172-articulos-en-varios-idiomas.md)): una versión en español y
  otra en inglés del mismo artículo, de sus cursos y rutas y de su examen, con un selector y un solo avance (completo); falta un botón
  que traduzca el borrador con un servicio conectado, que pide su propia aprobación.
- Cursos con secciones, y rutas que agrupan cursos ([ADR-0177](adr/0177-cursos-secciones-y-rutas-de-cursos.md), completo): el
  certificado de una ruta es opcional. Un curso dice cuánto dura y para quién es
  ([ADR-0178](adr/0178-duracion-de-los-cursos-y-para-quien-son.md), completo).
- Color de destacado en «Marca» e imagen de cada curso en el portal de la academia
  ([ADR-0182](adr/0182-color-de-destacado-e-imagen-de-los-cursos.md), completo), que se elige en una galería
  por categorías ([ADR-0184](adr/0184-galeria-de-imagenes-de-los-cursos-por-categorias.md), completo). El portal puede tener su propio color de encabezado
  ([ADR-0183](adr/0183-color-propio-del-encabezado-del-portal.md), completo).
- Tasu por categoría de empresa ([ADR-0185](adr/0185-tasu-por-categoria-de-empresa.md)): se elige en «Marca»; están General y
  Construcción, y las otras siete esperan sus imágenes. En el panel también habla como su categoría
  ([ADR-0190](adr/0190-frases-de-tasu-por-categoria.md), completo).
- Un video por artículo ([ADR-0179](adr/0179-un-video-por-articulo.md), completo): va entre el resumen y el texto
  ([ADR-0181](adr/0181-titulo-sobre-el-video-del-articulo.md)), con su portada, y cada
  idioma puede tener sus subtítulos y su audio. Generar los subtítulos con Amazon Transcribe es opcional y falta probarlo con una
  cuenta real. Las imágenes pueden ser un GIF.
- Comunicados y estado del servicio ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md), aceptada, en tres etapas; se
  publican en Tasuke Shirase, la tercera aplicación del panel):
  1. Comunicados (completa): la aplicación, el rol Publicador, los componentes con sus grupos y los widgets donde se ven, los
     incidentes y las mantenciones, para todas las empresas o solo para algunas, en el panel y en el widget, «Me pasa lo
     mismo», el vínculo con los tickets y la respuesta común a los vinculados.
  2. Monitoreo (completa): se conecta una herramienta, se dice qué componentes afecta cada servicio y cada alerta prepara un
     borrador, que siempre publica una persona, también desde el teléfono. Los de una misma falla se juntan, y en un incidente ya
     publicado las alertas sugieren componentes y cuándo pasar a «En observación». Falta probar New Relic y Datadog con una cuenta
     real.
  3. Página pública (completa): una por sistema y una general, que muestran su estado, lo que está abierto y los últimos 90 días
     a cualquiera que tenga el enlace, en un dominio propio si se quiere. Quien publica ve antes en qué páginas saldrá.
- Tiempo en cada estado del ticket ([ADR-0114](adr/0114-tiempo-en-cada-estado.md), Completa): en la vista del ticket
  y en un tablero por producto, por categoría y estado, en tiempo de reloj y en horas hábiles.
- Tableros de informes personalizados ([ADR-0192](adr/0192-tableros-de-informes.md), Completa):
  1. De un producto: cada equipo compone sus gráficos, con derivaciones y solicitudes internas, los ubica arrastrándolos,
     abre los tickets de una cifra y descarga la tabla en CSV. Cada producto nace con el tablero «General».
  2. De varios productos: en «Organización», para quien supervisa todos los de la lista. Con esta etapa se retiró la página «Tiempo
     en estado», que ahora es un tablero de cada producto.
- Retención y anonimización, incluida la retención del outbox y de la auditoría (ADR-0021): la decide
  [ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) (Aceptada, en curso): ya están el borrado, el archivo con los
  datos de una persona, los plazos, el congelamiento, la corrección y las copias externas; falta la revisión legal. La retención de los adjuntos (contenido y nombre) no esperó a esta fase: la cubre
  [ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md).
- Notificaciones con los últimos mensajes relevantes.
- Exportación completa de tickets, mensajes y eventos.
- Definición pública y documentada de cada métrica.
- Pendientes de decisión, no incorporados: paso "pendiente de cierre" y regla de agradecimientos
  (ver conflicto C13 en [11 §5](11-oportunidades-y-paridad.md));
  editor visual del flujo en pizarra ([ADR-0088](adr/0088-editor-visual-del-flujo-estilo-pizarra.md), Propuesta — revisión pendiente).
  Las etiquetas de estado visibles para
  el cliente (conflicto C14) quedaron resueltas por
  [ADR-0043](adr/0043-lo-que-ve-el-cliente-estado-y-asunto.md): una etiqueta fija por categoría de estado
  y el asunto original del ticket, en el widget (slice 8d).

## Fase 5 — Consolidación
- SSO de Google Workspace para agentes y retiro del proveedor del producto.
- Extracción del panel a su propio repositorio si corresponde.

## Fase 6 — Producto abierto
Origen: [11 §4](11-oportunidades-y-paridad.md); modelo en [12](12-modelo-de-producto.md). Los puntos
que dependen de un ADR en estado Propuesta no son una decisión tomada.
- Empaquetado de los perfiles liviano y estándar ([ADR-0031](adr/0031-perfiles-de-instalacion.md)): una
  sola imagen de la API con roles (`api`, `worker`, `scheduler`), un Compose de producción con un perfil por
  modo y el CI que verifica los dos perfiles. **Kit del piloto (2026-10-11):** ya existen la imagen de la API (solo
  el rol `api`; `worker` y `scheduler` están reservados y se niegan a arrancar), la del panel, el Compose de
  producción del perfil liviano (`deploy/compose`: MongoDB con autenticación, Caddy con TLS automático, respaldo y
  restauración) y un job de CI que construye las dos imágenes; guías en [13](13-instalacion.md) y
  [14](14-operacion.md). También existen las migraciones de datos versionadas (al arrancar la API o con el rol
  `migrate`) y el kit de Kubernetes para AWS (`deploy/helm`: chart con la API, el panel, un Ingress para ALB con ACM y
  las migraciones como Job previo a cada versión; `deploy/terraform`: bucket de adjuntos con su rol IRSA y un ejemplo
  de `helm_release`; guía en [15](15-despliegue-en-kubernetes.md)). Faltan el perfil estándar y las imágenes
  publicadas en un registro.
- Operación del servicio gestionado sobre las organizaciones de la Fase 2
  ([ADR-0030](adr/0030-workspace-multi-tenant.md)): una API mínima del operador del servicio (crear y
  suspender organizaciones, designar un administrador cuando el único pierde el acceso), cuotas por
  organización y una base o un cluster propio para cada organización grande. Las cuotas, las herramientas
  del operador y el traslado a un cluster propio requieren ADRs propios.
- Hito de publicación: licencia, SDK, widget y contratos públicos y documentación en inglés: sujeto a
  [ADR-0029](adr/0029-licencia-del-nucleo.md) (Propuesta); ver conflicto C6. Antes del hito, la API ya sirve el
  bundle del widget desde la propia instalación ([ADR-0113](adr/0113-distribuir-el-widget-desde-la-api.md), Completa).
- Importadores desde Zendesk, Freshdesk, Help Scout y Jira. Zendesk: [ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md),
  construido (comando `import zendesk`, sin publicar; guía en
  [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md)), y la importación desde el panel
  para el administrador de la organización ([ADR-0079](adr/0079-importacion-desde-zendesk-en-el-panel.md)), construida
  sobre el mismo motor (sin publicar; guía en
  [Importar desde Zendesk en el panel](14-operacion/09-importar-desde-zendesk-en-el-panel.md)). Pendiente: conectar
  Zendesk por OAuth antes del 2027-04-30, cuando Zendesk retira los tokens de API. Freshdesk, Help Scout y Jira
  siguen pendientes, como otros adaptadores del mismo puerto. El historial importado no
  pasa por `ReplyToCustomer` (camino de importación histórica), los tickets importados se mapean a
  categorías de estado y rigen las reglas de datos personales. La exportación (Fase 4) sigue siendo la
  exportación completa genérica.
- Usuarios máquina como tipo de actor propio, distinto de las API keys de servicio.
- Tarjetas de contexto en modo push: el producto envía el contexto a Tasuke; ver conflicto C11.
- PWA instalable con notificaciones push para los agentes, además de las del panel (ADR-0037).
- Paleta de comandos (Cmd+K) y atajos de teclado en el panel.
- Emojis configurables por producto (emoji → acción).
- IA local, dentro de la instalación y sin terceros, desactivada por defecto y solo con sugerencias
  (precategorización y borradores de respuesta) que un humano confirma; requiere un ADR propio. Decisión
  del dueño del producto (2026-10-09) sobre el conflicto C15.

## Backlog de ideas
- Tipos de ticket con flujo, formulario y SLA propios (ej. incidente vs. solicitud).
- Campos personalizados por producto y tema: los decide [ADR-0118](adr/0118-campos-personalizados-del-ticket.md)
  (catálogo por producto, regla por tema, condiciones entre campos y página «Formulario» con vista previa). Las fases 1 a 3
  están construidas (modos sugerido y de contexto, opciones firmadas por el producto, filtros y columnas de la bandeja,
  automatizaciones, herencia al mover y al dividir, selección múltiple y valores compartidos en Slack). La analítica por
  campo la decide [ADR-0192](adr/0192-tableros-de-informes.md) (tableros de informes).
- Macros (respuesta rápida + acciones): fuera de [ADR-0080](adr/0080-respuestas-rapidas-por-producto.md), requieren su propio ADR.
- Vistas guardadas.
- Sincronización de tickets con Linear: la deciden [ADR-0124](adr/0124-sincronizacion-de-tickets-con-linear.md)
  (aceptado el 2026-11-26) y [ADR-0126](adr/0126-actor-de-integracion.md) (el actor de la integración), los dos construidos
  por completo.
- Seguidores. Agregar y quitar personas en copia de un ticket de correo lo decide
  [ADR-0141](adr/0141-agregar-y-quitar-personas-en-copia.md) (construido).
- Vínculos entre tickets: duplicado, padre/hijo, incidente/problema. El vínculo «relacionado» lo decide
  [ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md) (Fase 3, en el piloto, construido); los demás siguen aquí.
- Fusión de tickets duplicados.
- Conversaciones laterales con terceros.
- Antivirus para los adjuntos, opcional y con ClamAV ([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md), aceptada): construido,
  con su instalación en Compose y en Kubernetes. Encendido en producción desde el 2027-01-02. Lo que sube un cliente mientras el
  antivirus no responde queda retenido ([ADR-0194](adr/0194-cuarentena-para-los-archivos-de-los-clientes.md), desde 0.53.0).
  Descargar un archivo que no se pudo analizar pide confirmación al agente y al cliente
  ([ADR-0195](adr/0195-confirmar-la-descarga-de-un-archivo-sin-revisar.md), desde 0.54.0).
- Snooze.
- Detección de colisión (quién está viendo/respondiendo).
- Enrutamiento por habilidades y asignación automática por round-robin.
- Webhooks salientes, firmados con HMAC, con reintentos y registro de entregas.
- Slack, deseables después del piloto ([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md),
  Aceptada): recordatorios por mensaje directo y el comando `/tasuke` para crear tickets
  ([ADR-0033](adr/0033-creacion-de-tickets-desde-slack.md), Propuesta). App Home sigue en la Fase 3 y entra en el
  piloto antes que el widget (decisión del dueño del producto, 2026-10-20; [ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md), Aceptada).
- Portal de clientes propio (recordatorio, no comprometido; decisión del dueño del producto, 2026-10-09): una
  página por organización con «Mis solicitudes» que reutilice los componentes del widget. Hoy el cliente ya ve
  sus tickets con el widget dentro del producto, con la API o por correo. Si se retoma, el punto difícil es
  cómo inicia sesión un cliente sin producto (enlace mágico por correo o SSO del producto): requiere el
  correo saliente y un ADR propio. El portal de la academia
  ([ADR-0176](adr/0176-portal-de-la-academia.md), Aceptada) resuelve el ingreso con la cuenta del producto y
  deja lista la sesión del cliente.
- «Encontrar mis organizaciones» por correo: la persona escribe su correo y recibe los enlaces a las
  organizaciones donde es agente. Depende del correo saliente; el ingreso nunca deduce la organización del
  proveedor de identidad ([ADR-0046](adr/0046-proveedores-de-identidad-por-organizacion.md) §14).
- Alta autoservicio de organizaciones (estilo Slack, orientada al producto): una persona crea su organización
  desde el dominio base del panel. Requiere un ADR propio que modifique [ADR-0030](adr/0030-workspace-multi-tenant.md)
  §4 (hoy solo el operador crea organizaciones) y depende del correo saliente (verificación de la dirección), de
  una identidad de alta a nivel de instalación (quien se registra todavía no pertenece a ninguna organización),
  de medidas contra el abuso y de planes, cuotas y cobro. Recordatorio aceptado por el dueño del producto
  (2026-10-11, S9).
- Prueba de navegador con dos organizaciones en el panel alojado y soporte de `*.localhost` en `tools/dev-idp`
  y en la regla de direcciones de la instalación: quedan para cuando se puedan crear organizaciones fuera de las
  pruebas de la API (la API del operador o el alta autoservicio, lo que llegue primero). Mientras tanto, S9 se
  cubre con las pruebas de extremo a extremo de la API con dos organizaciones y con el servidor real de Nitro
  pedido con distintos `Host` (decisión Q18, 2026-10-11).
