# ADR-0003: La mesa de ayuda es dueña de la comunicación con el cliente

- Estado: Aceptada (metas internas refinadas por ADR-0019; equipo dueño explícito en ADR-0025)
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
La mesa de ayuda deriva a Tecnología u Onboarding, y hoy es la mesa de ayuda quien
responde al cliente.

## Decisión
El ticket pertenece a la mesa de ayuda. Los especialistas trabajan en un agregado
`Escalation` separado, vinculable a varios tickets, con su propio flujo y SLA interno.
Solo `ReplyToCustomer` llega al cliente, y su política exige pertenecer a la mesa de
ayuda dueña del ticket, desde cualquier canal.

## Consecuencias
Un solo interlocutor para el cliente; métricas por equipo; un bug puede resolver varios
tickets. Requiere sincronización por eventos entre derivación y ticket.

## Alternativas consideradas
Traspaso completo del ticket al equipo especialista (varios interlocutores, pérdida de visibilidad).
