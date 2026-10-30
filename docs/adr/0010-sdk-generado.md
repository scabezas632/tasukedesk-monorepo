# ADR-0010: SDK en TypeScript generado desde OpenAPI

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Varios frontends y backends en Node consumirán la API.

## Decisión
`@tasuke/sdk` se genera desde el OpenAPI de NestJS, con una capa delgada para
autenticación (`bearer` y `apiKey`) y errores tipados. Se regenera en el mismo PR que
cambia la API; CI falla si está desactualizado. La API REST sigue siendo el contrato para
servicios en otros lenguajes.

## Consecuencias
Errores de compatibilidad detectados en compilación; poco código manual que mantener.

## Alternativas consideradas
SDK escrito a mano (más mantenimiento); sin SDK (cada consumidor duplica lógica).
