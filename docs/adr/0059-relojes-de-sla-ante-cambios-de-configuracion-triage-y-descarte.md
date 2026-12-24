# ADR-0059: Relojes de SLA ante cambios de configuración, triage y descarte

- Estado: Aceptada (2026-10-15)
- Implementación: Completa
- Fecha: 2026-10-15
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§8: «Ticket que llega por triage» y «Cambios de
  configuración»), [ADR-0024](0024-descarte-de-tickets.md) (§3 y sus consecuencias: el tiempo descartado deja de contar
  para el SLA)
- Modificada por: [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§2: el cambio de empresa de un ticket
  abierto también recalcula sus relojes y los de sus derivaciones abiertas, como el cambio de prioridad)
- Modificada por: [ADR-0168](0168-la-pausa-en-espera-interna-alcanza-los-tickets-abiertos.md) (§3: el tiempo ya
  contado puede reducirse al activar la pausa en `ON_HOLD`)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (planificador en MongoDB),
  [ADR-0018](0018-triage-y-numeracion.md) (el reloj cuenta desde la creación del ticket),
  [ADR-0019](0019-sla-por-nivel.md) (metas del cliente y metas por nivel),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (outbox)

## Contexto
[ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) puso en el piloto los relojes del SLA del cliente y de las metas
por nivel, con un calendario laboral por producto. Su punto 8 deja cuatro casos sin una regla precisa o con una regla
que el dueño del producto no quiere:

- **Triage antes de activar el SLA.** El SLA del producto «se evalúa cuando el ticket entra en él», así que un ticket
  creado en triage antes de activar el SLA y clasificado después recibiría un reloj que cuenta desde su creación: nace
  vencido o casi vencido el día de la activación.
- **Cambio de metas.** «Un reloj en curso usa las metas vigentes al recalcular»: bajar una meta haría vencer de golpe
  tickets que estaban dentro de plazo, y los reportes de cumplimiento cambiarían hacia atrás.
- **Cambio de calendario.** «El calendario vale para el tiempo que todavía no transcurrió», sin decir cómo ni cuándo se
  recalculan los vencimientos ya guardados.
- **Descarte.** [ADR-0024](0024-descarte-de-tickets.md) §3 acepta que el SLA de un ticket restaurado incluya el tiempo
  que estuvo descartado: un descarte por error se paga con el SLA.

El dueño del producto tomó las cuatro decisiones de este ADR de forma explícita (2026-10-15).

## Decisión

### 1. Solo reciben reloj los tickets creados con el SLA activado
- Un ticket recibe relojes del SLA del cliente solo si el SLA del producto en el que entra **ya estaba activado en el
  instante de creación del ticket**. Para eso la configuración de SLA del producto recuerda desde cuándo está activada
  (`enabledAt`), y la condición es `ticket.createdAt >= enabledAt`.
- Vale igual para un ticket que entra por triage: se evalúa contra el producto en el que se clasifica, con el instante
  de creación del ticket, no con el de la clasificación. Un ticket creado en triage antes de activar el SLA de ese
  producto y clasificado después **nunca** recibe reloj. Si se creó con el SLA ya activado, el reloj cuenta desde la
  creación, como dice [ADR-0018](0018-triage-y-numeracion.md).
- `enabledAt` es el instante del último encendido; mientras el SLA está apagado no hay `enabledAt`. Apagar y volver a
  encender el SLA mueve `enabledAt` al nuevo encendido. Qué pasa con los relojes ya en curso al apagar el SLA no cambia
  con este ADR.
- La pantalla de configuración del SLA le avisa al administrador que encender el SLA no aplica a los tickets ya
  creados.
- Reemplaza el punto 8 de ADR-0058, «Ticket que llega por triage» («se evalúa cuando el ticket entra en él»), y precisa
  «Sin reloj» (un ticket creado antes de activar el SLA no recibe reloj, tampoco al clasificarse).

### 2. Las metas quedan fijas en cada reloj
- Cada reloj (primera respuesta, resolución y las metas por nivel de ADR-0058 §6) guarda los minutos hábiles de meta con
  los que empezó. Un cambio de las metas del producto aplica solo a los relojes que empiezan después.
- **Excepción, el cambio de prioridad del ticket:** es una acción explícita de un agente. Recalcula los relojes del
  ticket y de sus derivaciones abiertas con las metas **vigentes en ese momento** para la nueva prioridad; el tiempo ya
  transcurrido no cambia. Esas metas quedan fijas en el reloj desde entonces.
- Una redirección que reinicia el reloj de un nivel, o que lleva la derivación a otro nivel (ADR-0058 §6), empieza un
  reloj nuevo: toma las metas vigentes en ese momento.
- Reemplaza la primera mitad del punto 8 de ADR-0058, «Cambios de configuración» («un reloj en curso usa las metas
  vigentes al recalcular»).
> Modificado por [ADR-0060](0060-politicas-de-sla-por-empresa.md): las metas salen de la política de SLA
> de la empresa del ticket; un cambio de empresa de un ticket abierto es otra excepción que recalcula sus relojes y los de
> sus derivaciones abiertas con la política de la nueva empresa para la prioridad actual.

### 3. El calendario aplica al tiempo que falta
- Un cambio de zona horaria, de horario semanal o de feriados del producto aplica a **todos los relojes en curso** de
  ese producto para el tiempo que todavía no transcurrió, contado desde el instante del cambio. El tiempo hábil ya
  transcurrido **nunca** se recalcula: un feriado agregado para una fecha pasada no devuelve tiempo, y un reloj vencido
  sigue vencido.
- Un proceso en segundo plano recalcula los vencimientos guardados de los relojes en curso del producto después del
  cambio, y con ellos reagenda los avisos de en riesgo y vencido (ADR-0058 §5). Es idempotente, trabaja por
  organización y producto, y usa los patrones que ya existen: el cambio se publica por el outbox
  ([ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md)) y el recálculo corre como tarea del planificador
  ([ADR-0006](0006-scheduler-en-mongo.md)) con clave de deduplicación por producto. Repetirlo o correrlo dos veces da el
  mismo resultado.
- Hasta que el proceso termina, una insignia puede mostrar el vencimiento anterior por un rato corto.
- Un reloj en pausa no tiene vencimiento: al reanudarse usa el calendario vigente.
- La misma regla vale para los relojes de las metas por nivel (ADR-0058 §6).
- Precisa la segunda mitad del punto 8 de ADR-0058, «Cambios de configuración» («el calendario vale para el tiempo que
  todavía no transcurrió»).

### 4. Un ticket descartado pausa sus relojes
- Mientras un ticket está descartado ([ADR-0024](0024-descarte-de-tickets.md)) sus relojes están en pausa. Restaurarlo
  los reanuda con el tiempo acumulado hasta el descarte.
- Modifica ADR-0024 §3 («el SLA sigue contando desde la creación del ticket») solo para el período descartado: el
  reloj sigue contando desde la creación, pero el tiempo entre el descarte y la restauración no cuenta.
- Un ticket descartado desde triage no tiene relojes que pausar (todavía no tiene producto); al clasificarse aplica el
  punto 1.

## Consecuencias
- [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §8 queda modificado en «Ticket que llega por triage» y
  «Cambios de configuración»; el resto de ADR-0058 no cambia.
- [ADR-0024](0024-descarte-de-tickets.md) queda modificado: el SLA de un ticket restaurado ya no incluye el tiempo
  descartado.
- La configuración de SLA del producto guarda `enabledAt`, el instante del último encendido. Un producto anterior a
  ADR-0058 se lee apagado y sin `enabledAt`; un producto nuevo nace con `enabledAt` igual a su creación.
- Cada reloj guarda sus minutos de meta además del tiempo transcurrido y del vencimiento.
- Aparece un proceso de recálculo de vencimientos por producto, idempotente, que se dispara con cada cambio de
  calendario.
- Entre un cambio de calendario y el fin del recálculo hay una ventana corta en la que la insignia, el orden `triage` y
  el filtro «Vencidos» pueden reflejar el vencimiento anterior.
- Las métricas de cumplimiento quedan estables: ni un cambio de metas ni uno de calendario reescriben el tiempo
  transcurrido ni la meta de un reloj ya empezado.
- El descarte pasa a ser una pausa más del reloj, independiente de la categoría de estado (`DISCARDED` no tiene
  categoría), como la pausa por respuesta marcada de ADR-0058 §3.

## Alternativas consideradas
- **Todo fijo al empezar el reloj (metas y calendario):** un feriado nuevo no protegería a los tickets abiertos, que
  vencerían en un día no laborable.
- **Todo vigente (metas y calendario recalculados siempre):** bajar una meta haría vencer tickets de forma retroactiva y
  cambiaría los reportes hacia atrás.
- **Contar el tiempo descartado:** penaliza un descarte por error, que es justo el caso que la restauración corrige.
- **Dar reloj a los tickets de triage creados antes de activar el SLA:** esos tickets nacerían vencidos el día de la
  activación, sin que nadie pudiera haber cumplido la meta.
