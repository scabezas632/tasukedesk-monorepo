# ADR-0165: Indicadores de resolución por tema de un día para un servidor con API key

- Estado: Aceptada (2026-12-23)
- Implementación: Completa
- Fecha: 2026-12-23
- Decidido por el dueño del producto, 2026-12-23: quien consulta necesita las resoluciones por tema, por etiqueta y contra el
  SLA. Los valores por defecto y los casos límite los propuso la implementación y se revisan en su pull request.
- Implementa: [ADR-0016](0016-api-first-y-consumidores.md) («Indicadores agregados»: el alcance `analytics:read`)
- Relacionada con: [ADR-0042](0042-temas-jerarquicos.md) (temas),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (relojes de SLA), [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md)
  (etiquetas), [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0114](0114-tiempo-en-cada-estado.md) (marcas de estado),
  [ADR-0164](0164-indicadores-de-soporte-para-un-servidor.md) (indicadores de soporte)

**En resumen:** `GET /v1/resolution-indicators?date=AAAA-MM-DD&tag=…&excludeRequestsTo=…`, con una API key que tenga
`analytics:read`, responde qué se resolvió por primera vez en un día terminado del producto de esa clave, en total y por tema.

## Contexto

`support-indicators` (ADR-0164) dice cuánto resolvió la mesa, los equipos especialistas y otros productos, pero no de qué
temas, ni de una parte de los tickets, ni contra el SLA configurado. Un sistema que sigue un tipo de trabajo necesita eso.
Como Tasuke sirve a cualquier empresa, el contrato no puede fijar etiquetas ni productos: quien consulta los nombra.

## Decisión

### 1. Un endpoint, con el producto de la clave

- `GET /v1/resolution-indicators` con la cabecera `X-API-Key`. El guard y el caso de uso exigen `analytics:read`
  (regla de oro 9). El producto es **el de la clave**.
- `date` es obligatorio. El día, la zona horaria y el tope de 20 000 tickets son los de ADR-0164 §2 y §5, con los mismos
  códigos: 422 `SUPPORT_DAY_NOT_FINISHED` y `SUPPORT_DAY_TOO_LARGE`.
- `tag` es opcional y repetible, hasta 20 nombres exactos.
- `excludeRequestsTo` es opcional: el id de un producto.

### 2. Qué tickets cuentan

- Los resueltos **por primera vez** ese día en el producto, como en ADR-0164: cada ticket cuenta en un solo día.
- No cuentan los descartados (según su estado actual) ni los importados, que no tienen marcas de estado.
- Con `tag`, solo los que **hoy** tienen alguna de esas etiquetas propias; las de su empresa no cuentan. Las archivadas
  también se pueden pedir. Un nombre que no es una etiqueta del producto se rechaza (422 `RESOLUTION_TAG_NOT_FOUND`):
  responder cero parecería que no hubo trabajo. El error no repite el nombre.
- Con `excludeRequestsTo`, se dejan fuera los que abrieron una solicitud interna a ese producto, en cualquier momento. Un id
  que no es de ningún producto no excluye nada.

### 3. Qué se responde

`total` y una fila por tema en `byTopic`, cada uno con:

| Dato | Qué cuenta |
|---|---|
| `resolvedCount` | Los tickets |
| `sla.breachedCount` | Los que tienen el reloj de resolución vencido |
| `sla.onTimeCount` | Los que lo cumplieron sin haber vencido |
| `timeInStatus` | Segundos corridos en `NEW`, `OPEN`, `WAITING_CUSTOMER` y `ON_HOLD` desde la creación hasta la primera resolución, y cuántos tickets pasaron por cada una |

- El SLA se lee del reloj de resolución guardado en el ticket. Sin reloj, con el SLA suspendido, o reabierto sin haber
  vencido, el ticket no está en ninguno de los dos conteos.
- `timeInStatus` sale de las marcas de ADR-0114, en orden fijo y solo con el producto de la clave. Una categoría sin tickets
  no aparece. Un ticket que pasó por una categoría menos de un segundo cuenta en ella con cero segundos.
- El tema es el **actual** del ticket, con su nombre actual. Sin tema, `topicId` y `name` son `null`; un tema que ya no
  existe conserva su id con `name: null`. Las filas suman lo mismo que `total`, primero las de más resoluciones y, a igual
  cantidad, por id, con la fila sin tema al final.
- Solo conteos, ids y nombres de tema: nunca contenido de tickets ni datos de personas.

### 4. De dónde sale cada dato

- Las primeras resoluciones y el tiempo en cada estado, de `ticket_status_facts`. Las solicitudes internas, de la proyección
  de dependencias de `analytics`.
- Descartado, etiquetas, tema y reloj de SLA se piden a `ticketing` por el puerto `ResolutionTicketsReader`, y los nombres de
  etiquetas y temas a `products` por `ResolutionCatalogReader` (ADR-0089 §1).

## Consecuencias

- El consumidor suma los días y calcula porcentajes y promedios.
- **Un día pasado puede cambiar.** Etiquetas, tema, descarte y SLA son los de ahora: conviene volver a pedir los últimos
  días. Un ticket reabierto deja de contar como cumplido; si su plazo vence mientras está abierto, cuenta como vencido
  desde el siguiente cambio de su reloj (por ejemplo, al resolverlo de nuevo), que es cuando se guarda el vencimiento.
- No hay proyección, migración ni índice nuevos.

## Alternativas consideradas

- **Agregar parámetros a `support-indicators`:** mezcla dos preguntas y cambia un contrato que ya se consume.
- **Recibir ids de etiquetas:** quien configura la consulta conoce los nombres, y una clave de `analytics:read` no lee el
  catálogo. Como contrapartida, renombrar una etiqueta hace que la consulta se rechace, de forma visible.
- **Responder una lista de tickets:** el alcance `analytics:read` entrega agregados, no tickets (ADR-0016).
- **Guardar el SLA y el tema en la proyección:** exige eventos, carga inicial y migración para datos que ya se leen por id.
