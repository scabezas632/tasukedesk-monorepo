# ADR-0004: Redirección dentro de la misma derivación

- Estado: Aceptada (metas internas refinadas por ADR-0019)
- Implementación: Parcial (el límite de redirecciones está fijo en 2 en el código, `MAX_REDIRECTS`, y no es
  configurable; ADR-0055 lo deja fijo para el piloto)
- Fecha: 2026-10-03

## Contexto
Una derivación puede llegar al equipo equivocado por error humano.

## Decisión
`RedirectEscalation` cambia el equipo dentro de la misma derivación, con motivo,
conservando historial y tiempo total, reiniciando el SLA interno del nuevo equipo.
Límite configurable de redirecciones (por defecto 2). `ReturnEscalation` devuelve a la
mesa de ayuda cuando no se conoce el destino.

## Consecuencias
Trazabilidad completa y métricas de derivaciones mal dirigidas; sin ping-pong infinito.

## Alternativas consideradas
Rechazar y que la mesa de ayuda cree una nueva derivación (pierde historial, más pasos).
