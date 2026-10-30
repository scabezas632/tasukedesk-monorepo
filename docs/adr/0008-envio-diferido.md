# ADR-0008: Envío diferido de respuestas al cliente con opción de deshacer

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Enviar al cliente algo incorrecto no tiene vuelta atrás.

## Decisión
Las respuestas se crean en `SCHEDULED` con una ventana configurable por producto
(0 la desactiva). Solo el autor puede cancelar. Todos los efectos secundarios ocurren en
`ReplyDelivered`. Cancelar y enviar compiten por la misma actualización condicional.

## Consecuencias
Cancelar no requiere revertir nada; el SLA de primera respuesta se mide al envío real.
Las respuestas llegan con la ventana de retraso.

## Alternativas consideradas
Edición o borrado post envío (imposible en correo); confirmación previa (más fricción, no evita el error).
