# ADR-0006: Trabajo programado con scheduler en Mongo, no con delays del broker

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
El envío diferido, los timers de SLA y el cierre automático requieren ejecutar trabajo en
el futuro. La empresa usa RabbitMQ, que no tiene delays nativos.

## Decisión
Colección `scheduled_tasks` con `runAt`; un scheduler consulta cada pocos segundos y
reclama tareas con actualización condicional atómica. RabbitMQ se usa solo para trabajo
no temporal.

## Consecuencias
Cancelar es un cambio de estado en Mongo; varias réplicas sin duplicados; un único
mecanismo para todo lo temporal. Precisión de segundos, suficiente para el caso.

## Alternativas consideradas
Plugin delayed-message-exchange (mensajes diferidos no replicados entre nodos);
TTL + dead letter (múltiples colas por duración, cancelación compleja); BullMQ (agrega Redis).
