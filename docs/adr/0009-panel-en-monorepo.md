# ADR-0009: Panel dentro del monorepo como consumidor externo

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Tasuke Desk debe ser agnóstica y cada producto podría construir su propio front. El mismo
equipo desarrolla API y panel, y la API cambiará mucho al inicio.

## Decisión
El panel vive en `apps/admin` dentro del monorepo, pero solo puede importar
`@tasuke/sdk` (regla de lint). Se extraerá a un repositorio propio cuando la API se
estabilice o cuando el SDK se publique para otros productos.

## Consecuencias
Iteración rápida con cambios atómicos; la frontera se protege con lint. La extracción
futura requiere publicar y versionar el SDK.

## Alternativas consideradas
Repositorio separado desde el inicio (más disciplina, más fricción mientras la API cambia).
