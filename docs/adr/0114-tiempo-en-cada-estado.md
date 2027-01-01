# ADR-0114: Tiempo en cada estado del ticket

- Estado: Aceptada (2026-11-16)
- Implementación: Completa (proyección `ticket_status_facts`, carga inicial, ajuste de acceso, API de la vista del ticket
  y del informe, sección en el ticket y página del informe en el panel)
- Modificada por: [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (el informe de tiempo en cada estado se filtra por grupo y
  por alias) y [ADR-0192](0192-tableros-de-informes.md) §8 (la página del informe y su ajuste de rol mínimo se retiran: cada producto
  tiene en su lugar un tablero con las mismas cifras y el mismo rol)
- Fecha: 2026-11-16
- Decisiones del dueño del producto: 2026-11-16. Decidió quién usa la medición, quién la ve, sus unidades, qué pasa con
  los tickets importados y movidos, cómo se agrupa, qué pasa con `CLOSED`, qué ajuste da acceso al informe y con qué
  calendario se calculan las horas hábiles (§1). El resto es la propuesta técnica.
- Relacionada con: [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (outbox sin purga, retención pendiente),
  [ADR-0024](0024-descarte-de-tickets.md) (estado `DISCARDED` y restauración),
  [ADR-0030](0030-workspace-multi-tenant.md) (colecciones por organización),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (calendario laboral del producto),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (quién lee un ticket),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del ticket),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) y
  [ADR-0079](0079-importacion-desde-zendesk-en-el-panel.md) (tickets importados),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (reglas de tiempo sobre `statusChangedAt`),
  [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (proyección en `analytics` y
  `reportMinimumRole`), [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover un ticket, descarte `MOVED`),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (proyección `ticket_dependency_facts`), [08](../08-roadmap.md),
  [11](../11-oportunidades-y-paridad.md)

## Contexto

Nada mide cuánto tiempo pasa un ticket en cada estado. `Ticket.statusChangedAt` guarda solo la entrada al estado actual y
se sobrescribe en cada cambio; hoy solo lo leen las reglas de tiempo de las automatizaciones (ADR-0085). Un supervisor no
puede ver dónde se detienen los tickets (esperando al cliente, en revisión interna, pendientes de comunicar), y un agente
no puede ver la historia de estados de un ticket como duraciones.

Los eventos del ticket ya tienen lo necesario. Siete eventos llevan el estado:

| Evento | Estado | Categoría en el evento |
|---|---|---|
| `ticketing.ticket-opened` | `statusId` (nulo en triage) | No |
| `ticketing.ticket-triaged` | `statusId` | No |
| `ticketing.ticket-status-changed` | `fromStatusId`, `toStatusId` | Sí |
| `ticketing.ticket-reopened` | `fromStatusId`, `toStatusId` | Sí |
| `ticketing.ticket-discarded` | `previousStatusId` | No (`DISCARDED` no tiene categoría) |
| `ticketing.ticket-restored` | `statusId` | No |
| `ticketing.ticket-imported` | `statusId` | Sí |

Todos los sobres llevan `occurredAt` y `aggregateVersion`. El outbox no tiene purga (ADR-0021), así que guarda la historia
completa de cada ticket desde su creación. No existe una herramienta para reprocesar eventos en una proyección
(ADR-0089), de modo que una carga inicial es una migración hacia adelante.

## Decisión

### 1. Decisiones del dueño del producto (2026-11-16)

1. **Tickets importados** (ADR-0078, ADR-0079): quedan fuera de la medición.
2. **Dos usos:** un informe del panel y una vista en cada ticket.
3. **Quién ve qué:** la vista del ticket, cualquier agente con un rol en el producto (ADR-0063). El informe, quien
   alcanza un **rol mínimo por producto** (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`), un ajuste propio del informe
   (§1.12). El administrador de la organización sin un rol en el producto nunca ve el informe.
4. **Unidades:** tiempo de reloj y horas hábiles. Se guardan solo instantes; las horas hábiles se calculan al leer, con el
   calendario **vigente** del producto (ADR-0058). Si el calendario cambia, el historial se recalcula con el nuevo.
5. **Tickets movidos** (ADR-0095): el tiempo no se traslada. El tramo abierto del ticket de origen se cierra en su
   descarte `MOVED`; el ticket destino empieza en cero, y su vista muestra un enlace a la historia del ticket de origen.
6. **Agrupación:** el informe se agrupa por categoría de estado (`StatusCategory`) y se abre por los estados del producto;
   la vista del ticket se muestra por estado.
7. **Ticket importado, para siempre:** la exclusión del punto 1 cubre el ticket completo, también los cambios de estado
   hechos en Tasuke Desk después de importarlo.
8. **Tiempo en triage:** se muestra en la vista del ticket como un tramo del sistema y no suma en los totales del
   producto.
9. **Historial del ticket de origen de un movimiento:** lo ve cualquiera que lea el ticket destino, aunque no tenga un
   rol en el producto de origen. Se limita a los tramos del ticket de origen (estado, categoría, entrada, salida y
   duración) y a su número y producto: ni mensajes, ni asunto, ni datos del contacto. Leer el ticket de origen sigue
   siendo la regla de ADR-0063.
10. **Rol mínimo por defecto del informe:** `PRODUCT_ADMIN`, como ADR-0089.
11. **`CLOSED` no suma:** el tiempo en un estado de categoría `CLOSED` queda fuera de todos los totales. El tiempo medido
    de un ticket termina cuando entra en `CLOSED` o cuando se descarta. Si después se reabre, la medición vuelve a
    empezar desde la reapertura.
12. **Ajuste propio del informe:** el informe tiene su **propio** rol mínimo por producto (`AGENT`, `SUPERVISOR` o
    `PRODUCT_ADMIN`, por defecto `PRODUCT_ADMIN`), independiente del `reportMinimumRole` de CSAT (ADR-0089). A diferencia
    de las métricas de solicitudes internas de ADR-0110, que reutilizan ese valor, este informe no lo usa. El
    administrador de la organización sin un rol en el producto nunca lo ve.
13. **Horas hábiles siempre:** todo producto tiene un calendario (`ProductSla.calendar` es obligatorio; por defecto, lunes
    a viernes de 09:00 a 18:00). Las horas hábiles se calculan siempre con el calendario vigente del producto, aunque el
    SLA del producto esté desactivado.
14. **Un solo nivel de origen:** un ticket movido más de una vez (A → B → C) muestra solo los tramos de su origen
    directo (B). Los de A se ven desde la vista de B.

### 2. Una proyección de tramos en `analytics`

`analytics` gana la proyección de **tramos de estado** por ticket, con la forma de `ticket_dependency_facts` (ADR-0110):
un manejador con nombre de consumidor fijo en el inbox, el sobre validado con su contrato y una colección por
organización (ADR-0030).

- **Marcas de entrada:** cada evento que pone al ticket en un estado deja una marca con su `aggregateVersion`, su
  instante, el producto, el estado y su categoría. Cada versión se guarda una sola vez.
- **Tramos:** un tramo va de una marca a la siguiente; el último queda abierto. Se guardan solo instantes de entrada y
  de salida, nunca duraciones.
- **Orden por versión:** los tramos se ordenan por `aggregateVersion`, no por `occurredAt` ni por el orden de llegada.
  Un evento repetido no cambia nada; uno que llega tarde agrega su marca y se recalculan los tramos de ese ticket. Así,
  cualquier orden de entrega converge en el mismo resultado.
- **Solo ids y hechos** (regla de oro 7): la proyección no guarda nombres de estados, contacto ni contenido. El panel
  resuelve el nombre vigente de cada estado desde el catálogo del producto, como los motivos de ADR-0089 §2.

### 3. La categoría de cada tramo

`ticket-status-changed` y `ticket-reopened` ya llevan la categoría. Para `ticket-opened`, `ticket-triaged` y
`ticket-restored`, el manejador **consulta la categoría del estado** a `products` por un puerto de lectura, en lugar de
publicar una versión 2 de esos eventos:

- la categoría de un estado no cambia nunca (el nombre se edita, la categoría no) y los estados se archivan, no se
  borran (ADR-0027), así que la consulta da el mismo resultado hoy y dentro de un año;
- la carga inicial del §7 necesita la misma consulta para los eventos ya guardados, con o sin versión 2;
- una versión 2 obligaría a mantener las dos versiones en los consumidores mientras haya eventos v1 en el outbox
  (ADR-0021), sin ganar nada.

### 4. Estados del sistema, descartes y movimientos

- **`DISCARDED`** (ADR-0024): el descarte cierra el tramo abierto y abre un tramo del sistema sin categoría. Se muestra en
  la vista del ticket y **no suma** en ningún total por estado ni por categoría. Una restauración abre un tramo nuevo en el
  estado restaurado.
- **`PENDING_TRIAGE`:** el tiempo en la cola de triage es un tramo del sistema, visible en la vista del ticket y fuera de
  los totales del producto, porque el ticket aún no tenía producto (§1.8).
- **Ticket movido** (§1.5): el descarte `MOVED` cierra el tramo del ticket de origen, que no se restaura (ADR-0095). El
  ticket destino es otro ticket: sus tramos empiezan en su propio `ticket-opened`, y su vista lleva el id del ticket de
  origen (`origin` de tipo `MOVE`) para el enlace.
- **`CLOSED`** (§1.11): la entrada en un estado de categoría `CLOSED` termina el tiempo medido del ticket. El tramo en
  `CLOSED` se muestra en la vista del ticket, sin duración, y **no suma** en ningún total. Si el ticket se reabre, la
  medición vuelve a empezar desde la reapertura. Lo mismo vale para un descarte: termina la medición, y una restauración
  la reanuda.
- **Ticket importado** (§1.1): `ticket-imported` marca el ticket como excluido y la proyección no guarda tramos de él.
  `statusChangedAt` no es fuente de esta medición.

### 5. Horas hábiles

El tiempo de reloj sale de los instantes guardados. Las horas hábiles se calculan al leer, con el calendario vigente del
producto (zona horaria, horario semanal y feriados, ADR-0058), con la misma aritmética que los relojes de SLA, a la que
`analytics` llega por un puerto. Todo producto tiene un calendario (§1.13), así que las horas hábiles de un tramo de un
producto siempre se responden, también con el SLA del producto desactivado; solo los tramos de triage, que no tienen
producto, responden las horas hábiles como nulas. El tiempo en un
estado no es el tiempo de SLA: las pausas del SLA dependen también de la marca de respuesta, y este ADR no las toca.

### 6. Lecturas, acceso y API

- **Vista del ticket:** `GET /v1/tickets/:ticketId/time-in-status` responde, por estado, el tiempo de reloj y las horas
  hábiles, con los tramos en orden, los tramos del sistema marcados como tales y, para un ticket movido, el ticket de
  origen con sus tramos. La política es la de lectura del ticket (ADR-0063). Los tramos del ticket de origen llegan con la
  vista del ticket destino, para cualquiera que lo lea, con solo los campos del §1.9; abrir el ticket de origen sigue
  pidiendo poder leerlo.
- **Informe:** `GET /v1/products/:productId/time-in-status-metrics` recibe un periodo y responde, por categoría y por
  estado, el tiempo total, la cantidad de tickets que pasaron tiempo ahí y el promedio por ticket, en las dos unidades.
  Los tramos se recortan al periodo; un tramo abierto llega hasta ahora (del `Clock`). Las respuestas llevan ids, nunca
  nombres.
- **Rol mínimo del informe:** un ajuste por producto, que configura el `PRODUCT_ADMIN`, con los valores `AGENT`,
  `SUPERVISOR` o `PRODUCT_ADMIN` y por defecto `PRODUCT_ADMIN` (§1.10). Es un ajuste propio, independiente del
  `reportMinimumRole` de CSAT de ADR-0089 §3 (§1.12), con el mismo modelo de valores. La regla vive en
  la política del caso de uso (regla de oro 9): la API y el panel muestran lo mismo, y el panel solo oculta la entrada.
- **Panel:** una página del informe y una sección en la vista del ticket. Todo texto visible sale de claves de i18n.
- Los dos endpoints son aditivos en `/v1` (ADR-0016): OpenAPI y el SDK se regeneran.
- **Tope del informe (implementación):** el periodo va de 1 a 366 días y el informe mide a lo sumo 4 000 tickets
  (`MAX_TIME_IN_STATUS_FACTS`). Por encima responde 422 `TIME_IN_STATUS_PERIOD_TOO_LARGE` sobre `from`, para que se
  pida un periodo más corto. El motivo es el costo de calcular las horas hábiles de cada tramo con el calendario del
  producto: en la medición del 2026-11-16, el informe tardó unos 3,6 s con 4 000 tickets. El tope es un límite de
  costo, no una decisión del producto, y puede subir si el cálculo se abarata.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §15: el informe se filtra también por grupo
> (`groupId`) y por alias (`aliasId`).

> Modificado por [ADR-0192](0192-tableros-de-informes.md) §8 (2027-01-01): el panel ya no tiene la página del informe, sino el tablero
> «Tiempo en estado» de cada producto. En la API, las lecturas siguen hasta `/v2`, marcadas como obsoletas, y ya no hay una ruta para
> guardar el rol mínimo. La vista del ticket no cambia.

### 7. Carga inicial desde el outbox

Una **migración hacia adelante**, idempotente, corre una vez por organización: lee del outbox los eventos del §2 en
orden de `(aggregateId, aggregateVersion)`, por lotes y reanudable, y escribe las mismas marcas que el manejador. La
migración y los eventos que llegan después convergen en las mismas filas, porque cada marca se identifica por su versión.
Repetirla no cambia el resultado. Precedente: la migración de `statusChangedAt` del 2026-10-25.

### 8. Dependencia de la retención del outbox

La carga inicial, y cualquier reconstrucción futura de la proyección, dependen de que el outbox conserve los eventos de
estado de los tickets. ADR-0021 deja la retención para la Fase 4. **El ADR de retención debe decidir** si conserva esos
eventos o si esta proyección pasa a ser el registro durable del tiempo en cada estado; mientras no exista, el outbox no
se purga y la dependencia se cumple.

> **Decidido por [ADR-0191](0191-derechos-sobre-los-datos-personales.md) §6 (2027-01-01):** esta proyección es el registro
> durable. Los eventos entregados se borran a los 90 días desde que la organización guarda sus plazos, así que la carga inicial
> tiene que haber corrido antes, y corre al actualizar. Después ya no se puede reconstruir lo anterior a esos 90 días.

### 9. Preguntas abiertas

Ninguna: el dueño del producto resolvió las de la propuesta y del diseño el 2026-11-16 (§1.7 a §1.14).

### 10. Fuera de este ADR

- El tiempo de SLA y sus pausas (ADR-0058).
- Trasladar tiempo entre tickets por movimiento, seguimiento o división.
- Percentiles, desgloses por agente o por equipo, y exportaciones.
- Condiciones de automatización sobre el tiempo acumulado en un estado.
- El tiempo por estado de las derivaciones y de las solicitudes internas, que tienen sus propias métricas (ADR-0019,
  ADR-0110).
- Una herramienta general para reprocesar eventos en una proyección.

## Consecuencias

- Los supervisores ven dónde se detienen los tickets de su producto, por categoría y por estado, y cada ticket muestra su
  historia de estados como duraciones.
- `analytics` gana una proyección, dos consultas, dos endpoints, un ajuste por producto y dos puertos hacia `products`
  (categoría de un estado y calendario). Ningún contrato de evento cambia.
- Un cambio del calendario cambia las horas hábiles de periodos pasados: el informe no es una foto fija. El tiempo de
  reloj no cambia nunca.
- El informe y la vista no cuentan los tickets importados, el tiempo descartado ni el tiempo en `CLOSED`; sus totales no coinciden con la vida
  completa de esos tickets.
- La retención del outbox gana una restricción explícita (§8).
- Hay que actualizar [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md) y [08](../08-roadmap.md) al aceptar e
  implementar.

## Alternativas consideradas

- **Totales acumulados por estado en cada ticket:** lecturas baratas, pero sin periodos (no se puede recortar un total a
  un mes) y difíciles de hacer converger con eventos repetidos o fuera de orden.
- **Calcular desde el outbox al leer:** no agrega almacenamiento, pero recorre el outbox en cada lectura y depende de una
  retención que todavía no está decidida.
- **Guardar las horas hábiles al cerrar cada tramo:** lecturas más simples, pero un cambio del calendario no se reflejaría
  en el historial, contra §1.4.
- **Publicar la categoría en los eventos (versión 2):** evita la consulta en el manejador, pero la carga inicial la necesita
  igual y los consumidores deberían aceptar las dos versiones mientras haya eventos v1 en el outbox.
- **Reconstruir la historia de los tickets importados desde `statusChangedAt`:** daría un solo tramo aproximado, con el
  instante de importación como entrada; el dueño del producto decidió excluirlos.
- **Contar el tiempo en `CLOSED`:** un tramo en `CLOSED` crecería sin fin y haría coincidir cada ticket cerrado con todo
  periodo posterior; el dueño del producto decidió que no suma.
- **Reutilizar el `reportMinimumRole` de CSAT, como ADR-0110:** un solo interruptor, pero el dueño del producto quiere
  decidir por separado quién ve este informe.
- **Horas hábiles nulas con el SLA desactivado:** el calendario existe siempre; el dueño del producto decidió mostrarlas.
- **Trasladar el tiempo del ticket de origen al destino en un movimiento:** sumaría tiempos de dos productos con flujos y
  estados distintos; el dueño del producto decidió que no se traslada.
