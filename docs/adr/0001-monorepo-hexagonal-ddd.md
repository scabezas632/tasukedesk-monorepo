# ADR-0001: Monorepo con backend hexagonal + DDD y núcleo agnóstico al framework

- Estado: Aceptada (monorepo con Turborepo, ver ADR-0022)
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Tasuke Desk debe servir a varios productos con distintos frameworks de frontend, y el
panel administrativo se hará en Nuxt.

## Decisión
Monorepo (pnpm + Turborepo/Nx) con API NestJS en arquitectura hexagonal y DDD, SDK en
TypeScript sin dependencias de framework, widget en Web Components (Lit) y panel Nuxt
que consume solo el SDK. El dominio no importa NestJS, Mongoose ni SDKs externos.

## Consecuencias
- Cualquier producto integra Tasuke Desk vía widget o SDK.
- Más estructura inicial; reglas de dependencia validadas con ESLint.

## Alternativas consideradas
Componentes Vue reutilizables (atan a Vue); backend en capas tradicional (acopla dominio a Nest/Mongoose).
