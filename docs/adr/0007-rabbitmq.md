# ADR-0007: RabbitMQ como broker de mensajería

- Estado: Aceptada
- Implementación: Pendiente (RabbitMQ no está implementado; está previsto para la Fase 2, en el perfil estándar)
- Modificada por: [ADR-0031](0031-perfiles-de-instalacion.md) (RabbitMQ es del perfil estándar)
- Fecha: 2026-10-03

## Contexto
Se necesita distribuir eventos y desacoplar integraciones lentas o con rate limit.

## Decisión
Usar RabbitMQ, estándar de la empresa: outbox + relay, quorum queues, publisher
confirms, DLQ por consumidor y consumidores idempotentes.

## Consecuencias
Se aprovecha infraestructura y conocimiento existentes; entrega al menos una vez obliga a idempotencia.

## Alternativas consideradas
BullMQ/Redis (componente adicional); SQS (fuera del estándar actual).
