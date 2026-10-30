# ADR-0002: Estados custom sobre categorías de estado fijas

- Estado: Aceptada
- Implementación: Parcial (las transiciones del flujo tienen condiciones y validadores, pero aún no existen las
  post-acciones)
- Fecha: 2026-10-03

## Contexto
Cada producto necesita sus propios estados, pero SLA, estadísticas y automatizaciones
necesitan semántica común.

## Decisión
Estados custom por producto, cada uno asociado a una categoría fija (`NEW`, `OPEN`,
`WAITING_CUSTOMER`, `ON_HOLD`, `SOLVED`, `CLOSED`). Flujos versionados con transiciones
que tienen condiciones, validadores y post-acciones.

## Consecuencias
Reportes y SLA estables aunque cambien los nombres; los estados no se borran, se archivan.

## Alternativas consideradas
Estados fijos (poco flexibles); estados libres sin categoría (rompen reportes y SLA).
