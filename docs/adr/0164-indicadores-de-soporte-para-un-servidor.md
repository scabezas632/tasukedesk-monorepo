# ADR-0164: Indicadores de soporte de un día para un servidor con API key

- Estado: Aceptada (2026-12-22)
- Implementación: Completa
- Fecha: 2026-12-22
- Decidido por el dueño del producto, 2026-12-22: el portal de indicadores de iBuilder lee de Tasuke los datos de su
  sección «Soporte»; además de N1 y N2, quiere la misma estadística para las solicitudes internas, y las 24 horas son
  **horas corridas**. Tasuke sirve a cualquier empresa, así que el objetivo de 24 horas y el límite de 7 días del backlog no
  quedan fijos: los elige quien consulta. Los puntos de «Valores por defecto» los propuso la implementación y se revisan en su pull request.
- Implementa: [ADR-0016](0016-api-first-y-consumidores.md) («Indicadores agregados»: el alcance `analytics:read`)
- Relacionada con: [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (tickets importados),
  [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (CSAT y proyecciones de `analytics`),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0114](0114-tiempo-en-cada-estado.md) (marcas de estado)

**En resumen:** `GET /v1/support-indicators?date=AAAA-MM-DD&targetHours=24&olderThanDays=7`, con una API key que tenga `analytics:read`, responde los
conteos de soporte de un día terminado del producto de esa clave.

## Contexto

ADR-0016 decidió que otro sistema lee indicadores agregados con una API key de alcance `analytics:read`, pero ningún
endpoint aceptaba ese alcance. Los informes de Tasuke son para agentes: `SatisfactionReportPolicy` rechaza cualquier otro
actor.

El portal guarda un dato por día y lo suma en semanas y meses. Necesita tickets creados, backlog, CSAT y qué parte se
resolvió en menos de 24 horas en cada nivel.

## Decisión

### 1. Un endpoint, con el producto de la clave

- `GET /v1/support-indicators?date=AAAA-MM-DD` con la cabecera `X-API-Key`.
- Dos parámetros opcionales fijan contra qué se mide, porque cada empresa tiene sus objetivos. La respuesta repite los valores que
  usó:
  - `targetHours`: el objetivo de una resolución, en horas corridas (de 1 a 8760; por defecto, 24).
  - `olderThanDays`: la antigüedad del backlog que se cuenta aparte, en días (de 1 a 3650; por defecto, 7).
- El producto es **el de la clave**, como al abrir un ticket con API key. No es un parámetro, así que una clave no puede
  pedir los datos de otro producto.
- El guard y el caso de uso exigen `analytics:read` (regla de oro 9). Un agente, un cliente o un navegador reciben 401.

### 2. Un día terminado

- El día es de calendario, en la zona horaria del calendario del producto. Un día con cambio de hora dura 23 o 25 horas.
- Un día sin terminar se rechaza (422 `SUPPORT_DAY_NOT_FINISHED`).
- Los conteos salen de eventos, que llegan unos segundos después. Conviene pedir el día unos minutos después de que termina.

### 3. Qué se cuenta

Se responden **conteos, nunca porcentajes**: sumar porcentajes de días distintos da un resultado incorrecto. De lo
resuelto, `resolvedWithinTargetCount` dice cuánto tardó menos que `targetHours`. Son horas corridas, no hábiles, y tardar
exactamente el objetivo ya no es menos.

| Dato | Qué cuenta | Reloj |
|---|---|---|
| `createdCount` | Tickets creados ese día, sin los descartados | — |
| `backlog` | Tickets abiertos al terminar el día y, aparte, los creados más de `olderThanDays` días antes | — |
| `satisfaction` | Encuestas **enviadas** ese día: enviadas, respondidas y positivas (la cohorte de ADR-0089 §1) | — |
| `helpDesk` (N1) | Tickets resueltos ese día sin derivación ni solicitud interna abierta antes de resolverse | Creación → resolución |
| `escalations` (N2) | Derivaciones que un equipo especialista resolvió ese día. Una devuelta no es resuelta | Derivación → resolución |
| `internalRequests` | Solicitudes a otros productos: abiertas, resueltas, pendientes al terminar el día y tiempo de espera, en total y por destino | Apertura → resolución |

- Un ticket con una derivación y una solicitud cuenta en las dos filas, cada una con su reloj, y no cuenta en N1.
- El backlog es una foto: se toma el último día del periodo y nunca se suma.
- El tiempo de espera es el de ADR-0110 §6, recortado al día. La suma por destino puede superar el total.

### 4. De dónde sale cada dato

- **Resoluciones y backlog:** de las marcas de `ticket_status_facts`. El ticket no sirve, porque borra `solvedAt` al cerrarse
  o reabrirse.
- **Tickets importados abiertos:** esas marcas no incluyen los importados (ADR-0114, decisiones 1 y 7), así que se piden a
  `ticketing`. La salida de la cola se lee de `retentionStartsAt`, que se conserva al cerrar, y de `statusChangedAt`, que en un
  ticket importado ya resuelto trae la fecha de origen.
- **CSAT y solicitudes internas:** de sus proyecciones, con los cálculos de los informes del panel.
- **Derivaciones:** se piden a `escalations`. La derivación no guarda cuándo se le vinculó un ticket (ADR-0066). Como un ticket
  solo se vincula a una derivación abierta y no se resuelve con una abierta (regla de oro 6), la derivación vino antes de la
  resolución si para entonces ya estaba cerrada. Queda un caso sin distinguir, que el flujo por defecto no permite: un ticket que
  se cierra sin pasar por resuelto, con una derivación ajena todavía abierta, cuenta en N1.

`analytics` no lee colecciones de otro contexto (ADR-0089 §1): define dos puertos, `SupportTicketCountsReader` y
`SupportEscalationsReader`, y los implementa el contexto dueño de los datos. Solo devuelven conteos, ids y fechas. Es una
excepción a calcular siempre sobre proyecciones (`docs/02`): son consultas con índice, pensadas para pedirse una vez por día.

### 5. Nunca una cifra parcial

Un día con más de 20 000 tickets abiertos o con cambios de estado se rechaza (422 `SUPPORT_DAY_TOO_LARGE`). Los que ya estaban
resueltos y no cambiaron ese día no cuentan para el tope: Tasuke no cierra solo los tickets resueltos, salvo que el producto
active esa regla, y se acumularían hasta superarlo.

### Valores por defecto

- **Cuenta la primera resolución.** Un ticket reabierto y resuelto otra vez no cuenta de nuevo. Así cada ticket cuenta en un
  solo día y reabrirlo no cambia un día pasado. La misma regla vale para las solicitudes internas.
- **Los tickets recibidos de otro producto** cuentan como tickets del producto.
- **N1 no incluye los tickets importados de Zendesk,** porque su historia de estados no se conoce.
- **Un ticket movido** empieza de nuevo en el producto de destino, y en el de origen queda descartado.
- **Un ticket en triage** no es de ningún producto. Al asignarse, suma a los creados del día en que entró, pero no al backlog de
  los días que esperó.
- **Una solicitud cuyo ticket se descarta en el destino** cuenta como resuelta, como en ADR-0110.

## Consecuencias

- El consumidor suma los días y calcula los porcentajes.
- **Un día pasado puede cambiar un poco.** Una encuesta puede responderse días después, y un ticket puede asignarse desde triage,
  descartarse, moverse o desvincularse de su derivación más tarde. El consumidor debe volver a pedir los últimos días.
- **Los días anteriores a la importación desde Zendesk no son fiables.** Por defecto solo se importaron los tickets abiertos
  (ADR-0078), así que faltan los demás. Además, un ticket importado ya resuelto pierde la fecha de origen cuando se cierra, y en
  esos días cuenta como abierto. El consumidor debe empezar su historia el día en que el producto empezó a trabajar en Tasuke.
- **Después de la importación, el backlog importado es aproximado en un caso.** Un ticket importado que se resolvió o se
  descartó antes de un día y volvió a la cola después cuenta como abierto ese día.
- Los nombres de los productos de destino salen con la clave del producto de origen. No hay datos de clientes ni de agentes.
- No hay proyección, migración ni índice nuevos.

## Alternativas consideradas

- **Leer la base de Tasuke desde el portal:** se salta la autorización y ata al portal al esquema.
- **Abrir los informes de agentes a las API keys:** son varios informes, con porcentajes y sin N1, N2 ni backlog por día.
- **El producto en la ruta:** obliga a rechazar la clave de otro producto en cada consulta, sin ninguna ventaja: una clave ya
  pertenece a un solo producto.
- **Una proyección de derivaciones en `analytics`:** exige eventos, carga inicial y otra colección para dos consultas que ya
  tienen índice.
- **Fijar las 24 horas y los 7 días:** son los objetivos de una empresa, no reglas de Tasuke. Con el número en el nombre del
  campo, cambiarlo después rompería el contrato.
- **Horas hábiles como opción:** nadie las pidió. Pueden agregarse después sin romper el contrato.
- **Aceptar un rango de fechas:** el backlog es de un instante y las cohortes son por día. El consumidor guarda días.
