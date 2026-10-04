# 08 — Roadmap

## Fase 1 — Núcleo

Hito interno, sin clientes reales: los agentes todavía no responden al cliente
(`ReplyToCustomer` llega en la Fase 2), por lo que solo se registran notas internas y
mensajes públicos entrantes del cliente.

- Monorepo, CI (GitHub Actions), Docker Compose con Mongo como réplica set, commitlint, reglas de
  dependencias entre capas (ADR-0022).
- Autenticación: proveedor de usuarios del producto, sesión BFF en Nuxt, API keys, token JWT del
  cliente firmado por el producto (ADR-0023).
- `products`: producto con valores iniciales (estados, flujo simple, prioridades; ADR-0020), equipos con
  `level` (nivel 1 = mesa de ayuda, ADR-0019), estados con categorías, temas.
- Outbox: eventos persistidos en la misma transacción que el agregado, con despachador en proceso
  (sin RabbitMQ todavía; ADR-0021).
- `ticketing`: `OpenTicket`, mensajes públicos/internos, transiciones, descartar y restaurar tickets
  (ADR-0024).
- `audit`: auditoría como proyección de los eventos del outbox (ADR-0021).
- `contacts`: cadena de resolución de contacto.
- Ingreso por API y widget básico; SDK generado.

## Fase 2 — Operación diaria
- Ingreso por correo con hilado y filtro de correo automático (ADR-0024).
- `ReplyToCustomer` con envío diferido y scheduler.
- Relay del outbox + RabbitMQ (los eventos ya se persisten desde la Fase 1; ADR-0021).
- Slack: hilo por ticket, notificaciones por producto, modal de respuesta, deshacer.
- Respuestas rápidas.

## Fase 3 — Derivaciones
- Agregado `Escalation` (con instantánea del nivel): derivar, tomar, solicitar información, resolver, redirigir,
  devolver, vincular varios tickets.
- Sincronización con estados del ticket; validador de `SOLVED`.
- Canales de Slack por equipo; App Home.

## Fase 4 — Medición y automatización
- SLA con horario laboral y feriados; metas internas por nivel de derivación (ADR-0019).
- Proyecciones y dashboards en el panel.
- Automatizaciones por evento y por tiempo; cierre automático.
- Retención y anonimización, incluida la retención del outbox y de la auditoría (ADR-0021).

## Fase 5 — Consolidación
- SSO de Google Workspace para agentes y retiro del proveedor del producto.
- Extracción del panel a su propio repositorio si corresponde.

## Backlog de ideas
- Tipos de ticket con flujo, formulario y SLA propios (ej. incidente vs. solicitud).
- Campos custom por producto/tema (JSON Schema).
- Macros (respuesta rápida + acciones).
- Vistas guardadas.
- Sincronización con Linear.
- Seguidores y CC.
- Vínculos entre tickets: duplicado, relacionado, padre/hijo, incidente/problema.
- Fusión de tickets duplicados.
- Conversaciones laterales con terceros.
- Snooze.
- Detección de colisión (quién está viendo/respondiendo).
- Encuesta CSAT.
- Enrutamiento por habilidades y asignación automática por round-robin.
- Webhooks salientes.
