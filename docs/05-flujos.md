# 05 — Flujos

## Ingreso de un ticket

1. Un adaptador (widget, correo, API) recibe la solicitud. El adaptador de correo ignora antes los
   mensajes automáticos (ver «Correo automático y descarte»).
2. Identifica al actor y resuelve el producto (clave del widget, casilla de destino,
   API key). Widget y API sin producto resoluble se rechazan.
3. Traduce a `OpenTicketCommand` con `source` y `externalId`.
4. `OpenTicket` resuelve el contacto, reserva el número (`{PREFIJO}-{secuencia}`), fija
   `ownerTeamId` con el equipo de nivel 1 del producto, crea el ticket y emite `TicketOpened`. Un correo cuya casilla no corresponde a ningún producto, o
   dirigido a varias casillas de producto, queda en `PENDING_TRIAGE` con número `TRI-`.
5. Las reglas de notificación del producto publican el ticket en su canal de Slack y se
   guarda el `thread_ts` para el hilo.

Si el correo es respuesta a un hilo existente (`In-Reply-To`), se agrega como mensaje
del cliente en vez de crear un ticket.

## Correo automático y descarte (ADR-0024)

El adaptador de correo ignora, sin almacenarlos, los mensajes con `Auto-Submitted` distinto de
`no`, `Precedence: bulk|list|junk`, notificaciones de estado de entrega (rebotes) y los marcados
como spam por el proveedor; también cuando serían respuesta a un hilo existente (un fuera de oficina
no agrega mensaje ni reabre el ticket). Solo queda un log sin datos personales y una métrica.

Lo que igualmente entra y no es soporte se descarta: un miembro del equipo de triage (ticket en
`PENDING_TRIAGE`) o del `ownerTeamId` (ticket de producto en categoría `NEW` sin respuesta
pública previa) ejecuta `DiscardTicket` con motivo `SPAM`, `AUTOMATED` o `NOT_SUPPORT`. El ticket pasa a
`DISCARDED`, no se borra, no se avisa al cliente y no cuenta en el SLA ni en las métricas de soporte.
`RestoreDiscardedTicket` lo devuelve a su estado anterior hasta 30 días después.

## Triage

1. Un miembro del equipo de triage (`triageTeamId`) ve el ticket en la cola de triage. Puede
   agregar notas internas; no puede responder al cliente.
2. `TriageTicket` asigna el producto y, con él, el equipo mesa de ayuda dueño (`ownerTeamId`,
   ADR-0025). El ticket pasa al estado `NEW` por
   defecto del producto y a la versión vigente de su flujo, y se emite `TicketTriaged`.
3. Rigen las reglas de notificación del producto. El SLA del producto cuenta desde la creación
   del ticket, incluido el tiempo en triage.
4. El ticket conserva su número `TRI-` para siempre.

En la Fase 2, el ticket se anuncia en un canal de triage configurable y, al clasificarse, el
hilo se mueve o enlaza al canal del producto; el cliente puede recibir un acuse de recibo con
el número `TRI-` mientras está en triage (ADR-0018).

## Derivación

```
Mesa de ayuda            Tasuke Desk                       Equipo especialista
     │  Derivar (equipo,      │                                   │
     │  motivo, resumen) ───▶ │ Escalation PENDING                │
     │                        │ Ticket → "En revisión interna" ─▶ │ Aviso en canal del equipo
     │                        │                                   │ Tomar → IN_PROGRESS
     │ ◀── Alerta ─────────── │ ◀── Solicitar información ─────── │
     │ Pregunta al cliente    │                                   │
     │ Reenvía respuesta ───▶ │ ── Información recibida ────────▶ │
     │                        │ ◀── Resolver (nota) ───────────── │
     │ ◀── "Pendiente de      │ Ticket → "Pendiente de comunicar" │
     │      comunicar"        │                                   │
     │ Responder al cliente ─▶│                                   │
```

**Redirección por error:** si Tecnología recibe algo que corresponde a Onboarding, la
redirige con motivo. La derivación conserva su historial y la mesa de ayuda recibe una
notificación informativa. Si el nuevo equipo es del mismo nivel, el reloj de ese nivel se
reinicia; si es de otro nivel (ej. de N2 a Desarrollo en N3), rigen las metas del nuevo nivel
desde ese momento. El tiempo total se conserva siempre (ADR-0019). Si se supera el
máximo de redirecciones, debe devolverse a la mesa de ayuda o escalar a un supervisor.

**Validador:** el ticket no puede pasar a un estado `SOLVED` con derivaciones abiertas.

## Envío diferido con deshacer

1. El agente envía la respuesta (modal de Slack o panel).
2. `ReplyToCustomer` valida la política y crea el mensaje en `SCHEDULED` con
   `sendAt = ahora + ventana` (configurable por producto; 0 lo desactiva), y una tarea
   programada.
3. Slack muestra: `⏳ Se enviará a Juan Pérez (Empresa X) en 30 s · [Deshacer] [Enviar ahora]`.
   En el panel, un toast con cuenta regresiva.
4. **Deshacer:** actualización condicional `SCHEDULED → CANCELLED`; se reabre el modal
   con el texto cargado.
5. **Envío:** el scheduler reclama con `SCHEDULED → SENDING`, envía y marca `SENT`.
   Emite `ReplyDelivered`, que dispara el cambio de estado, el registro de primera
   respuesta del SLA y las notificaciones. El mensaje de Slack se actualiza a `📤 Enviado`.
6. Si el cliente escribe durante la ventana, se muestra un aviso (no se cancela solo).

Cancelar y enviar usan la misma actualización condicional: exactamente uno gana.

## Automatizaciones

- **Por evento:** cliente responde en `WAITING_CUSTOMER` → pasa a `OPEN`; prioridad
  crítica → notificar al canal de incidentes.
- **Por tiempo:** 3 días en `WAITING_CUSTOMER` → recordatorio; 7 días → `SOLVED`;
  5 días en `SOLVED` → `CLOSED`. SLA por vencer → aviso por mensaje directo.

Las reglas son datos configurables por producto. Se limita la profundidad de ejecución y
se marcan las acciones originadas por automatizaciones para evitar loops.
