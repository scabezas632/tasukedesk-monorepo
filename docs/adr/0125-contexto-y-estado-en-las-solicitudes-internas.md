# ADR-0125: Contexto copiado en las solicitudes internas y estado por turnos con otros equipos

- Estado: Aceptada (2026-11-30)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-30. Al abrir una solicitud interna se copia el contexto del ticket de
  origen con el mismo modelo que al mover un ticket (ADR-0095 §4); las solicitudes internas mueven el estado del ticket
  de origen igual que las derivaciones (ADR-0055 §5); en los dos casos, el ticket de origen pasa a un estado con un rol
  nuevo, «Información solicitada», cuando el otro lado espera a la mesa de ayuda, y vuelve a «En revisión interna»
  cuando la mesa responde.
- Fecha: 2026-11-30
- Modifica: [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) §2 («Datos mínimos»), §5 y la alternativa
  descartada «Copiar el contexto del ticket de origen al ticket nuevo»;
  [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §4 (pedir información y responder ya mueven el ticket) y §5
  (la ventana también cuenta las dependencias); [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (un cuarto rol
  de sincronización) y [ADR-0020](0020-valores-iniciales-de-un-producto.md) (estado y aristas sembrados);
  [03 Modelo de dominio](../03-modelo-de-dominio.md) (derivación: «El
  estado del ticket no cambia»), que se actualiza al implementar
- Relacionada con: [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover un ticket y su copia de mensajes),
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) §4 (ventana de derivación),
  [ADR-0118](0118-campos-personalizados-del-ticket.md) §11 (herencia de campos al mover),
  [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (avisos de la derivación)

## Contexto

Una solicitud interna (ADR-0110) abre un ticket en otro producto (por ejemplo «TI») desde un ticket de la mesa de ayuda.
Hoy tiene dos límites que el piloto reporta como problemas:

1. **El ticket nuevo no lleva contexto.** ADR-0110 §2 decidió que no copia mensajes, notas, adjuntos ni datos del
   cliente, y el diálogo lo dice: «No se copian mensajes, notas, adjuntos ni datos del cliente». El agente tiene que
   reescribir el caso en la descripción. La razón citada fue la regla de oro 7, pero esa regla trata lo que Tasuke Desk
   compone para las **integraciones** (Slack, Linear, clientes MCP); el equipo del otro producto trabaja dentro de Tasuke
   Desk, en la misma organización. Mover un ticket (ADR-0095 §4) ya copia la conversación pública, las notas elegidas y
   los adjuntos, pero descarta el ticket de origen, y aquí los dos tickets tienen que seguir vivos.
2. **El ticket de origen no cambia cuando el otro producto avanza.** Cuando TI responde o resuelve, solo llega el aviso
   personal `INTERNAL_REQUEST_REPLIED` o `INTERNAL_REQUEST_RESOLVED` (ADR-0110 §3 y §5), que recibe una sola persona.
   En la bandeja, el ticket de origen sigue en el mismo estado y el resto de la mesa de ayuda no sabe que tiene algo
   pendiente. Con una derivación, en cambio, el ticket pasa a «En revisión interna» mientras está abierta y a «Pendiente
   de comunicar» o «En progreso» cuando se cierra (ADR-0055 §5).

## Decisión

### 1. Lo que se copia al abrir la solicitud
`OpenInternalRequest` copia el contexto del ticket de origen al ticket nuevo con el modelo de ADR-0095 §4, en la misma
unidad de trabajo:

- **Conversación pública:** los mensajes `PUBLIC` del cliente y las respuestas públicas del origen que ya salieron
  (`deliveryStatus` `SENT`), en su orden y con su instante original. No se copian las respuestas `SCHEDULED`, `SENDING`,
  `FAILED` ni `CANCELLED`.
- **Notas internas elegidas:** el comando acepta `noteIds` opcional, con las mismas reglas de ADR-0095 §4: solo notas
  `INTERNAL` del ticket de origen escritas por un agente, hasta 50, y cualquier otro id es 422 `VALIDATION_FAILED`.
  Sin `noteIds` no se copia ninguna. La copia sigue siendo `INTERNAL` (regla de oro 2).
- **Adjuntos** de esos mensajes y notas, copiados como adjuntos propios del ticket nuevo por la tarea del scheduler de
  ADR-0095 §4, que se reutiliza. Mientras se copian, el panel los muestra como «copiando».
- **Campos personalizados:** se heredan como al mover (ADR-0118 §11). **Etiquetas:** no se copian, porque son del
  catálogo del origen (ADR-0091).
- Cada copia lleva `copiedFrom: { ticketId, messageId }` y el panel la muestra como «copiado de ABC-77». **Una copia no
  es un mensaje nuevo ni una entrega:** se crea con el mismo método que usa ADR-0095, sin eventos. No programa ni envía
  nada (reglas de oro 1 y 4), no fija la primera respuesta del SLA, no dispara automatizaciones ni avisos y no llega a
  Slack, al correo, a Linear ni a otra integración.
- La descripción que escribe el agente sigue siendo el primer mensaje del solicitante, después de las copias.

**Lo que no cambia:**
- El solicitante sigue siendo el ticket de origen y su interlocutor (ADR-0110 §2 y §5). El contacto del cliente no
  pasa a ser contacto del ticket nuevo.
- **Datos de contacto del cliente:** en el ticket nuevo, una copia escrita por el cliente muestra su nombre, pero nunca
  su correo ni su teléfono, igual que en lo que ve un especialista de una derivación (ADR-0055 §6). El texto de los
  mensajes se copia tal cual. Desde [ADR-0147](0147-cliente-original-en-las-solicitudes-internas.md), la cabecera y la
  bandeja muestran también su nombre y su empresa.
- La pestaña de la dependencia en el ticket de origen (ADR-0110 §5) no muestra las copias: esa conversación ya está en
  la pestaña «Cliente». Muestra solo lo que se escribe en la solicitud.

**En el panel:** el diálogo «Abrir solicitud a otro producto» reemplaza el texto «No se copian mensajes, notas, adjuntos
ni datos del cliente» por uno que diga qué se copia (la conversación pública, las notas marcadas y sus adjuntos) y que el
correo y el teléfono del cliente no se muestran. Agrega la lista de notas para marcar, con la misma advertencia del
diálogo de mover: revisar que no nombren derivaciones ni equipos de este producto.

### 2. El estado del ticket de origen se mueve como con una derivación
Las dependencias abiertas cuentan como derivaciones abiertas para la **ventana** de ADR-0053 §4 y para los movimientos de
ADR-0055 §5:

- Una dependencia está abierta según ADR-0110 §3: mientras el ticket dependiente no está en una categoría `SOLVED`,
  `CLOSED` o `DISCARDED`.
- **Al abrirse la primera de la ventana**, sea una derivación o una dependencia (al abrir la solicitud, o al reabrirse
  el ticket dependiente), el ticket de origen pasa al estado con el rol `INTERNAL_REVIEW` («En revisión interna»).
  Abrir otra o recibir una respuesta intermedia no lo mueve.
- **Al cerrarse la última de la ventana:**
  - si **alguna** derivación de la ventana se resolvió, o **alguna** dependencia terminó en `SOLVED` o `CLOSED`, pasa
    al estado con el rol `PENDING_COMMUNICATION` («Pendiente de comunicar»);
  - si todas se devolvieron o se descartaron (dependiente en `DISCARDED`), pasa al estado con el rol `REOPEN`
    («En progreso»).
- **Mientras la ventana sigue abierta**, el ticket de origen se mueve según de quién es el turno (§3).
- Son **transiciones del sistema** (actor `SYSTEM`), con las mismas reglas de ADR-0055 §5: no pasan por las aristas,
  las condiciones ni los validadores del flujo. Los estados se buscan por rol (regla de oro 5) y se registran con
  `ticketing.ticket-status-changed` y su entrada de auditoría. Si la versión del flujo no tiene la transición, el ticket
  se mueve igual y queda un aviso en el log, solo con ids.
- **Sin movimiento** si el ticket de origen está en una categoría `SOLVED`, `CLOSED` o `DISCARDED`. Ningún movimiento
  lleva a `SOLVED` (regla de oro 6). El bloqueo débil de ADR-0110 §3 no cambia: resolver el origen con dependencias
  abiertas sigue pidiendo `confirmOpenDependencies`.
- El movimiento lo dispara el seguimiento existente de la dependencia (`TrackTicketDependency`), que ya lee el ticket
  dependiente en cada evento suyo. Converge igual ante eventos repetidos o fuera de orden, y comparte con las
  derivaciones el cálculo de la ventana, para que los dos tipos se combinen en una sola ventana.

### 3. El turno: cuando el otro lado espera a la mesa de ayuda
Esto vale para las derivaciones y para las solicitudes internas (decisión del dueño del producto, 2026-11-30), y se
calcula sobre los elementos abiertos de la ventana. Un elemento **espera a la mesa de ayuda** cuando:

- es una derivación en `AWAITING_INFORMATION` (el especialista pidió información, ADR-0055 §4), o
- es una dependencia cuyo ticket dependiente está en la categoría `WAITING_CUSTOMER`, porque TI le respondió al
  solicitante y espera su respuesta (ADR-0110 §5).

Los movimientos son:

- **Le toca a la mesa de ayuda:** cuando pasa a haber al menos un elemento que la espera, el ticket de origen pasa del
  estado con el rol `INTERNAL_REVIEW` al estado con el rol nuevo `INFORMATION_REQUESTED` («Información solicitada», §4).
- **Le toca de nuevo al otro lado:** cuando ya no queda ningún elemento que la espere y la ventana sigue abierta, pasa
  del estado con el rol `INFORMATION_REQUESTED` al estado con el rol `INTERNAL_REVIEW`.
- Si la ventana se cierra mientras el ticket está en «Información solicitada» (por ejemplo, TI descarta su ticket o
  Tecnología devuelve la derivación sin esperar la respuesta), aplica el cierre de §2. Esto ocurre cuando la mesa de ayuda responde a
  la derivación (`ProvideEscalationInformation`, que la vuelve a `IN_PROGRESS` o a `PENDING`) o cuando el interlocutor
  responde a la solicitud (`ReplyToInternalRequest`, que saca al dependiente de `WAITING_CUSTOMER`).
- **Solo desde el estado que puso el sistema:** cada movimiento parte únicamente del rol indicado. Si mientras tanto un
  agente o la conversación movieron el ticket (por ejemplo, la mesa de ayuda le preguntó al cliente y el ticket espera
  al cliente), el ticket no se mueve. Así el sistema no pisa el trabajo de la mesa de ayuda.
- **No se mueve por cada mensaje:** un mensaje de TI que no deja el ticket dependiente en `WAITING_CUSTOMER`, o una nota
  en una derivación, no cambia el turno. El aviso `INTERNAL_REQUEST_REPLIED` (ADR-0110 §5) y los avisos de ADR-0056 §2
  siguen como están.
- Son transiciones del sistema con las mismas reglas de §2: actor `SYSTEM`, estados buscados por rol, sin aristas ni
  validadores del flujo, con evento y auditoría, sin movimiento desde `SOLVED`, `CLOSED` o `DISCARDED`, y nunca hacia
  `SOLVED`.
- El movimiento lo dispara el cambio del elemento: los eventos de entrada y salida de `AWAITING_INFORMATION` que ya
  existen (ADR-0055 §8) y el seguimiento de la dependencia. Se recalcula el turno de toda la ventana, no solo el del
  elemento que cambió, así que converge con varias derivaciones y solicitudes abiertas a la vez.

### 4. El rol nuevo `INFORMATION_REQUESTED`
«En progreso» (`REOPEN`) no sirve para el turno, porque también es el estado de un ticket con todas sus derivaciones
devueltas, el de un ticket reabierto por el cliente (ADR-0035) y el que pone un agente que trabaja el caso. En la
bandeja no se distinguiría «otro equipo te preguntó algo» de «alguien lo está trabajando» (decisión del dueño del
producto, 2026-11-30).

- **Cuarto rol de sincronización**, junto a `INTERNAL_REVIEW`, `PENDING_COMMUNICATION` y `REOPEN` (ADR-0027, ADR-0035).
  Tiene las mismas reglas: exactamente un estado activo con el rol por catálogo, no se archiva, lo asigna solo la semilla
  (o la migración del §5) y se busca por rol, nunca por nombre (regla de oro 5).
- **Estado sembrado:** «Información solicitada», categoría `OPEN`. El reloj del SLA corre, porque la mesa de ayuda tiene
  que actuar, igual que en «Pendiente de comunicar». El cliente ve «En curso», como con cualquier estado `OPEN`.
- **Flujo sembrado** (ADR-0020): agrega las aristas de «Información solicitada» a «En progreso» y a los estados `SOLVED`,
  para que un agente pueda sacarlo a mano. Las entradas y salidas del sistema (§3) no necesitan aristas.
- **Contrato:** el valor nuevo se suma al enum del rol de sincronización en `packages/contracts`, el OpenAPI y el SDK,
  y al filtro por rol de la bandeja (`ticket-list-filters.ts`).

### 5. Datos existentes
Staging tiene datos del piloto, así que hace falta una **migración hacia adelante** que corre antes de que el código
nuevo cargue los catálogos (un catálogo sin un estado por rol no se carga):

- agrega a cada catálogo de producto el estado «Información solicitada» con el rol nuevo. Si ya existe un estado activo
  con ese nombre, usa el nombre «Información solicitada (sistema)»;
- no publica versiones nuevas del flujo. Un ticket con una versión anterior no tiene aristas desde el estado nuevo:
  sale de él con los movimientos del sistema (§3 y §2), y en cuanto un administrador publica una versión, puede agregar
  las aristas;
- no reescribe estados pasados. Una derivación o dependencia que ya esperaba a la mesa de ayuda al desplegar no mueve
  el ticket hasta su próximo cambio. Una dependencia que ya estaba abierta aplica el cierre de §2 cuando se cierra.

## Consecuencias

- TI recibe el caso completo sin que el agente lo reescriba, y el ticket de origen sigue vivo, a diferencia de cuando
  se mueve.
- La bandeja de la mesa de ayuda muestra por estado qué tickets esperan a otro equipo o producto («En revisión
  interna»), cuáles tienen una pregunta suya por contestar («Información solicitada») y cuáles ya tienen respuesta para comunicar
  («Pendiente de comunicar»), sin depender del aviso a una sola persona. El otro producto ya lo veía en su propio ticket
  (ADR-0110 §5).
- Las derivaciones cambian de comportamiento: pedir información ya no deja el ticket quieto.
- El equipo del otro producto ve mensajes del cliente y las notas que el agente eligió. Se mantienen tres límites: no ve
  el correo ni el teléfono del cliente, las notas cruzan solo si el agente las marca, y nada de lo copiado sale por una
  integración.
- Las métricas de ADR-0110 §6 no cambian. El tiempo «En revisión interna» del ticket de origen ahora incluye también las
  solicitudes internas.

## Alternativas descartadas

- **Mover el ticket en lugar de abrir una solicitud:** ya copia el contexto, pero descarta el origen y deja a la mesa de
  ayuda sin el caso del cliente.
- **Copiar todas las notas internas por defecto:** una nota puede nombrar derivaciones o equipos que el otro producto no
  tiene. Que cada nota cruce lo decide quien conoce el caso, como en ADR-0095.
- **Mover el ticket de origen con cada mensaje del otro lado:** un mensaje que solo informa movería el ticket sin que
  la mesa de ayuda tenga nada que hacer. El turno (§3) se basa en si el otro lado espera algo.
- **Hacerlo con automatizaciones (ADR-0085):** una regla solo actúa sobre el ticket que la dispara y dentro de su
  producto (§5), no hay disparadores de dependencias y cada producto podría apagarla. El estado por turnos tiene que
  valer siempre para que los dos lados lo vean, igual que el movimiento de ADR-0055 §5, que es fijo.
- **Usar «En progreso» (`REOPEN`) para el turno:** evita la migración, pero es ambiguo en la bandeja, los filtros y las
  métricas (§4).
- **Una marca visual en la fila de la bandeja en lugar de un estado:** más barata, pero el estado seguiría siendo
  ambiguo para los filtros, las métricas de tiempo por estado y las automatizaciones.
- **Un rol propio para las solicitudes internas, distinto del de las derivaciones:** para la mesa de ayuda el turno es
  el mismo, venga de otro equipo o de otro producto.
