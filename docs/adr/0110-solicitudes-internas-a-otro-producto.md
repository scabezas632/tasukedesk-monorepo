# ADR-0110: Solicitudes internas a otro producto, con dependencia entre tickets

- Estado: Aceptada (2026-11-12)
- Implementación: Completa (ver «Actualización (2026-11-13): lo construido»)
- Decidida por: el dueño del producto, el 2026-11-12. Decidió:
  - que un servicio transversal de la organización (TI, por ejemplo) sea un **producto propio**, no un equipo de nivel 2
    repetido en cada producto;
  - que desde un ticket se pueda abrir un ticket en ese producto, vinculado al original;
  - que el vínculo sea un **bloqueo débil**: el ticket de origen puede resolverse con dependencias abiertas solo después
    de confirmarlo de forma explícita.
- Fecha: 2026-11-12
- Responde a: [ADR-0033](0033-creacion-de-tickets-desde-slack.md) (pregunta abierta 2, «ticket interno», solo para el
  panel; ADR-0033 sigue en estado Propuesta para Slack)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0019](0019-sla-por-nivel.md) (metas y reportes por nivel), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)
  (un equipo de nivel 1 por producto), [ADR-0032](0032-contactos-resolucion-y-administracion.md) (resolución del
  contacto), [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md)
  (quién lee un ticket), [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (vincular tickets de otro
  producto quedó descartado para las derivaciones), [ADR-0084](0084-edicion-masiva-de-tickets.md) y
  [ADR-0085](0085-automatizaciones-de-tickets.md) (cambios de estado masivos y automáticos)

## Contexto
Una organización usa Tasuke Desk también para equipos internos que no son la mesa de ayuda de un producto, como
Implementaciones, Facturación o TI. Cuando un equipo encuentra un problema que resuelve otro equipo transversal (TI),
hoy tiene dos caminos y ninguno sirve:

- **Abrir un ticket en la mesa de ayuda:** la mesa de ayuda hace de intermediaria en un problema interno que no le
  corresponde, y se congestiona.
- **Tener un equipo de TI de nivel 2 en cada producto:** los equipos pertenecen a un producto (`Team.productId`), así
  que TI quedaría repetido en cada producto, con sus miembros, sus metas y su bandeja, y vería su trabajo repartido en
  varios lugares sin métricas propias.

Además, una derivación nunca sale de su producto: el agregado tiene un solo `productId` y `ownerTeamId`
(ADR-0066, «Alternativas descartadas»). Y un agente no puede abrir un ticket desde el panel: los tickets nacen del
widget, del correo, de la API o del importador (`TicketSource`: `WEB`, `EMAIL`, `API`).

## Decisión

### 1. El servicio transversal es un producto
TI se crea como cualquier otro producto: su equipo de nivel 1 es quien trabaja y responde las solicitudes, con sus
propios temas, estados, flujo, metas de SLA, automatizaciones y bandeja. No cambia ninguna regla de los productos: la
regla de oro 1 aplica igual, y el «cliente» de un ticket de TI es la persona de la organización que lo pidió.

La configuración del producto gana una opción, **«Recibe solicitudes internas»** (apagada por defecto). Solo los
productos que la tienen encendida aparecen como destino en el punto 2. Un producto puede recibir solicitudes internas y
también tickets de clientes: las dos cosas son independientes.

### 2. Abrir una solicitud interna desde un ticket
Un ticket muestra la acción **«Abrir solicitud a otro producto»**. La usa cualquier agente que lee el ticket (ADR-0063) y
que no está en un ticket `CLOSED` o `DISCARDED`. El caso de uso nuevo `OpenInternalRequest`:

- recibe el ticket de origen, el producto destino, un asunto, una descripción y, opcionalmente, un tema activo del
  producto destino;
- rechaza un destino que no recibe solicitudes internas, que es el mismo producto del ticket de origen o que no existe
  (`INTERNAL_REQUEST_TARGET_NOT_AVAILABLE`, 422);
- abre en el producto destino un ticket cuyo **solicitante es el ticket de origen**, no una persona. Lo muestra como
  «IMP-214 · Implementaciones» y, al lado, quién es su interlocutor ahora (punto 5). El contacto del agente que la abrió,
  resuelto por su correo verificado con la cadena de ADR-0032, queda solo como dato de quién la abrió;
- guarda el origen `TicketSource.INTERNAL` y registra la **dependencia** del punto 3, todo en la misma unidad de trabajo.

Un ticket `INTERNAL` no aparece en las vistas del cliente (widget y API de clientes) y no recibe mensajes por ellas,
aunque el producto destino tenga su widget: solo el interlocutor le escribe, desde el panel (punto 5).

Para elegir el destino, `GET /v1/internal-request-targets` lista los productos de la organización que reciben
solicitudes internas, con su nombre y sus temas activos, aunque el agente no tenga un rol en ellos. Lo usa cualquier
agente activo.

**Datos mínimos (regla de oro 7):** el ticket nuevo no copia mensajes, notas, adjuntos ni datos del cliente del ticket
de origen. Lleva solo lo que escribe el agente y la referencia al ticket de origen. Si TI necesita contexto, el agente
lo escribe en la descripción.

> Modificado por [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §1: el ticket nuevo copia la
> conversación pública, las notas elegidas y sus adjuntos; reemplaza «Datos mínimos».

### 3. La dependencia y el bloqueo débil
Una **dependencia** une un ticket de origen con un ticket de otro producto que nació del punto 2. Guarda los dos ids,
los dos productos, quién la abrió y cuándo se abrió y cuándo se resolvió. Está **abierta** mientras el ticket
dependiente no está en una categoría `SOLVED`, `CLOSED` o `DISCARDED`, y vuelve a abrirse si ese ticket se reabre.

- **Bloqueo débil en el caso de uso, no en la interfaz (regla de oro 9):** el cambio de estado de un ticket de origen a
  una categoría `SOLVED` o `CLOSED` (un flujo propio puede tener una arista directa a `CLOSED`) con dependencias abiertas
  se rechaza con `TICKET_HAS_OPEN_DEPENDENCIES` (409), con la lista de
  dependencias abiertas, salvo que el comando traiga la confirmación explícita (`confirmOpenDependencies: true`). Con la
  confirmación, el cambio se aplica y el evento y la entrada del historial registran que se resolvió con dependencias
  abiertas y cuáles eran.
- **Lo ya resuelto se cierra sin confirmar** (decisión del dueño del producto, 2026-11-13): el paso de una categoría
  `SOLVED` a `CLOSED` no vuelve a pedir la confirmación, así que una automatización que cierra los tickets resueltos
  sigue funcionando. La confirmación se pide al entrar a `SOLVED`, o a `CLOSED` desde una categoría abierta.
- **En el panel:** el cambio de estado muestra un aviso con las dependencias abiertas y una casilla «Resolver de todas
  formas» que hay que marcar para continuar.
- **Edición masiva y automatizaciones:** no confirman por nadie. Un ticket con dependencias abiertas queda sin cambiar,
  con el motivo `TICKET_HAS_OPEN_DEPENDENCIES` en el resultado de la edición masiva (ADR-0084) o en el historial de la
  regla (ADR-0085 §4).
- **Slack** no puede mostrar la confirmación: un cambio de estado desde Slack con dependencias abiertas se rechaza con
  un mensaje que remite al panel.
- **Descartar** el ticket de origen no está bloqueado: un ticket descartado no se resolvió, y sus dependencias siguen
  su curso en el otro producto.
- **No es un validador del flujo:** la comprobación está en el caso de uso del cambio de estado, no entre los
  validadores que configura un flujo (ADR-0027), que siguen siendo solo de derivaciones.
- **No es la regla de oro 6:** esa regla sigue rigiendo solo las derivaciones, que bloquean sin excepción.
- **Aviso:** cuando una dependencia se resuelve, se avisa al agente asignado del ticket de origen, y si no tiene, a quien
  la abrió (`INTERNAL_REQUEST_RESOLVED`, la campana y sus canales de notificación). Este aviso y el del punto 5 apuntan
  al ticket de origen, que es el que su destinatario puede leer.

### 4. Qué ve cada lado
- **El ticket de origen** muestra sus dependencias: número, producto destino, estado por categoría y fechas. Quien no lee
  el ticket dependiente ve solo el número y el producto.
- **El ticket dependiente** muestra que nació de otro ticket: número y producto. Su contenido se muestra solo a quien
  también lee el ticket de origen (ADR-0063); el resto del equipo de TI no ve nada del ticket de origen.

> Modificado por [ADR-0147](0147-cliente-original-en-las-solicitudes-internas.md): el ticket dependiente muestra el nombre y
> la empresa del cliente del ticket de origen, en la cabecera y en la bandeja, a todo el que lo lee.

> Modificado por [ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md) §2: el ticket dependiente
> muestra, a todo el que lo lee, si el ticket de origen se resolvió, se cerró o se descartó, y cuándo; su historial lo
> registra y su asignado, o si no tiene, su equipo dueño, recibe un aviso.

### 5. La conversación entre los dos lados
Una solicitud interna no es una derivación: no tiene notas de derivación ni `AWAITING_INFORMATION` (ADR-0056). Lo que
cumple ese papel es la conversación del ticket dependiente, que ya existe:

- **El interlocutor es el asignado actual del ticket de origen.** Si el ticket no tiene asignado, lo es quien abrió la
  solicitud. Se calcula en cada momento, no se guarda: si el ticket de origen se reasigna, el hilo con TI pasa a la nueva
  persona sin hacer nada más.
- **TI pide información** con una respuesta pública al solicitante (`ReplyToCustomer`, regla de oro 1), y pone el ticket
  en un estado de la categoría que espera al solicitante, como con cualquier cliente.
- **La respuesta de TI se entrega en el panel, no por correo:** cuando se entrega (`ReplyDelivered`, regla de oro 4),
  queda en la pestaña de la dependencia del ticket de origen y el interlocutor recibe el aviso personal
  `INTERNAL_REQUEST_REPLIED` en la campana y sus canales de notificación. Como todo aviso, lleva tipo, ticket, número y
  producto, nunca el texto (regla de oro 7). No se envía correo: un correo iría a una persona fija y se perdería con una
  reasignación.
- **El ticket de origen muestra el estado** de cada dependencia por categoría, así quien trabaja el ticket ve «esperando
  respuesta» sin abrir nada.
- **El interlocutor responde desde el panel:** la actividad del ticket de origen tiene una pestaña por dependencia, junto a
  la del cliente, con la conversación pública del ticket dependiente (nunca sus notas internas, regla de oro 2) y un
  compositor. El caso de uso nuevo
  `ReplyToInternalRequest` agrega el mensaje como mensaje del solicitante en el ticket dependiente, firmado por el agente
  que lo escribió, y si el ticket esperaba al solicitante, dispara la misma transición que la respuesta de un cliente.
  Solo lo usa el interlocutor actual; cualquier otro recibe `INTERNAL_REQUEST_REPLY_NOT_ALLOWED` (403). Todo queda en el
  mismo ticket dependiente: nunca se abre un ticket nuevo por responder.
- **Ese compositor nunca le escribe al cliente del ticket de origen:** está en la pestaña de la dependencia, separado del
  compositor de respuesta y de notas, que quedan en la pestaña «Cliente», y dice a quién va («Mensaje a TI · el cliente
  no lo ve»).
  `ReplyToInternalRequest` escribe solo en el ticket dependiente y no tiene acceso al puerto de salida hacia el cliente,
  así que la regla de oro 1 no cambia: lo que se escribe ahí le llega a TI, no al cliente.
- **Los demás agentes del ticket de origen** leen esa conversación pero no escriben en ella. Para que responda otra
  persona, se reasigna el ticket de origen.

> Modificado por [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §2: las dependencias mueven el
> estado del ticket de origen como las derivaciones (ADR-0055 §5).

### 6. Métricas
La dependencia no es un nivel: los niveles y sus metas siguen siendo los tramos de una derivación dentro de un producto
(ADR-0019). TI mide su trabajo con sus propias métricas de producto. El producto de origen gana dos indicadores
derivados de las dependencias, junto a los reportes por nivel cuando estos existan:

- tickets que dependieron de otro producto, en total y por producto destino;
- tiempo esperando a otro producto, en total y por producto destino. El total es el tiempo con al menos una dependencia
  abierta; el de cada producto destino es el tiempo con al menos una dependencia abierta hacia ese producto. Cuando un
  ticket espera a dos productos a la vez, ese tramo cuenta en los dos, así que la suma por producto puede superar el
  total.

### 7. API, eventos y auditoría
- `GET /v1/internal-request-targets` lista los productos destino (punto 2).
- `POST /v1/tickets/:ticketId/internal-requests` abre la solicitud y responde el id y el número del ticket nuevo.
- `GET /v1/tickets/:ticketId/dependencies` lista las dependencias de un ticket con lo que el punto 4 permite ver.
- `POST /v1/tickets/:ticketId/dependencies/:dependentTicketId/messages` es la respuesta del interlocutor (punto 5).
- El cambio de estado acepta `confirmOpenDependencies`.
- Eventos: `InternalRequestOpened` (origen, dependiente, productos y actor, solo por id) y el registro de la confirmación
  en `TicketStatusChanged`. Cada uno con su entrada de auditoría.

### 8. Fuera de este ADR
- Abrir una solicitud interna desde Slack (ADR-0033 sigue en estado Propuesta).
- Abrir un ticket en nombre de un cliente: el solicitante aquí es siempre el ticket de origen.
- Una vista «Mis solicitudes» en el panel que junte todas las solicitudes del agente; mientras no exista, cada una se
  sigue desde su ticket de origen (punto 5).
- El widget compartido de la organización que deriva al producto según lo que elige el cliente, que tendrá su propio
  ADR.

## Consecuencias
- Los servicios transversales tienen un solo lugar de trabajo y métricas propias, y la mesa de ayuda no hace de
  intermediaria en problemas internos.
- Un agente puede abrir tickets desde el panel por primera vez, con `TicketSource.INTERNAL` como origen nuevo.
- Aparecen un agregado o colección de dependencias, dos casos de uso (`OpenInternalRequest`, `ReplyToInternalRequest`),
  cuatro endpoints, un evento, dos tipos de aviso (`INTERNAL_REQUEST_REPLIED`, `INTERNAL_REQUEST_RESOLVED`), una opción
  del producto y tres errores (`INTERNAL_REQUEST_TARGET_NOT_AVAILABLE`, `TICKET_HAS_OPEN_DEPENDENCIES`, `INTERNAL_REQUEST_REPLY_NOT_ALLOWED`).
- El cambio de estado de un ticket pasa a consultar sus dependencias abiertas, además de sus derivaciones.
- Hay que actualizar [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md) y [08](../08-roadmap.md) cuando se
  implemente.

## Actualización (2026-11-13): lo construido
Detalles de la implementación que precisan lo decidido arriba sin cambiarlo, y lo que quedó pendiente.

- **Opción del producto** (§1): `receivesInternalRequests` en `GET`/`PUT /v1/products/:productId/internal-requests`, en el
  panel en «Equipos › General». Solo un producto activo es destino.
- **El solicitante** (§2): el ticket dependiente guarda como contacto el del agente que abrió la solicitud, resuelto por
  su correo antes de la unidad de trabajo; un agente sin correo recibe 422 `INVALID_TICKET_DATA`. El panel muestra como
  solicitante el ticket de origen y el interlocutor. No se abre desde un ticket en triage.
- **El bloqueo débil** (§3) vive en `TransitionTicket`; un ticket dependiente que no se puede leer no bloquea, y uno en
  triage cuenta como abierto. El 409 lista `{ ticketId, number, productId }`.
- **Seguimiento de la dependencia** (§3): `TrackTicketDependency` lee el ticket dependiente como está al recibir cualquier
  evento suyo, así que un evento repetido o fuera de orden converge. El historial del ticket de origen registra
  `INTERNAL_REQUEST_OPENED`, `INTERNAL_REQUEST_RESOLVED` e `INTERNAL_REQUEST_REOPENED`.
- **Lo que ve cada lado** (§4): `GET /v1/tickets/:ticketId/dependency-origin` le dice al ticket dependiente de dónde
  nació. La conversación de cada pestaña trae los últimos 100 mensajes públicos y, del otro producto, solo las respuestas
  enviadas. No trae las copias del ticket de origen que tomó la solicitud ([ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §1).
- **Los adjuntos de la conversación** (§5, 2026-12-01): cada mensaje de la pestaña trae sus archivos con la misma regla
  con que el cliente lee los de su ticket (ADR-0049 §4): nunca uno derivado ni uno que el antivirus retiene. Las imágenes
  intercaladas se ven en su lugar y el resto queda como archivo para descargar. Los descarga cualquier agente que lee el
  ticket de origen, tenga o no un rol en el otro producto, por
  `GET /v1/tickets/:ticketId/dependencies/:dependentTicketId/attachments/:attachmentId`: solo los archivos de los mensajes
  que la pestaña muestra (públicos, de las respuestas del otro producto solo las enviadas, nunca de una copia del
  ticket de origen), con las mismas cabeceras de toda descarga.
- **La firma** (§5): `Message.writtenByAgentId` guarda quién escribió un mensaje del solicitante desde el ticket de origen;
  `ticketing.customer-message-added` lo lleva opcional.
- **Métricas** (§6): la proyección `ticket_dependency_facts` de `analytics`, alimentada por los tres eventos de la
  dependencia, y `GET /v1/products/:productId/internal-request-metrics`, con el periodo y el acceso del informe de
  satisfacción (ADR-0089 §3). En el panel es la tarjeta «Solicitudes a otros productos» del «Informe de satisfacción»,
  porque los reportes por nivel todavía no existen. Una dependencia abierta espera hasta ahora; todo se recorta al
  periodo.
- **Las pestañas** (§4, §5): la actividad del ticket de origen tiene la pestaña «Cliente» y una por solicitud, con su
  número y «Espera» cuando el ticket dependiente espera a este lado; abre con una banda que dice producto, asunto, quién
  la abrió y que el cliente no la ve, con el estado como sello. La pestaña elegida queda en la dirección
  (`#internal-request-<id>`) y los avisos abren la que espera a este lado. Al costado, la sección «Solicitudes a otros
  productos · n» lleva a cada pestaña: chips en el panel lateral y un índice de filas en la vista ampliada.
- **Eventos** (§7): además de `ticketing.internal-request-opened` hay `ticketing.ticket-dependency-resolved` y
  `ticketing.ticket-dependency-reopened`, todos con ids solamente.

Brechas conocidas:

- La firma de un mensaje que escribió un interlocutor anterior de otro producto cae al nombre del contacto del
  solicitante, no al del agente.
- No hay una prueba de Playwright del flujo completo; lo cubren las pruebas de la API de extremo a extremo y las de
  componentes del panel.
- Un correo entrante que apunta por número a un ticket `INTERNAL` se rechaza (no se guarda).
- El aviso `INTERNAL_REQUEST_RESOLVED` puede llegarle a quien resolvió la solicitud, cuando es también el interlocutor.

## Alternativas descartadas
- **Equipo de TI de nivel 2 en cada producto:** conserva intactos los reportes por nivel, pero repite el equipo en cada
  producto y reparte el trabajo de TI en varias bandejas.
- **Derivar entre productos:** rompe el agregado de la derivación (un solo `productId` y `ownerTeamId`), las metas por
  nivel y los equipos, que son del producto (ADR-0066).
- **Abrir el ticket en la mesa de ayuda:** congestiona a la mesa de ayuda con problemas internos que no le corresponden.
- **Bloqueo fuerte, como la regla de oro 6:** un ticket de TI olvidado o lento dejaría el ticket de origen sin poder
  resolverse aunque el problema ya esté resuelto por otro camino.
- **Solo un vínculo de referencia, sin bloqueo:** se olvidaría resolver primero lo que depende de otro equipo, y la
  métrica de tiempo esperando perdería su sentido.
- **Copiar el contexto del ticket de origen al ticket nuevo:** filtraría a otro equipo los datos y mensajes del cliente
  (regla de oro 7).
  > Modificado por [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §1: se copia, con el modelo de
  > ADR-0095 §4, porque el otro equipo trabaja dentro de Tasuke Desk; el correo y el teléfono del cliente no se muestran.
