# 08 — Roadmap

## Fase 1 — Núcleo

Hito interno, sin clientes reales: los agentes todavía no responden al cliente
(`ReplyToCustomer` llega en la Fase 2), por lo que solo se registran notas internas y
mensajes públicos entrantes del cliente.

- Monorepo, CI (GitHub Actions), Docker Compose con Mongo como réplica set, commitlint, reglas de
  dependencias entre capas (ADR-0022).
- Autenticación: proveedor de usuarios del producto, sesión BFF en Nuxt, API keys, token JWT del
  cliente firmado por el producto (ADR-0023).
- Administración de identidad por la API (agentes, roles, marca de plataforma y claves de API), `GET /v1/me` y el intercambio de
  tokens auditado y con límite de tasa; el panel que la consume, y la API de productos, equipos y flujos, vienen después.
  Pendientes de decisión: compartir los contadores del límite entre réplicas, rotar la clave que firma los tokens de agente y si un
  `PRODUCT_ADMIN` puede leer los agentes de su producto.
- `products`: producto con valores iniciales (estados, flujo simple, prioridades; ADR-0020), equipos con
  `level` (nivel 1 = mesa de ayuda, ADR-0019), estados con categorías, temas.
- Outbox: eventos persistidos en la misma transacción que el agregado, con despachador en proceso
  (sin RabbitMQ todavía; ADR-0021).
- `ticketing`: `OpenTicket`, mensajes públicos/internos, transiciones, descartar y restaurar tickets
  (ADR-0024); reapertura de `SOLVED`, ticket de seguimiento de `CLOSED`, dividir tickets y «mis tickets»
  del cliente (ADR-0035; el aviso del sistema por correo llega con el ingreso por correo de la Fase 2).
- `audit`: auditoría como proyección de los eventos del outbox (ADR-0021).
- `contacts`: cadena de resolución de contacto.
- Ingreso por API y widget básico; SDK generado.
- Panel de administración como espacio de trabajo completo, sin depender de Slack
  ([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)): bandeja que se
  refresca sola, ticket, notas internas y configuración.

**Punto de decisión antes de la Fase 2:** decidir [ADR-0030](adr/0030-workspace-multi-tenant.md)
(multi-tenancy) y [ADR-0031](adr/0031-perfiles-de-instalacion.md) (perfiles de instalación) antes de
comenzar la Fase 2 (ver los conflictos C2, C4 y C5 en [11 §5](11-oportunidades-y-paridad.md)).

## Fase 2 — Operación diaria
- Ingreso por correo con hilado y filtro de correo automático (ADR-0024).
- Correo, de [11](11-oportunidades-y-paridad.md): recorte de la cita del mensaje anterior (se guarda
  siempre el original completo), remitente con el nombre del agente y prueba de que una persona en
  copia que responde al correo original se hila por `References`. El número fuera del asunto no se
  incorpora: ver conflicto C10 en [11 §5](11-oportunidades-y-paridad.md).
- `ReplyToCustomer` con envío diferido y scheduler, disponible **en el panel y en Slack** (ADR-0037).
- Notificaciones dentro del panel (tickets nuevos y asignados) para los agentes que no usan Slack;
  las notificaciones push de una PWA vienen después (Fase 6).
- Relay del outbox + RabbitMQ (los eventos ya se persisten desde la Fase 1; ADR-0021).
- Slack: hilo por ticket, notificaciones por producto, modal de respuesta, deshacer.
- Respuestas rápidas.
- Mecanismo de migraciones de datos antes del primer despliegue: hasta la Fase 1 no hay entornos con
  datos, por lo que los cambios de esquema (por ejemplo, `statusCategory` en el ticket y el rol `REOPEN`
  del catálogo de estados) se hicieron sin migración.

## Fase 3 — Derivaciones
- Agregado `Escalation` (con instantánea del nivel): derivar, tomar, solicitar información, resolver, redirigir,
  devolver, vincular varios tickets. Se operan **en el panel y en Slack** (ADR-0037).
- Sincronización con estados del ticket; validador de `SOLVED`.
- Resolver un ticket con derivaciones abiertas desde el panel: cuando un agente mueve el ticket a un estado
  `SOLVED` y quedan derivaciones abiertas, el panel muestra un aviso y ofrece, detrás de una casilla de
  confirmación explícita previa al botón de la acción, cerrar primero las derivaciones abiertas y luego resolver
  el ticket. Requiere un ADR que decida quién puede cerrar la derivación de otro equipo, el motivo de cierre, el
  aviso al equipo derivado y la auditoría. La regla de oro 6 no cambia: las derivaciones se cierran antes de
  resolver.
- Canales de Slack por equipo; App Home.
- Borradores compartidos: el especialista propone y la mesa de ayuda revisa y envía con
  `ReplyToCustomer` (ADR-0003).
- Sugerencia de derivaciones abiertas similares al derivar.

## Fase 4 — Medición y automatización
- SLA con horario laboral y feriados; metas internas por nivel de derivación (ADR-0019).
- Proyecciones y dashboards en el panel.
- Automatizaciones por evento y por tiempo; cierre automático.
- Retención y anonimización, incluida la retención del outbox y de la auditoría (ADR-0021).
- Notificaciones con los últimos mensajes relevantes.
- Exportación completa de tickets, mensajes y eventos.
- Definición pública y documentada de cada métrica.
- Pendientes de decisión, no incorporados: paso "pendiente de cierre" y regla de agradecimientos
  (ver conflicto C13 en [11 §5](11-oportunidades-y-paridad.md)) y etiquetas de estado visibles para
  el cliente (ver conflicto C14).

## Fase 5 — Consolidación
- SSO de Google Workspace para agentes y retiro del proveedor del producto.
- Extracción del panel a su propio repositorio si corresponde.

## Fase 6 — Producto abierto
Origen: [11 §4](11-oportunidades-y-paridad.md); modelo en [12](12-modelo-de-producto.md). Los puntos
que dependen de un ADR en estado Propuesta no son una decisión tomada.
- Perfiles de instalación liviano y estándar: sujeto a [ADR-0031](adr/0031-perfiles-de-instalacion.md)
  (Propuesta); ver conflictos C4 y C5.
- Multi-tenancy del servicio gestionado: sujeto a [ADR-0030](adr/0030-workspace-multi-tenant.md)
  (Propuesta); ver conflictos C2 y C3.
- Hito de publicación: licencia, SDK, widget y contratos públicos y documentación en inglés: sujeto a
  [ADR-0029](adr/0029-licencia-del-nucleo.md) (Propuesta); ver conflicto C6.
- Importadores desde Zendesk, Freshdesk y Help Scout.
- Usuarios máquina como tipo de actor propio, distinto de las API keys de servicio.
- Tarjetas de contexto en modo push: el producto envía el contexto a Tasuke; ver conflicto C11.
- PWA instalable con notificaciones push para los agentes, además de las del panel (ADR-0037).
- Paleta de comandos (Cmd+K) y atajos de teclado en el panel.
- Emojis configurables por producto (emoji → acción).
- IA con la API key del propio usuario, desactivada por defecto; ver conflicto C15.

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
- Webhooks salientes, firmados con HMAC, con reintentos y registro de entregas.
