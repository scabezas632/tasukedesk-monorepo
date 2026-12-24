# 10 — Análisis competitivo

Investigación del 2026-10-04 sobre lo que a los usuarios les gusta y les duele de las
principales mesas de ayuda. Fuentes: Reddit y Lemmy (directo o vía agregadores), foros de
feedback de Zendesk, tracker público de Atlassian, HubSpot Ideas, comunidades de
Freshworks, Zammad y Deskpro, reseñas de G2 y Capterra, y comparativas de herramientas
nativas de Slack. La sección «Centros de ayuda y academias» es del 2026-12-24.

Las conclusiones para Tasuke Desk están en [11 Oportunidades y paridad](11-oportunidades-y-paridad.md)
y el modelo de producto en [12 Modelo de producto](12-modelo-de-producto.md).

## Advertencias sobre las fuentes

- Varias síntesis las publican empresas que compiten con estas herramientas (eesel, Macha,
  ClearFeed, Unthread, Gorgias, Hiver, Plain); van marcadas como "proveedor". Se
  priorizaron las citas originales que enlazan (Reddit, G2, Hacker News) y los foros
  oficiales.
- Los foros sobrerrepresentan a usuarios frustrados. Las notas promedio son más moderadas
  (Zendesk ronda 4,3–4,4 en G2 y Capterra).
- Precios y funciones cambian; todo lo descrito es a octubre de 2026.

## Hallazgo principal

Casi ninguna queja es sobre funciones sofisticadas. Lo que se repite son básicos mal
resueltos: hilos de correo, estados y cierres, notificaciones, permisos por marca,
reportes y el traspaso a ingeniería.

## Zendesk

**Gusta**
- Macros fáciles de buscar; triggers y automatizaciones que eliminan seguimientos manuales.
- Side conversations: conversaciones paralelas con otras personas dentro del mismo ticket.
- Omnicanal realmente unificado y reportes profundos (Explore) para equipos grandes.
- API suficiente para automatizar procesos de negocio (por ejemplo, reembolsos).

**Duele**
- La factura escala con asientos y add-ons: un hilo de r/Zendesk cuenta que llegó a unos
  US$5.000 al mes con un par de docenas de usuarios. Funciones útiles, incluso la
  asignación round-robin, requieren pagos adicionales.
- IA cobrada por "resolución automatizada": difícil de presupuestar, y quien define qué
  cuenta como resolución es el mismo que cobra.
- Administración pesada: rinde en equipos que tienen a alguien dedicado a administrarlo.
- Explore: demasiado granular y orientado a programadores; algunos usan Excel por ser más
  rápido. La exportación CSV omite descripciones, comentarios y algunos tipos de campo.
- Correo: si alguien en copia hace "responder a todos" sobre el correo original, se crea
  un ticket nuevo, y el comportamiento está fijo en el sistema.
- Estados: pasó años sin estados personalizados, y aún hoy los SLA se calculan sobre las
  categorías de estado y no sobre los estados creados. El cliente no puede ver "en espera".
- Multimarca: no se puede restringir la visibilidad de tickets por marca (la marca es del
  ticket, no del agente), y las macros de todas las marcas aparecen mezcladas.
- Side conversations: solo desde planes Professional; las respuestas nuevas no se ven en
  las vistas y hay que abrir cada ticket para saber si alguien contestó.
- Funciones marcadas como "planned" durante años; se pide un roadmap público con "no"
  honestos.

Fuentes:
[Macha — síntesis de Reddit](https://www.getmacha.com/blog/zendesk-reddit-opinions) (proveedor) ·
[Explore](https://support.zendesk.com/hc/fr/community/posts/4408860634010-Not-the-best-Zendesk-tool-for-sure) ·
[CC que crea tickets](https://support.zendesk.com/hc/de/community/posts/4408868506906-Multiple-ticket-created-when-support-adress-in-CC) ·
[SLA y categorías](https://support.zendesk.com/hc/en-us/articles/4408825745690) ·
[Visibilidad por marca](https://support.zendesk.com/hc/ko/community/posts/4409217572890-Restricting-tickets-visibility-to-Brand?page=3) ·
[Macros por marca](https://support.zendesk.com/hc/ja/community/posts/4409222733082-Multi-Brand-Restricting-Macros-by-Brand-rather-than-Group) ·
[Side conversations](https://www.eesel.ai/blog/zendesk-side-conversations) (proveedor) ·
[Roadmap público](https://support.zendesk.com/hc/it/community/posts/4409222730266-Feature-Request-Public-Zendesk-Product-Roadmap) ·
[Reseñas G2 (macros)](https://aws.amazon.com/marketplace/reviews/reviews-list/B096T4WRF1?page=434) ·
[Reseñas G2 (side conversations)](https://aws.amazon.com/marketplace/reviews/reviews-list/B096T4WRF1?page=309)

## Jira Service Management

**Gusta**
- Integración con Jira Software y Confluence: puente natural entre soporte y desarrollo.
- Automatización incluida.
- Cada proyecto con sus propias colas, SLA, reglas y permisos; colas armadas como carriles
  por agente, tipo de solicitud o estado.
- Tipos de solicitud que definen formulario y flujo; portal de autoservicio que los
  usuarios finales valoran.
- Seguimiento de SLA robusto.

**Duele**
- Curva de aprendizaje y configuración complejas, sobre todo para equipos no técnicos;
  dependencia de plugins; portal con poco margen de branding.
- Un agente que es solicitante, participante, miembro de la organización o aprobador pasa
  a ser tratado como cliente: deja de recibir notificaciones internas aunque lo mencionen,
  y fallan automatizaciones y SLA. Atlassian lo considera comportamiento esperado.
- Notificaciones sin historial de la solicitud (sugerencia muy votada, postergada otra vez
  en diciembre de 2024) y portal sin campanita de notificaciones.
- Personas en copia que responden al correo original crean tickets nuevos; la respuesta
  de la comunidad es educar al cliente.
- En incidentes masivos, los tickets duplicados saturan las colas.
- Precio por agente que duplica costos cuando los agentes también son desarrolladores.

Fuentes:
[G2](https://g2.com/products/jira-service-management/reviews) ·
[Reseñas (colas y permisos por proyecto)](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-mlqqwfixthul4?page=6) ·
[Agentes tratados como clientes](https://confluence.atlassian.com/jirakb/service-management-agents-will-be-treated-as-customers-by-jira-service-management-970264344.html) ·
[JSDCLOUD-2044](https://jira.atlassian.com/browse/JSDCLOUD-2044) ·
[JSDCLOUD-9285](https://jira.atlassian.com/browse/JSDCLOUD-9285) ·
[Correos que crean tickets](https://community.atlassian.com/forums/Jira-Service-Management/Emails-to-Support-create-new-Tickets/qaq-p/723033) ·
[Duplicados en incidentes](https://community.atlassian.com/forums/App-Central-articles/3-frustrating-things-in-Jira-Service-Management-and-solutions/ba-p/2791721) ·
[Memcrab](https://memcrab.com/blog/jira-service-management-and-what-it-solves)

## Freshdesk y Freshservice

**Gusta**
- Freshdesk: facilidad de uso (352 menciones en G2), automatización (179) y organización
  y seguimiento de tickets (170).
- Freshservice: fácil de implementar; ser menos configurable que ServiceNow es parte del
  atractivo.

**Duele**
- Funciones limitadas (89 menciones), lentitud con alto volumen (80) y reportes pobres (69).
- Reportes "a medio hacer": hay que exportar y calcular por cuenta propia.
- Hilado de correo: si el mensaje no trae el ID del ticket ni cumple los chequeos de
  remitente, se crea un ticket nuevo.

Fuentes:
[G2](https://www.g2.com/products/freshdesk/reviews) ·
[Reseña (reportes)](https://aws.amazon.com/marketplace/reviews/reviews-list/B08RV24K26?page=218) ·
[Hilado de correo](https://community.freshworks.com/questions/10351) ·
[r/sysadmin vía GummySearch](https://gummysearch.com/tools/best-products/helpdesk/)

## Help Scout

**Gusta**
- Interfaz nativa de correo (182 menciones). Para el agente, una bandeja tipo Gmail donde
  cada correo es una conversación asignable. Para el cliente, correos que parecen
  escritos por una persona y no por un sistema, sin números de ticket.
- Detección de colisiones: evita que dos agentes respondan lo mismo.
- Precio por contactos con usuarios ilimitados.

**Duele**
- Reportes y dashboards superficiales (72 menciones).
- Búsqueda limitada en historiales grandes.
- Alzas de precio que usuarios antiguos vivieron como una traición.
- Sin números de ticket: algunos los extrañan para referencias internas.

Fuentes:
[Tooliverse](https://tooliverse.ai/tools/help-scout) ·
[Software Finder](https://softwarefinder.com/crm/help-scout/reviews?page=3) ·
[SoftwareReviews](https://cdn2.softwarereviews.com/products/help-scout?c_id=360) ·
[Gorgias](https://www.gorgias.com/blog/help-scout-features) (proveedor) ·
[RFP.wiki](https://www.rfp.wiki/vendors/supportbee/help-scout)

## Front

**Gusta**
- Facilidad de uso (165 menciones en G2) y colaboración en equipo (145).
- Ver quién está respondiendo, comentarios internos con @menciones dentro del hilo,
  borradores compartidos, snooze, asignaciones y reglas que ahorran tiempo.

**Duele**
- Problemas de hilado de correo, búsqueda difícil y app móvil limitada.
- Cantidad de reglas limitada según el plan (10, 20 o 200).
- Alzas de precio frecuentes y mínimos de usuarios.

Fuentes:
[G2](https://g2.com/products/front/reviews/front-review-6590213) ·
[Hiver](https://hiverhq.com/blog/front-software-review) (proveedor) ·
[eesel](https://www.eesel.ai/blog/front-review) (proveedor) ·
[Capterra](https://www.capterra.com/p/132901/Front/reviews/Capterra___2193116)

## Intercom

**Gusta**
- Atajos de teclado y paleta de comandos (Cmd+K) para todo el inbox; velocidad.
- Macros y artículos fáciles de encontrar para enviar.
- Copilot de IA para agentes (resúmenes y borradores) y traducción dentro del inbox.

Fuentes:
[G2](https://www.g2.com/survey_responses/fin-by-intercom-review-4185024) ·
[Intercom Inbox](https://www.intercom.com/help-desk/inbox) (proveedor)

## Plain

**Gusta** (posicionamiento para equipos técnicos)
- API-first: la API pública es la misma que usa su propia UI; todo lo que se hace en la
  interfaz se puede hacer por API.
- Customer cards: Plain llama a una URL del cliente y muestra en el ticket datos de sus
  sistemas (facturación, uso, CRM).
- Usuarios máquina para bots y automatizaciones, separados de las cuentas humanas;
  webhooks firmados con HMAC-SHA256.

Fuentes:
[Speakeasy — entrevista al fundador](https://www.speakeasy.com/blog/api-experts-mathias-vagni) ·
[Plain](https://plain.com/blog/api-first-support-platforms) (proveedor)

## ServiceNow

- Gusta: potencia y capacidad de integrarse con casi todo.
- Duele: configuración frágil, descrita como un castillo de naipes; interfaz torpe que
  hace perder tiempo.
- En el mismo hilo, alguien cuenta que odiaba Jira hasta que llegó a una empresa con una
  ticketera hecha en casa.

Fuentes:
[Lemmy](https://lemmy.4d2.org/post/1065693) ·
[Encuesta Devolutions](https://blog.devolutions.net/2021/05/april-poll-results-which-it-helpdesk-ticketing-solution-do-you-use-what-do-you-like-dislike-about-it)

## Herramientas nativas de Slack

**Gusta**
- Halp (hoy Atlassian Assist): convertir emojis en tickets y estados, ver quién tiene
  asignado cada ticket, CSAT con pulgar arriba o abajo al cerrar, y tickets del usuario en
  el App Home. El emoji 🎫 es lo más querido.
- ClearFeed: gestionar estado, asignado y campos desde canales de triage.
- Unthread: reacciones con emoji que disparan código propio.

**Duele**
- Herramientas que se sienten como una ticketera pegada encima de Slack: la gente vuelve a
  los DMs. Proceso estructurado y conversación tiran en direcciones opuestas.
- Halp → JSM: usuarios lo llamaron un gran retroceso; el 🎫 quedó limitado a canales
  configurados y se perdió la creación desde DMs.
- Canales de triage con comentarios públicos por defecto, considerado peligroso.
- Actualizaciones en Slack que algunos usuarios encuentran ruidosas.
- Reportes débiles (la queja más repetida en Unthread) y organización de hilos (ClearFeed).
- SSO y Slack Enterprise Grid solo en planes enterprise (Unthread); en Pylon los agentes
  trabajan en su app y no en Slack.
- Escepticismo sobre la escalabilidad de Slack como herramienta de soporte (Hacker News).

Fuentes:
[Atlassian — uso de Halp](https://www.atlassian.com/blog/halp/atlassian-uses-halp) ·
[Cambios a Halp](https://community.atlassian.com/forums/Jira-Service-Management-articles/Upcoming-changes-to-Halp-in-Slack/ba-p/2483553) ·
[Reacción a los cambios](https://tnckb94959.lithium.com/forums/Jira-Service-Management-articles/Upcoming-changes-to-Atlassian-Assist-in-Slack/bc-p/2549853) ·
[Triage interno por defecto](https://community.atlassian.com/forums/Jira-Service-Management/Can-slack-triage-channels-be-internal-by-default/qaq-p/2332755) ·
[r/Slack](https://www.reddit.com/r/Slack/comments/1scbnoa/800_person_compay_and_slack_is_our_help_desk/) ·
[eesel — alternativas a Unthread](https://www.eesel.ai/blog/unthread-alternatives) (proveedor) ·
[ClearFeed](https://clearfeed.ai/blogs/best-thena-alternatives-guide) (proveedor) ·
[Unthread — reseña de ClearFeed](https://unthread.io/blog/clearfeed-review/) (proveedor)

## Open source autohospedables

| Herramienta | Gusta | Duele | Límite comercial |
|---|---|---|---|
| Zammad | Todo incluido, sin módulos pagados; búsqueda de texto completo, incluso en adjuntos; migraciones integradas | Requiere Elasticsearch, PostgreSQL y Redis; 4–8 GB de RAM | Sin módulos pagados en self-hosted; vende nube y soporte |
| FreeScout | Clon cercano de Help Scout; PHP + MySQL, corre hasta en hosting compartido; módulos opcionales de pago único con actualizaciones de por vida | Muchas funciones en módulos pagados; piden un paquete con todos; búsqueda básica | Módulos AGPL: se paga el acceso |
| osTicket | Veterano, estable y liviano | Menos pulido; instalación que algunos encuentran complicada | — |
| Chatwoot | Edición comunitaria MIT con lo esencial | IA solo en planes pagados (se pidió compra única para self-hosted); rediseño v4 que algunos usuarios rechazaron | Carpeta `/enterprise` propietaria: SLA, dashboards, SSO/SAML, auditoría |

Fuentes:
[selfhosting.sh — helpdesk](https://selfhosting.sh/best/helpdesk/) ·
[selfhosting.sh — ticketing](https://selfhosting.sh/best/ticketing-helpdesk/) ·
[WZ-IT](https://wz-it.com/en/blog/zammad-freescout-osticket-chatwoot-helpdesk-comparison/) ·
[AlternativeTo](https://alternativeto.net/software/osticket) ·
[Capterra — FreeScout](https://www.capterra.com/p/208727/FreeScout/reviews/) ·
[Ossalt](https://ossalt.com/guides/best-open-source-alternatives-to-helpscout-2026) ·
[Chatwoot — ediciones](https://www.chatwoot.com/docs/product/others/enterprise-edition/) ·
[Chatwoot v4](https://github.com/orgs/chatwoot/discussions/10703) ·
[eesel — precios de Chatwoot](https://www.eesel.ai/blog/chatwoot-pricing) (proveedor)

## Experiencia del cliente final (transversal)

- Autocierre: hay clientes que sienten que se cierra para que el equipo se vea bien; no
  poder reabrir obliga a crear otro ticket y explicar todo de nuevo.
- La mayoría responde al último correo recibido; si un ticket cerrado no se reabre ni se
  enlaza, se daña la relación.
- Un "gracias" del cliente reabre el ticket y ensucia las métricas.
- Pausar el SLA mientras se espera al cliente se considera imprescindible, igual que los
  horarios de atención por cuenta.
- IA de cara al cliente (encuesta Clutch, junio de 2026): 81% sintió que la IA le
  bloqueaba a propósito el acceso a un humano; 47% tuvo que repetir su problema al
  escalar; 63% estaría más satisfecho si pudiera pedir un humano en cualquier momento.

Fuentes:
[Native Instruments](https://community.native-instruments.com/discussion/16770/how-can-a-unresolved-ticket-get-closed) ·
[KnownHost](https://www.knownhost.com/forums/threads/autoclose-ticket.3237) ·
[HubSpot — reabrir](https://community.hubspot.com/t5/HubSpot-Ideas/Automatically-reopen-closed-tickets-when-they-receive-a-reply/idi-p/196233) ·
[Zammad — "gracias"](https://community.zammad.org/t/do-not-reopen-ticket-but-do-not-create-a-new-one/5993) ·
[HubSpot — pausar SLA](https://community.hubspot.com/t/pause-ticket-timer-when-a-ticket-is-waiting-on-customer/26928) ·
[Deskpro — horario por cuenta](https://support.deskpro.com/fr/community/pdf/support-hours-ticket-escalations) ·
[Clutch](https://clutch.co/press-releases/ai-customer-support)

## Traspaso a ingeniería (transversal)

- Patrón de falla: el bug se redescribe a mano, soporte pierde visibilidad, se persigue a
  los ingenieros por chat y nadie avisa a los clientes cuando sale el fix.
- Cada agente escala por separado el mismo bug y el backlog se llena de duplicados; las
  integraciones gratuitas no manejan un issue que afecta a muchos tickets ni ocultan los
  comentarios internos.
- Patrón recomendado: muchos tickets enlazados a un mismo issue; estado que fluye solo
  desde ingeniería hacia soporte; la resolución avisa al agente en vez de notificar
  automáticamente al cliente; triage antes de crear el issue; no sincronizar todo (soporte
  no responde clientes desde comentarios de GitHub).

Fuentes:
[Zenatta](https://zenatta.com/solutions/customer-support/jira-integrated-support-desk/) ·
[Git-Zen](https://git-zen.com/blog/closing-the-loop-zendesk-engineering) ·
[Console](https://www.console.com/blog/zendesk-jira-integration-how-support-tickets-become-engineering-issues/) ·
[tray.ai](https://tray.ai/connectors/zendesk-jira-integrations/)

## Centros de ayuda y academias (transversal)

Investigación del 2026-12-24 para [ADR-0170](adr/0170-academia-para-clientes.md). Cada afirmación se leyó en la página
enlazada; lo marcado como "proveedor" lo dice quien vende. Reddit no permite el acceso automático y no se consultó.

**Gusta**
- Help Scout: el widget sugiere artículos según la página, los abre sin salir de ella y deja el contacto a mano.
- Slite: cada documento tiene una verificación que vence; lo desactualizado baja en las respuestas de la IA.
- Intercom: separa quién lee un artículo de si su IA puede usarlo.
- LearnUpon: un curso se incrusta en el producto con un fragmento de código (proveedor).

**Duele**
- El mismo artículo en dos lugares: en Intercom va en una sola colección, y hay quien lo duplica en ocho idiomas; en
  Chatwoot, usarlo en varios portales sigue pendiente.
- Publicar sin querer: en Notion, publicar una página publica sus subpáginas, y sus metadatos llevan el nombre y el
  correo de quienes la editaron. En Document360, lo que está en un espacio que pasa a ser público también pasa a serlo,
  salvo que se marque privado. En ServiceNow, una empresa de seguridad encontró más de 1.000 instancias con artículos
  expuestos.
- Contenido viejo: en Zendesk, el responsable y la verificación son del plan Enterprise. Tampoco separa aprobar de
  publicar, un pedido de 2021.
- Permisos: en Confluence con Jira Service Management no se puede limitar un artículo a una organización (229 votos
  desde 2019).
- Los artículos no aparecen al crear el ticket: en Zammad se pidió en 2019 y otra vez en 2026.
- Buscador: quien usa Docebo contaba en 2025 que no encuentra lo que hay dentro de un curso.
- Notion no importa lo mismo que exporta, según un usuario de Hacker News.
- Intercom cobra como resuelta una conversación que el cliente deja sin pedir más ayuda.

**Cómo conviven con la mesa de ayuda**
- Atlassian: una sola dirección por empresa y una ruta por aplicación (`acme.atlassian.net/jira` y `/wiki`).
- Zendesk: un menú en la barra superior cambia de producto, y muestra solo aquellos a los que la persona tiene acceso.

**Qué dice la evidencia**
- No se encontró ningún experimento publicado sobre sugerir artículos antes de un ticket.
- Una aseguradora de Estados Unidos (estudio de 2012, revisado por pares): con la web de autoservicio, las llamadas
  subieron 14%; donde la información era clara y fácil de encontrar, bajaron 29%.
- Gartner (2024, 5.728 personas): solo el 14% de los problemas se resolvió por completo en autoservicio.
- Videos de cuatro cursos de edX (2014): la mediana de lo que se mira no pasa de 6 minutos, dure lo que dure el video.
- Cursos masivos en línea (2017-18): los terminó el 3,13% de los participantes, y el 46% de quienes pagaron la modalidad
  verificada. No prueba que el certificado haga terminar: quien paga ya llega más decidido.
- Las bajas de tickets del 15% (Absorb) y del 18% (gWorks, cliente de LearnUpon) las publican quienes venden la
  academia.

Fuentes:
[Help Scout — Beacon](https://docs.helpscout.com/article/1605-beacon-docs) ·
[Help Scout — modos](https://docs.helpscout.com/article/1296-working-with-beacon-modes) ·
[Slite](https://slite.com/help/F9erHftuXmOHY0/Doc-Verification) ·
[Intercom — artículos](https://www.intercom.com/help/en/articles/9357931-create-and-manage-public-articles) ·
[Intercom — colecciones](https://community.intercom.com/knowledge-base-6/how-can-i-add-an-article-to-several-collections-2118) ·
[Intercom — resoluciones](https://www.intercom.com/help/en/articles/8205718-fin-ai-agent-resolutions) ·
[LearnUpon Anywhere](https://www.learnupon.com/platform/learnupon-anywhere/) (proveedor) ·
[Chatwoot #11319](https://github.com/chatwoot/chatwoot/issues/11319) ·
[Notion — publicar](https://www.notion.com/help/public-pages-and-web-publishing) ·
[Hacker News — Notion](https://news.ycombinator.com/item?id=40964418) ·
[Document360](https://docs.document360.com/docs/mixed-access) ·
[AppOmni — ServiceNow](https://appomni.com/ao-labs/servicenow-knowledge-bases-data-exposures-uncovered/) (proveedor) ·
[Zendesk — verificación](https://support.zendesk.com/hc/en-us/articles/4408822044186) ·
[Zendesk — aprobar y publicar](https://community.zendesk.com/ideas/separate-permissions-for-approve-and-publish-in-guide-7225) ·
[Atlassian JSDCLOUD-8006](https://jira.atlassian.com/browse/JSDCLOUD-8006) ·
[Zammad, 2019](https://community.zammad.org/t/2609/1) · [Zammad, 2026](https://community.zammad.org/t/21439/1) ·
[Docebo](https://community.docebo.com/product-q-a-7/search-for-content-within-a-course-13823) ·
[Atlassian — direcciones](https://support.atlassian.com/organization-administration/docs/update-your-product-and-site-url/) ·
[Zendesk — cambiar de producto](https://support.zendesk.com/hc/en-us/articles/4408838272410-Switching-among-Zendesk-products) ·
[Kumar y Telang, 2012](https://econpapers.repec.org/RePEc:inm:orisre:v:23:y:2012:i:3-part-1:p:721-737) ·
[Gartner, en CX Today](https://www.cxtoday.com/contact-centre/only-1-in-7-customer-service-queries-resolved-with-self-service-gartner-study-finds/) ·
[edX — videos](https://up.csail.mit.edu/other-pubs/las2014-pguo-engagement.pdf) ·
[Inside Higher Ed](https://insidehighered.com/digital-learning/article/2019/01/16/study-offers-data-show-moocs-didnt-achieve-their-goals) ·
[Absorb](https://www.absorblms.com/blog/how-customer-education-increases-retention-and-lowers-support-costs) (proveedor) ·
[LearnUpon — gWorks](https://www.learnupon.com/blog/keeping-customers-engaged-how-education-in-drives-retention-and-reduces-support-demand/) (proveedor)
