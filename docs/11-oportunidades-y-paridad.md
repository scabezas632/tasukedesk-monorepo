# 11 — Oportunidades y paridad

Traduce el [10 Análisis competitivo](10-analisis-competitivo.md) a decisiones para Tasuke
Desk. Cada punto indica si ya está resuelto en la documentación existente.

| Estado | Significado |
|---|---|
| Cubierto | Ya definido en docs o ADRs |
| Backlog | Ya figura en el backlog de [08 Roadmap](08-roadmap.md) |
| Parcial | Cubierto en parte; se propone un ajuste |
| Nuevo | Propuesta que surge del análisis |

**Principio rector.** La mayoría de las quejas del mercado son sobre básicos: correo,
estados, notificaciones, permisos, reportes y traspaso a ingeniería. Resolverlos bien
importa más que sumar funciones. El riesgo de una ticketera propia no está en lo
sofisticado, sino en descuidar esos básicos.

## 1. Paridad: lo que conviene igualar

| Funcionalidad | Inspiración | Estado | Referencia / ajuste |
|---|---|---|---|
| Hilado por `Message-ID`, `In-Reply-To` y `References`, con `Reply-To` por ticket | Básico que falla en Zendesk, JSM y Freshdesk | Cubierto | [06](06-integraciones.md). Agregar test: una persona en copia que responde al correo original del cliente (no a la notificación) debe hilarse por `References` |
| Correo "con cara de correo" para el cliente: sin número en el asunto, remitente "Nombre del agente, Producto X" y firma personal | Help Scout | Backlog | Sin número en el asunto: la respuesta conserva el asunto del cliente con `Re:` y el número `{PREFIJO}-{secuencia}` (ej. `IBU-1042`) viaja en el `Message-ID`, en un `Reply-To` con subdirección y al pie (C10 resuelto por [ADR-0048](adr/0048-canal-de-correo.md), que modifica [ADR-0018](adr/0018-triage-y-numeracion.md)). El remitente «Nombre del agente · Producto X» es una opción por producto (la otra, solo el producto) y la firma es del producto con campos inteligentes, sin firmas personales ([ADR-0048](adr/0048-canal-de-correo.md)) |
| Recorte de la cita del mensaje anterior al recibir respuestas | Help Scout | Cubierto | Evita el "responda sobre esta línea". En Node existe `email-reply-parser`. Guardar siempre el original completo: [ADR-0048](adr/0048-canal-de-correo.md) §6 oculta la cita al mostrarla y conserva el texto completo. [ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md) suma la firma del cliente plegada, el cuerpo sin enlaces repetidos y la cita saliente configurable por producto (por defecto sin cita) |
| Presencia y detección de colisión, en panel y Slack | Help Scout, Front, Halp | Backlog | [08](08-roadmap.md) |
| Notas internas con @menciones que notifican | Front | Parcial | Notas internas en [04](04-casos-de-uso.md); falta la @mención con notificación |
| Borradores compartidos: el especialista propone, la mesa revisa y envía | Front | Nuevo | Encaja con [ADR-0003](adr/0003-mesa-de-ayuda-duena-del-cliente.md): el especialista nunca envía; la mesa responde con `ReplyToCustomer` |
| Snooze | Front | Backlog | [08](08-roadmap.md) |
| Macros como acciones compuestas (texto, campos, estado, etiquetas) acotadas por producto | Zendesk | Backlog | Macros en [08](08-roadmap.md); explicitar el alcance por producto. Las respuestas rápidas por producto están construidas según [ADR-0080](adr/0080-respuestas-rapidas-por-producto.md), que deja las macros para su propio ADR |
| Triggers por evento y automatizaciones por tiempo, sin tope de reglas | Zendesk, Front | Parcial | [ADR-0085](adr/0085-automatizaciones-de-tickets.md) (aceptada): motor, API y panel por producto (lista, editor, historial, acuse y aviso al derivar como reglas precreadas) en el piloto; sin tope de reglas; avisos al cliente de regla solo en tickets por correo; regla «gracias no reabre» y aviso previo al autocierre fuera de alcance (C13). [05](05-flujos.md), [guía de automatizaciones](14-operacion/10-reglas-de-automatizacion.md) y Fase 4 de [08](08-roadmap.md) |
| Conversaciones laterales con terceros | Zendesk | Backlog | [08](08-roadmap.md); las respuestas no leídas deben verse en las colas |
| Configuración por producto (equipos, flujo, SLA, reglas, permisos) | JSM | Cubierto | Catálogo, versiones y publicación del flujo: [ADR-0027](adr/0027-estados-flujo-y-temas-del-producto.md). El panel edita el flujo en lista o en pizarra (nodos y aristas, estilo Jira, con panel lateral): [ADR-0088](adr/0088-editor-visual-del-flujo-estilo-pizarra.md) y [05](05-flujos.md) |
| Tipos de solicitud con formulario y flujo propios | JSM | Backlog | [08](08-roadmap.md) |
| Vistas guardadas y colas como carriles (por agente, tipo o estado) | JSM, Zendesk | Parcial | Cola por equipo y bandeja personal en [04](04-casos-de-uso.md) (Consultas); pestañas por estado en la bandeja ([ADR-0159](adr/0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md)); las vistas guardadas siguen en el backlog de [08](08-roadmap.md) |
| Paleta de comandos (Cmd+K) y atajos de teclado | Intercom | Nuevo | Panel |
| IA para agentes: resúmenes, borradores y traducción | Intercom | Nuevo | Puerto de IA, ahora local y desactivado por defecto (decisión del 2026-10-09; ver [12](12-modelo-de-producto.md)). Ver conflicto C15 en §5 |
| Consultar la mesa desde un asistente de IA (por ejemplo en Slack) | Varios | Nuevo | Dos opciones, que cada organización enciende por separado, apagadas por defecto, sobre una capa común de herramientas de solo lectura que siempre actúa como el agente que pregunta (reglas de oro 3 y 9) y nunca entrega notas internas a canales `external` ni datos de contacto (reglas 2 y 7). (1) **Servidor MCP por agente**: URL remota con OAuth, Tasuke como servidor de autorización; cada agente autoriza al asistente que use (Claude, ChatGPT, Linear u otro cliente MCP) con su propia cuenta; el correo o el canal que envíe la IA son solo un filtro extra, no una prueba (prompt injection). (2) **IA en la app de Slack de Tasuke**: Slack entrega la pregunta firmada, Tasuke mapea el correo al agente, verifica que el canal sea el del producto o equipo, llama al modelo por un puerto de IA y responde solo a quien pregunta (efímero o mensaje directo); el modelo lo elige la organización en el autohospedado y es local en la versión alojada; la clave del proveedor es de la organización o, como variante, de cada agente. **Camino preferido para el piloto (decisión del dueño del producto, 2026-10-20):** Slackbot, la IA incorporada de Slack, como cliente MCP del servidor de la opción 1, sin IA externa ni claves de API. Verificado en la documentación de Slack (docs.slack.dev/ai/slackbot-mcp-client, consultada el 2026-10-20): con `auth_type: slack_identity_auth` cada `tools/call` trae `_meta.slack` (`user_id`, `team_id`, `enterprise_id`) firmado con el signing secret (`X-Slack-Signature`); Tasuke verifica la firma, acepta solo su workspace, obtiene el correo con `users.info` (`users:read.email`) y lo mapea al agente como hoy, o usa OAuth por agente (`manual_auth`) si no basta. Requiere un endpoint HTTPS público con Streamable HTTP (Socket Mode no sirve), `mcp_servers` en el manifiesto y el scope `mcp:connect`, y que cada miembro conecte su cuenta. La llamada no trae el canal, así que el alcance lo dan solo los permisos del agente. Slack procesa las respuestas en su infraestructura con LLM de terceros (válido en el autohospedado; en la alojada choca con la IA local). Disponible en todos los planes; el control por herramienta es solo de Enterprise. Pendiente de verificar: algoritmo de firma, apps internas no publicadas y retención de la salida de las herramientas. **Descartado:** un conector MCP único compartido, porque Tasuke no sabría quién pregunta y cualquiera con acceso al asistente vería todo el producto. Pendiente para el ADR: si el MCP se ofrece en la versión alojada, donde los datos irían a un tercero. Decidido, sin construir: lo rige [ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (aceptado el 2026-10-21), con el camino de Slackbot en el piloto, solo hechos y también en la versión alojada como opción por organización. Los clientes con OAuth por agente son Claude ([ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md)) y ChatGPT, Cursor y Gemini (Antigravity y Gemini CLI) ([ADR-0132](adr/0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)); la app de Gemini de consumo queda fuera y Gemini Enterprise espera una prueba en staging. Cuando la organización de Claude no permite conectores personalizados, Claude Desktop entra por el puente local `mcp-remote` ([ADR-0133](adr/0133-mcp-remote-como-cliente-mcp-local.md)). Responder al cliente desde un cliente OAuth, nunca desde Slackbot, lo rige [ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md) (aceptado el 2026-12-15, sin construir) |
| Todo lo que hace la UI se puede hacer por la API | Plain | Cubierto | [ADR-0016](adr/0016-api-first-y-consumidores.md) (API-first); el versionado `/v1` ya está implementado y se comprueba en CI ([ADR-0022](adr/0022-entorno-local-y-ci.md)). Declararlo como principio público del producto |
| Usuarios máquina para bots e integraciones | Plain | Parcial | Ya existe el actor `SERVICE` con API keys acotadas por producto ([ADR-0016](adr/0016-api-first-y-consumidores.md), [ADR-0011](adr/0011-autenticacion.md), [09](09-autenticacion.md)); `ActorRef` en [ADR-0017](adr/0017-roles-y-permisos.md). Falta un tipo de actor propio para usuarios máquina, distinto de las API keys de servicio |
| Webhooks salientes firmados con HMAC | Plain | Parcial | Webhooks salientes en el backlog de [08](08-roadmap.md) (la línea incluye firma, reintentos y registro de entregas) |
| Tarjetas de contexto: Tasuke consulta una URL del sistema del cliente y muestra sus datos en el ticket | Plain | Nuevo | Petición firmada, timeout y caché. Por defecto solo en el panel, para respetar la minimización de [07](07-requisitos-no-funcionales.md). Este modelo (Tasuke llama al producto) choca con [ADR-0023](adr/0023-identidad-del-cliente-en-el-widget.md); ver conflicto C11 en §5 |
| 🎫 en canales donde está el bot y shortcut de mensaje "Crear ticket" que funcione en DMs | Halp | Nuevo | Crear tickets desde Slack revierte la decisión «Slack no es una fuente de ingreso» ([01](01-vision-y-alcance.md), [03](03-modelo-de-dominio.md) `TicketSource`). El comando es `/tasuke` y se propone en [ADR-0033](adr/0033-creacion-de-tickets-desde-slack.md) (Propuesta) y figura en el backlog de [08](08-roadmap.md) como deseable después del piloto de Slack ([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md), Aceptada). Ver conflicto C12 en §5 |
| Canal de triage, mensajes interactivos y App Home | Halp, ClearFeed | Cubierto | El canal de triage es un ajuste de plataforma, no de producto ([ADR-0018](adr/0018-triage-y-numeracion.md), [06](06-integraciones.md); Fase 2). Mensajes interactivos: [ADR-0005](adr/0005-slack-interfaz-principal.md), [06](06-integraciones.md). App Home: Fase 3 de [08](08-roadmap.md), en el piloto antes que el widget ([ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md)) |
| CSAT con un clic (pulgar en Slack, enlace en el correo) | Halp | Parcial | Fase 4 de [08](08-roadmap.md). [ADR-0086](adr/0086-encuesta-csat.md) (aceptada 2026-10-27): piloto por correo, panel de configuración y actividad del ticket construidos; informe agregado por producto vía `GET /v1/products/{productId}/satisfaction-survey/metrics`. Pendiente: desglose por agente/equipo/tema, widget (8d) y encuestas en canal WEB/API. |
| Emojis configurables que disparan acciones o webhooks | Unthread | Nuevo | Regla por producto: emoji → acción |
| Vista kanban de la bandeja por estado (alternancia tabla/kanban) | Zendesk, Freshdesk, JSM | Cubierto | [ADR-0064](adr/0064-vista-kanban-de-la-bandeja.md), implementada en el panel (Fase 2 de [08](08-roadmap.md)) y rediseñada en [ADR-0159](adr/0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md). Columnas: estados del producto; las de una bandeja de varios productos quedan para cuando exista. Arrastrar una tarjeta o usar «Cambiar estado» del menú del ticket ([ADR-0081](adr/0081-menu-contextual-del-ticket-en-la-bandeja.md), también en la tabla) es una transición: solo aristas de la versión del flujo del ticket y con validadores (regla de oro 6) |
| Edición masiva de tickets desde la lista (selección y una acción para todos) | Zendesk, Freshdesk, Help Scout | Cubierto | [ADR-0084](adr/0084-edicion-masiva-de-tickets.md), implementada en el panel y en la API (`POST /v1/ticket-bulk-actions`). Solo los tickets marcados, hasta 100 y de un mismo producto; una acción por vez (asignar, prioridad, tema, estado por categoría, relacionar, descartar, restaurar); se aplica lo que se pueda y se informa ticket por ticket; sin deshacer, con un resumen y la palabra «confirmar». Las macros (varias acciones juntas) siguen en el backlog de [08](08-roadmap.md) |
| Mover un ticket que llegó al producto equivocado, y dividir un mensaje hacia otro producto | Zendesk, JSM | Cubierto | [ADR-0095](adr/0095-mover-un-ticket-a-otro-producto.md) (Aceptada, implementada en la API, el panel y el widget): «Mover a otro producto» descarta el ticket de origen con el motivo `MOVED` (no se restaura) y abre uno nuevo en el destino, enlazado, con la conversación pública y solo las notas internas que el agente marca; ningún ticket cambia de producto ni de mesa de ayuda ([ADR-0025](adr/0025-una-mesa-de-ayuda-por-producto.md)). «Dividir en un ticket nuevo» puede abrir el ticket nuevo en otro producto, con motivo obligatorio, y el original sigue abierto. El cliente recibe «Aviso al mover» o «Aviso al dividir», reglas precreadas del destino ([ADR-0085](adr/0085-automatizaciones-de-tickets.md) §9), solo por correo; un mensaje que llega tarde al ticket movido pasa al nuevo (correo) o recibe un texto fijo en el widget. Mover varios a la vez y mover desde Slack quedan fuera |
| Etiquetas internas de tickets y de empresas, con filtro en la bandeja | Zendesk, Help Scout, Front, Intercom | Cubierto | [ADR-0091](adr/0091-etiquetas-de-tickets-y-empresas.md) (Aceptada, implementada): catálogo por producto que administra el `PRODUCT_ADMIN` (sin etiquetas libres, para evitar su proliferación), varias etiquetas por ticket junto al tema único, etiquetas de empresa por empresa y producto, filtro (no orden) en la bandeja y condiciones y acciones en las automatizaciones ([ADR-0085](adr/0085-automatizaciones-de-tickets.md)). Nunca las ve el cliente |
| Vínculo de contactos y tickets a una empresa por el dominio del correo, con sugerencia de empresas por dominio | HubSpot, Zendesk, Freshdesk | Cubierto | [ADR-0092](adr/0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md) (Aceptada): al agregar un dominio, los contactos sin empresa de ese dominio y sus tickets no cerrados ni descartados sin empresa la toman y recalculan su SLA ([ADR-0060](adr/0060-politicas-de-sla-por-empresa.md) §5); quitar un dominio no desvincula a nadie. El panel sugiere al administrador de la organización crear una empresa para un dominio no gratuito con contactos sin empresa (solo dominio y número, con descarte por dominio); nunca se crea una empresa sola ([ADR-0032](adr/0032-contactos-resolucion-y-administracion.md)) |
| Perfil del agente: foto, preferencias que siguen a la persona, cuentas vinculadas y canales de aviso | Zendesk, Help Scout, Freshdesk | Cubierto | [ADR-0102](adr/0102-perfil-del-agente.md) (Aceptada): la API y el panel están construidos: la página `/profile` (imagen subida con recorte o tomada del proveedor, nombre sincronizado con el proveedor confiable, preferencias en el agente que el riel y la bandeja también usan, vincular y desvincular identidades, avisos de cuenta en la campana y la matriz de avisos por canal, con los que no se pueden silenciar fijados en código), la densidad compacta de la bandeja, la vista inicial en `/`, las fechas en la zona del agente y el traspaso único de las preferencias que guardaba el navegador, con pruebas de extremo a extremo. También están la fecha y la hora del último ingreso con cada identidad, en la zona horaria del agente; la pantalla para que un administrador de la organización quite la imagen de otro agente con un motivo, que le llega como aviso en la campana; el color de las iniciales derivado de cada agente, y la reactivación, que borra la imagen y restablece las preferencias. Sin contraseñas propias ([ADR-0011](adr/0011-autenticacion.md)); la imagen nunca llega al cliente ni a las integraciones (regla de oro 7) |
| Firma de mensaje por producto y por agente | Help Scout, Zendesk | Backlog | Fase 2 de [08](08-roadmap.md), con `ReplyToCustomer`: solo en respuestas al cliente, nunca en notas internas. Decisión del dueño del producto (2026-10-11): una firma por producto con campos inteligentes, sin firmas personales ([ADR-0048](adr/0048-canal-de-correo.md)) |
| Campos personalizados dependientes (según respuestas previas) | Zendesk, Jira | Parcial | [ADR-0042](adr/0042-temas-jerarquicos.md) cubre el caso principal (servicio → problema); el resto lo decide [ADR-0118](adr/0118-campos-personalizados-del-ticket.md) (Aceptada). Construido (fases 1 a 3): página de origen del ticket, catálogo de campos por producto con límite, regla oculto/opcional/obligatorio por tema, condiciones acotadas entre campos, edición del cliente, página «Formulario» con vista previa, modos sugerido y de contexto, opciones firmadas por el producto con la del contexto preseleccionada, filtros y columnas de la bandeja, automatizaciones, herencia al mover y al dividir, selección múltiple y valores compartidos en Slack. Falta: analítica por campo, pendiente de un ADR futuro de informes personalizados de tickets |
| Texto enriquecido en la conversación, la firma y las respuestas rápidas (títulos, negrita, subrayado, listas, enlaces, emojis, imágenes y archivos intercalados) | Zendesk, Help Scout, Freshdesk | Cubierto | [ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md): markdown de un subconjunto cerrado escrito con un editor visual en el panel, para respuestas, notas internas, la firma (con imágenes propias) y las respuestas rápidas; el correo sale como `multipart/alternative`. Lo que llega del cliente o de una importación sigue en texto plano (HTML normalizado). El render enriquecido en el widget queda para la Fase 8d |
| Importadores desde Zendesk, Freshdesk, Help Scout y Jira | Zammad | Parcial | Bajan el costo de cambio; clave para el modelo abierto. Fase 6 de [08](08-roadmap.md). Zendesk construido, por comando ([ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md), guía en [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md)) y desde el panel para el administrador de la organización ([ADR-0079](adr/0079-importacion-desde-zendesk-en-el-panel.md), guía en [Importar desde Zendesk en el panel](14-operacion/09-importar-desde-zendesk-en-el-panel.md)); falta conectar por OAuth antes del 2027-04-30, cuando Zendesk retira los tokens de API: el historial importado no pasa por `ReplyToCustomer`, tickets mapeados a categorías de estado, reglas de datos personales. Faltan Freshdesk, Help Scout y Jira. La exportación (Fase 4) sigue siendo la completa y genérica |
| Artículos de ayuda para el cliente: sugeridos antes de abrir un ticket, enlazados por el agente y ordenados en cursos, con secciones, examen y certificado opcionales, y en rutas de cursos | Zendesk, Intercom, Help Scout, LearnUpon | Cubierto | Decidido en [ADR-0170](adr/0170-academia-para-clientes.md) (Aceptada; están completas las etapas 1, artículos y sugerencias, 2, la academia dentro del producto, y 3, el avance por empresa), con lo que falla en otros productos en [10](10-analisis-competitivo.md), «Centros de ayuda y academias». La documentación interna sigue en Notion. Un mismo artículo se puede leer en español y en inglés, con un solo avance ([ADR-0172](adr/0172-articulos-en-varios-idiomas.md)); falta traducirlo con un servicio conectado. Los cursos con secciones y las rutas que los agrupan son de [ADR-0177](adr/0177-cursos-secciones-y-rutas-de-cursos.md), y cuánto dura cada curso y para quién es, de [ADR-0178](adr/0178-duracion-de-los-cursos-y-para-quien-son.md) |
| Búsqueda de texto completo | Zammad | Cubierto | Búsqueda e historial en [04](04-casos-de-uso.md) (Consultas) y [ADR-0015](adr/0015-panel-exclusivo-de-tasuke.md); búsqueda por número en [ADR-0018](adr/0018-triage-y-numeracion.md). El texto completo detrás de un puerto lo decide [ADR-0031](adr/0031-perfiles-de-instalacion.md) §3 y lo concreta [ADR-0082](adr/0082-busqueda-de-texto-en-tickets.md): las fases A (asunto, extracto y número, con índices de texto de MongoDB o Atlas Search, elegido por cada organización), B (cuerpos de los mensajes, notas internas incluidas, sin mostrar nunca su texto) y C (nombre del contacto, nunca su correo) están implementadas |
| Defaults opinados al crear un producto | Freshdesk, Freshservice | Parcial | [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md): `CreateProduct` siembra ocho estados y el flujo v1; las prioridades son fijas y los temas parten vacíos. Siguen siendo nuevos los defaults de SLA (decididos en [ADR-0058](adr/0058-relojes-de-sla-y-calendario-laboral.md), pendientes de implementar) y de respuestas rápidas |

## 2. Oportunidades: dolores del mercado que Tasuke puede resolver mejor

| Dolor | Respuesta de Tasuke | Estado | Referencia / ajuste |
|---|---|---|---|
| Respuesta a un ticket cerrado que se pierde u obliga a re-explicar | Ticket de seguimiento enlazado al responder a `CLOSED` | Cubierto | `AddCustomerMessage` en [04](04-casos-de-uso.md) |
| Un "gracias" reabre un ticket `SOLVED` y ensucia las métricas | Los agradecimientos cortos se registran sin reabrir (regla configurable; heurística primero, IA después) | Parcial | En el flujo por defecto, el cliente que vuelve a escribir reabre un ticket `SOLVED` (`Resuelto → En progreso`: [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md), [03](03-modelo-de-dominio.md)), de modo que un "gracias" también lo reabriría; la regla que lo evita es nueva. Se recomienda como automatización configurable, no como estado nuevo (ver conflicto C13 en §5). Flujos en [05](05-flujos.md) |
| Autocierre que el cliente percibe como descortés | Paso "pendiente de cierre" con aviso y período de gracia antes de `CLOSED` | Parcial | Cierre automático en Fase 4 de [08](08-roadmap.md); ejemplo de reglas por tiempo (`SOLVED` → `CLOSED`) en [05](05-flujos.md) y [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md). El estado nuevo "pendiente de cierre" choca con los siete estados sembrados; ver conflicto C13 en §5 |
| SLA que no pausa al esperar al cliente | Pausa en `WAITING_CUSTOMER`; horario laboral y feriados por producto | Cubierto | [ADR-0019](adr/0019-sla-por-nivel.md) (el SLA del cliente se pausa en `WAITING_CUSTOMER`, `ON_HOLD` configurable), [03](03-modelo-de-dominio.md) (SLA y metas por nivel; categorías de estado) y Fase 4 de [08](08-roadmap.md); calendario y relojes en el piloto con [ADR-0058](adr/0058-relojes-de-sla-y-calendario-laboral.md) (`ON_HOLD` desactivada por defecto) |
| El cliente no ve estados como "en espera" | Una etiqueta fija por categoría de estado, visible para el cliente en el widget | Cubierto | [ADR-0043](adr/0043-lo-que-ve-el-cliente-estado-y-asunto.md) (resuelve C14 en §5; el widget llega en el slice 8d) |
| Agentes que dejan de recibir avisos según su rol en el ticket (JSM) | Notificaciones según tipo de actor y membresía, independientes de la participación (solicitante, seguidor) | Parcial | [ADR-0017](adr/0017-roles-y-permisos.md) y [09](09-autenticacion.md) ya separan los actores de agente y de contacto; falta fijar el principio para las notificaciones |
| Notificaciones sin contexto | Notificaciones con los últimos mensajes relevantes | Nuevo | |
| Reportes rígidos y exportaciones incompletas | Proyecciones por eventos, más exportación completa de tickets, mensajes y eventos | Parcial | Proyecciones en [02](02-arquitectura.md); estadísticas en [04](04-casos-de-uso.md); los eventos se conservan y permiten reconstruir proyecciones ([ADR-0021](adr/0021-outbox-y-auditoria-desde-la-fase-1.md)); tableros de informes personalizados, con descarga en CSV, en [ADR-0192](adr/0192-tableros-de-informes.md) |
| Métricas con definiciones opacas | Definición pública y documentada de cada métrica | Nuevo | |
| Duplicados al escalar a ingeniería | Varios tickets por derivación, más sugerencia de derivaciones abiertas similares al derivar | Parcial | Vincular y desvincular tickets desde el panel, por [ADR-0066](adr/0066-vincular-varios-tickets-a-una-derivacion.md) (`LinkTicketToEscalation` en [04](04-casos-de-uso.md)). Construidos en el panel: tickets relacionados sin derivación, que se vinculan a la derivación al derivar, y una respuesta común a los tickets relacionados o vinculados, con un solo «Deshacer» ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md), Fase 3, en el piloto). Falta la sugerencia de derivaciones similares (Fase 3 de [08](08-roadmap.md)) |
| Cliente que no se entera cuando sale el fix | Cola "pendiente de comunicar" | Cubierto | [04](04-casos-de-uso.md) |
| Comentarios de ingeniería que llegan al cliente | Linear → notas internas por defecto; un producto puede elegir respuestas públicas, que solo valen por `ReplyToCustomer` con un autor de la mesa de ayuda dueña del ticket ([ADR-0124](adr/0124-sincronizacion-de-tickets-con-linear.md) y [ADR-0126](adr/0126-actor-de-integracion.md), construidos) | Cubierto | [06](06-integraciones.md) |
| Multimarca sin aislamiento de visibilidad ni macros | Producto como dimensión de primera clase en permisos, macros y respuestas rápidas | Parcial | [03](03-modelo-de-dominio.md) y [ADR-0017](adr/0017-roles-y-permisos.md) (membresías por producto); cubrir la visibilidad por producto con tests. Las respuestas rápidas por producto están construidas según [ADR-0080](adr/0080-respuestas-rapidas-por-producto.md); las macros siguen en el backlog de [08](08-roadmap.md) |
| Slack "pegado" que empuja a los DMs | Hilo interno por defecto, shortcut en DMs y modales mínimos | Parcial | [ADR-0005](adr/0005-slack-interfaz-principal.md) |
| Respuesta pública accidental desde Slack | Acción explícita para responder al cliente | Cubierto | [ADR-0005](adr/0005-slack-interfaz-principal.md), [06](06-integraciones.md) (lo escrito en el hilo es interno por defecto) y [ADR-0008](adr/0008-envio-diferido.md) (ventana para deshacer) |
| Precio por asiento y funciones detrás de muros de pago | Núcleo y front libres y completos; se cobra el servicio gestionado | Cubierto | [ADR-0028](adr/0028-producto-open-source-servicio-gestionado.md) |
| IA que bloquea el acceso a humanos | Si hay IA de cara al cliente: salida a humano siempre visible y contexto traspasado | Nuevo | |
| Funciones "planned" durante años | Roadmap público con estados honestos, incluido "no lo haremos" | Nuevo | |
| Administración pesada | Defaults opinados y configuración por producto exportable como archivo versionable | Parcial | Los defaults ya existen en [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md); la configuración exportable como archivo versionable sigue siendo nueva |

## 3. Anti-patrones a evitar

- Topes de reglas o automatizaciones según plan (Front).
- Cobrar básicos: SLA como función enterprise (Chatwoot) o round-robin como add-on (Zendesk).
- Exigir el ID del ticket en el asunto para hilar correos.
- Comentarios públicos por defecto en canales de triage (Halp, antes del cambio).
- Quitar funciones queridas en una migración (Halp → JSM: el 🎫 en DMs).
- Métricas cuya definición controla quien cobra (resoluciones automatizadas de Zendesk).
- Instalación pesada (Zammad con Elasticsearch, Bitwarden oficial frente a Vaultwarden).

## 4. Propuesta de incorporación al roadmap

Sugerencia para integrar en [08 Roadmap](08-roadmap.md):

- **Con el adaptador de correo (Fase 2):** recorte de citas, remitente con nombre del
  agente y test de CC que responde al correo original. El número fuera del asunto no se
  incorpora: choca con [ADR-0018](adr/0018-triage-y-numeracion.md) (conflicto C10 en §5).
  *Superado por [ADR-0048](adr/0048-canal-de-correo.md) (2026-10-11): el número sale del asunto de las
  respuestas; ver la resolución de C10.*
- **Fase 3 — Derivaciones:** borradores compartidos especialista → mesa; sugerencia de
  derivaciones similares al derivar.
- **Fase 4 — Medición y automatización:** notificaciones con contexto, exportación
  completa y definiciones públicas de métricas. La pausa del SLA en `WAITING_CUSTOMER` ya
  está cubierta ([ADR-0019](adr/0019-sla-por-nivel.md)). "Pendiente de cierre" y la regla de
  agradecimientos están pendientes de decisión (conflicto C13 en §5); las etiquetas de estado
  para el cliente quedaron resueltas por [ADR-0043](adr/0043-lo-que-ve-el-cliente-estado-y-asunto.md) (C14).
- **Nueva fase — Producto abierto** (ver [12](12-modelo-de-producto.md)): perfiles de
  instalación, workspace multi-tenant, importadores, usuarios máquina, tarjetas de
  contexto, Cmd+K, emojis configurables e IA local. Los webhooks firmados
  ya figuran en el backlog de [08](08-roadmap.md) y se extendió esa línea en lugar de
  duplicarlos.

Esta propuesta se incorporó a [08 Roadmap](08-roadmap.md) (opción A) el 2026-10-04.

## 5. Conflictos con decisiones vigentes (pendientes de decisión)

Esta sección lista los puntos en que el análisis, los documentos [10](10-analisis-competitivo.md)
a [12](12-modelo-de-producto.md) o los ADR en estado Propuesta chocan con decisiones vigentes
(ADR Aceptada, reglas de oro, documentación funcional). **No resuelve ninguno**: cada entrada
indica qué choca, con enlaces a ambos lados, y una recomendación que queda pendiente de la
decisión del usuario. Mientras no se decida, rigen las decisiones vigentes. La numeración
conserva la del análisis que originó esta sección.

### C2 — ADR-0030 (workspace) frente al modelo por producto

- **Qué choca:** [ADR-0030](adr/0030-workspace-multi-tenant.md) (Propuesta) agrega `workspaceId`
  a todo agregado y documento, y lo pone por encima de `Producto`. Hoy el producto es el
  límite de configuración y varias decisiones aceptadas son globales:
  - [ADR-0015](adr/0015-panel-exclusivo-de-tasuke.md) y [ADR-0016](adr/0016-api-first-y-consumidores.md):
    describen una instalación de una sola empresa (el backoffice de iBuilder como primer
    consumidor) y no prevén un nivel por encima del producto.
  - [ADR-0017](adr/0017-roles-y-permisos.md): `PLATFORM_ADMIN` es una marca global del agente
    (crea productos, agentes, proveedores de identidad y API keys) y `ActorRef` no lleva
    workspace.
  - [ADR-0018](adr/0018-triage-y-numeracion.md): el prefijo de producto es único en toda la
    plataforma, el índice único de número es global y `triageTeamId` es un ajuste de
    plataforma (luego reemplazado: ADR-0051 deja el triage a cualquier agente con equipo). ADR-0030 propone correlativos legibles por workspace (con el ejemplo «TCK»),
    mientras ADR-0018 numera por prefijo de producto (`{PREFIJO}-{secuencia}`, ej. `IBU-1042`).
  - [ADR-0023](adr/0023-identidad-del-cliente-en-el-widget.md) y
    [ADR-0032](adr/0032-contactos-resolucion-y-administracion.md): un emisor pertenece a un
    solo producto en toda la plataforma, y `Contact` y `Company` son globales, no por producto.
  - [ADR-0026](adr/0026-sin-autoadministracion-de-roles.md): exige al menos dos
    `PLATFORM_ADMIN` activos; con workspaces habría que definir si se exige por workspace.
  - [ADR-0027](adr/0027-estados-flujo-y-temas-del-producto.md): aún no existen datos de
    producción ni hay relleno retroactivo, dato relevante para el argumento de ADR-0030 sobre
    el costo de migrar después.
  - Plazo: este documento ubica el producto abierto después de la Fase 5, mientras ADR-0030
    sostiene que la multi-tenancy es "más barato ahora que migrar después".
- **Recomendación (pendiente de decisión):** iniciar el servicio gestionado con una instancia
  por cliente (aislamiento fuerte y sin cambios retroactivos al modelo), mantener ADR-0030
  como Propuesta agregando esa alternativa, y fijar un punto de decisión antes de la Fase 2.
- **Resolución (decisión del dueño del producto, 2026-10-09):** multi-tenant en una instalación
  compartida con `tenantId` en todo el modelo, base o cluster propio para organizaciones grandes,
  directorio global, roles de administrador de la organización y operador del servicio, y prefijos,
  contactos y empresas por organización ([ADR-0030](adr/0030-workspace-multi-tenant.md), Aceptada).

### C3 — «Workspace» tiene varios significados

- **Qué choca:** además del `Workspace` de [ADR-0030](adr/0030-workspace-multi-tenant.md),
  el término designa a Google Workspace ([09](09-autenticacion.md),
  [ADR-0011](adr/0011-autenticacion.md)), al workspace de Slack donde se instala la app
  ([06](06-integraciones.md), [ADR-0005](adr/0005-slack-interfaz-principal.md)) y a los pnpm
  workspaces ([ADR-0022](adr/0022-entorno-local-y-ci.md)). Además, "organización cliente" se
  solapa con `Company`, la empresa del solicitante
  ([ADR-0032](adr/0032-contactos-resolucion-y-administracion.md)).
- **Recomendación (pendiente de decisión):** si se adopta la multi-tenancy, llamar `Tenant`
  al concepto en el código y "organización" en la documentación.
- **Resolución (2026-10-09):** `Tenant` en el código y la API, «organización» en la documentación y la
  interfaz; `Company` sigue siendo la empresa del solicitante ([ADR-0030](adr/0030-workspace-multi-tenant.md)).

### C4 — Perfil liviano frente a ADR-0021 y ADR-0007

- **Qué choca:** [ADR-0031](adr/0031-perfiles-de-instalacion.md) (Propuesta) propone un
  adaptador en proceso del puerto de mensajería como perfil soportado. [ADR-0021](adr/0021-outbox-y-auditoria-desde-la-fase-1.md)
  y [02](02-arquitectura.md) tratan el despachador en proceso como transitorio (se reemplaza
  por el relay a RabbitMQ en la Fase 2), y [ADR-0007](adr/0007-rabbitmq.md) fija RabbitMQ como
  broker.
- **Recomendación (pendiente de decisión):** mantener el despachador en proceso como el
  adaptador soportado del perfil liviano y RabbitMQ para el perfil estándar; anotar ADR-0007
  y ADR-0021 cuando se acepte ADR-0031.
- **Resolución (decisión del dueño del producto, 2026-10-09):** dos perfiles con el mismo código; el
  despachador en proceso es el adaptador soportado del liviano y RabbitMQ el del estándar
  ([ADR-0031](adr/0031-perfiles-de-instalacion.md), Aceptada).

### C5 — Instalación de referencia frente a ADR-0022

- **Qué choca:** [ADR-0031](adr/0031-perfiles-de-instalacion.md) y [12](12-modelo-de-producto.md)
  proponen `docker compose up` como instalación de referencia, con perfiles y una sola imagen
  con roles. [ADR-0022](adr/0022-entorno-local-y-ci.md) define el Compose solo para
  desarrollo (Mongo; la API corre en el host), no prevé imagen de la aplicación ni roles, y
  el CI no tiene una matriz por perfil.
- **Recomendación (pendiente de decisión):** al aceptar ADR-0031, un Compose de producción
  separado y una sola imagen con roles (`api`, `worker`, `scheduler`), decididos en un ADR
  propio.
- **Resolución (2026-10-09):** Compose de producción separado, una imagen de la API con roles `api`,
  `worker` y `scheduler`, el panel en su propia imagen y CI por perfil
  ([ADR-0031](adr/0031-perfiles-de-instalacion.md)).

### C6 — SDK, widget y contratos públicos frente a ADR-0016

- **Qué choca:** [ADR-0029](adr/0029-licencia-del-nucleo.md) (Propuesta) propone licencia
  permisiva para `@tasuke/sdk`, `@tasuke/widget` y `@tasuke/contracts`.
  [ADR-0016](adr/0016-api-first-y-consumidores.md) publica el SDK en un registro privado, y hoy
  los paquetes existentes (`@tasuke/sdk` y `@tasuke/contracts`) son `private: true`. Además, [ADR-0015](adr/0015-panel-exclusivo-de-tasuke.md)
  y ADR-0016 nombran internos de iBuilder (su backoffice, `api-auth`), y la documentación está
  en español.
- **Recomendación (pendiente de decisión):** al aceptar ADR-0029, hacer públicos esos paquetes
  con la licencia permisiva y precisar ADR-0016; retirar las referencias internas de iBuilder
  antes de publicar; documentación pública en inglés en el hito de publicación.
- **Mientras tanto:** [ADR-0113](adr/0113-distribuir-el-widget-desde-la-api.md) (Aceptada, Completa): la API
  sirve el bundle del widget desde la propia instalación, sin publicar en npm ni depender de ADR-0029.

### C7 — Duplicación entre 12 y los ADR

- **Qué choca:** [12](12-modelo-de-producto.md) repite decisiones que ya viven en ADR: el
  versionado y el principio API-first ([ADR-0016](adr/0016-api-first-y-consumidores.md)), el
  outbox y el replica set ([ADR-0021](adr/0021-outbox-y-auditoria-desde-la-fase-1.md),
  [ADR-0022](adr/0022-entorno-local-y-ci.md)), y los perfiles y la imagen con roles
  ([ADR-0031](adr/0031-perfiles-de-instalacion.md)). Además, 12 cita
  [ADR-0009](adr/0009-panel-en-monorepo.md) y [ADR-0010](adr/0010-sdk-generado.md) para el
  principio API-first, cuya referencia vigente es ADR-0016.
- **Recomendación (pendiente de decisión):** reemplazar la repetición por enlaces a los ADR.
  No se aplicó: implica reescribir texto del documento 12, más que cambiar enlaces.

### C8 — Funciones con licencia aparte frente a ADR-0028

- **Qué choca:** [ADR-0028](adr/0028-producto-open-source-servicio-gestionado.md) (Aceptada)
  decide que el núcleo y el front son libres y completos y que solo se cobra el servicio. [12](12-modelo-de-producto.md)
  deja "por definir" funciones empresariales (SAML/SCIM, auditoría avanzada) "bajo una licencia
  aparte", y [ADR-0029](adr/0029-licencia-del-nucleo.md) deja prevista la opción de un
  directorio propietario. La
  auditoría, además, es parte del núcleo ([ADR-0021](adr/0021-outbox-y-auditoria-desde-la-fase-1.md),
  [07](07-requisitos-no-funcionales.md)).
- **Recomendación (pendiente de decisión):** alinear 12 con ADR-0028 (se vende hosting y
  soporte), o cambiar ADR-0028 si se quiere un modelo open core. Es una decisión del usuario.

### C9 — Brechas del modo autohospedado frente a decisiones vigentes

- **Qué choca:** cuatro requisitos de [12](12-modelo-de-producto.md) no encajan con lo decidido:
  - Socket Mode de Slack: [06](06-integraciones.md) y [07](07-requisitos-no-funcionales.md)
    asumen webhooks HTTP con verificación de firma.
  - Buzón IMAP/SMTP: [ADR-0024](adr/0024-descarte-de-tickets.md) toma el
    veredicto de spam del proveedor de correo entrante, que un buzón IMAP no entrega, y 07
    exige firma en el correo entrante.
  - Migraciones automáticas al iniciar: [ADR-0027](adr/0027-estados-flujo-y-temas-del-producto.md)
    dice que no hay relleno retroactivo ni datos de producción; la migración de tickets de un estado
    archivado la define [ADR-0142](adr/0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md).
  - Interfaz en español e inglés: [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md) y
    ADR-0027 siembran nombres de estado en español.
- **Recomendación (pendiente de decisión):** Socket Mode e IMAP como adaptadores alternativos,
  un ejecutor de migraciones antes del primer despliegue en producción y nombres sembrados
  según el idioma.
- **Resolución parcial (2026-10-11, [ADR-0048](adr/0048-canal-de-correo.md)):** el buzón de
  correo del piloto es una casilla de Gmail leída por sondeo, sin endpoint público ni webhooks que
  firmar; la etiqueta `SPAM` de Gmail es el veredicto del proveedor de ADR-0024. El adaptador IMAP/SMTP
  definirá su propia fuente de veredicto cuando llegue. Socket Mode, migraciones e idiomas sembrados
  siguen pendientes.
- **Socket Mode (2026-10-13, [ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md), Aceptada):**
  la instalación autohospedada usa Socket Mode, con una app por instalación creada desde un manifiesto de Tasuke, tokens
  sellados configurados desde el panel y una sola conexión activa por instalación. El transporte HTTP con verificación de
  firma queda para la versión alojada. Resuelve este punto de C9 cuando se acepte; migraciones e idiomas sembrados siguen
  pendientes.

### C10 — Número fuera del asunto frente a ADR-0018

- **Qué choca:** la paridad con Help Scout (correo sin número en el asunto) frente a
  [ADR-0018](adr/0018-triage-y-numeracion.md), que fija el número como el identificador
  humano que se usa en el asunto del correo, y [06](06-integraciones.md), que lo incluye en
  el asunto de las respuestas.
- **Recomendación (pendiente de decisión):** mantener el número en el asunto; a lo sumo, un
  formato configurable.
- **Resolución (decisión del usuario P7, 2026-10-11, [ADR-0048](adr/0048-canal-de-correo.md)):**
  como Help Scout, sin número en el asunto: la respuesta conserva el asunto del cliente con `Re:`, porque
  Gmail y Outlook parten la conversación si el asunto cambia. El número viaja en el `Message-ID` generado
  por Tasuke, en un `Reply-To` con subdirección (`soporte+IBU-1042@…`, opción por casilla) y al pie. El
  asunto nunca une un correo a un ticket. ADR-0048 modifica ADR-0018 en ese punto.

### C11 — Tarjetas de contexto frente a ADR-0023

- **Qué choca:** la tarjeta de contexto de la tabla de paridad (§1) hace que Tasuke llame a una URL del
  producto. [ADR-0023](adr/0023-identidad-del-cliente-en-el-widget.md)
  eliminó las llamadas de vuelta al producto y trata cualquier URL configurable como un vector
  de SSRF ([ADR-0032](adr/0032-contactos-resolucion-y-administracion.md) describe las
  mitigaciones). También toca la minimización de [07](07-requisitos-no-funcionales.md).
- **Recomendación (pendiente de decisión):** invertir el sentido (push): el producto envía el
  contexto a Tasuke, por un endpoint con API key o con claims en el token del widget.

### C12 — Creación de tickets desde Slack

- **Qué choca:** [01](01-vision-y-alcance.md) (requisito 2) y [03](03-modelo-de-dominio.md)
  (`TicketSource`: `WEB`, `EMAIL`, `API`) dicen que Slack no es una fuente de ingreso;
  [ADR-0005](adr/0005-slack-interfaz-principal.md) llama a Slack "adaptador de entrada completo"
  sin precisar si puede crear tickets.
- **Estado:** el usuario quiere crear tickets desde Slack con el comando `/tasuke`. Se
  documenta como [ADR-0033](adr/0033-creacion-de-tickets-desde-slack.md) (Propuesta), con
  preguntas abiertas. 01, 03 y las skills no se modifican hasta que se acepte.

### C13 — "Pendiente de cierre" y regla de agradecimientos frente a ADR-0020

- **Qué choca:** un estado "pendiente de cierre" no existe entre los ocho estados sembrados
  por [ADR-0020](adr/0020-valores-iniciales-de-un-producto.md), que además define el cierre
  automático como una automatización por tiempo ([05](05-flujos.md)) y la reapertura de un
  `SOLVED` cuando el cliente vuelve a escribir. Un estado nuevo debe pertenecer a una
  categoría fija (regla de oro 5).
- **Recomendación (pendiente de decisión):** modelarlo como un paso de automatización (aviso,
  período de gracia y cierre) y como automatización configurable en la Fase 4, sin estado
  nuevo.

### C14 — Etiqueta de estado visible para el cliente

- **Qué choca:** [ADR-0027](adr/0027-estados-flujo-y-temas-del-producto.md) define el catálogo
  de estados sin un campo para el texto que ve el cliente.
- **Recomendación original:** un campo opcional y aditivo `customerLabel`, junto con el widget
  (slice 8).
- **Resolución (decisión del dueño del producto, 2026-10-09):** una etiqueta fija por categoría
  de estado, sin configuración; `customerLabel` queda como extensión futura
  ([ADR-0043](adr/0043-lo-que-ve-el-cliente-estado-y-asunto.md), que también muestra al cliente
  el asunto original del ticket).

### C15 — IA frente a la minimización de datos

- **Qué choca:** la IA para agentes y la IA gestionada ([12](12-modelo-de-producto.md))
  enviarían contenido de tickets a un tercero. Choca con la regla de oro 7, con el registro de
  terceros que procesan datos de [07](07-requisitos-no-funcionales.md) y con
  [ADR-0021](adr/0021-outbox-y-auditoria-desde-la-fase-1.md), cuyos eventos y auditoría llevan
  solo ids y hechos.
- **Recomendación (pendiente de decisión):** puerto de IA desactivado por defecto, activación
  por producto, procesador registrado, nunca notas internas, y un ADR propio.
- **Dirección de resolución (decisión del dueño del producto, 2026-10-09):** la IA corre
  **localmente**, dentro de la instalación y sin terceros; desactivada por defecto y solo con
  sugerencias (precategorización, borradores de respuesta) que un humano confirma. Necesita su
  propio ADR; hasta que se acepte, el conflicto sigue abierto.
- **Aclaración (dueño del producto, 2026-10-20):** la IA local es una exigencia de la **versión
  alojada**. En el modo autohospedado cada organización puede usar el modelo o el proveedor de IA que
  quiera, bajo su propia responsabilidad.

### C16 — Los ADR 0028 a 0031 no declaran qué ADR aceptados precisan

- **Qué choca:** [ADR-0028](adr/0028-producto-open-source-servicio-gestionado.md),
  [ADR-0029](adr/0029-licencia-del-nucleo.md), [ADR-0030](adr/0030-workspace-multi-tenant.md) y
  [ADR-0031](adr/0031-perfiles-de-instalacion.md) tocan decisiones aceptadas sin dejarlo
  escrito en el encabezado, a diferencia de ADR-0025 o ADR-0027.
- **Recomendación (aplicada):** se agregó una línea "Relacionada con" bajo el estado de cada
  uno, sin cambiar sus decisiones ni su estado. Las anotaciones inversas en los ADR aceptados
  se harán solo cuando se acepte cada propuesta.
