# ADR-0027: Estados, flujo y temas del producto: límites de los agregados

- Estado: Aceptada (precisa ADR-0002 y ADR-0020)
- Implementación: Completa
- Modificada por: ADR-0042 (temas jerárquicos)
- Fecha: 2026-10-04

## Contexto
ADR-0002 y ADR-0020 fijan qué tiene un producto (estados sobre categorías fijas, flujo versionado,
temas) pero no cómo se modela en `products` ni qué garantiza cada agregado. Las reglas del catálogo
abarcan varios estados a la vez (una categoría nunca pierde su último estado activo, un solo estado
`NEW` por defecto) y la versión de un flujo no puede cambiar una vez que hay tickets operando con ella.

## Decisión

### Catálogo de estados (`StatusCatalog`)
Un único agregado por producto con todos sus estados, cuyo id es el del producto (un producto, un
catálogo, por construcción). Una sola versión de concurrencia protege las invariantes que abarcan
varios estados: dos administradores que archivan "el otro" estado de una categoría no pueden
guardar ambos. Los estados nunca se borran, se archivan (también cuando están en uso: mover los
tickets es de `ticketing`, que reaccionará a `products.status-archived`; aún no existe).
- No se archiva el estado `NEW` por defecto, un estado que tiene un rol de sincronización, ni el
  último estado activo de su categoría (`StatusArchiveNotAllowedError`, motivo en `reason`).
- Los roles de sincronización (`INTERNAL_REVIEW`, `PENDING_COMMUNICATION`) los asigna solo la
  semilla de `CreateProduct`; no hay caso de uso para moverlos. Es decisión de este ADR: archivar
  un estado de sincronización exigiría reasignar el rol, y eso se diseña con las derivaciones (Fase 3).
- Nombres únicos entre estados activos sin distinguir mayúsculas. La categoría no cambia nunca.
- Los nombres sembrados (en español) son datos editables, no texto de interfaz.

### Flujo (`Workflow`)
Cada versión publicada es un documento inmutable y de solo inserción, con índice único
`(productId, número)`. Publicar una versión nueva no toca las anteriores: los tickets conservan la suya.
- `PublishWorkflowVersion` recibe el grafo completo y la versión sobre la que se editó
  (`basedOnVersion`): publicar sobre otra versión es un conflicto (`ConcurrencyError`) y no pisa el
  cambio de otro administrador en silencio; el índice único respalda la carrera.
- Una transición solo une estados activos del catálogo, y toda transición hacia una categoría
  `SOLVED` exige el validador `NO_OPEN_ESCALATIONS` (regla de oro 6): el modelo se rehúsa a existir sin él.
- Condiciones (rol mínimo, solo asignado, equipos del mismo producto) y validadores son datos; los
  evalúa `ticketing` al mover un ticket. No hay post-acciones todavía.
- Archivar un estado no reescribe versiones ya publicadas: `ticketing` debe tratar como no disponible
  una transición hacia un estado archivado.
- No se archiva un estado que la versión **vigente** del flujo referencia, como origen o destino de una
  transición (`StatusReferencedByWorkflowError`, `STATUS_REFERENCED_BY_WORKFLOW`, 409). Quien administra
  publica antes una versión sin ese estado y después lo archiva; las versiones anteriores son historia y
  no cuentan. Se eligió bloquear con un error tipado, y no archivar y reescribir, porque las versiones son
  inmutables. Las reglas del propio catálogo (el `NEW` por defecto, un rol de sincronización, el último
  estado de una categoría) se responden primero. Riesgo residual aceptado: una versión publicada en el mismo
  instante que el archivado puede quedar apuntando a un estado archivado, porque viven en documentos
  distintos; `ticketing` ya trata esa transición como no disponible.

### Temas (`Topic`)
Lista plana por producto; cada tema es su propio agregado porque su única regla transversal (dos
temas activos de un producto no comparten nombre, sin distinguir mayúsculas ni formas Unicode) la
respalda un índice único parcial sobre los activos. Un tema archivado libera su nombre.

### Semilla y eventos
`CreateProduct` guarda producto, catálogo y flujo versión 1 en la misma transacción. Los eventos
llevan ids, categorías y números de versión; nunca nombres de estados, temas ni equipos (regla de oro 7).

## Consecuencias
- El catálogo es un documento pequeño que se lee y escribe completo; es aceptable porque un producto
  tiene decenas de estados, no miles.
- Los tickets solo guardan ids de estado y número de versión: renombrar o archivar no los reescribe.
- [ADR-0142](0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md) responde cómo se migran los tickets de un estado
  archivado: el administrador del producto puede pasar los tickets existentes a la versión vigente, eligiendo un destino para cada
  estado sin salida. Un ticket deja de conservar siempre la versión con la que nació, pero solo cuando se pide esa pasada.
- Queda por definir cómo se reasigna un rol de sincronización.
- Un producto creado antes de la semilla (sin catálogo de estados ni flujo) no está soportado y no hay
  relleno retroactivo: aún no existen datos de producción, y todo producto nace por `CreateProduct` con su
  catálogo y su versión 1 en la misma transacción. Si apareciera uno, los casos de uso de estados y de
  flujo responden `ProductNotFoundError` (sin catálogo no hay producto utilizable) en vez de operar a medias.

## Alternativas consideradas
- **Un documento por estado:** más simple de persistir, pero la invariante "una categoría nunca queda
  vacía" no se puede garantizar sin una transacción que lea todos los estados.
- **Un documento por producto con todas las versiones del flujo:** crece sin límite y reescribe las
  versiones antiguas en cada edición.
- **Añadir automáticamente el validador de derivaciones:** oculta la regla; rechazar el flujo sin él
  obliga a que quien edita (y el editor del panel) lo vea.
