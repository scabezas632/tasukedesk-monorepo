# ADR-0041: Vínculo de empresa hecho desde el ticket

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-08
- Modifica a: [ADR-0034](0034-nucleo-de-tickets.md) §5 (la instantánea del contacto no cambia), solo para el campo de la empresa
- Relacionada con: [ADR-0032](0032-contactos-resolucion-y-administracion.md) (quién administra el vínculo de un contacto), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría por ids), [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo)

## Contexto
[ADR-0034](0034-nucleo-de-tickets.md) §5 hace que el ticket guarde, al abrirse, una instantánea del contacto (`contact.companyId` y, bajo `pii`, nombre y correo) para que la historia no
cambie cuando cambia el contacto. [ADR-0032](0032-contactos-resolucion-y-administracion.md) permite que el `PRODUCT_ADMIN` de un producto que conoce a un contacto lo vincule a una
empresa (el cliente de un proveedor de correo gratuito no se resuelve por dominio, así que se vincula uno por uno). Con la regla de la instantánea, vincular a un cliente a su
empresa no cambiaba nada en sus tickets abiertos: la bandeja seguía mostrando «sin empresa» en los tickets que el administrador estaba mirando justo para arreglarlo. La
empresa es un id, no un dato personal, y para un ticket que sigue abierto la pregunta útil es a qué empresa pertenece el cliente ahora.

## Decisión

### 1. Qué cambia de ADR-0034
La instantánea del contacto sigue siendo una instantánea, salvo el campo `contact.companyId` **mientras el ticket está abierto**: cuando un `PRODUCT_ADMIN` vincula (o desvincula)
al cliente de un ticket **desde ese ticket**, la empresa de la instantánea de ese ticket pasa a ser la nueva. El nombre y el correo de la instantánea no cambian nunca. Un vínculo
hecho por la ruta del contacto de ADR-0032 (`PUT /v1/products/{productId}/contacts/{contactId}/company`) sigue como estaba: cambia al contacto y no reescribe ningún ticket.

### 2. Ruta nueva en `ticketing`
- `PUT /v1/tickets/{id}/customer-company`, cuerpo estricto `{ companyId: uuid | null, includeOtherOpenTickets?: boolean }`, 204. El cliente es el del ticket: el cuerpo nunca nombra
  un contacto (es un dato personal). Hace tres cosas en **una sola transacción**: vincula al contacto, actualiza la instantánea de este ticket y, solo con
  `includeOtherOpenTickets: true`, la de los demás tickets abiertos de ese cliente en el producto.
- `GET /v1/tickets/{id}/customer-open-tickets` → `{ count }`: cuántos **otros** tickets abiertos tiene el cliente en el producto entre los que el agente puede ver. Solo un número: ni
  ids ni números de ticket. El panel lo usa para decir «Juan tiene 3 tickets abiertos más» y ofrecer, sin marcar, «Vincular también esos tickets a <empresa>». Con cero no pregunta nada.
- **Abierto** es un ticket en un flujo de trabajo cuya categoría de estado no es `SOLVED` ni `CLOSED`, y que no está descartado. Los tickets resueltos, cerrados y descartados no se
  reescriben nunca. Los tickets de otro cliente o de otro producto tampoco.
- **Quién**: el `PRODUCT_ADMIN` del producto del ticket (la regla de ADR-0032 para el vínculo del contacto), que ve todos los tickets del producto. Quien ve el ticket y no es
  administrador recibe 403 `CUSTOMER_COMPANY_LINK_NOT_ALLOWED` (también en el conteo); quien no ve el ticket, 404; una empresa que no existe, 404 `COMPANY_NOT_FOUND`. La visibilidad
  forma parte de la consulta de los otros tickets (el alcance de `GET /v1/tickets`), no es un filtro posterior.
- Si el ticket desde el que se actúa está `CLOSED` o descartado (inmutable), el contacto se vincula y ese ticket no se reescribe; si está `SOLVED`, se actualiza (el administrador
  actúa desde él y puede reabrirse). Vincular la empresa que el ticket ya tiene no escribe nada en el ticket.
- **Desvincular** (`companyId: null`) actualiza solo el ticket desde el que se hace. Los demás conservan la empresa que tenían: desvincular corrige un vínculo equivocado y no hay una
  pregunta simétrica que valga la pena hacer. Pedir `includeOtherOpenTickets` junto con `null` es 422 `INVALID_TICKET_DATA` (`includeOtherOpenTickets`).

### 3. Diseño entre contextos
`contacts` no importa `ticketing` ni al revés. `ticketing` define el puerto `ContactCompanyLinker` y `contacts` lo implementa con su caso de uso `LinkContactToCompany` (las
invariantes del contacto y su auditoría se quedan allí), traduciendo sus errores. Se eligió un caso de uso de `ticketing` que llama al puerto, y no un evento ni una llamada del
BFF después del vínculo, por tres razones: el vínculo y las instantáneas deben ser atómicos (con un evento la bandeja quedaría un rato inconsistente y con dos llamadas del panel una
podría fallar a medias); la decisión de reescribir los otros tickets es del administrador y viaja en la misma petición; y la autorización se decide en un solo caso de uso, no en el BFF.
El puerto se une a la transacción en curso, así que un fallo en cualquier ticket deshace también el vínculo del contacto.

### 4. Eventos y auditoría
Cada ticket reescrito emite `ticketing.ticket-company-changed` con `ticketId`, `productId`, `from` y `to` (empresas por id, `null` si no hay). Nunca el nombre de la empresa ni nada
del cliente. Queda en la auditoría por ids (las claves `from` y `to` ya se auditan). El vínculo del contacto sigue emitiendo `contacts.contact-company-changed`.

## Consecuencias
- Vincular a un cliente desde un ticket ya no deja la bandeja desactualizada, y el administrador decide si el cambio alcanza a los demás tickets abiertos.
- Un cliente con muchos tickets abiertos se recorre por páginas de 100 ids dentro de la misma transacción; no hay tope, porque el número de tickets abiertos de una persona en un
  producto es pequeño. Si dejara de serlo, el recorrido pasaría a un trabajo programado con su propio estado.
- La ruta del contacto de ADR-0032 no cambia y el SDK solo crece (`/v1` solo agrega).

## Alternativas consideradas
- **Un evento `contact-company-changed` que reescribe las instantáneas:** asíncrono, sin la decisión del administrador sobre los otros tickets y con la autorización repartida.
- **Que el BFF llame a la ruta del contacto y luego a una ruta de tickets:** dos llamadas no atómicas, y el BFF no debe decidir reglas.
- **Reescribir siempre todos los tickets, abiertos o no:** altera la historia de tickets resueltos y cerrados, que es lo que la instantánea protegía.
- **Desvincular también a los demás tickets:** un vínculo equivocado se corrige donde se ve; arrastrar a los demás sin avisar es más sorpresa que ayuda.
