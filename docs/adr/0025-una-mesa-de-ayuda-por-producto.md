# ADR-0025: Una mesa de ayuda por producto, con el camino preparado para varias

- Estado: Aceptada (precisa ADR-0003, ADR-0019 y ADR-0020)
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (el equipo de nivel 1 «Mesa de ayuda» que `CreateProduct` siembra y la membresía de quien crea el producto),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (el asignado es cualquier agente activo del producto, no solo del `ownerTeamId`; ver tickets ya no pide el equipo)
- Fecha: 2026-10-03

## Contexto
ADR-0019 permite varios equipos por nivel y ADR-0020 dejó abierto cuántos equipos de nivel 1
(mesa de ayuda) puede tener un producto. La regla de oro 1 exige pertenecer a "la mesa de ayuda
dueña del ticket", y el modelo guardaba un `teamId` en el ticket sin precisar si era el equipo
dueño o el asignado. Hoy cada producto necesita una sola mesa de ayuda, pero a futuro podría haber
varias (por país, idioma o segmento). Conviene fijar la regla actual y dejar el modelo de modo que
habilitar varias no obligue a migrar tickets ni a reescribir políticas.

## Decisión

### Regla actual
Cada producto tiene **exactamente un** equipo de nivel 1. El contexto `products` impone la
invariante al crear un equipo (`CreateTeam`) y al cambiar su nivel (`ChangeTeamLevel`): un segundo
equipo de nivel 1 en el mismo producto se rechaza con un `DomainError` tipado
(`HelpDeskAlreadyExistsError`, código `HELP_DESK_ALREADY_EXISTS`, 409) devuelto como `Result`.
Un equipo de nivel 1 que es dueño de tickets no puede cambiar a otro nivel
(`TeamOwnsTicketsError`, `TEAM_OWNS_TICKETS`, 409). Los equipos de nivel 2 o superior no tienen
límite (ADR-0019). La condición "producto listo para recibir tickets" de ADR-0020 se precisa:
tiene un equipo de nivel 1.

### Equipo dueño explícito en el ticket
Todo ticket de producto guarda `ownerTeamId`: el equipo de nivel 1 que es dueño de la relación
con el cliente (regla de oro 1).
- Se fija en `OpenTicket`, tomando el equipo de nivel 1 del producto resuelto, o en
  `TriageTicket`, que recibe el producto y resuelve igual su equipo de nivel 1. Un ticket en
  triage no tiene `productId` ni `ownerTeamId`.
- Reemplaza al campo `teamId` del modelo anterior, que ya designaba a la mesa de ayuda (las
  derivaciones son otro agregado con su propio equipo destino). No se mantienen los dos campos.
  `assigneeId` no cambia: es el agente asignado y debe pertenecer a `ownerTeamId`.
- La resolución "producto → equipo de nivel 1" ocurre en un único puerto de aplicación
  (`HelpDeskResolver`), usado solo al abrir o clasificar. Es el único punto que cambiará cuando
  haya varios equipos.
- `ownerTeamId` no cambia durante la vida del ticket. Transferir un ticket entre mesas de ayuda
  es un caso de uso futuro, no implementado.

### Políticas
Las políticas que dependen de la mesa de ayuda (`ReplyToCustomer`, regla de oro 1;
`DiscardTicket` y `RestoreDiscardedTicket`, ADR-0024; lectura de tickets para `AGENT`,
ADR-0017) comprueban la pertenencia del actor al `ownerTeamId` del ticket. Nunca buscan "la mesa
de ayuda del producto". Así no cambian cuando se admitan varias.

### Futuro (no implementado)
Habilitar varias mesas de ayuda por producto consistiría solo en:
1. Relajar la invariante de `products` (varios equipos de nivel 1 por producto).
2. Agregar una regla de enrutamiento por fuente de ingreso: clave de widget, API key o casilla de
   correo podrían llevar, además del producto, un equipo de nivel 1 destino. Sin destino, o con
   producto ambiguo, se definiría un equipo por defecto o se usaría triage.
3. Cambiar `HelpDeskResolver` para aplicar esa regla.

`triageTeamId` (ADR-0018) apunta a un equipo de nivel 1 y no cambia.
> Nota (ADR-0051): ya no existe `triageTeamId`; atiende triage cualquier agente con equipo.

## Consecuencias
- Un ticket indica sin ambigüedad qué mesa de ayuda es su dueña; no hay que migrar datos al
  admitir varias.
- La invariante de un solo equipo de nivel 1 vive en `products` y es fácil de relajar; las
  políticas ya trabajan con el equipo del ticket.
- Con una sola mesa de ayuda, `ownerTeamId` es redundante con el producto; se acepta ese costo
  mínimo a cambio del camino preparado.
- `PRODUCT_ADMIN` no puede reclasificar a otro nivel la mesa de ayuda mientras tenga tickets, lo
  que evita tickets con un dueño que ya no es de nivel 1.
- Queda sin definir cómo se desactiva o archiva un equipo de nivel 1 con tickets abiertos.
- Los índices de tickets por equipo usan `ownerTeamId`.

## Alternativas consideradas
- **Varios equipos de nivel 1 desde ya:** exige definir enrutamiento por fuente, reasignación entre
  mesas de ayuda y criterios de visibilidad sin un caso real que los guíe.
- **No guardar el equipo y deducirlo del producto:** más simple, pero obligaría a migrar tickets y
  a reescribir las políticas al admitir varias mesas de ayuda.
- **Mantener `teamId` junto a `ownerTeamId` (dueño y asignado):** el ticket no tiene un equipo
  asignado distinto del dueño, porque los especialistas trabajan en derivaciones; duplicaría un
  dato sin función.
- **Dejar abierta la cuestión:** mantiene políticas y pruebas sin una regla verificable.
