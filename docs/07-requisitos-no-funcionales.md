# 07 — Requisitos no funcionales

## Seguridad y autorización

- La autorización vive en los casos de uso (políticas de dominio), no solo en la UI o en
  guards. Aplica igual para panel, Slack, correo, Linear y API.
- Toda escritura tiene un actor identificado; los actores no mapeados se rechazan.
- Verificación de firma en todos los webhooks (Slack, Linear, correo entrante).
- Los permisos se definen por producto, equipo y rol de producto (`AGENT`, `SUPERVISOR`,
  `PRODUCT_ADMIN`), más la marca global `PLATFORM_ADMIN` que no da acceso a tickets
  (ADR-0017).

## Privacidad y datos personales

- **Minimización hacia terceros:** Slack, Linear y notificaciones internas no reciben
  correo ni teléfono del cliente.
- **Retención y anonimización** configurable por producto para tickets cerrados.
- Diseñar desde el inicio considerando la Ley 21.719 de protección de datos personales
  (vigente desde diciembre de 2026): finalidad, minimización, derechos de los titulares
  (acceso, rectificación, supresión) y registro de terceros que procesan datos.
- Adjuntos en almacenamiento privado con URLs prefirmadas y escaneo antivirus.

## Auditoría

Timeline inmutable por ticket y derivación: cambios de estado, asignación, equipo,
prioridad, visibilidad, envíos y cancelaciones, con actor y fecha. Útil como evidencia
para controles de ISO 27001. Se deriva de los eventos de dominio persistidos en el outbox
(proyección `audit_entries`), guarda ids de actor y hechos, nunca cuerpos de mensajes ni datos de
contacto del cliente. La retención está pendiente (ADR-0021). Los cambios de estado, el
descarte (con su motivo, que es un código cerrado y no texto libre), la restauración y la reapertura de un ticket
`SOLVED` por un mensaje del cliente (actor `SYSTEM`, con los ids del mensaje que la causó) quedan en
esa proyección con actor y fecha; un ticket nacido de otro (seguimiento o división) guarda el tipo de origen y los ids en su
`TicketOpened`.

## Rendimiento de consultas

Los listados paginan por cursor opaco (25 por página, máximo 100), nunca por desplazamiento;
cada forma de consulta tiene un índice que termina en el orden de la página, y se lee una fila
de más para saber si hay página siguiente sin contar el total.

## Confiabilidad

- Outbox para no perder eventos (desde la Fase 1, con Mongo como réplica set); consumidores
  idempotentes.
- Scheduler con reclamo atómico, seguro con varias réplicas.
- Concurrencia optimista en agregados.
- Idempotencia de ingreso por `{productId, source, externalId}` (ADR-0034).
- Un seguimiento por ticket y una división por mensaje (ADR-0035): índices únicos parciales sobre `origin`, que son el único
  control sin carrera. Quien pierde la carrera se revierte entera y lee al ganador en una transacción nueva (hasta tres intentos).

## Calidad

- TDD obligatorio; cada invariante de dominio tiene al menos un test. Vitest es el único ejecutor
  (ADR-0022).
- Tests de contrato para repositorios; fixtures reales para adaptadores.
- Código, comentarios, commits y PRs en inglés; Conventional Commits validados con
  commitlint.

## Observabilidad

Logs estructurados con `ticketId`, `escalationId`, `productId` y `correlationId`;
métricas de colas (profundidad, DLQ), latencia de entrega de respuestas, tareas
programadas atrasadas y errores de integraciones.
