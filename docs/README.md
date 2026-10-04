# Documentación — Tasuke Desk

Documentación funcional y de arquitectura de Tasuke Desk interna multiproducto.
La documentación está en español; el código, comentarios, commits y PRs van en inglés
(ver `CLAUDE.md` y el glosario en `03-modelo-de-dominio.md`).

| Documento | Contenido |
|---|---|
| [01 Visión y alcance](01-vision-y-alcance.md) | Objetivo, actores, alcance del MVP |
| [02 Arquitectura](02-arquitectura.md) | Monorepo, hexagonal, bounded contexts, persistencia, mensajería, manejo de errores |
| [03 Modelo de dominio](03-modelo-de-dominio.md) | Agregados, estados, máquinas de estado, glosario ES → código |
| [04 Casos de uso](04-casos-de-uso.md) | Casos de uso por actor |
| [05 Flujos](05-flujos.md) | Ingreso, derivación, envío diferido, automatizaciones |
| [06 Integraciones](06-integraciones.md) | Slack, correo, Linear, widget, API, RabbitMQ |
| [07 Requisitos no funcionales](07-requisitos-no-funcionales.md) | Seguridad, privacidad, auditoría, calidad, observabilidad |
| [08 Roadmap](08-roadmap.md) | Fases e ideas de backlog |
| [09 Autenticación](09-autenticacion.md) | Actores, proveedores de identidad, tokens, API keys |
| [ADRs](adr/) | Decisiones de arquitectura |
