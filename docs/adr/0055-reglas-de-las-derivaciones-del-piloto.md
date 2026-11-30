# ADR-0055: Reglas de las derivaciones del piloto

- Estado: Aceptada (2026-10-13)
- Implementación: Completa
- Fecha: 2026-10-13
- Modifica a: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§6: las acciones de la derivación en
  Slack dentro del piloto)
- Modificada por: ADR-0056 ([notas desde los dos lados y acciones de la mesa de ayuda en Slack](0056-notas-y-avisos-de-la-derivacion.md), §1, §6 y §7),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (§6: el especialista ve nombre, empresa e historial de un contacto
  en el directorio de clientes), [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (§8 y §9: vincular varios
  tickets a una derivación)
- Precisa: [ADR-0004](0004-redireccion-de-derivaciones.md) (límite y destino de la redirección),
  [ADR-0017](0017-roles-y-permisos.md) (quién actúa sobre una derivación y qué ve el especialista),
  [ADR-0020](0020-valores-iniciales-de-un-producto.md) (cómo se mueve el ticket con varias derivaciones abiertas)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0019](0019-sla-por-nivel.md) (metas por nivel e instantánea del nivel),
  [ADR-0024](0024-descarte-de-tickets.md) (descarte), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (equipo dueño),
  [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (roles de sincronización y validador de `SOLVED`),
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (rol `REOPEN` y transiciones del sistema),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo
  completo), [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) y
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (lo que ve el cliente mientras su ticket está derivado)

## Contexto
Las derivaciones (Fase 3 de [08](../08-roadmap.md)) entran en el piloto autohospedado. La documentación vigente
describe el agregado `Escalation`, sus estados y sus casos de uso ([03](../03-modelo-de-dominio.md),
[04](../04-casos-de-uso.md), [05](../05-flujos.md)), pero deja abiertas reglas que el piloto necesita: quién puede hacer
cada acción, qué pasa con el ticket cuando se devuelve una derivación o cuando hay varias abiertas, cómo responde la mesa
de ayuda a una solicitud de información, qué ve el especialista del ticket y qué acciones llegan a Slack. El dueño del
producto decidió cada punto de este ADR de forma explícita (2026-10-13).

Puntos de la documentación vigente que no encajan del todo con estas decisiones y que este ADR no resuelve en silencio:

1. **Slack en el piloto.** [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) §6 deja en el piloto solo
   tres botones: tomar, derivar y cambiar estado. Este ADR suma solicitar información, devolver y redirigir (punto 7) y
   **modifica ADR-0054 §6**. El manifiesto de ADR-0054 §2 no cambia: los modales y los botones ya están cubiertos.
2. **La premisa de ADR-0053 §7 sobre el rol `REOPEN`.** ADR-0053 §7 deja fuera de su regla el rol `REOPEN` porque «no
   lo fija una derivación». Con este ADR, una derivación devuelta sí puede llevar el ticket al estado con ese rol (puntos
   2 y 5). La regla de ADR-0053 §7 no necesita cambiar: el estado con el rol `REOPEN` está siempre en la categoría
   `OPEN` (un catálogo que no lo cumple no se carga, [03](../03-modelo-de-dominio.md)), y [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md)
   §1 ya muestra `OPEN` al cliente como «En curso». Lo que deja de ser exacto es solo esa frase de la justificación.
3. **Las aristas de sincronización del flujo sembrado.** [ADR-0020](0020-valores-iniciales-de-un-producto.md) siembra
   las aristas «En progreso → En revisión interna», «En revisión interna → En progreso» y «En revisión interna →
   Pendiente de comunicar» para la sincronización con las derivaciones, pero un `PRODUCT_ADMIN` puede quitarlas al
   publicar otra versión del flujo, y con varias derivaciones abiertas el ticket no debe moverse con cada una. Este ADR
   **precisa ADR-0020**: los movimientos que causan las derivaciones son transiciones del sistema, como la reapertura de
   [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md), y no dependen de esas aristas (punto 5).
4. **El límite de redirecciones.** [ADR-0004](0004-redireccion-de-derivaciones.md) lo define configurable, con 2 por
   defecto. El piloto usa 2 y este ADR no agrega el ajuste para cambiarlo (punto 3).
5. **«Escalar a un supervisor».** [05](../05-flujos.md) dice que, al superar el máximo de redirecciones, la derivación
   «debe devolverse a la mesa de ayuda o escalar a un supervisor». En el piloto no existe ese segundo camino: al llegar
   al límite solo se puede resolver o devolver (punto 3).
6. **Qué ve el especialista.** [ADR-0017](0017-roles-y-permisos.md) deja que un `AGENT` vea los tickets de sus equipos,
   y el ticket solo tiene como equipo a la mesa de ayuda dueña ([ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)): un
   especialista de nivel 2 no vería el ticket que se le derivó. Este ADR **precisa ADR-0017** con un acceso de solo
   lectura a través de la derivación (punto 6).

## Decisión

### 1. Quién actúa sobre una derivación
- **Tomar, solicitar información, devolver y redirigir:** cualquier miembro activo del equipo destino de la derivación.
- **Resolver:** solo quien la tomó o un miembro del equipo destino con rol `SUPERVISOR` o superior en el producto
  ([ADR-0017](0017-roles-y-permisos.md)).
- **Derivar** y **responder a una solicitud de información** (punto 4): los miembros del equipo dueño del ticket
  (`ownerTeamId`, la mesa de ayuda; [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)).
- Roles y membresías salen siempre de Tasuke Desk, nunca de un token externo ni de Slack (regla de oro 9). La
  autorización vive en las políticas de los casos de uso, igual desde el panel que desde Slack (regla de oro 3).

### 2. Devolver
- `ReturnEscalation` exige motivo y deja la derivación en `RETURNED`, que es terminal. Si hace falta, la mesa de ayuda
  crea una derivación nueva.
- El ticket, si no quedan otras derivaciones abiertas, vuelve internamente al estado con el rol `REOPEN` («En progreso»
  en la semilla); si quedan, sigue en revisión interna (punto 5).
- El estado que ve el cliente no cambia: sigue viendo «En curso» ([ADR-0053](0053-aviso-al-cliente-al-derivar.md) §7
  mientras está en revisión interna; [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) §1 en el estado con el
  rol `REOPEN`, que es de categoría `OPEN`).

### 3. Redirigir
- `RedirectEscalation` cambia el equipo **dentro de la misma derivación**, con motivo obligatorio, hacia otro equipo de
  nivel 2 o superior del mismo producto ([ADR-0004](0004-redireccion-de-derivaciones.md),
  [ADR-0019](0019-sla-por-nivel.md)).
- Cada redirección guarda un **tramo** nuevo con el equipo, la instantánea de su nivel y el momento en que empieza
  (ADR-0019). Como en el alta, el tramo nuevo empieza sin tomar (`PENDING`): el tiempo para tomarla es una meta de cada
  nivel (ADR-0019).
- **Límite: 2 redirecciones por derivación**, el valor por defecto de ADR-0004. Al alcanzarlo, la derivación solo puede
  resolverse o devolverse. En el piloto no existe un camino para derivar a un supervisor.

### 4. Solicitar información y responder a la derivación
- `RequestInformation` pasa la derivación a `AWAITING_INFORMATION` con la pregunta del especialista. Llega a la mesa de
  ayuda, nunca al cliente.
- La mesa de ayuda contesta con **«Responder a la derivación»**, un caso de uso nuevo (`ProvideEscalationInformation`),
  que guarda la respuesta en la derivación y la vuelve a `IN_PROGRESS`.
- El estado del ticket no cambia en ninguno de los dos pasos. Si hace falta preguntarle al cliente, la mesa de ayuda lo
  hace con `ReplyToCustomer` como en cualquier otro caso (regla de oro 1), y después responde a la derivación.

> Modificado por [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §3: pedir información pasa el
> ticket de «En revisión interna» a «Información solicitada», y responder lo devuelve a «En revisión interna».

### 5. El ticket con una o varias derivaciones abiertas
- Una derivación está abierta en `PENDING`, `IN_PROGRESS` y `AWAITING_INFORMATION`; cerrada en `RESOLVED` y `RETURNED`.
  La **ventana de derivación** de un ticket es la de [ADR-0053](0053-aviso-al-cliente-al-derivar.md) §4: se abre cuando
  pasa de no tener derivaciones abiertas a tener al menos una y se cierra cuando todas se cierran.
- Mientras haya al menos una abierta, el ticket está en el estado con el rol `INTERNAL_REVIEW` («En revisión interna»).
  Abrir otra derivación, tomarla, redirigirla, pedir información o cerrar una que no es la última no lo mueve.
- Al cerrarse la última:
  - si **alguna** derivación de esa ventana se resolvió, pasa al estado con el rol `PENDING_COMMUNICATION`
    («Pendiente de comunicar»): la mesa de ayuda tiene algo que contarle al cliente;
  - si **todas** se devolvieron, pasa al estado con el rol `REOPEN` («En progreso»).
- Estos movimientos son **transiciones del sistema** (actor `SYSTEM`), como la reapertura de
  [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md): no pasan por las aristas, las condiciones ni
  los validadores del flujo, se registran con `ticketing.ticket-status-changed` y su entrada de auditoría, y los estados
  se buscan por rol, nunca por nombre (regla de oro 5). Si la versión del flujo del ticket no tiene la transición, el
  ticket se mueve igual y se deja un aviso en el log con ids solamente, como en la reapertura
  ([05](../05-flujos.md)).
- Ninguno de estos movimientos lleva a una categoría `SOLVED` (regla de oro 6).

> Modificado por [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §2: las dependencias de las
> solicitudes internas (ADR-0110) cuentan en la misma ventana.

### 6. Qué ve el especialista
- Los miembros del equipo destino ven el ticket vinculado y su conversación, mensajes públicos y notas internas, **en
  solo lectura** y **sin el correo ni el teléfono del cliente** (regla de oro 7).
- Nunca pueden responder al cliente: `ReplyToCustomer` exige pertenecer al equipo dueño del ticket
  ([ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md), regla de oro 1).
- Pueden agregar notas a la derivación.

### 7. Slack en el piloto
- Dentro del piloto, como botones en los hilos de Slack: **tomar**, **derivar** (modal con
  equipo destino, motivo y resumen), **solicitar información** (modal con la pregunta), **devolver** (modal con el
  motivo) y **redirigir** (modal con el equipo destino y el motivo).
- Cada acción se traduce al mismo caso de uso que en el panel, con un actor identificado; un usuario de Slack sin agente
  no ejecuta nada ([ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) §5, regla de oro 3).
- Lo que no está en esta lista se hace desde el panel, que tiene todos los casos de uso
  ([ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)).
- Modifica [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) §6, que solo incluía tomar, derivar y
  cambiar estado. No cambia el manifiesto ni sus alcances.

### 8. Modelo y reglas comunes
- **Varios tickets por derivación desde el primer día:** el agregado guarda `ticketIds[]`
  ([ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md)). En el piloto una derivación nace con un solo ticket; vincular
  otros (`LinkTicketToEscalation`) queda fuera del piloto. Las reglas del punto 5 se aplican a cada ticket vinculado.
> Modificado por [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md): la mesa de ayuda dueña del ticket vincula
> otros tickets abiertos del mismo producto a una derivación abierta (`LinkTicketToEscalation`, hasta 50 por derivación) y
> los desvincula, salvo el de origen (`UnlinkTicketFromEscalation`). Entra en el piloto, desde el panel.
- **Tickets que no admiten derivaciones:** uno en triage (`PENDING_TRIAGE`, sin producto ni equipo dueño) o descartado
  (`DISCARDED`, [ADR-0024](0024-descarte-de-tickets.md)) rechaza derivar con un error de dominio.
- **Validador de `SOLVED`:** el validador `NO_OPEN_ESCALATIONS` (regla de oro 6) deja de usar el adaptador que responde
  «no hay derivaciones abiertas» y pasa a usar el lector real de derivaciones abiertas (`OpenEscalationsReader`) del
  contexto de derivaciones, sin cambiar el caso de uso ([03](../03-modelo-de-dominio.md)).
- **Eventos preparados para el SLA** ([ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md)): los eventos de la derivación llevan lo que necesitan las metas por
  nivel ([ADR-0019](0019-sla-por-nivel.md)): el momento de cada hecho, el equipo y el nivel de cada tramo (alta y
  redirecciones), cuándo se toma, y cuándo entra y sale de `AWAITING_INFORMATION`. Llevan **ids solamente**: nunca el
  motivo, el resumen, la pregunta, la respuesta, nombres de equipos ni datos del cliente (regla de oro 7).

### 9. Fuera del piloto
Siguen en la Fase 3 de [08](../08-roadmap.md), fuera del piloto:
- vincular varios tickets a una derivación;
- la respuesta común a tickets relacionados;
- los borradores compartidos del especialista;
- la sugerencia de derivaciones abiertas similares al derivar;
- resolver un ticket con derivaciones abiertas desde el panel (cerrarlas antes de resolver), que sigue necesitando su
  propio ADR.
> Modificado por [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md): vincular varios tickets a una derivación
> queda decidido allí; la respuesta común sigue necesitando su propio ADR.

## Consecuencias
- El piloto tiene derivaciones completas en el panel y las acciones principales en Slack, con las mismas políticas.
- ADR-0054 §6 queda modificado; ADR-0004, ADR-0017 y ADR-0020 quedan precisados en los puntos del contexto.
- El ticket refleja la ventana de derivación entera y no cada derivación, y su salida dice si hay algo que comunicar
  (`PENDING_COMMUNICATION`) o si la mesa de ayuda retoma el caso (`REOPEN`). El cliente ve «En curso» en todo momento.
- La política de lectura de tickets gana un camino de solo lectura para el equipo destino de una derivación, sin el
  correo ni el teléfono del cliente.
- Aparece el caso de uso `ProvideEscalationInformation` y su acción en el panel.
- Con `ticketIds[]` y los eventos completos desde el inicio, vincular tickets y medir las metas por nivel no obligan a
  migrar derivaciones.
- Una derivación devuelta no se reabre: corregir un error exige una derivación nueva, con su propio historial.

## Alternativas consideradas
- **Que cualquier miembro del equipo destino pueda resolver:** más simple, pero quien la tomó pierde el control de su
  trabajo; el supervisor cubre la ausencia de quien la tomó.
- **Reabrir una derivación devuelta:** conserva el historial, pero mezcla dos pedidos y complica las metas por nivel.
- **Mover el ticket con cada derivación que se cierra:** con varias abiertas, el ticket saldría de revisión interna
  mientras otro equipo sigue trabajando.
- **Mover el ticket a «Esperando cliente» al solicitar información:** la pregunta es para la mesa de ayuda, no para el
  cliente, y pausaría el SLA del cliente sin motivo.
- **Que el especialista pregunte directamente al cliente:** rompe la regla de oro 1 y ADR-0003.
- **Exigir las aristas del flujo para la sincronización:** un flujo editado sin ellas dejaría tickets trabados en
  revisión interna.
- **Derivar a un supervisor al agotar las redirecciones:** agrega un camino sin un caso real en el piloto; devolver a
  la mesa de ayuda alcanza.
