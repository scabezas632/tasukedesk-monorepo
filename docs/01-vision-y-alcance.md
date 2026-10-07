# 01 — Visión y alcance

## Objetivo

Construir **Tasuke Desk** (助け, "ayuda"), una mesa de ayuda **interna** para una empresa con varios productos,
que permita a cada producto gestionar sus tickets con sus propios equipos, flujos,
canales de ingreso y notificaciones, y que los agentes puedan trabajar desde el panel
o, si la instalación lo activa, también desde Slack.

El primer despliegue es el uso interno de la empresa; además, Tasuke Desk se piensa como producto open source autohospedable con un servicio gestionado pagado (ver [12 Modelo de producto](12-modelo-de-producto.md) y [ADR-0028](adr/0028-producto-open-source-servicio-gestionado.md)).

## Principios

- **Agnóstica al framework.** El núcleo (dominio + API) no depende de ninguna UI. Los
  productos consumen Tasuke Desk mediante un SDK en TypeScript o un widget en Web
  Components. El panel administrativo (Nuxt) es un cliente más.
- **La mesa de ayuda es dueña de la comunicación con el cliente.** Los equipos
  especialistas (Tecnología, Onboarding, etc.) trabajan sobre derivaciones internas y
  nunca responden directamente al cliente.
- **El panel es el espacio de trabajo completo** de los agentes y los administradores; Slack es una
  integración opcional hacia los mismos casos de uso y ningún caso de uso puede exigirla
  ([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)).
- **Hexagonal, DDD y TDD** en el backend (NestJS + MongoDB).

## Actores

| Actor | Descripción |
|---|---|
| Cliente | Persona de una empresa cliente que abre tickets y recibe respuestas |
| Agente de mesa de ayuda | Atiende tickets, responde al cliente, deriva (`AGENT` + equipo mesa de ayuda) |
| Agente especialista | Miembro de Tecnología, Onboarding u otro equipo; resuelve derivaciones (`AGENT` + equipo especialista) |
| Supervisor | Ve todos los equipos de sus productos, reasigna, recibe escalamientos (`SUPERVISOR`) |
| Administrador | Configura un producto: equipos, flujos, SLA, notificaciones (`PRODUCT_ADMIN`). Administra la plataforma: productos, agentes, roles, proveedores de identidad y API keys (`PLATFORM_ADMIN`, sin acceso a tickets por sí solo) |
| Sistema externo | Crea tickets vía API |

Los roles y permisos cubren solo la ticketera (ADR-0017); los del backoffice no se modelan aquí.

## Requisitos funcionales principales

1. Tickets separados por **producto**, con equipos, temas, flujos, SLA, respuestas
   rápidas y reglas de notificación propias.
2. **Múltiples fuentes de ingreso**: UI dentro del sistema (widget), correo y API. Slack no es
   una fuente de ingreso: si Slack está activo, cada ticket crea su hilo y desde ahí se puede responder.
3. **Mensajes públicos y notas internas** en cada ticket.
4. **Identificación del solicitante** por usuario del sistema o por correo
   (persona y empresa, por dominio).
5. **Estados custom** agrupados en categorías fijas y **reglas de transición** por producto.
6. **Derivación** desde la mesa de ayuda a equipos especialistas, con redirección entre
   equipos y solicitudes de información.
7. **Respuestas rápidas** con variables.
8. **Respuesta al cliente desde el panel y, si está activo, desde Slack**, con **envío diferido** y opción de deshacer.
9. **Notificaciones a Slack por producto** (integración opcional), con un hilo por ticket.
10. **Estadísticas** por producto, equipo, canal y agente.
11. **Auditoría** completa de cambios.

## Fuera del alcance del MVP

Ver [08 Roadmap](08-roadmap.md): tipos de ticket, macros, vistas guardadas, vínculos
incidente/problema, CSAT, conversaciones laterales, enrutamiento por habilidades, entre otros.
El modelo se diseña para admitirlos sin migraciones mayores.
