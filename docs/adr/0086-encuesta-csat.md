# ADR-0086: Encuesta de satisfacción (CSAT) al resolver un ticket

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-24
- Aceptada: 2026-10-27 (dueño del producto)
- Modifica: la regla de oro 1 de `CLAUDE.md` (§10)
- Modificada por: [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (§7: las métricas son una proyección del contexto
  `analytics` y un rol mínimo por producto decide quién ve el informe; §8: los motivos se archivan y las métricas
  llevan solo sus ids),
  [ADR-0163](0163-marca-y-paginas-publicas.md) (§3: la página usa la marca del producto; §5: los motivos se ofrecen en la misma pantalla)
- Decisiones de producto (2026-10-24): una encuesta por ciclo de resolución, anclada a la entrada en `SOLVED`; se envía
  tras la espera aunque el ticket ya esté `CLOSED`; solo la cancela la reapertura del ciclo; un descartado nunca la
  recibe. Espera de 24 horas por defecto, ajustable por producto; vence a los 14 días del envío. Escala configurable
  por producto: bueno/malo (por defecto), 1-3 o 1-5, con tramo positivo bueno, 3 y 4-5, y calificación baja malo, 1 y
  1-2; sin tramo neutral por ahora. Una calificación baja ofrece motivos predefinidos opcionales, que define el
  administrador, y avisa en la campana al agente atribuido (ajustable). Como mucho una encuesta por contacto y
  producto cada 7 días (ajustable; 0 = sin tope). La página de la encuesta es HTML mínimo que sirve la API, sin
  JavaScript. El canal lo decide la fuente del ticket: los `EMAIL` la reciben por correo; `WEB` y `API`, en el widget
  (Fase 8d). Apagada por defecto, también en los productos existentes al publicarse. Sin condiciones por tema ni
  empresa. Al aceptarse, la regla de oro 1 nombra la encuesta.
- Relacionada con: [ADR-0085](0085-automatizaciones-de-tickets.md) (automatizaciones; la encuesta no es una regla, §1),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (puerto de avisos del
  sistema, reapertura de un `SOLVED`), [ADR-0048](0048-canal-de-correo.md) (canal de correo e hilado),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) y [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (condiciones del
  destinatario, límite por dirección), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del
  ticket), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido en las integraciones),
  [ADR-0012](0012-panel-sin-ssr.md) (el panel no tiene páginas públicas), [08](../08-roadmap.md) (Fase 4),
  [11](../11-oportunidades-y-paridad.md) (CSAT con un clic)

## Contexto
El roadmap pone la encuesta CSAT al resolver en la Fase 4 ([08](../08-roadmap.md)) y la paridad la pide «con un clic»
([11](../11-oportunidades-y-paridad.md)). La encuesta llega al cliente, así que cae bajo la regla de oro 1: solo
`ReplyToCustomer` le escribe, salvo los avisos del sistema. ADR-0053 §6 dejó dicho que la encuesta necesita su propio
ADR. Desde ADR-0085 §6, los avisos del sistema de las reglas de automatización son la vía general para esos avisos;
la encuesta no puede ser una de esas reglas (§1).

Antes de proponer se revisó la documentación de Zendesk, Jira Service Management, Intercom, Help Scout, HubSpot y
Freshdesk (investigación de 2026-10). Lo que se repite y lo que salió mal:

- **Cuándo:** Zendesk la envía con una automatización 24 horas después de `Solved` (editable, con condiciones del
  administrador; no corre sobre `Closed`). JSM la envía al entrar en la categoría `Done`. Intercom espera unos 10
  segundos y la cancela si el ticket se reabre o alguien responde. Freshdesk la envía al resolver o por una regla.
- **Escáneres de correo:** Zendesk documenta que los escáneres de seguridad y los expansores de enlaces siguen los
  enlaces de voto directo y registran calificaciones; recomienda un enlace a una página en lugar de enlaces «bueno» y
  «malo». JSM Data Center tuvo el mismo problema (encuestas enviadas sin que nadie las abriera).
- **Reapertura:** Zendesk la reenvía al resolver de nuevo y sobrescribe la anterior; JSM se queda con la última;
  HubSpot envía una sola por ticket, nunca más; Freshdesk mantiene una encuesta activa y limita los envíos por contacto.
- **Modelo:** en Zendesk la calificación es una entidad aparte con el ticket, el asignado y el grupo del momento en que
  se califica; Intercom la atribuye al último agente que respondió.
- **Métrica:** Zendesk e Intercom calculan positivas / respondidas (Zendesk binariza las escalas numéricas; Freshdesk
  agrupa en positivas, neutrales y negativas); Help Scout usa %Great − %Not Good; HubSpot guarda 0-2.

## Decisión

### 1. Anclada a la entrada en `SOLVED`, con una tarea programada propia
Decisión del dueño del producto (2026-10-24): la encuesta mide **la resolución**, no el estado actual del ticket.

- **Un ciclo, una encuesta:** cada entrada del ticket en la categoría `SOLVED` (regla de oro 5, nunca por el nombre del
  estado) abre un ciclo de resolución y programa una encuesta para ese ciclo.
- **Se envía aunque el ticket ya esté `CLOSED`:** pasada la espera (24 horas por defecto), sale si el ticket sigue en
  `SOLVED` o si ya pasó a `CLOSED`. `CLOSED` es lo resuelto y archivado (terminal e inmutable); la respuesta vive en su
  propio registro (§5), así que el ticket cerrado no se toca.
- **Solo la reapertura la cancela:** si el ticket vuelve de `SOLVED` a una categoría abierta (la reapertura por un
  mensaje del cliente, ADR-0035 §1, o un agente que lo devuelve), el ciclo termina y su encuesta no sale. Un ticket
  descartado nunca la recibe.
- **Mecanismo:** un consumidor del cambio de categoría (outbox) programa, al entrar en `SOLVED`, la tarea
  `satisfaction.send-survey` en el programador de MongoDB (`scheduled_tasks`, no esperas del broker), con clave de
  deduplicación `{ticketId, cycle}`: un evento repetido no programa dos. La reapertura marca la tarea como cancelada.
  Al correr, `SendSatisfactionSurvey` vuelve a comprobar que el ciclo es el mismo y que el ticket está en `SOLVED` o
  `CLOSED`; si no, termina sin hacer nada. Esa segunda comprobación basta aunque la cancelación se pierda.
- **No es una regla de ADR-0085:** sus reglas por tiempo solo revisan los tickets abiertos y no verían un `CLOSED`
  (ver Alternativas consideradas).
- **Configuración del producto, como el acuse antes de ADR-0085:** el administrador del producto enciende la encuesta
  (apagada por defecto), fija la espera en horas (24 por defecto, decisión del dueño del producto, 2026-10-24),
  fija el tope de frecuencia (§4), elige la escala y los motivos (§5), apaga el aviso de calificación baja (§7) y
  escribe la plantilla (§2) en los ajustes del producto; el cambio se audita sin el texto. No se modela como una regla
  precreada que solo hiciera de interruptor: en la lista de reglas parecería admitir condiciones y orden que el motor
  nunca evaluaría.
- **Apagada por defecto** (decisión del dueño del producto, 2026-10-24): en los productos nuevos y en los existentes
  cuando la función se publique, sin sorpresas para el piloto. La pantalla de ajustes del producto muestra un aviso de
  que la encuesta está apagada. Es comunicación con el cliente: cada organización revisa la plantilla, la escala y los
  motivos antes de que salga nada; el mismo criterio que el cierre automático de ADR-0085 §8.
- Las supresiones (§4) las hace cumplir `SendSatisfactionSurvey`; ningún ajuste las quita.

### 2. El aviso de la encuesta y la regla de oro 1
- Sale por el **puerto de avisos del sistema** (`SystemNoticeChannel`), con el tipo de aviso `SATISFACTION_SURVEY`,
  nunca por `ReplyToCustomer`. No cuenta como respuesta: no cambia el estado, no toca el SLA ni produce
  `ReplyDelivered` (regla de oro 4).
- La plantilla la escribe el administrador, con editor guiado y vista previa como ADR-0050 §3, y solo admite
  `{{ticket.number}}`, `{{product.name}}`, `{{contact.firstName}}` (ADR-0053) y `{{survey.link}}`, obligatorio. Nunca
  el contenido de los mensajes, el nombre del agente ni datos internos (equipo, notas, derivaciones). Cumple los
  mismos límites que los avisos de ADR-0085 §6 (puerto propio, plantilla del administrador con variables permitidas,
  sin contenido ni datos internos). Como no es una regla, la regla de oro 1 la nombra aparte (§10).
- Las mismas condiciones del destinatario y el mismo envío que el acuse y el aviso al derivar: remitente autenticado,
  sin direcciones de sistema, en el hilo del ticket, con `Auto-Submitted: auto-replied`, desde la casilla del producto
  y sin enviar si la casilla está en `READ_ONLY` (ADR-0050 §4, ADR-0053 §4-§5).

### 3. Enlace seguro frente a los escáneres
- `{{survey.link}}` es un enlace a una **página de confirmación**, con un token firmado que identifica solo esa
  encuesta y vence con ella (§5). El token tiene su propia audiencia: no es un token de cliente ni de agente y no sirve
  para nada más (regla de oro 10). Se firma con una clave derivada de la clave de sellado (ADR-0052).
- **Un `GET` nunca registra un voto.** La página muestra «¿Cómo te atendimos?» con los valores de la escala de la
  encuesta (§5) y un comentario opcional; el voto se registra con un `POST`. El correo puede mostrar los valores de la
  escala como enlaces que abren la página con ese valor marcado, pero el voto sigue esperando el `POST`.
- La página no muestra el contenido del ticket: como mucho el número y el producto.
- **La sirve la API** (decisión del dueño del producto, 2026-10-24): una página HTML mínima renderizada en el servidor,
  que funciona sin JavaScript (el enlace marca el valor y un formulario con `POST` lo confirma), traducida y con una
  marca mínima del producto (nombre y color). La API ya es alcanzable desde el navegador de los clientes (el widget
  llama a `/v1/*`, [13](../13-instalacion/01-componentes-y-requisitos.md)); el panel es interno y no tiene páginas
  públicas ([ADR-0012](0012-panel-sin-ssr.md)); y sin JavaScript es lo que menos se presta a los escáneres.
- Es la primera respuesta HTML de la API: un adaptador HTTP de entrada propio, sobre los mismos casos de uso. El
  widget (Fase 8d) usará esos casos de uso por endpoints JSON con el token de cliente, no esta página. Un portal de
  clientes futuro ([08](../08-roadmap.md)) podría absorberla.

### 4. Cuándo no se envía
Además de la cancelación por reapertura (§1), `SendSatisfactionSurvey` no envía, y lo registra como omitida con su
motivo, cuando:

- el producto tiene la encuesta apagada al correr la tarea;
- el ticket fue descartado (incluido `NOT_SUPPORT`, ADR-0035): un descartado no tiene categoría de estado y nunca
  recibe encuesta;
- el solicitante no es un cliente: un agente u otro actor interno abrió el ticket a su nombre;
- el ticket está marcado «sin encuesta» (un ajuste por ticket que un agente activa, como la etiqueta `no_csat` de
  Zendesk);
- ya existe una encuesta para ese ciclo de resolución (§5);
- el ticket no entró por un canal que tenga encuesta (§6), con el motivo `CHANNEL_WITHOUT_SURVEY`;
- **tope de frecuencia** (decisión del dueño del producto, 2026-10-24): el contacto ya recibió una encuesta de ese
  producto en los últimos 7 días. Es un ajuste del producto (0 = sin tope). Se omite con el motivo `FREQUENCY_CAP`,
  para que la tasa de respuesta no cuente lo que no se envió. No se reutiliza el límite de 3 avisos por dirección en 24
  horas de ADR-0050 §4 y ADR-0053 §4: es una defensa contra abusos en avisos que dispara un mensaje entrante, la
  encuesta la dispara un agente que resuelve, y el tope de 7 días ya es más estricto.

### 5. El modelo: una encuesta por ciclo de resolución
- La encuesta es un registro aparte del ticket (`SatisfactionSurvey`): ticket, producto, contacto, **ciclo de
  resolución**, canal, escala, asignado y equipo atribuidos, fecha de envío, vencimiento, calificación, motivos,
  comentario y fecha de la calificación.
- **Ciclo de resolución:** cada entrada del ticket en `SOLVED` abre un ciclo nuevo; una reapertura lo cierra y el paso
  a `CLOSED` no. Un índice único `{ticketId, cycle}` impide dos encuestas para el mismo ciclo. Una reapertura no borra
  ni sobrescribe la encuesta anterior: un ticket resuelto dos veces tiene dos encuestas.
- **Editable hasta que vence** (decisión del dueño del producto, 2026-10-24): la encuesta vence **14 días después del
  envío**, un valor fijo, no un ajuste del producto. Hasta entonces el cliente puede responder o cambiar su
  calificación, sus motivos y su comentario (gana el último `POST`). Después, el enlace muestra una página de encuesta
  vencida y la encuesta queda cerrada: no admite más respuestas.
- **Atribución al enviar:** la encuesta guarda el asignado y el equipo dueño (la mesa de ayuda) **en el momento del
  envío**, no al calificar. El envío ocurre al final del ciclo que se evalúa; si el ticket se reasigna después, la
  calificación sigue siendo de quien lo resolvió, y una edición posterior no la mueve de agente.
- **Escala configurable por producto** (decisión del dueño del producto, 2026-10-24): bueno/malo (por defecto, el «un
  clic» de [11](../11-oportunidades-y-paridad.md)), 1-3 o 1-5, y nada más. Es un ajuste del producto (§1).
- **La encuesta guarda la escala con la que se envió**, y su calificación se valida contra esa escala. Cambiar el ajuste
  solo afecta a las encuestas siguientes; nunca reinterpreta respuestas anteriores.
- **Comentario** opcional de hasta 1.000 caracteres en texto plano.
- **Calificación baja y motivos** (decisión del dueño del producto, 2026-10-24): «baja» es un umbral propio, distinto
  de «no positiva», para que un valor intermedio no cuente como queja: malo en bueno/malo, 1 en 1-3 y 1-2 en 1-5.
  Ante una calificación baja, la página de confirmación ofrece una lista opcional de **motivos predefinidos**. La
  lista es un ajuste del producto: la escribe su administrador y su texto lo ve el cliente. El cliente puede saltarla
  y dejar solo el comentario; si la lista está vacía, no se muestra nada.
- La encuesta guarda los ids de los motivos elegidos **y su texto en ese momento**: renombrar o quitar un motivo no
  reescribe el histórico.

### 6. Canales
Decisión del dueño del producto (2026-10-24): el canal lo decide la **fuente del ticket**, no la persona.

- **`EMAIL`:** la encuesta va por correo, en el mismo hilo (ADR-0048). Cubre al cliente del widget que escribe por
  correo porque el sistema está caído y a quien no es cliente pero recibió ayuda por correo. Un correo que no es de
  soporte se descarta como `NOT_SUPPORT` y solo recibe el aviso de ADR-0035; para cualquier otro caso, el agente marca
  el ticket «sin encuesta» (§4).
- **`WEB` y `API`:** no reciben la encuesta por correo. Hoy sus respuestas nunca salen del producto (`DeliverReply`
  las marca entregadas `IN_APP` y `EmailReplyChannel` no las envía) y el cliente las lee solo en el widget: una
  encuesta por correo sería el primer correo de Tasuke Desk a una dirección que nadie verificó. Hasta la Fase 8d se
  omiten con el motivo `CHANNEL_WITHOUT_SURVEY`.
- **Widget** (Fase 8d de [08](../08-roadmap.md)): los tickets `WEB` y `API` reciben la encuesta dentro del widget, con
  la misma encuesta y el mismo ciclo, por su propio ADR o una modificación de este.
- Los tickets internos creados desde Slack no existen hoy ([ADR-0033](0033-creacion-de-tickets-desde-slack.md),
  Propuesta); si se aceptan, no tienen canal hacia un cliente y no reciben encuesta.

### 7. Métricas
- **CSAT % = positivas / respondidas** en todas las escalas, junto con la **tasa de respuesta = respondidas /
  enviadas**. Las omitidas no cuentan como enviadas.
- Cada escala tiene un **tramo positivo fijo** (decisión del dueño del producto, 2026-10-24): bueno/malo → bueno;
  1-3 → 3; 1-5 → 4-5. Los informes solo mezclan encuestas de escalas distintas a través de esa binarización, como
  hace Zendesk con las escalas numéricas; además muestran la distribución por valor de cada escala, sin mezclar
  escalas. Las calificaciones bajas se agrupan por motivo.
- **Aviso de una calificación baja** (decisión del dueño del producto, 2026-10-24): una calificación baja (§5) avisa
  en la campana del panel al agente que estaba asignado al enviarse la encuesta, el mismo al que se atribuye (§5). El
  aviso lleva el valor de la calificación y el enlace al ticket, nunca el comentario ni los motivos. Es un ajuste del
  producto, encendido por defecto. No hay aviso a todo el equipo por ahora: los supervisores filtran las
  calificaciones bajas en el informe.
- **Sin tramo neutral por ahora** (decisión del dueño del producto, 2026-10-24): el porcentaje usa solo positivas /
  respondidas y los informes muestran la distribución por valor. Un tramo neutral (por ejemplo, %positivas − %bajas,
  como el Happiness de Help Scout) puede revisarse más adelante.
- Por producto, agente y equipo atribuidos (§5), tema, canal y período. La métrica se calcula sobre ciclos de
  resolución, es decir, sobre la categoría `SOLVED` y nunca sobre nombres de estado (regla de oro 5). Vive en
  `analytics` como una proyección de los eventos (§9).

> Modificado por [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md): la proyección de CSAT de `analytics` tiene una fila por
> encuesta y se alimenta de los eventos en `schemaVersion` 2; una migración la siembra desde las encuestas existentes.
> El informe lo ve quien tiene en el producto al menos el rol `reportMinimumRole` de los ajustes de la encuesta
> (`PRODUCT_ADMIN` por defecto); el administrador de la organización sin rol en el producto no lo ve.

### 8. Privacidad y dónde se ven el comentario y los motivos
- El comentario es texto del cliente y los motivos son la queja que eligió: se ven **solo en el panel**, en el área
  «Actividad» del ticket ([ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md)) y en el informe de CSAT,
  para quienes pueden ver el ticket.
- Nunca llegan a Slack, Linear ni a las notificaciones (el aviso de §7 lleva solo el valor y el enlace), aunque la
  organización tenga encendido el contenido de los mensajes en las integraciones (ADR-0070): no es un mensaje del
  ticket. Lo que se compone para las integraciones nunca lleva el correo ni el teléfono del cliente (regla de oro 7).
- Los eventos, los logs y las métricas llevan ids (también los de los motivos) y la calificación, nunca el
  comentario, el texto de los motivos ni la dirección. El comentario entra en la retención y anonimización de la
  Fase 4.
- Una calificación no es un mensaje: no reabre el ticket ni cuenta para el SLA.

> Modificado por [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md): un motivo de la lista no se borra, se archiva; los
> archivados no se ofrecen en la página de la encuesta, y el informe recibe solo el id del motivo y muestra su nombre
> vigente.

### 9. Eventos y efectos
Las acciones siguen los patrones existentes: el agregado registra el evento, el outbox lo publica en la misma
transacción y los consumidores son idempotentes.

- `satisfaction.survey-sent` (ids del ticket, la encuesta, el ciclo, el asignado y el equipo atribuidos): se registra
  cuando el aviso salió, no al decidir enviarlo. Queda en el historial del ticket.
- `satisfaction.survey-skipped` (ids y motivo de §4, por ejemplo `FREQUENCY_CAP` o `CHANNEL_WITHOUT_SURVEY`).
- `satisfaction.rated` (ids, calificación, ids de los motivos y un indicador de si hay comentario, nunca el texto):
  cada `POST` emite uno; el último vale.
- Los envíos fallidos se reintentan como el acuse (ADR-0048 §9). La encuesta vencida no emite nada: se resuelve al
  consultar.

### 10. La regla de oro 1 nombra la encuesta
Decisión del dueño del producto (2026-10-24), aplicada al aceptar el ADR (2026-10-27): la regla de oro 1 de
`CLAUDE.md` incluye la encuesta en sus excepciones, como hizo ADR-0053. El texto vigente está en `CLAUDE.md` (regla 1).

### 11. Sin condiciones por tema ni empresa
Decisión del dueño del producto (2026-10-24): en esta versión la encuesta no tiene condiciones por tema ni por
empresa. Alcanzan el interruptor del producto, la marca «sin encuesta» de cada ticket, el tope de frecuencia y las
exclusiones fijas de §4. Si hiciera falta, una lista simple de exclusión (empresas o temas que nunca reciben encuesta)
se suma sin rehacer nada: las encuestas omitidas ya se registran con su motivo.

**Implementado (2026-10-28):** la lista de exclusión existe, por producto, en los ajustes de la encuesta
(`excludedCompanyIds` y `excludedTopicIds`, hasta 100 ids distintos en cada una, vacías por defecto; los ajustes
guardados antes se leen sin exclusiones, sin migración). Un tema de la lista debe ser un tema del producto, archivados
incluidos, porque un ticket todavía puede tenerlo; una empresa solo se valida como id, como en las condiciones de las
automatizaciones (ADR-0085): una que la organización ya no tiene no coincide con ningún ticket. `SendSatisfactionSurvey`
la evalúa al enviar, después de las exclusiones fijas de §4 y de «ya existe una encuesta para ese ciclo», y antes del
tope de frecuencia: si la empresa del contacto del ticket está en la lista, la encuesta se omite con el motivo
`EXCLUDED_COMPANY`; si no, y el tema del ticket está en la lista, con `EXCLUDED_TOPIC` (la empresa va primero cuando
coinciden las dos). El evento y el historial del ticket llevan solo los ids y el motivo, nunca datos del contacto.

## Consecuencias
- La mesa de ayuda mide la satisfacción por agente, equipo y tema sin herramientas externas, con la métrica que usan
  Zendesk e Intercom.
- Se mide cada resolución aunque el ticket se cierre antes de la espera; el cierre automático apagado por defecto
  (ADR-0085 §8) o un cierre manual no cambian a quién se encuesta.
- Una calificación baja mientras el ticket sigue `SOLVED` lleva al cliente a responder en el mismo ticket, que se
  reabre (ADR-0035 §1), en lugar de abrir un seguimiento.
- La encuesta tiene su propia tarea en `scheduled_tasks`, su cancelación y su clave de deduplicación, aparte del motor
  de ADR-0085; ADR-0085 no cambia. `ticketing` debe exponer el ciclo de resolución en el evento de cambio de categoría.
- Los productos ganan un ajuste más (interruptor, espera, tope de frecuencia, escala, motivos, aviso de calificación
  baja y plantilla) fuera de la pantalla de automatizaciones.
- Sin condiciones por tema ni empresa, un producto que quiera excluir a un cliente concreto depende de la marca por
  ticket hasta que exista la lista de exclusión (§11).
- Los informes explican las calificaciones bajas por motivo sin leer cada comentario; el texto de los motivos es del
  administrador y llega al cliente, así que pasa por el mismo editor que la plantilla.
- Cada producto elige su escala, pero el CSAT % es comparable entre productos solo por el tramo positivo fijo; la
  encuesta guarda su escala y cambiar el ajuste no altera el histórico.
- El enlace con página de confirmación agrega un paso respecto del voto directo, a cambio de no contar votos de
  escáneres.
- Aparece una superficie pública nueva en la API (la página HTML y el `POST` con token), su primera respuesta HTML,
  que necesita límite de solicitudes y traducciones del lado del servidor.
- Un ticket que se reabre varias veces deja varias encuestas: las métricas por ciclo no se pisan, pero un cliente
  insatisfecho puede calificar más de una vez el mismo ticket.
- No depende de ADR-0085; usa el programador de MongoDB y el puerto de avisos que ya existen. El widget depende de la
  Fase 8d.

## Alternativas consideradas
- **Enlace de voto directo en el correo (un enlace por valor que vota con un clic):** se descartó; los escáneres de
  correo registran votos que nadie emitió (Zendesk, JSM Data Center).
- **Calificación en cada respuesta (Help Scout):** se descartó; mide mensajes y no resoluciones, y agrega un bloque a
  cada respuesta del agente.
- **Sobrescribir la encuesta al reabrir (Zendesk, JSM):** se descartó; pierde la calificación del primer ciclo, que es
  justo la que explica la reapertura.
- **Una encuesta por ticket para siempre (HubSpot):** se descartó; no mide la segunda resolución.
- **Una regla por tiempo precreada de ADR-0085 («resuelto hace más de 24 horas»):** resolvía la espera, la
  cancelación y el «sin repetirse» sin código nuevo, pero sus reglas solo revisan los tickets abiertos: un ticket
  cerrado antes de la espera quedaría sin encuesta (como en Zendesk), contra la decisión de medir cada resolución.
- **Anclar la encuesta a `CLOSED`:** se descartó. El cierre automático está apagado por defecto (ADR-0085 §8) y el
  manual es opcional, así que muchos tickets nunca llegarían; cuando llega, es días después y responden menos; y una
  calificación baja sobre un `CLOSED` solo puede seguir en un ticket de seguimiento.
- **Una regla precreada que solo haga de interruptor y plantilla:** se descartó; aparecería en la lista de reglas con
  condiciones y orden que el motor no evaluaría.
- **El aviso del sistema con plantilla de ADR-0085 §3:** las supresiones quedarían en condiciones que el administrador
  puede borrar, y no habría registro ni enlace firmado.
- **Post-acción de la transición a `SOLVED` en el flujo ([03](../03-modelo-de-dominio.md)):** las post-acciones no
  existen todavía y quedarían atadas a cada arista de cada versión del flujo, no a la categoría.
- **Ruta pública del panel:** rompe ADR-0012 (el panel no tiene páginas públicas) y no sería alcanzable en una
  instalación donde el panel es interno.
- **Página en cada producto con un componente `<tasuke-survey>` del widget:** cada producto tendría que construirla y
  alojarla, y un cliente que escribió por correo puede no tener cuenta en el producto.
- **Escala fija bueno/malo para todos:** era la propuesta inicial; se descartó por decisión del dueño del producto
  (2026-10-24), porque cada producto quiere elegir su escala.
- **Escala 1-10:** se descartó por decisión del dueño del producto (2026-10-24). 0-10 es la escala del NPS
  (probabilidad de recomendar, promotores 9-10); el CSAT de los productos revisados es corto (Zendesk 1-2, 1-3 o 1-5,
  Intercom 5 emojis, HubSpot 3 niveles, Help Scout 3 caras). Un CSAT de 10 puntos se confunde con el NPS, para clientes
  y administradores, no tiene un corte positivo estándar, y diez enlaces en el correo bajan la respuesta. Si más
  adelante se quiere NPS, es otra encuesta con su propia pregunta, no una escala del CSAT.
- **Atribuir al agente del momento de la calificación (Zendesk):** una reasignación posterior movería la calificación
  a quien no resolvió el ticket.
- **Condiciones por tema o empresa en esta versión:** se descartó por decisión del dueño del producto (2026-10-24); lo
  existente alcanza y una lista de exclusión se puede sumar después (§11).
