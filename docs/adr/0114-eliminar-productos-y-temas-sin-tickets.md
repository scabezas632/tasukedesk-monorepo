# ADR-0114: Eliminar productos y temas sin tickets, y desactivar productos

- Estado: Aceptada (2026-11-16)
- Implementación: Pendiente (en curso en `feat/delete-products-and-topics`)
- Decidida por: el dueño del producto, 2026-11-16: un producto o un tema se puede eliminar solo si no tiene ningún
  ticket relacionado; el mismo día pidió que el diálogo diga dónde se relaciona y ofrezca eliminar o no, y que se agregue desactivar un producto, con el correo a un producto inactivo a triage, enlazado al ticket original.
- Fecha: 2026-11-16
- Relacionada con: [ADR-0018](0018-triage-y-numeracion.md) (triage del correo sin producto resoluble),
  [ADR-0020](0020-valores-iniciales-de-un-producto.md) (lo que se crea con un producto),
  [ADR-0042](0042-temas-jerarquicos.md) (árbol de temas, archivar y restaurar),
  [ADR-0080](0080-respuestas-rapidas-por-producto.md) (respuestas rápidas que nombran temas),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (condiciones de las reglas por tema),
  [ADR-0086](0086-encuesta-csat.md) (§11, temas excluidos de la encuesta),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (tickets movidos entre productos),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (tickets dependientes en otro producto)

## Contexto

Hoy no hay forma de quitar un producto ni un tema:

- **Productos.** La API solo crea, lista y lee productos (`POST /v1/products`, `GET /v1/products`,
  `GET /v1/products/:productId`; docs/04). El agregado `Product` tiene `active`, y un producto inactivo no acepta
  tickets ni autentica clientes, pero ningún caso de uso lo pone en `false`. Un producto creado por error o de prueba
  queda para siempre en el selector, los filtros y los informes.
- **Temas.** Se archivan y se restauran (ADR-0042), nunca se borran, porque los tickets siguen apuntándoles. Un tema
  creado por error o con un nombre equivocado que nadie usó queda archivado para siempre en el árbol.

La razón para no borrar es la integridad del historial: un ticket, sus métricas y su auditoría nombran el producto y el
tema que tenían. Si nada los nombra todavía, esa razón no se aplica.

## Decisión

### 1. La regla común: sin tickets relacionados

Un producto o un tema se puede **eliminar definitivamente** solo si no tiene **ningún ticket relacionado**, en
cualquier estado y categoría (abierto, resuelto, cerrado, descartado como `NOT_SUPPORT`, fusionado o dividido). Si
tiene alguno, la opción es archivar (temas, ADR-0042) o desactivar (productos, §4). Eliminar no se
puede deshacer.

La comprobación se hace en el caso de uso, dentro de la misma transacción que borra, para que un ticket creado mientras
tanto no quede apuntando a algo eliminado.

### 2. Eliminar un tema (`DeleteTopic`)

- `DELETE /v1/topics/:topicId`, 204. Solo el `PRODUCT_ADMIN` del producto del tema, igual que archivar.
- **Relacionado** significa: algún ticket tiene hoy ese `topicId`. Lo sirve el índice
  `{ tenantId, productId, topicId, createdAt, _id }` de `tickets`.
- El tema no puede tener **hijos**, activos ni archivados: se eliminan o se mueven antes, igual que archivar exige no
  tener hijos activos (ADR-0042). Así no hay borrado en cascada de un subárbol.
- Se puede eliminar un tema activo o archivado.
- **Dónde se usa.** Antes de eliminar, `GET /v1/topics/:topicId/usages` (200) dice dónde se relaciona el tema:
  - los tickets que lo tienen (cuántos), que bloquean;
  - los subtemas, que bloquean;
  - las respuestas rápidas que lo nombran (`topicIds`, ADR-0080), con su título;
  - las reglas de automatización con una condición o una acción «Cambiar tema» (`SET_TOPIC`) por ese tema
    (ADR-0085), con su nombre;
  - si está en los temas excluidos de la encuesta (ADR-0086 §11).
- **Eliminar o no.** El panel muestra esa lista en el diálogo de eliminación. Si hay tickets o subtemas, solo ofrece
  cerrar (y archivar, si el tema está activo). Si no, ofrece **Eliminar** o **Cancelar**. Eliminar quita el tema de las
  respuestas rápidas, de las condiciones y acciones de las reglas y de los temas excluidos en la misma transacción.
  Una regla que pierde una condición o una acción por el tema se pausa (`enabled: false`, ADR-0085), porque ya no hace
  lo que su autor definió (sin condiciones se aplicaría a todos los tickets); el diálogo lo avisa y se reactiva a mano.
- Errores: 409 `TOPIC_HAS_TICKETS`, 409 `TOPIC_HAS_CHILDREN`, 404 `TOPIC_NOT_FOUND`.
- Evento `products.topic-deleted` con el id del tema y el de su padre; queda en la auditoría.

### 3. Eliminar un producto (`DeleteProduct`)

- `DELETE /v1/products/:productId`, 204. Solo el administrador de la organización (`TENANT_ADMIN`), quien también lo
  crea; el `PRODUCT_ADMIN` recibe 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED`.
- **Relacionado** significa: algún ticket tiene ese `productId`, o alguna derivación va a un equipo del producto.
- Se borra con el producto todo lo que solo existe por él: catálogo de estados, árbol de temas, etiquetas, flujos de
  trabajo, equipos, políticas y asignaciones de SLA, reglas de automatización, respuestas rápidas de producto y de
  equipo, buzones de soporte, claves de servicio, contactos, logos del widget y firmas. Los agentes siguen existiendo y
  pierden sus roles en el producto.
- La auditoría no se borra: conserva el registro de lo que pasó, incluida la eliminación.
- **Dónde se usa.** Antes de eliminar, `GET /v1/products/:productId/usages` (200) dice cuántos tickets y derivaciones
  lo relacionan (bloquean) y cuántos elementos de cada tipo se borrarán con él (equipos, reglas, claves, contactos,
  buzones, etc.), y qué agentes perderán su rol.
- **Eliminar o no.** El panel muestra esa lista en el diálogo. Con tickets o derivaciones, solo ofrece cerrar. Sin
  ellos, ofrece **Eliminar** (con el nombre del producto escrito para confirmar) o **Cancelar**.
- Un ticket movido a otro producto (ADR-0095) no cambia de `productId`: el de origen queda en su producto, descartado
  con `MOVED`, y se abre uno nuevo en el destino. Así, mover un ticket de A a B deja un ticket en cada uno y ninguno de
  los dos productos se puede eliminar.
- Errores: 409 `PRODUCT_HAS_TICKETS`, 404 `PRODUCT_NOT_FOUND`.
- Evento `products.product-deleted` con el id del producto.

### 4. Desactivar y reactivar un producto (`DeactivateProduct`, `ReactivateProduct`)

Para un producto con tickets, que no se puede eliminar, la salida es desactivarlo. Usa el `active` que el agregado ya
tiene (`product.ts:39`) y que hoy nadie pone en `false`.

- `POST /v1/products/:productId/deactivate` y `POST /v1/products/:productId/reactivate`, 204, idempotentes. Solo el
  `TENANT_ADMIN`, igual que eliminar; el `PRODUCT_ADMIN` recibe 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED`.
- Se puede desactivar con tickets abiertos. El diálogo del panel muestra cuántos tickets siguen abiertos y ofrece
  **Desactivar** o **Cancelar**.
- **Lo que deja de funcionar**, porque ya se comprueba con `active` en el código actual:
  - no se abren ni se clasifican tickets nuevos (`OpenTicket`, `TriageTicket`; `product.ts:218-220`), por ningún canal;
  - los clientes no se autentican (`customer-identity.directory.ts:44`), así que el widget del producto deja de
    funcionar, y su apariencia pública no se sirve (`public-widget-appearance.directory.ts:26`);
  - no recibe solicitudes internas de otros productos (`ticketing-directories.ts:325`, ADR-0110);
  - **el correo va a triage.** Un correo a un buzón del producto inactivo, nuevo o en respuesta a un ticket suyo, se
    trata como un correo sin producto resoluble (ADR-0018): abre un ticket en triage, sin acuse de recibo (ADR-0050),
    y la mesa de ayuda lo clasifica en un producto activo. El ticket original no recibe el mensaje ni cambia;
  - **el ticket de triage se enlaza al original.** Si el correo es una respuesta a un ticket del producto inactivo
    (lo resuelve la entrada de correo como hoy, por sus cabeceras, ADR-0048; la comprobación de que el producto está
    inactivo va antes de agregar el mensaje al ticket encontrado), el ticket de triage apunta al original
    por su `origin`, con un tipo nuevo, igual que el `MOVE` de ADR-0095 §5. Es un enlace de un solo sentido y no una
    relación de ADR-0076, que exige el mismo producto (`ticket-relation.schema.ts:25`, `productId` obligatorio). El
    panel muestra en el ticket de triage el número del original; abrirlo sigue las reglas de acceso de siempre, así
    que un agente sin rol en el producto inactivo ve el número pero no el ticket. El enlace se conserva cuando el
    ticket sale de triage;
  - no se puede dar como dueño de un producto nuevo (`agent-product-owner-grant.ts:19`).
- **Lo que sigue funcionando:** los tickets existentes, sus mensajes, la auditoría y analytics se leen como siempre, y
  los agentes con rol en el producto pueden seguir trabajando y cerrando los tickets abiertos.
- El panel marca el producto como «Inactivo» y lo saca de los selectores para crear cosas nuevas, pero lo deja en los
  filtros y los informes.
- Reactivar devuelve todo a como estaba: la configuración no se toca al desactivar.
- Eventos `products.product-deactivated` y `products.product-reactivated`; quedan en la auditoría.
- Un producto inactivo y sin tickets se puede eliminar (§3).

### 5. Lo que no cambia

- Archivar y restaurar temas sigue igual (ADR-0042).
- Un id eliminado no se reutiliza: los ids son UUID.
- No hace falta migración: es un caso de uso nuevo y no cambia datos guardados.

## Preguntas abiertas

Ninguna. La de analytics se cerró revisando el código (2026-11-16): sus dos colecciones de hechos guardan siempre un
ticket (`csat-survey-fact.schema.ts:34`, `ticketId` obligatorio; `ticket-dependency-fact.schema.ts:41-44`, los dos
tickets y sus productos obligatorios). Un producto o un tema sin tickets no tiene hechos, así que eliminarlo no deja
métricas huérfanas ni hay que borrar nada en analytics.

## Consecuencias

- Se pueden corregir errores de configuración sin dejar restos para siempre en el árbol, el selector y los informes.
- El historial queda intacto: nada que un ticket nombre se puede eliminar.
- Eliminar un producto toca casi todos los contextos (unas 28 colecciones guardan `productId`), así que necesita un
  puerto por contexto para borrar lo suyo dentro de la misma transacción, y pruebas de integración que confirmen que no
  queda nada huérfano.

## Alternativas descartadas

- **Borrar siempre, con tickets incluidos.** Rompe el historial, las métricas y la auditoría de tickets reales.
- **Rechazar con 409 `TOPIC_IN_USE` si alguna configuración nombra el tema.** Obliga a editar a mano cada respuesta
  rápida y cada regla antes de eliminar; el diálogo con la lista y la limpieza en la misma transacción da el mismo
  control con un solo paso.
- **Solo archivar o desactivar, nunca borrar.** Es lo que hay hoy y deja para siempre los restos de lo creado por error.
