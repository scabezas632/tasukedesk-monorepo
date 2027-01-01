# ADR-0021: Outbox y auditoría desde la Fase 1

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0031](0031-perfiles-de-instalacion.md) (el despachador en proceso es el adaptador del perfil liviano),
  [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (la retención de los eventos y de la auditoría)
- Complementada por: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (la línea de tiempo del ticket es
  el historial de su área «Actividad», con su propia proyección), [ADR-0075](0075-registro-idempotente-de-hechos-en-el-outbox.md)
  (un hecho registrado con clave de deduplicación se escribe una sola vez)
- Fecha: 2026-10-03

## Contexto
La auditoría es un requisito de la Fase 1 (`ticketing`, ADR-0017), pero el outbox, el relay y
RabbitMQ estaban planificados para la Fase 2. Construir la auditoría con un mecanismo propio y
después migrarla duplicaría trabajo y podría perder cambios hechos en el intervalo.

## Decisión

### Outbox desde la Fase 1
- Desde la Fase 1 cada repositorio persiste los eventos de dominio en la colección `outbox` en la
  **misma transacción de Mongo** que el agregado (ADR-0007, skill `outbox-inbox`).
- En la Fase 1 no hay broker. Un despachador en proceso reclama los eventos pendientes con el mismo
  reclamo atómico del relay y los entrega a manejadores locales; el primero es la proyección de
  auditoría. Los manejadores son idempotentes desde el inicio (inbox por consumidor y evento).
- En la Fase 2 el relay publica a RabbitMQ y el manejador de auditoría pasa a ser un consumidor
  más, sin cambiar su lógica.
- **Réplica set desde el día uno**, en desarrollo, CI y producción: las transacciones de Mongo lo
  exigen (ADR-0022).

### Auditoría derivada de los eventos
La auditoría es una **proyección** `audit` (colección `audit_entries`, contexto `audit`) alimentada
por los eventos del outbox, y no la consulta directa del outbox:

- El outbox es una tabla de transporte: sus documentos cambian (estado, intentos, leases) y su
  forma responde al relay. La auditoría es evidencia: solo se agrega, sin actualizar ni borrar.
- La proyección tiene sus propios índices (ticket, derivación, actor, fecha) y su propio ciclo de
  retención y anonimización, independientes del transporte.
- Como los eventos se conservan, la proyección se puede reconstruir y alimentar a otras
  (estadísticas, Fase 4). Con los plazos del [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §6 esto vale
  solo para los eventos que siguen en el outbox: los entregados se borran a los 90 días, así que la auditoría
  anterior no se puede volver a escribir y nunca se borra para reconstruirla.

Cada entrada guarda: tipo de evento, agregado e id, `productId`, actor (`type` e id), fecha
(`occurredAt`), `correlationId` y los hechos del evento (ids, estado anterior y nuevo). Nunca
cuerpos de mensajes ni correo o teléfono del cliente: hereda la regla de los eventos (ids y
hechos, regla de oro 7). El timeline por ticket y derivación se lee de esta proyección.

> Complementado por [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md): la línea de tiempo que ve
> quien atiende un ticket es el historial de su área «Actividad», que se lee de una proyección propia
> (`ticket_activity`), filtrada por quién lee; la auditoría sigue siendo el registro completo e interno.

La auditoría es consistente al final (segundos), pero completa: ningún evento se pierde si el
agregado se confirmó.

### Retención
Los eventos del outbox **no se borran** al publicarse: se retiran el TTL sobre `publishedAt` y
cualquier purga automática. La retención de `outbox` y `audit_entries` queda **pendiente**: se
define en la Fase 4 junto con la anonimización (Ley 21.719, ver doc 07), con un ADR nuevo.
Hasta entonces se conservan íntegros; como solo contienen ids, la anonimización recae en las
colecciones que guardan datos personales (contactos, mensajes e instantánea de contacto del
ticket).

> **Reemplazado por [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §6 (2027-01-01):** un evento entregado se borra
> a los 90 días y la auditoría a los 24 meses, o lo que la organización elija, desde que su administrador guarda los plazos.
> Nunca se borra un evento pendiente, uno que falló ni uno con clave de deduplicación (ADR-0075).

## Consecuencias
- El almacenamiento del outbox crece sin tope hasta que se defina la retención.
- La Fase 2 agrega el relay y RabbitMQ sin tocar los repositorios; los eventos de la Fase 1 ya
  estarán marcados como entregados y no se republicarán.
- La auditoría puede retrasarse unos segundos respecto del cambio; no sirve para decisiones de
  autorización, que leen el agregado.
- Toda concesión o revocación de rol y todo cambio de `platformAdmin` (ADR-0017) quedan auditados
  gracias a que esos agregados también emiten eventos.
- Los eventos deben incluir los datos mínimos que la auditoría necesita (actor, estado anterior y
  nuevo): un evento pobre produce una auditoría pobre.

## Alternativas consideradas
- **Consultar el outbox como log de eventos:** no duplica datos, pero mezcla transporte y
  evidencia, y obliga a que el esquema del outbox sirva a ambos usos.
- **Auditoría escrita por cada caso de uso en la misma transacción:** consistente de inmediato,
  pero cada caso de uso debe acordarse de auditar y se duplican los hechos del evento.
- **Postergar el outbox a la Fase 2 y auditar con otro mecanismo:** obliga a migrar y deja
  cambios de la Fase 1 sin eventos.
- **Change Streams en lugar de polling:** requiere persistir el token de reanudación y un respaldo
  por polling; se mantiene la decisión de la skill `outbox-inbox`.
