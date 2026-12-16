# ADR-0154: Aviso y disparador cuando termina el ticket de origen de una solicitud interna

- Estado: Aceptada (2026-12-16)
- Implementación: Pendiente (aceptada, sin construir)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-16. Ese día revisó qué pasa con una solicitud interna cuando se cierra
  su ticket de origen y preguntó si la solicitud podía cerrarse automáticamente. Ante la recomendación de dejar esa
  decisión a una regla del producto que recibe la solicitud, pidió dejar escrito el disparador (§3) junto con un aviso en
  el ticket de la solicitud (§2). El mismo día decidió que, si la solicitud no tiene asignado, el aviso personal llegue a su
  equipo dueño (§2), y que el disparador corra cuando el ticket de origen se resuelve, se cierra o se descarta, con una
  condición propia, «Estado del ticket de origen», separada de las condiciones de estado del ticket dependiente (§3, §4).
  Propuso un disparador por cualquier estado del ticket de origen; las categorías abiertas quedaron fuera después de
  revisar que el sistema mueve el ticket de origen entre ellas («Fuera de alcance»). El resto son decisiones técnicas de
  este ADR; la excepción a «sin encadenar» (§3) se le explicó antes de aceptarlo.
- Fecha: 2026-12-16
- Modifica a: [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) §4 (quien no lee el ticket de origen no ve su
  estado) y [ADR-0085](0085-automatizaciones-de-tickets.md) §1 (disparadores), §2 (condiciones), §4 («sin encadenar») y
  §10 (API y panel)
- Relacionada con: [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) §3 (bloqueo débil) y §5 (la conversación),
  [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §2 (estado por turnos),
  [ADR-0147](0147-cliente-original-en-las-solicitudes-internas.md) (el cliente original en la solicitud),
  [ADR-0148](0148-prueba-e-historial-de-las-automatizaciones.md) §4 (probar con un ticket),
  [ADR-0151](0151-disparador-solicitud-interna-abierta.md) (el disparador del otro lado)

## Contexto
Una solicitud interna (ADR-0110) abre un ticket en otro producto, por ejemplo TI, y deja una dependencia entre los dos.
El ticket de origen solo puede resolverse con solicitudes abiertas si el agente lo confirma con «Resolver de todas
formas» (ADR-0110 §3), y descartarlo no está bloqueado. En los dos casos el ticket de la solicitud no cambia: sigue
abierto en el otro producto, como decide ADR-0110 §3.

El problema es que el otro producto no se entera. No recibe ningún aviso, su historial no lo registra y su cabecera
(«Solicitud interna desde {number} · {product} · Responde: {name}») no cambia. El estado del ticket de origen solo lo ve
quien también lee ese ticket (ADR-0110 §4), y en TI casi nadie lo lee. TI puede seguir trabajando en una solicitud que en
su origen ya se dio por terminada.

Cerrar la solicitud automáticamente no es la respuesta (ver «Alternativas descartadas»): el ticket es del otro producto,
y solo ese producto sabe si el trabajo sigue teniendo sentido.

## Decisión

### 1. Cuándo termina el ticket de origen
- **Se resuelve:** entra en una categoría `SOLVED`.
- **Se cierra:** entra en una categoría `CLOSED`, desde una categoría abierta o desde `SOLVED`.
- **Se descarta.**
- Solo cuentan las **solicitudes abiertas en ese momento**: las que tienen un ticket dependiente que no está en `SOLVED`,
  `CLOSED` ni `DISCARDED`. Una solicitud ya resuelta no recibe el aviso ni dispara la regla: si una regla resolvió la
  solicitud cuando el ticket de origen se resolvió, el cierre posterior del origen ya no la alcanza.
- Si el ticket de origen **se reabre** o se restaura, la cabecera del §2 deja de mostrar la marca y el historial lo
  registra. No hay aviso personal ni disparador.
- Los cambios entre categorías abiertas no cuentan (ver «Fuera de alcance»).

### 2. El aviso en el ticket de la solicitud
- **Cabecera:** junto a «Solicitud interna desde {number} · {product} · Responde: {name}», el ticket dependiente muestra
  «Ticket de origen resuelto el {date}», «Ticket de origen cerrado el {date}» o «Ticket de origen descartado el {date}», a
  todo el que lo lee. Se calcula con el estado actual del ticket de origen, así que también aparece en las solicitudes
  cuyo origen terminó antes de este cambio.
- **Historial:** el ticket dependiente registra `ORIGIN_TICKET_RESOLVED`, `ORIGIN_TICKET_CLOSED`,
  `ORIGIN_TICKET_DISCARDED` y `ORIGIN_TICKET_REOPENED`, solo con ids. El panel muestra «El ticket de origen {number} se
  resolvió», «se cerró», «se descartó» o «se reabrió». Solo se registra desde el despliegue, sin completar el pasado.
- **Aviso personal:** `INTERNAL_REQUEST_ORIGIN_ENDED` (la campana y sus canales de notificación) al asignado del ticket
  dependiente, la primera vez que el ticket de origen termina: si se resuelve y después se cierra, avisa una sola vez. Si
  la solicitud no tiene asignado, llega a todos los miembros activos de su equipo dueño, como el aviso de una derivación
  abierta a un equipo; nunca a quien terminó el ticket de origen. El aviso apunta al ticket dependiente, que es el que su
  destinatario lee, y lleva el número y el producto del ticket de origen y en qué estado quedó. Nunca su asunto ni sus
  mensajes.
- **Lo que ve el otro producto:** que el ticket de origen terminó, en cuál de los tres casos y cuándo. No ve el nombre del
  estado en su producto, ni el asunto, ni la conversación. Ninguno de esos datos es del cliente ni es texto escrito por
  personas (regla de oro 7).

### 3. Disparador por evento «Termina el ticket de origen»
- Corre en el **producto del ticket dependiente** y actúa sobre el **ticket dependiente**, una vez por cada solicitud
  abierta del ticket de origen (§1), cada vez que el ticket de origen se resuelve, se cierra o se descarta. Es el lado
  opuesto de ADR-0151, que corre en el producto de origen.
- La condición del §4 elige en cuál de los tres casos actúa la regla; una regla sin ella corre en todos. Un ticket de
  origen que se resuelve y después se cierra la corre dos veces sobre una solicitud que siguió abierta.
- Las demás condiciones son las de siempre, sobre el ticket dependiente: estado, equipo dueño, asignado, etc.
- La regla típica resuelve la solicitud (acción de estado con categoría `SOLVED`) y deja una nota interna. Conviene
  `SOLVED` y no `CLOSED`: si el interlocutor vuelve a escribir, un ticket `SOLVED` se reabre (ADR-0110 §5), y uno `CLOSED`
  ya no acepta mensajes.
- La regla de oro 6 sigue rigiendo: si el ticket dependiente tiene derivaciones abiertas, la acción de estado no se
  aplica, y el historial de la regla lo registra (ADR-0085 §4).
- Ningún producto recibe una regla precreada: cada uno decide si la quiere.
- **Excepción a «sin encadenar»** (ADR-0085 §4): el disparador corre aunque el cambio del ticket de origen lo haya hecho
  una automatización, como «Cerrar los resueltos tras N días» (ADR-0085 §8). Sin esta excepción, «Cerrado» casi nunca se
  cumpliría, porque la mayoría de los cierres los hace esa regla. «Sin encadenar» existe para evitar ciclos, y aquí no se
  puede formar uno: la regla actúa sobre un ticket de otro producto, y un ticket de origen que terminó ya no se mueve
  cuando cambia la solicitud (ADR-0125 §2). Las automatizaciones no resuelven un ticket con solicitudes abiertas
  (ADR-0110 §3), así que en la práctica la excepción alcanza a los cierres.

### 4. Condición «Estado del ticket de origen»
- Compara en qué estado quedó el ticket de origen que disparó la regla: «es» o «no es» «Resuelto», «Cerrado» o
  «Descartado».
- «Resuelto» y «Cerrado» son las categorías `SOLVED` y `CLOSED`, nunca un estado concreto: los estados son de cada
  producto, y una regla de un producto no nombra los de otro (regla de oro 5).
- Es una condición propia, separada de las condiciones de estado, que siguen mirando el ticket dependiente. Esta mira el
  ticket de origen.
- Solo se puede usar con el disparador «Termina el ticket de origen». En otra regla, guardarla da 422
  `INVALID_AUTOMATION_RULE` con `field: conditions`.

### 5. Sin aviso al cliente
Una regla con «Termina el ticket de origen» no puede enviar un aviso al cliente: guardarla da 422
`INVALID_AUTOMATION_RULE` con `field: actions`. El solicitante de un ticket dependiente es el contacto del agente que
abrió la solicitud (ADR-0110 §2), no un cliente. Para avisarle a alguien del equipo existe «Avisar a agentes».

### 6. Probar la regla
«Probar con un ticket» supone que el evento acaba de ocurrir (ADR-0148 §4). Para este disparador también hay que saber
en qué estado quedó el ticket de origen: la prueba acepta `originState` y el panel muestra «Estado del ticket de origen»
con «Resuelto», «Cerrado» y «Descartado». Sin ese dato, la condición del §4 no se cumple, ni con «es» ni con «no es». Con
un ticket que no nació de una solicitud interna, la prueba indica que el disparador nunca corre sobre él.

### 7. API y panel
- El disparador es `{ "type": "EVENT", "event": "ORIGIN_TICKET_ENDED" }`. En el panel se llama «Termina el ticket de
  origen», va en el grupo «Otro producto» y su descripción (ADR-0151 §6) es «Cuando se resuelve, se cierra o se descarta
  el ticket desde el que se abrió esta solicitud interna».
- La condición es `{ "field": "ORIGIN_TICKET_STATE", "operator": "IS" | "IS_NOT", "value": "SOLVED" | "CLOSED" | "DISCARDED" }`.
  En el panel se llama «Estado del ticket de origen» y aparece en la lista solo con ese disparador.
- La prueba acepta `originState` (opcional): `SOLVED`, `CLOSED` o `DISCARDED`.
- La acción «Enviar aviso al cliente» no aparece con ese disparador.
- `GET /v1/tickets/:id/dependency-origin` agrega `origin.ended`:
  `{ "state": "SOLVED" | "CLOSED" | "DISCARDED", "at": "<fecha>" }`, o `null` mientras el ticket de origen no terminó. Lo
  recibe todo el que lee el ticket dependiente.
- Se agregan el tipo de aviso `INTERNAL_REQUEST_ORIGIN_ENDED` y los cuatro hechos del historial del §2.

### 8. Cómo se construye
- Un manejador de los eventos de ciclo de vida del **ticket de origen** (cambio de estado, descarte, reapertura y
  restauración) busca sus dependencias con `listByOriginTicket`. A cada solicitud abierta le registra un evento en el
  agregado `TicketDependency`, solo con ids. El historial, los avisos y las automatizaciones leen ese evento por el
  outbox.
- Como `TrackTicketDependency`, el manejador lee el ticket de origen como está ahora, no el evento que lo despertó. La
  dependencia guarda en qué estado terminó su origen y desde cuándo (un campo nuevo que vale `null` en las dependencias ya
  guardadas, así que no hace falta migración). Con eso, un evento repetido o fuera de orden no registra nada dos veces, y
  el paso de `SOLVED` a `CLOSED` se registra una sola vez.
- El evento lleva al actor que terminó el ticket de origen, para el historial de la regla. Que ese actor sea una
  automatización no impide que el disparador corra (§3).
- La cabecera no necesita ese campo: `GetTicketDependencyOrigin` ya carga el ticket de origen y toma la fecha de su
  estado actual o de su descarte.

## Consecuencias
- Lo que decide ADR-0110 §3 se mantiene: nada cambia el ticket dependiente por su cuenta. Solo lo cambia una regla que
  escribe el producto que lo recibe.
- ADR-0110 §4 se amplía: el otro producto ve si el ticket de origen terminó, en qué estado y cuándo.
- ADR-0085 §4 gana una excepción: un cambio hecho por una automatización en el ticket de origen sí dispara las reglas
  del producto que recibió la solicitud.
- El contrato público crece con un disparador, una condición, un dato de la prueba, un tipo de aviso, cuatro hechos del
  historial y `origin.ended`. Todo se agrega sin cambiar nada existente; un cliente que valida las reglas con la versión
  anterior tiene que aceptar el disparador y la condición nuevos.
- No hay migración: las reglas guardadas no cambian.
- El historial y el aviso personal empiezan a contar desde el despliegue. La cabecera vale también para lo anterior.

## Fuera de alcance
- **Las categorías abiertas del ticket de origen** (`NEW`, `OPEN`, `WAITING_CUSTOMER` y `ON_HOLD`). El sistema mueve el
  ticket de origen entre `ON_HOLD` y `OPEN` cuando cambia la solicitud (ADR-0125 §2: «En revisión interna», «Información
  solicitada», «Pendiente de comunicar», «En progreso»), así que una regla sobre esas categorías reaccionaría sobre todo a
  lo que hizo el propio producto que la recibe, y podría formar un ciclo. A `NEW` el ticket de origen casi nunca vuelve.
  Si aparece un caso real, se agregarían contando solo los cambios hechos por personas.
- Una condición «Producto de origen» para el disparador.
- Avisar al otro producto cuando el ticket de origen se reabre: queda solo en el historial.

## Alternativas descartadas
- **Cerrar o resolver automáticamente el ticket dependiente.** Que el origen termine suele significar que al cliente se
  le dio una salida, no que el problema desapareció: TI puede estar arreglando algo que afecta a otros clientes. Además,
  un `CLOSED` no tiene vuelta atrás: el hilo con TI se pierde si el origen se reabre. Las métricas de TI contarían como
  resuelto un trabajo que nadie resolvió (regla de oro 5), y la regla de oro 6 lo impide si TI tiene derivaciones
  abiertas.
- **Una casilla en «Resolver de todas formas» para resolver también las solicitudes.** Tiene los mismos problemas, y
  además un agente de un producto decidiría sobre el ticket de otro.
- **Un disparador por cualquier estado del ticket de origen** («el ticket de origen pasa a estado X»). Repite en la
  regla los movimientos que la propia solicitud provoca en el ticket de origen (ver «Fuera de alcance»), los estados
  concretos son de cada producto y no se pueden nombrar desde otro (regla de oro 5), y descartar no es un estado.
- **Solo el aviso, sin disparador.** Los productos que sí quieren resolver sus solicitudes al terminar el origen tendrían
  que hacerlo a mano, una por una.
- **Una nota interna del sistema en el ticket dependiente.** Una nota la escribe una persona o una regla. El sistema deja
  un hecho en el historial, y el producto que quiera una nota la agrega con su regla.
