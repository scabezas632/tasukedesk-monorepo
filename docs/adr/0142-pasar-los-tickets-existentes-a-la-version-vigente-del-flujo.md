# ADR-0142: Pasar los tickets existentes a la versión vigente del flujo

- Estado: Aceptada (2026-12-11)
- Implementación: Pendiente (aceptada el 2026-12-11, en implementación)
- Decidida por: el dueño del producto preguntó el 2026-12-09 por «una mejora para hacer
  retroactivo el cambio de flujos en los tickets existentes» y pidió dejarla escrita como propuesta. Entre el 2026-12-09
  y el 2026-12-11 eligió que pasar los tickets se ofrezca al publicar y después desde la lista de versiones (§3), que
  entren también los resueltos (§2), que el administrador elija el destino de un estado sin salida, de cualquier
  categoría salvo entrar a `SOLVED` o `CLOSED` desde otra (§4), y que esos cambios de estado no disparen reglas de
  automatización (§6). Lo aceptó el 2026-12-11.
- Fecha: 2026-12-09
- Modifica a: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (un ticket deja de conservar siempre la versión
  con la que nació; responde la mitad de la pregunta que dejó abierta: cómo salen los tickets de un estado archivado),
  [ADR-0088](0088-editor-visual-del-flujo-estilo-pizarra.md) (publicar ofrece pasar los tickets)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (quién configura el flujo),
  [ADR-0018](0018-triage-y-numeracion.md) (el ticket que sale de triage toma la versión vigente),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría),
  [ADR-0024](0024-descarte-de-tickets.md) (restaurar un descartado),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (reapertura sin aristas),
  [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) (lo que ve el cliente),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes por categoría),
  [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (destinos del kanban),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (actividad del ticket),
  [ADR-0084](0084-edicion-masiva-de-tickets.md) (acciones en bloque),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (reglas que reaccionan a un cambio de estado),
  [ADR-0114](0114-tiempo-en-cada-estado.md) (tiempo en cada estado),
  [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) (estados con rol de sincronización)

## Contexto

Cada ticket de producto guarda su estado (`statusId`), la categoría de ese estado y el número de la versión del flujo con
la que opera. Las versiones son documentos inmutables: publicar una versión nueva no toca ningún ticket
(ADR-0027). El panel lo dice al editar el flujo: «Cada cambio publica una versión nueva: las anteriores no se tocan y cada
ticket sigue con la versión con la que nació.»

Un ticket toma la versión vigente solo en tres momentos: cuando se crea (por cualquier canal, también al dividir, al
mover a otro producto o al importar), cuando sale de triage (ADR-0018) y cuando se restaura un descartado cuyo estado se
archivó (ADR-0024). Después, ningún método del agregado cambia su versión.

Eso tiene dos efectos que el administrador del producto no ve venir:

1. **Un cambio del flujo no llega a los tickets que ya existen.** Si agrega una arista (por ejemplo «Esperando cliente →
   Resuelto»), los agentes no la ven en los tickets anteriores: el menú del ticket, el kanban, las acciones en bloque, las
   reglas y Slack ofrecen las aristas de la versión de cada ticket. La 0.15.0, con «Información solicitada» (ADR-0125), ya
   lo mostró: un ticket con una versión anterior no tenía aristas desde ese estado, y la salida documentada fue publicar
   una versión nueva, que solo usan los tickets creados después.
2. **Un estado que se saca del flujo deja tickets sin salida.** Un estado se archiva solo cuando la versión vigente ya no
   lo referencia (ADR-0027), pero los tickets que están en él siguen ahí con su versión vieja. ADR-0027 dejó abierto
   cómo se migran; [11](../11-oportunidades-y-paridad.md) lo lista como pendiente.

## Decisión

### 1. Qué es pasar un ticket a la versión vigente

Pasar un ticket a la versión vigente cambia el número de versión que guarda, y su estado solo cuando necesita un
destino (§4). El asignado, el equipo dueño, la prioridad y las derivaciones no cambian.

Su estado se conserva cuando sigue teniendo salida en la versión vigente: hay al menos una arista que sale de él, o
tiene un rol de sincronización (`INTERNAL_REVIEW`, `PENDING_COMMUNICATION`, `REOPEN`, `INFORMATION_REQUESTED`), que el
sistema mueve sin aristas (ADR-0035, ADR-0125). Si no tiene salida, o está archivado, el ticket necesita un estado de
destino (§4).

Solo se pasa a la versión **vigente** del producto, y nunca a una versión menor que la que el ticket ya tiene.

### 2. Qué tickets

Los tickets del producto con una versión menor que la vigente que no estén en un estado de categoría `CLOSED`
(inmutables) ni descartados. Los resueltos (`SOLVED`) entran: su versión decide si un agente puede reabrirlos o
cerrarlos a mano. Los de triage no tienen versión.

Un ticket descartado conserva la regla de ADR-0024: al restaurarse vuelve con la versión que tenía, o con la vigente si
su estado se archivó. Si vuelve con una versión anterior, la próxima pasada lo alcanza.

### 3. Cuándo se ofrece

Al publicar una versión, si hay tickets en versiones anteriores, el panel ofrece pasarlos en el mismo paso. Si el
administrador elige «Ahora no», la acción queda en la lista de versiones, sobre la versión vigente, mientras queden
tickets por pasar. Pasar tickets es siempre una acción explícita: publicar sin elegirla no cambia ningún ticket, como
hoy.

### 4. Estados sin salida en la versión vigente

Antes de empezar, el panel muestra cuántos tickets se van a pasar y qué estados necesitan destino: los que tienen
tickets y no tienen salida en la versión vigente (§1), archivados incluidos, con cuántos tickets hay en cada uno.

El administrador elige un destino para cada uno: un estado activo con salida en la versión vigente, de cualquier
categoría, con dos límites:

- Nunca un estado de categoría `CLOSED`: un ticket cerrado es inmutable, y cerrar no es parte de cambiar de versión.
- Un estado de categoría `SOLVED` solo cuando el de origen también es `SOLVED`. Pasar de versión no resuelve tickets;
  para eso está la acción en bloque de ADR-0084. Aun así, ese destino se comprueba por ticket con el validador
  `NO_OPEN_ESCALATIONS` (regla de oro 6): un ticket que no lo cumple se queda en su versión y se informa (§5).

Siempre hay al menos un destino posible: el estado con el rol `REOPEN` (ADR-0035), que es de categoría `OPEN` y tiene
salida por su rol.

Un destino de otra categoría cambia la etapa del ticket, con los mismos efectos que cualquier cambio de estado a esa
categoría: los relojes de SLA se pausan o se reanudan según la categoría nueva (ADR-0058), y lo que ve el cliente puede
cambiar (ADR-0043). Un ticket resuelto que va a un estado no resuelto vuelve a estar abierto.

Sin un destino para cada estado que lo necesita, la pasada no empieza.

### 5. Cómo corre

La pasada es una tarea en segundo plano del programador de Mongo (`scheduled_tasks`), con el patrón de
`UnassignDeactivatedAgentTickets`:

- Recorre los tickets del producto con una versión menor que la de destino en páginas de 100, con un tope de páginas
  por ejecución; si no termina, se vuelve a programar.
- Cada ticket es su propia unidad de trabajo, con concurrencia optimista sobre el agregado. Si otro cambio le gana, se
  recarga y se reintenta hasta tres veces; después se informa.
- Es idempotente por estado: un ticket que ya tiene la versión de destino, o una mayor, se salta. Volver a correrla no
  repite nada.
- Hay una sola pasada en curso por producto. Si mientras corre se publica otra versión, la pasada termina la página en
  curso y queda reemplazada: los tickets ya pasados quedan en la versión a la que llegaron, y la versión nueva ofrece su
  propia pasada.
- Un registro de la pasada guarda la versión de destino, los destinos elegidos, quién la pidió, su estado (`RUNNING`,
  `COMPLETED`, `SUPERSEDED`) y cuántos tickets pasaron, cuántos cambiaron de estado y cuáles no se pudieron pasar, con su
  motivo (hasta 100, con el total).

Un ticket que no se pudo pasar sigue funcionando con su versión, como hoy.

### 6. Qué registra y a quién le avisa

- Cada ticket que pasa registra `ticketing.ticket-workflow-version-changed` con `ticketId`, `productId`, `from`, `to` y
  el id de la pasada: solo ids y números (regla de oro 7). La actividad del ticket lo muestra.
- Un ticket que además cambia de estado registra `ticketing.ticket-status-changed` como cualquier otro, con el actor
  `SYSTEM` y el motivo `workflow-migration`, y la correlación de la pasada. Slack, Linear, la actividad y el tiempo en
  cada estado (ADR-0114) lo reciben como cualquier otro cambio.
- Las reglas de automatización (ADR-0085) **no** reaccionan a esos cambios de estado, igual que hoy no reaccionan a los
  que causa una regla: una pasada sobre cientos de tickets no debe disparar cientos de avisos al cliente ni de acciones.
- El cliente no recibe nada. La pasada no pasa por ningún puerto hacia el cliente (regla de oro 1).
- Pedir una pasada queda en la auditoría con el actor, el producto, la versión de destino y los destinos elegidos (ids).

### 7. Quién

El mismo permiso que publicar una versión: `PRODUCT_ADMIN` del producto (ADR-0017), comprobado en el caso de uso (regla
de oro 9). El caso de uso vive en `ticketing`, que es dueño de los tickets, y lee la versión vigente por el puerto que ya
usa (`WorkflowDirectory`).

### 8. API

- `GET /v1/products/:productId/ticket-migrations/preview`: para la versión vigente, cuántos tickets se pasarían y los
  estados que necesitan destino, cada uno con su categoría y su cantidad de tickets.
- `POST /v1/products/:productId/ticket-migrations` con `{ toVersion, statusMapping: [{ fromStatusId, toStatusId }] }`:
  202 con el id de la pasada. `toVersion` cumple el papel de `basedOnVersion` al publicar: si ya no es la vigente, la
  misma respuesta 409 `CONCURRENT_MODIFICATION`. Una pasada en curso en el producto es 409
  `TICKET_MIGRATION_IN_PROGRESS`. Un estado que necesita destino y no lo tiene es 422 `STATUS_MAPPING_REQUIRED` (con
  sus ids); un destino que no cumple §4 es 422 `INVALID_STATUS_MAPPING` (con el id y el motivo).
- `GET /v1/products/:productId/ticket-migrations/:migrationId`: el estado y los totales de la pasada, y los tickets que
  no se pudieron pasar.

Todas responden errores como Problem Details (RFC 9457). El SDK se regenera.

### 9. En el panel

- Al publicar en el editor del flujo (lista o pizarra, ADR-0088), si la vista previa trae tickets, un diálogo los cuenta,
  pide un destino por cada estado que lo necesita y ofrece «Pasar los tickets» y «Ahora no». Si un destino es de otra
  categoría, el diálogo dice cuántos tickets cambian de categoría y que eso puede cambiar su SLA y lo que ve el cliente.
- En la lista de versiones, la versión vigente ofrece la misma acción mientras queden tickets en versiones anteriores y
  no haya una pasada en curso.
- Mientras corre, la lista muestra el avance; al terminar, el resultado con los tickets que no se pudieron pasar, cada
  uno con su número y un enlace.
- El texto del editor deja de decir que cada ticket sigue siempre con la versión con la que nació.

Los textos van por claves i18n, en español neutro.

## Alternativas consideradas

- **Que el ticket lea siempre la versión vigente (sin versión por ticket):** más simple, pero cualquier cambio del flujo
  llega a todos los tickets sin que nadie lo elija, y sacar un estado deja sin salida, en ese instante, a todos los que
  están en él.
- **Reescribir la versión anterior:** rompe la inmutabilidad de ADR-0027 y la historia de qué reglas aplicaban.
- **Una migración de operación (script en el despliegue):** obliga a una versión de Tasuke Desk por cada cambio del
  flujo de un producto. Configurar el flujo es del administrador del producto, no de quien despliega.
- **Pasar los tickets de a uno desde el menú del ticket:** útil para un caso suelto, pero no resuelve cientos de tickets.
  Queda fuera de alcance.
- **Pasar los tickets siempre al publicar, sin preguntar:** cambia tickets sin que el administrador lo elija en cada
  publicación. **Ofrecerlo solo como acción aparte:** quien publica no se entera de que quedaron tickets atrás.
- **Dejar fuera los resueltos:** un resuelto también usa su versión, para reabrirlo o cerrarlo a mano.
- **Destinos solo de la misma categoría:** no toca el SLA ni lo que ve el cliente, pero si se saca un estado y la
  versión nueva no tiene otro de su categoría, obliga a mover sus tickets a mano antes de la pasada. **Sin destino:**
  esos tickets se quedarían en la versión anterior, que es justo lo que se quiere resolver.
- **Que las reglas reaccionen a la pasada:** una regla que avisa al cliente en cada cambio de estado mandaría un aviso
  por cada ticket movido.

## Consecuencias

- Un cambio del flujo puede llegar a los tickets que ya existen, y sacar un estado deja de dejar tickets sin salida.
- Las versiones anteriores siguen existiendo: las usan los tickets cerrados, los descartados y los que no se pudieron
  pasar.
- Un ticket que cambia de estado en la pasada vuelve a contar su tiempo en el estado desde ese momento (ADR-0114), y las
  reglas por tiempo (ADR-0085) también: cada hora buscan los tickets que llevan más que su umbral en el estado que
  miran, así que un ticket que la pasada movió de estado vuelve a esperar el umbral entero, como si un agente lo hubiera
  movido. Un ticket que conserva su estado no cambia nada para ellas.
- Que las reglas no reaccionen a la pasada (§6) se aplica a las reglas por evento. Olvidar una regla por tiempo que ya se
  aplicó y dejó de cumplirse lo hace otro consumidor del mismo evento (`RearmTimeRules`), que sigue recibiendo los
  cambios de la pasada.
- Un destino de otra categoría cambia el SLA del ticket y puede cambiar lo que ve el cliente sin que nadie le escriba:
  la pasada no le escribe y las reglas no reaccionan. Lo decide el administrador, y el diálogo se lo advierte (§9).
- Hace falta encontrar rápido los tickets de un producto con una versión menor que una dada; puede pedir un índice nuevo
  sobre `tickets`.
- Al implementarlo hay que actualizar ADR-0027, [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md),
  [05](../05-flujos.md) y el pendiente de [11](../11-oportunidades-y-paridad.md).
- La otra mitad de la pregunta de ADR-0027, cómo se reasigna un rol de sincronización, sigue abierta.

## Fuera de alcance

- Reasignar un rol de sincronización a otro estado (la otra mitad de la pregunta de ADR-0027).
- Pasar un solo ticket desde su menú.
- Volver a una versión anterior: se publica una versión nueva igual a la anterior y se pasan los tickets a ella.
- Cambiar tickets de categoría en bloque: es la acción `SET_STATUS_CATEGORY` de ADR-0084.
