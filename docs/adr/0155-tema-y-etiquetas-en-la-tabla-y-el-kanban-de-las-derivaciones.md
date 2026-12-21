# ADR-0155: Tema y etiquetas del ticket en la tabla y el kanban de las derivaciones

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0161](0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) (§2: el tema y la
  primera etiqueta van en la segunda línea de la columna «Ticket»)
- Decidida por: el dueño del producto, que el 2026-12-16 pidió, para las derivaciones a otro equipo, «la tabla y el
  kanban deben tenerlo»: el tema y las etiquetas del ticket. Qué ticket se muestra cuando la derivación tiene varios
  (§1), dónde va en la fila (§2) y lo que se muestra cuando falta un dato (§3) son decisiones técnicas de la
  implementación.
- Fecha: 2026-12-16
- Modifica: [ADR-0129](0129-tabla-y-kanban-de-las-derivaciones.md) §6 (API) y §7 (tarjeta)
- Relacionada con: [ADR-0042](0042-temas-jerarquicos.md) (la ruta del tema), [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md)
  (las etiquetas del ticket), [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §6 (lo que ve un especialista),
  [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md) (varios tickets en una derivación)

## Contexto
Una derivación no crea un ticket nuevo: el otro equipo trabaja sobre el mismo ticket, que ya tiene su tema y sus
etiquetas. Pero la cola de derivaciones (la de un equipo y «Mis derivaciones», en tabla y en kanban) solo muestra el
número, el asunto, el inicio del mensaje y la prioridad del ticket. Para saber de qué tema es o qué etiquetas tiene, hay
que abrir cada derivación.

## Decisión

### 1. El ticket que se muestra
Se muestran el tema y las etiquetas del primer ticket de la derivación, el ticket de origen (ADR-0066 §5). Es el mismo
ticket del que la fila y la tarjeta ya muestran el número, el asunto y la prioridad. Los demás tickets siguen contados
como «+N».

### 2. Dónde se muestra
- **Tabla:** en una segunda línea dentro de la celda del ticket, debajo del asunto y del inicio del mensaje. Primero va
  la ruta del tema («Facturación › Cobros»), en texto secundario y cortada con puntos suspensivos si no entra. Después
  van las etiquetas, con los mismos chips de la bandeja (ADR-0091 §4).
- **Kanban:** la misma línea, debajo del asunto y antes del equipo.

No es una columna nueva. Las columnas de la tabla desaparecen según el ancho de la cola (ADR-0129). A 1440 px, la cola
mide 1240 px (77,5 rem), y una columna más haría desaparecer «Abierta» y «Nivel» en la cola de un equipo, y «Equipo» en
«Mis derivaciones». Dentro de la celda del ticket, el tema y las etiquetas se ven en todos los anchos, también en el
teléfono, y ninguna columna se pierde. La fila pasa a tener dos líneas cuando el ticket tiene tema o etiquetas, como
la bandeja cuando un ticket tiene etiquetas.

En el teléfono, el asunto sigue limitado a dos líneas, y el tema y las etiquetas van debajo, siempre a la vista.

### 3. Cuando falta un dato
- Sin tema y sin etiquetas, o con un ticket que no se puede leer, no se muestra la línea.
- Sin tema, se muestran solo las etiquetas. Sin etiquetas, solo el tema.
- Un tema que el directorio del producto no conoce se muestra como «—», como en el resto del panel.
- Solo se muestran las etiquetas del ticket, no las de la empresa del cliente. La cola de derivaciones no lleva nada
  del cliente (regla de oro 7).

### 4. Quién lo ve
Lo ven los mismos que ya ven el asunto del ticket en la cola: quien puede leer el ticket. Un especialista ya ve el tema
y las etiquetas al abrir el ticket (ADR-0055 §6), y los nombres salen del directorio del producto, que lee todo agente
con un rol en él (ADR-0038). En «Mis derivaciones», que mezcla productos, cada fila toma los nombres del directorio de
su producto.

### 5. API
- `EscalationTicket`, lo que una lista de derivaciones muestra de cada ticket, agrega `topicId` (un id, o `null` si el
  ticket no tiene tema) y `tagIds` (los ids, en el orden en que se agregaron). Solo ids: los nombres salen del
  directorio. Los dos son opcionales en el contrato, así un cliente anterior sigue leyendo la fila.
- Se leen del ticket al armar la página, como el resto de los datos del ticket. No se guarda una copia, así que no hay
  migración, y un cambio de tema o de etiquetas se ve en el siguiente refresco de la cola.
- Un ticket guardado antes de las etiquetas responde `tagIds: []`.
- Se regeneran el OpenAPI y el SDK.

### 6. Reglas de oro
- Regla 7: no se agrega ningún dato personal. Las etiquetas son marcas internas y no llegan a ninguna integración
  (ADR-0091 §6). La portada de Slack y las herramientas del MCP leen la misma lista de derivaciones, pero arman su
  propia vista: Slack toma del ticket solo el número y si tiene asunto, y el MCP solo cuenta los tickets. Ninguna de las
  dos recibe estos campos.

## Consecuencias
- La fila y la tarjeta pasan a tener una línea más cuando el ticket tiene tema o etiquetas.
- El contrato público agrega dos campos opcionales. Los clientes que no los usan no cambian.
- No hay migración ni datos nuevos guardados.

## Alternativas consideradas
- **Una columna «Tema y etiquetas».** Se descartó por el ancho (§2): en las pantallas más comunes haría desaparecer
  otras columnas.
- **Filtrar la cola por tema o por etiqueta.** No se pidió. Si hace falta, se decide aparte.
- **Mostrar los temas y las etiquetas de todos los tickets de la derivación.** Se descartó para que la fila siga
  describiendo un ticket. Los demás tickets se ven al abrir la derivación.
