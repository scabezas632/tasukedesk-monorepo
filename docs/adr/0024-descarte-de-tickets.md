# ADR-0024: Filtro de correo automático y descarte de tickets

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (§3: los relojes
  del SLA se pausan mientras el ticket está descartado)
- Modificada por: [ADR-0061](0061-rebotes-del-correo-saliente.md) (§1: un `DELIVERY_STATUS` se lee antes de ignorarse
  y se evalúa antes que `AUTO_SUBMITTED`)
- Fecha: 2026-10-03

## Contexto
El correo entrante recibe respuestas automáticas, rebotes, listas de distribución y spam. Sin
filtro, cada uno crea un ticket (o un mensaje del cliente en un hilo existente, reabriéndolo) y
consume tiempo de la mesa de ayuda y de triage (ADR-0018). Además, lo que se cuela igualmente por
cualquier canal (widget, API, correo) necesita una salida que no distorsione el SLA ni las
métricas de soporte y que no obligue a borrar datos.

## Decisión

### 1. Filtro en el adaptador de correo
El adaptador evalúa cada mensaje **antes** de traducirlo a `OpenTicket` o `AddCustomerMessage`, y
lo ignora si cumple alguna regla:

| Motivo (`reason`) | Regla |
|---|---|
| `AUTO_SUBMITTED` | Cabecera `Auto-Submitted` con cualquier valor distinto de `no`. RFC 3834: las respuestas automáticas no deben emitirse ante mensajes con ese valor, y `auto-generated` y `auto-replied` marcan mensajes de procesos automáticos |
| `PRECEDENCE_BULK` | Cabecera `Precedence` con valor `bulk`, `list` o `junk`. No es estándar (RFC 3834 indica que su interpretación varía y no recomienda un comportamiento); se aplica como convención de hecho |
| `DELIVERY_STATUS` | Notificación de estado de entrega o rebote: `multipart/report` con `report-type=delivery-status` |
| `SPAM_VERDICT` | Veredicto de spam del proveedor de correo entrante, leído a través de un puerto del adaptador |

> Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): un `DELIVERY_STATUS` se evalúa antes que
> `AUTO_SUBMITTED` (después del veredicto de spam) y, antes de ignorarse, lo lee el contexto `email`: si está
> autenticado y se correlaciona con una respuesta, registra el rebote o la demora. Nunca crea un ticket ni agrega un
> mensaje.

- Un mensaje sin `Auto-Submitted` se trata como humano.
- Aplica también a los mensajes de un hilo existente: una respuesta automática (ej. fuera de
  oficina) no agrega mensaje del cliente ni reabre el ticket.
- El correo ignorado **no se almacena**. Se registra una línea de log sin datos personales (motivo e
  id de mensaje técnico, sin remitente, asunto ni cuerpo) y se incrementa una métrica con el motivo
  como única etiqueta (regla de oro 7).

### 2. `DiscardTicket`
Caso de uso general (cualquier canal, no solo triage). Exige un motivo: `SPAM`, `AUTOMATED` o
`NOT_SUPPORT`. Permitido solo en:
- Un ticket en `PENDING_TRIAGE`, a los miembros del equipo de triage (`CanTriagePolicy`, ADR-0018).
- Un ticket de producto cuyo estado es de categoría `NEW` y que **nunca tuvo una respuesta
  pública** de agente (en ningún estado de entrega, incluidas las canceladas), a los miembros del
  equipo dueño del ticket (`ownerTeamId`, nivel 1; ADR-0025) con rol `AGENT` o superior en el
  producto.

Efecto:
- El ticket pasa al estado de sistema terminal `DISCARDED`, fuera de cualquier flujo, como
  `PENDING_TRIAGE`. No admite respuestas, transiciones ni derivaciones.
- No se borra nunca.
- Se excluye del SLA y de las métricas de soporte; se cuenta aparte, por motivo.
- **No se notifica al cliente.**
- Emite `TicketDiscarded` (con actor, motivo y estado anterior), que queda en la auditoría
  (ADR-0021).

`DISCARDED` es un estado de sistema fijo, no un estado custom, y no pertenece a ninguna categoría
de estado; el SLA, las estadísticas y las automatizaciones lo excluyen de forma explícita.

### 3. `RestoreDiscardedTicket`
Mismos roles que el descarte, dentro de los 30 días posteriores. Devuelve el ticket a su estado
anterior: `PENDING_TRIAGE`, o el estado `NEW` que tenía (si fue archivado, el `NEW` por defecto
del producto). Emite `TicketRestored`. El SLA sigue contando desde la creación del ticket: el
caso es raro y se acepta. Pasados los 30 días la restauración se rechaza.
> Modificado por [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md): mientras el ticket
> está descartado sus relojes del SLA están en pausa; al restaurarlo se reanudan con el tiempo acumulado.

### 4. Retención y alcance
La purga del contenido de los tickets descartados sigue la política de retención de la Fase 4
(pendiente, ADR-0021). Las listas de bloqueo de remitentes quedan fuera de este ADR (futuro).

## Consecuencias
- Menos tickets basura sin intervención humana; la mesa de ayuda y triage ven solo lo que requiere
  atención.
- Un falso positivo del filtro (correo legítimo con `Precedence: bulk` o marcado como spam) se
  pierde sin dejar rastro más que la métrica y el log; conviene vigilar el volumen por motivo.
- Los rebotes de correos que envía Tasuke Desk no generan tickets; su seguimiento, si se necesita,
  es un tema aparte.
  > Modificado por [ADR-0061](0061-rebotes-del-correo-saliente.md): siguen sin generar tickets, pero un rebote
  > autenticado de una respuesta se correlaciona con ella y la lleva a `FAILED`.
- Un ticket mal descartado se recupera por 30 días sin perder su número ni su historial.
- El descarte no consume SLA ni ensucia las métricas, pero el SLA de un ticket restaurado incluye
  el tiempo descartado.
  > Modificado por [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md): el tiempo
  > descartado ya no cuenta.
- Qué hace un mensaje entrante hilado a un ticket `DISCARDED` lo define
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) §3.

## Alternativas consideradas
- **Borrar el ticket:** elimina la evidencia y la auditoría, y no permite corregir un error.
- **Notificar al cliente del descarte:** confirmaría a un spammer que la dirección está activa y
  generaría respuestas automáticas en bucle.
- **Reutilizar `CLOSED`:** cuenta en las métricas, corre por el flujo y es inmutable.
- **Almacenar el correo ignorado en cuarentena:** evita perder falsos positivos, pero mantiene
  almacenado contenido que no se debería conservar y exige una cola más.
- **Descartar solo desde triage:** no cubre el spam que llega por widget, API o a una casilla de
  producto.
