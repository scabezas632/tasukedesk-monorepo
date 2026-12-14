# ADR-0144: Elegir un estado específico en las automatizaciones

- Estado: Aceptada (2026-12-14)
- Implementación: Pendiente (aceptada el 2026-12-14; en construcción)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-14. Ese día propuso «un adr para añadir el estado en la
  automatizacion», después de revisar un ticket que siguió en pausa cuando el cliente respondió. Después preguntó
  «que pasaría si se elimina o modifica un estado en el flujo?», que responden §4 y §5, y pidió dejarla escrita. También
  eligió que el aviso al publicar cubra las reglas que cambian el estado por categoría (§5) y que haya un aviso al
  guardar una regla que no funcionaría (§4).
- Fecha: 2026-12-14
- Modifica a: [ADR-0085](0085-automatizaciones-de-tickets.md) (§3: una acción nueva, cambiar a un estado
  específico)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (quién configura reglas y flujo),
  [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (estados, archivado y versiones del flujo),
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (§7: lo que ve el cliente en revisión interna),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes por categoría),
  [ADR-0084](0084-edicion-masiva-de-tickets.md) (el cambio de estado por categoría),
  [ADR-0088](0088-editor-visual-del-flujo-estilo-pizarra.md) (publicar el flujo),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (acciones que solo admiten elementos activos),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0115](0115-eliminar-productos-y-temas-sin-tickets.md) (mostrar las reglas afectadas antes de un cambio),
  [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) (estado del ticket con solicitudes abiertas),
  [ADR-0142](0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md) (tickets en versiones anteriores), las
  reglas de oro 5, 6 y 9

**En resumen:** una regla puede llevar el ticket a un estado elegido por el administrador, no solo a una categoría. Si
una regla no puede cambiar el estado, por categoría o específico, el panel lo avisa al guardarla, o antes de publicar
el cambio del flujo que la rompe.

## Contexto

Las condiciones y el disparador por tiempo de una regla ya admiten un estado concreto, por su id (ADR-0085 §1 y §2). La
acción, en cambio, solo cambia la **categoría**: el sistema busca el único estado de esa categoría al que llega un paso
del flujo desde el estado actual. Si hay más de uno, rechaza el cambio con `SEVERAL_TRANSITIONS_TO_CATEGORY`. Esa forma
viene de las acciones en bloque (ADR-0084 §3), donde los tickets elegidos pueden estar en versiones distintas del flujo.

Ese rechazo ocurre con el flujo que trae cada producto. Desde «En revisión interna» salen pasos a «En progreso» y a
«Pendiente de comunicar», los dos de categoría `OPEN`, así que ninguna regla puede sacar un ticket de ahí hacia `OPEN`.

El caso que lo mostró, del 2026-12-09:

1. Un agente le pidió datos al cliente y el ticket pasó a «Esperando cliente».
2. Un minuto después abrió una solicitud interna a otro producto, y el sistema pasó el ticket a «En revisión interna»
   (ADR-0125 §2).
3. El cliente respondió con los datos. Un mensaje del cliente no mueve un ticket de categoría `ON_HOLD`
   ([05](../05-flujos.md), «Estado automático de la conversación»), así que el ticket siguió en pausa.

La regla que el administrador querría escribir («el cliente respondió» y el estado es «En revisión interna» → «En
progreso») hoy se guarda solo con la categoría como destino, y se rechaza en cada ejecución.

## Decisión

### 1. Una acción nueva: cambiar a un estado específico

- La acción guarda el **id** del estado, nunca su nombre (regla de oro 5). Renombrar el estado no cambia la regla.
- Puede ser un estado de cualquier categoría, como en la acción por categoría.
- La acción por categoría sigue existiendo y las reglas guardadas no cambian. Una regla lleva **una sola** acción de
  estado: por categoría o por estado específico.

### 2. Cómo se aplica

Usa el mismo caso de uso que el cambio a mano (`TransitionTicket`), con el actor de la regla. No agrega permisos ni se
salta el flujo.

| Situación del ticket | Resultado |
|---|---|
| Ya está en ese estado | Sin cambios |
| La versión de su flujo tiene un paso sin condiciones hasta ese estado | Cambia de estado |
| Su versión no tiene ese paso | Rechazado (`INVALID_TRANSITION`) |
| El paso exige un rol, un equipo o ser el asignado | Rechazado (`TRANSITION_NOT_ALLOWED`) |
| El estado está archivado | Rechazado (`INVALID_TRANSITION`) |
| El destino es `SOLVED` y hay derivaciones o solicitudes abiertas | Rechazado, como hoy (regla de oro 6, ADR-0110) |

Un rechazo queda en el historial de ejecuciones de la regla y no detiene sus otras acciones ni las demás reglas
(ADR-0085 §4). El cambio cuenta para el tope de cambios automáticos del ticket y no dispara otras reglas.

### 3. Cuándo funciona una acción de estado

Los avisos de §4 y §5 usan el mismo criterio, para las dos acciones de estado: la específica (§1) y la de categoría
(ADR-0085 §3). En una versión del flujo, la acción **funciona desde un estado** cuando:

| Acción | Funciona si desde ese estado |
|---|---|
| Estado específico | hay un paso sin condiciones hasta el estado elegido |
| Por categoría | hay **un solo** paso a un estado de esa categoría, y no tiene condiciones |

Un paso con condiciones es el que exige un rol, un equipo o ser el asignado: las automatizaciones no lo usan.

Se mira desde los **estados de partida** de la regla, que son:

- con un disparador de ticket creado (también al mover o al separar), el estado inicial del producto;
- con los demás, los que admiten el disparador por tiempo y las condiciones de «todas» sobre el estado o la categoría;
- si nada los limita, todos los del flujo.

Los estados que ya cumplen el destino no cuentan. Las condiciones de «alguna» tampoco se tienen en cuenta, así que un
aviso puede nombrar un estado desde el que la regla no se ejecuta en la práctica.

### 4. Al guardar la regla

El estado elegido tiene que ser un estado **activo** del producto de la regla, como ya se exige a los temas y las
etiquetas de una acción (ADR-0091 §5). Si no lo es, 422 `AUTOMATION_RULE_STATUS_UNAVAILABLE`. El panel ofrece solo los
activos.

Además, si en la versión vigente la acción no funciona desde **ningún** estado de partida, el panel lo avisa al guardar
la regla y al encenderla, con el motivo:

| Motivo | Qué sugiere el aviso |
|---|---|
| No hay un paso hasta ese estado o categoría | Agregar el paso al flujo, o elegir otro destino |
| Hay varios pasos a esa categoría | Elegir el estado específico |
| El paso tiene condiciones | Quitarlas del flujo, o elegir otro destino |

Es un aviso y **no impide guardar ni encender**: el administrador puede estar preparando la regla antes de publicar el
flujo. Si la acción funciona desde algunos estados y desde otros no, no avisa: es lo normal en una regla que no filtra
por estado.

Si el estado se archiva después, la regla no se borra ni se apaga: su acción se rechaza (§2), y editarla obliga a elegir
otro. Es un caso acotado: un estado con rol de sincronización («En progreso», «En revisión interna», «Pendiente de
comunicar», «Información solicitada») no se puede archivar, y cualquier otro solo cuando la versión vigente del flujo ya
no lo usa (ADR-0027).

### 5. Al publicar una versión del flujo

Antes de confirmar, el panel muestra las reglas encendidas que **dejarían de cambiar el estado** con la versión nueva.
Es un aviso: no bloquea la publicación ni cambia las reglas.

Una regla aparece si su acción funciona en la versión vigente desde algún estado de partida y en la nueva deja de
funcionar desde él, aunque siga funcionando desde otros. El aviso dice el nombre de la regla, con un enlace, y desde qué
estados deja de funcionar.

**Agregar un paso también rompe una regla por categoría.** Por ejemplo, con la regla «se crea un ticket con prioridad
Urgente → cambiar categoría a Abierto»:

| Versión | Pasos desde «Nuevo» a la categoría «Abierto» | Resultado |
|---|---|---|
| Vigente | «En progreso» | La regla funciona |
| Nueva | «En progreso» y «En análisis» | Se rechaza (`SEVERAL_TRANSITIONS_TO_CATEGORY`) |

El aviso diría que esa regla deja de cambiar el estado desde «Nuevo». Para corregirla alcanza con elegir el estado
específico (§1).

Archivar un estado no necesita un aviso propio: antes hay que publicar una versión que no lo use, y ahí aparece este.

Los tickets que siguen en una versión anterior conservan sus pasos, y la regla sigue funcionando en ellos hasta que se
pasen a la vigente (ADR-0142).

### 6. API, panel y permisos

- **Contrato:** un tipo más en las acciones de una regla, `{ type: 'SET_STATUS', statusId }`. Con otra acción de estado
  en la misma regla, 422 `INVALID_AUTOMATION_RULE`.
- **Comprobación de §4:** `POST /v1/products/:productId/automation-rules/status-check`, con el disparador, las
  condiciones y la acción de estado, dice si la acción funciona en la versión vigente y, si no, el motivo.
- **Comprobación de §5:** `POST /v1/products/:productId/workflow-versions/automation-check`, con los pasos del borrador,
  devuelve las reglas afectadas: id, nombre y los ids de los estados desde los que dejan de funcionar. `products`
  consulta las reglas por un puerto que implementa `automations`, como ya hace al eliminar un tema (ADR-0115 §2).
- Las dos comprobaciones solo leen y comparten el criterio de §3, en un único lugar del código. Si una falla, el panel lo
  dice y se puede guardar o publicar igual. Quien usa la API sin el panel puede llamarlas, pero no está obligado.
- **Permisos:** `PRODUCT_ADMIN` del producto para todo, como hoy (ADR-0017), comprobado en el caso de uso
  (regla de oro 9).
- **Panel:** la acción «Cambiar estado» en el editor de reglas, con los estados agrupados por categoría, el aviso de §4
  en ese editor y el de §5 en el editor del flujo, tanto en la lista como en la pizarra. Los textos van por claves i18n,
  en español neutro.

## Ejemplo

La regla del caso del Contexto, con el flujo que trae cada producto y sin crear estados ni publicar una versión:

| Parte | Valor |
|---|---|
| Disparador | El cliente respondió |
| Condición | Estado es «En revisión interna» |
| Acción | Cambiar estado a «En progreso» |
| Acción opcional | Agregar una etiqueta, para distinguir esos tickets en la bandeja |

Cuando la solicitud interna se resuelve, el sistema pasa el ticket a «Pendiente de comunicar» desde el estado en que
esté, como hoy (ADR-0125 §2).

## Consecuencias

- Un administrador puede resolver el caso del Contexto sin desarrollo, y cada producto decide si lo quiere. La regla
  general no cambia: sin esa automatización, un mensaje del cliente no mueve un ticket en `ON_HOLD`.
- **Un ticket que la regla saca de «En revisión interna» deja de seguir los turnos** de ADR-0125 §3. Si el otro equipo
  pregunta algo mientras el ticket está en «En progreso», no pasa solo a «Información solicitada»: el sistema solo lo
  mueve desde el estado que él puso. El aviso al agente sí llega. Para que vuelva a seguirlos, el agente lo devuelve a
  «En revisión interna».
- Si el producto pausa el SLA en `ON_HOLD`, pasar a «En progreso» reanuda el reloj (ADR-0058).
- El cliente no ve diferencia: los dos estados se le muestran como «En curso» (ADR-0053 §7).
- **El otro equipo sigue sin enterarse de la respuesta del cliente.** La solicitud interna copia la conversación al
  abrirse, y lo que llega después lo tiene que pasar el agente. Esta decisión hace visible el ticket, pero no resuelve
  eso (ver «Fuera de alcance»).
- Un consumidor de la API generado antes de este cambio no conoce la acción `SET_STATUS`. El SDK se regenera.
- No hace falta migrar datos.
- Al implementarla hay que actualizar ADR-0085, [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md),
  [05](../05-flujos.md) («Automatizaciones») y la guía de
  [reglas de automatización](../14-operacion/10-reglas-de-automatizacion.md).

## Alternativas consideradas

- **Cambiar la regla fija: que un mensaje del cliente saque al ticket de `ON_HOLD`.** Se aplicaría a todos los productos
  y a los tickets que un agente pausó a propósito. Limitarla a los que no tienen nada abierto no habría resuelto el caso
  que la motivó, que tenía una solicitud abierta.
- **Que la acción por categoría elija un estado cuando hay varios** (el primero, o el que tiene el rol `REOPEN`). El
  administrador no vería a dónde va el ticket, y agregar un paso al flujo podría cambiar el destino sin aviso.
- **Dejar un solo paso hacia `OPEN` en el flujo.** No pide desarrollo, pero les quita a los agentes salidas que usan a
  mano y solo alcanza a los tickets de la versión nueva.
- **Crear un estado «Cliente respondió».** Sigue siendo posible como configuración de un producto, pero no hace falta
  para el caso y obliga a publicar el flujo y a pasar los tickets.
- **Que la acción ignore el flujo,** como las transiciones del sistema. Una regla podría hacer lo que el flujo le prohíbe
  a un agente.
- **Bloquear la publicación si rompe una regla.** El flujo es la fuente de lo que un ticket puede hacer. Una regla no
  debería impedir cambiarlo.
- **Al publicar, avisar solo cuando la regla no funciona desde ningún estado.** Da menos avisos, pero
  calla los casos parciales, como el ejemplo de §5: la regla seguiría funcionando desde otros estados y fallaría justo en
  los tickets nuevos.
- **Impedir que se guarde una regla que no funciona en la versión vigente.** Obligaría a publicar el flujo primero, y
  mientras tanto los tickets nuevos usarían los pasos nuevos sin la regla.
- **Apagar la regla afectada al publicar.** Los tickets de versiones anteriores todavía pueden usarla, y se perderían sus
  otras acciones.

## Fuera de alcance

- **Avisar al otro equipo cuando el cliente responde** con una solicitud interna o una derivación abierta. Queda
  pendiente de decidir, en su propio ADR.
- El estado específico en las acciones en bloque (ADR-0084): sus tickets pueden estar en versiones distintas del flujo.
- Elegir un estado según una condición dentro de la misma acción: se escriben dos reglas.
