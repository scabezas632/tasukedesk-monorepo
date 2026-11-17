# ADR-0089: Métricas de CSAT en `analytics`, motivos archivables y visibilidad del informe

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-28
- Aceptada: 2026-10-28 (dueño del producto)
- Modifica: [ADR-0086](0086-encuesta-csat.md) (§7: dónde viven las métricas y quién ve el informe; §8: los motivos se
  identifican por id y se archivan en lugar de borrarse)
- Modificada por: [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (§1: los eventos de la encuesta y la proyección de CSAT llevan
  el grupo y el alias del ticket, y el informe y su desglose se filtran por ellos)
- Relacionada con: [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (todo agente con un rol
  en el producto lee sus tickets), [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) (lectura de la
  configuración del producto), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (outbox e inbox por consumidor),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del ticket),
  [11](../11-oportunidades-y-paridad.md) (informes de CSAT)

## Contexto
El primer informe de CSAT (ADR-0086 §7) salió como una lectura directa: el contexto `satisfaction` consulta su propia
colección `satisfaction_surveys` y calcula el CSAT % del período. Funciona, pero deja tres diferencias con lo que dice
ADR-0086 y una pregunta abierta:

- **Dónde vive la métrica.** ADR-0086 §7 dice que la métrica «vive en `analytics` como una proyección de los eventos».
  La lectura directa no es una proyección, y el desglose por agente, equipo, tema y canal que pide el mismo §7 necesita
  datos (tema, canal, equipo en la calificación) que hoy los eventos no llevan, así que `analytics` tendría que leer la
  colección de otro contexto.
- **Motivos por texto.** ADR-0086 §8 dice que las métricas llevan ids (también los de los motivos), pero el informe
  agrupa por el texto guardado en cada encuesta. Si el administrador quita un motivo de la lista, el informe ya no
  puede nombrarlo con el texto vigente y el id deja de tener dueño.
- **Quién ve el informe.** La API admite a cualquier agente con un rol en el producto y al administrador de la
  organización; la página del panel se muestra solo al `PRODUCT_ADMIN`. Las dos superficies no coinciden.

Staging ya tiene encuestas del piloto, así que cualquier cambio de modelo necesita una migración hacia adelante; no
existe una herramienta para volver a reproducir eventos del outbox.

## Decisión

### 1. Las métricas de CSAT viven en una proyección del contexto `analytics`
- Un contexto nuevo, `analytics`, guarda una **proyección de CSAT** alimentada por los eventos de la encuesta. Hay **una
  fila por encuesta**, es decir, por ciclo de resolución, con clave `surveyId` y única por `ticketId` + ciclo.
- Los eventos de la encuesta pasan a **`schemaVersion` 2** y suman lo que la proyección necesita para no leer nunca la
  colección de otro contexto: la **escala**, el **equipo dueño** (`ownerTeamId`, también en `satisfaction.rated`), la
  **fuente** del ticket (el canal) y el **id del tema**. Siguen llevando solo ids y valores, nunca el comentario, el
  texto de los motivos ni la dirección del cliente (ADR-0086 §8, regla de oro 7).
- **La métrica conserva la semántica de cohorte que ya está publicada:**
  - la población son las encuestas **enviadas** en `[from, to)`;
  - respondidas, positivas, la distribución por valor y los motivos se cuentan sobre los miembros de esa cohorte que
    calificaron, cuando sea que hayan calificado (gana la última calificación);
  - **CSAT % = positivas / respondidas**; **tasa de respuesta = respondidas / enviadas**;
  - las encuestas omitidas no cuentan como enviadas.
- El manejador es **idempotente a través del inbox**, como las demás proyecciones, y **tolera el desorden**: una
  calificación que llega antes que su envío no se pierde ni retrocede la fila.
- **Carga inicial:** una migración de datos siembra la proyección desde `satisfaction_surveys` existente. Es el único
  momento en que se leen las encuestas guardadas; después, la proyección se alimenta solo de eventos.
- Una encuesta **vencida no emite nada** (como dice ADR-0086 §9): el vencimiento no cambia la proyección.
- El **desglose** por agente, equipo, tema y canal se construye después sobre esta misma proyección.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §15: los eventos y la proyección llevan también el
> `groupId` y el `aliasId` del ticket, y el informe y su desglose se filtran por grupo y por alias.

### 2. Los motivos se identifican por id y se archivan, no se borran
- Cada motivo de calificación baja gana la marca **`archived`**.
- Al reemplazar los ajustes de la encuesta, el administrador **no puede quitar un motivo que ya existe**: la API lo
  rechaza con un error de dominio. Para dejar de ofrecerlo, lo **archiva**.
- Los motivos archivados **no se ofrecen** en la página pública de la encuesta.
- Las métricas devuelven solo **`reasonId`**, nunca el texto. El panel resuelve el nombre vigente desde los ajustes del
  producto y marca los archivados. Así §8 de ADR-0086 se cumple al pie de la letra: las métricas llevan ids.
- La encuesta sigue guardando el texto del motivo en el momento de la calificación (ADR-0086 §5) para el historial del
  ticket; el informe ya no lo usa.

### 3. Rol mínimo para ver el informe de CSAT
- Los ajustes de la encuesta de cada producto suman **`reportMinimumRole`**: `AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`.
  El valor por defecto es **`PRODUCT_ADMIN`**, también para los productos que ya tienen ajustes guardados.
- La regla se aplica en la **política del caso de uso de las métricas** (regla de oro 9), no en el panel: la API y el
  panel muestran lo mismo. El panel solo oculta la entrada del menú y la página a quien no alcanza el rol.
- **El administrador de la organización sin un rol en el producto nunca ve el informe.** Según ADR-0063, no puede leer
  los tickets del producto, y ADR-0086 §8 reserva los motivos para quien puede ver el ticket.
- Fundamento: con ADR-0063 todo agente con un rol en el producto ya lee todos sus tickets, así que este ajuste es una
  **elección de producto** (qué se muestra a quién), no un límite de seguridad.

## Consecuencias
- `analytics` deja de depender de las colecciones de `satisfaction`: los informes y el desglose futuro leen solo su
  propia proyección, y el contexto puede moverse a otro almacén sin tocar la encuesta.
- Los eventos de la encuesta cambian de versión; los consumidores existentes (historial del ticket, aviso de
  calificación baja, auditoría) deben aceptar las dos versiones mientras haya eventos v1 en el outbox.
- La migración de carga inicial corre una vez por organización. Las encuestas que la migración siembra y los eventos
  que llegan después convergen en la misma fila gracias al inbox y a la tolerancia al desorden.
- El administrador ya no puede borrar un motivo, solo archivarlo: la lista crece, pero el informe siempre puede
  nombrar cada id que aparece en una encuesta.
- La página pública de la encuesta ofrece solo los motivos activos.
- Un producto que quiera abrir el informe a supervisores o a todos sus agentes lo cambia en un ajuste; hasta entonces,
  el informe queda en manos del `PRODUCT_ADMIN`, como hoy en el panel.
- El administrador de la organización que quiera ver el informe necesita un rol en el producto, igual que para leer
  sus tickets.

## Notas de implementación
- §1: el tema viaja en los eventos como `topicId` (nulo si el ticket no tiene tema): la encuesta lo toma del ticket al
  abrirse. Las encuestas guardadas antes de esta versión no lo tienen, así que sus filas de la carga inicial quedan sin
  tema.
- §1: el manejador no lee nunca la encuesta. Un evento v1 que no trae escala, canal, tema o equipo deja ese dato como
  está en la fila (la carga inicial lo trajo de la encuesta). Solo un evento v1 escrito por una versión anterior
  durante el despliegue podría dejar una fila sin escala; esa fila cuenta como enviada, pero su calificación no se
  clasifica.
- §1: «gana la última calificación» se decide por la versión de la encuesta (`aggregateVersion` del evento); la carga
  inicial guarda la versión de la encuesta, así que un evento ya reflejado en ella no cambia nada.
- §2: una migración devuelve, archivados, los motivos que las encuestas nombran y los ajustes ya no tienen, con el
  último texto guardado; respeta el tope de 100 y solo registra cuántos quedaron fuera.
- §1 y §3: el desglose es `GET /v1/products/{productId}/satisfaction-survey/metrics/breakdown?from&to&dimension=`
  (`assignee`, `ownerTeam`, `topic` o `channel`, que es la fuente del ticket). Usa la misma cohorte que el informe y
  devuelve un grupo por id o código de canal (nulo para las encuestas sin ese dato), ordenado por enviadas; el panel
  pone los nombres. El desglose **por agente** pide además `SUPERVISOR` o `PRODUCT_ADMIN` en el producto, aunque
  `reportMinimumRole` sea `AGENT` (decisión del dueño del producto, 2026-10-28); los otros siguen la regla del informe.

## Alternativas consideradas
- **Modificar ADR-0086 y mantener la lectura directa:** era el camino corto, pero obligaba a `analytics` a leer
  `satisfaction_surveys` para el desglose y a sumar tema y canal a la encuesta solo para el informe. Se descartó: la
  proyección por eventos es el patrón de las demás estadísticas y respeta los límites entre contextos.
- **Un ajuste de visibilidad por organización en lugar de por producto:** más simple de configurar, pero cada producto
  tiene su propio equipo y su propio administrador, y los demás ajustes de la encuesta ya son por producto. Se
  descartó.
- **Borrar motivos y conservar solo su texto en la encuesta:** mantenía la lista corta, pero el informe tendría que
  agrupar por texto (contra §8) y un renombre partiría un motivo en dos.
- **Dejar ver el informe al administrador de la organización sin rol en el producto:** se descartó por coherencia con
  ADR-0063 y ADR-0086 §8: los motivos son la queja del cliente sobre un ticket que esa persona no puede leer.
