# ADR-0075: Registro idempotente de hechos en el outbox

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto, 2026-10-21
- Fecha: 2026-10-21
- Complementa: [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (el outbox y la auditoría: un hecho que se registra
  con clave se escribe una sola vez)
- Relacionada con: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§5, §6: avisos de las metas por nivel),
  [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (§5: los avisos de nivel se registran como hechos para
  republicar el App Home), [ADR-0006](0006-scheduler-en-mongo.md) (las tareas agendadas se reintentan)

## Contexto
La tarea agendada `escalations.level-sla-notice` (ADR-0058 §5, §6) avisa en la campana que el reloj de un tramo de una
derivación está en riesgo o vencido. Desde ADR-0074 §5 además registra el hecho `escalations.level-sla-at-risk` o
`escalations.level-sla-breached` en el outbox con `EventRecorder`, para que el App Home de Slack se republique.

El hecho y los avisos no pueden escribirse en una misma unidad de trabajo: los avisos los guarda el contexto de
notificaciones por su cuenta. Por eso la tarea registra **primero el hecho** y después avisa (tarea T15 del App Home): si
el outbox no está disponible, nadie recibe un aviso sin su hecho. El precio de ese orden es que, si un aviso falla después
del hecho, el programador reintenta la tarea y cada reintento registra **otro** hecho. Los avisos no se repiten (cada uno
tiene su clave de origen), pero la auditoría, que guarda todos los eventos que recibe, queda con una fila por intento.

El outbox no tenía cómo evitarlo:

- `AggregateWriter.record` inserta las filas con `insertMany` y no reconoce duplicados.
- El `_id` de la fila es el id del evento, un UUIDv7 nuevo en cada intento (`DomainContext.nextId`).
- Un id de evento fijo haría fallar el reintento con un error de clave duplicada (E11000), y la tarea nunca terminaría.

Opciones consideradas:

1. **Aceptar los duplicados.** No cambia nada, pero la auditoría muestra un aviso de SLA por cada reintento, y cualquier
   consumidor futuro de estos hechos debe tolerarlos.
2. **Avisar primero y registrar después.** Un solo hecho por aviso en el caso normal, pero si el outbox falla después de
   avisar el hecho se pierde y el App Home no se republica: justo lo que T15 evitó.
3. **Registro idempotente en el outbox.** Quien puede registrar el mismo hecho más de una vez le da una clave; el outbox lo
   escribe la primera vez y omite los siguientes. Mantiene el orden de T15 y deja un solo hecho.

## Decisión
Se elige la opción 3.

1. **Clave opcional al registrar.** `EventRecorder.record(events, { dedupeKey })` acepta una clave de deduplicación para
   **exactamente un** evento, de 1 a 200 caracteres. Sin clave, el comportamiento no cambia: cada llamada registra sus
   eventos. Una clave vacía, demasiado larga o para otra cantidad de eventos es un error del llamador y se rechaza antes de
   escribir nada.
2. **La fila guarda la clave.** La fila del outbox lleva `dedupeKey` solo cuando se registró con una; las filas anteriores y
   todas las demás no tienen el campo. Un índice único **parcial** `{ tenantId: 1, dedupeKey: 1 }`, con
   `partialFilterExpression: { dedupeKey: { $exists: true } }`, garantiza un hecho por clave y organización (empieza por
   `tenantId`, como pide [ADR-0030](0030-workspace-multi-tenant.md) §2).
3. **Repetir es éxito, no error.** Si la organización ya tiene una fila con esa clave, registrar no escribe nada y termina
   bien. La clave se busca primero, dentro de la misma transacción, porque un duplicado rechazado por el índice abortaría la
   transacción y, con ella, la unidad de trabajo que la contiene. Dos registros simultáneos los separa el índice: dentro de
   una transacción el perdedor es un conflicto de escritura transitorio que el driver reintenta (y el reintento encuentra al
   ganador), o un duplicado si el ganador ya confirmó; ese duplicado es el éxito silencioso cuando el registro es toda la
   unidad de trabajo, y se propaga cuando forma parte de otra (ya la abortó).
4. **Ventana.** La deduplicación dura lo que dura la fila: el outbox conserva todas sus filas después de entregarlas, sin TTL
   ni purga (ADR-0021, «Retención»), así que hoy la ventana no tiene fin y cubre de sobra los reintentos del programador. El
   ADR de retención de la Fase 4 deberá conservar la clave (o una lápida) al menos durante la ventana de reintentos de las
   tareas que la usan.

   > **Resuelto por [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §6 (2027-01-01):** los eventos entregados se borran
   > a los 90 días, salvo los que tienen clave, que se conservan. La ventana sigue sin fin.
5. **Avisos de las metas por nivel.** La tarea `escalations.level-sla-notice` registra su hecho con la misma identidad que la
   clave de origen de sus avisos: derivación, tramo, reloj, tipo y tramo de vencimiento. Sigue registrándolo antes de avisar;
   un reintento ya no repite el hecho. Un tramo de vencimiento nuevo (un cambio de prioridad que saca al reloj del riesgo y
   vuelve a entrar) tiene otra clave, así que su hecho se registra, una vez, igual que su aviso.
6. **El adaptador en memoria** cumple el mismo contrato (una prueba de contrato compartida con el outbox de MongoDB).

## Consecuencias
- Cada aviso de nivel deja un solo hecho en el outbox y una sola fila en la auditoría, sin importar cuántas veces se reintente
  la tarea.
- El índice nuevo se construye al arrancar (Mongoose crea los índices del modelo) sobre las filas existentes sin migración:
  ninguna tiene `dedupeKey`, así que ninguna entra al índice parcial.
- Un registro con clave hace una lectura más dentro de su transacción. Los registros sin clave no cambian.
- Los consumidores siguen deduplicando por id de evento (inbox): la clave evita que nazca un segundo hecho, no reemplaza la
  entrega al menos una vez.
- La retención futura del outbox (Fase 4) debe tener en cuenta las claves de deduplicación.

## Alternativas consideradas
- **Aceptar los duplicados** y **avisar primero**: descritas en «Contexto».
- **Id de evento determinista** derivado de la clave: el reintento fallaría con E11000 dentro de la transacción y la tarea
  no terminaría; además el id de evento dejaría de ser un UUIDv7 del generador.
- **Insertar y tratar el E11000 como «ya registrado»** dentro de la transacción: el duplicado aborta la transacción, así que
  no sirve cuando el registro forma parte de una unidad de trabajo mayor.
- **Upsert con `$setOnInsert`** por `{ tenantId, dedupeKey }`: equivalente dentro de una transacción, pero numeraría las
  filas del hilo de un ticket (D32) aunque no se escribieran; buscar primero solo numera lo que se escribe.
