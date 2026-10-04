# ADR-0007: RabbitMQ como broker de mensajería

- Estado: Aceptada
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
