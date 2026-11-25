# ADR-0120: Catálogo de campos de la organización

- Estado: Aceptada (2026-11-23)
- Implementación: Completa (fases 1 a 4: catálogo de la organización, adopción por producto, lecturas compuestas,
  rutas de la organización y del producto, promoción con el mismo id, filtro y columna de la bandeja sin producto en la
  API, y unificación con su tarea de fondo y su avance en «Campos de la organización». Una bandeja de todos los
  productos en el panel queda para un ADR propio, por decisión del dueño del producto del 2026-11-24)
- Decidida por: el dueño del producto, el 2026-11-23, con las respuestas de «Preguntas resueltas».
- Fecha: 2026-11-23
- Modifica: [ADR-0118](0118-campos-personalizados-del-ticket.md) (§2: un campo del catálogo del producto puede
  venir de la organización; §10 y notas de la fase 3: el filtro y la columna de la bandeja por un campo de la
  organización no exigen producto; §13: la dimensión común para los informes).
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (el administrador de la organización, `tenantAdmin`, y
  `PRODUCT_ADMIN`), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría),
  [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (catálogo por producto en un único agregado),
  [ADR-0030](0030-workspace-multi-tenant.md) (la organización), [ADR-0042](0042-temas-jerarquicos.md) (reglas por
  tema), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (texto escrito por personas en
  integraciones), [ADR-0085](0085-automatizaciones-de-tickets.md) (condiciones de campos),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover y dividir hacia otro producto),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (widget de un grupo de productos)

## Resumen

Se crea un **catálogo de campos de la organización**: la definición de un campo (`key`, tipo, nombre, modo de
llenado, opciones fijas) se escribe una vez y cada producto que la necesita la **adopta**. El producto sigue decidiendo
dónde aparece y si es obligatorio (regla por defecto, reglas por tema, condiciones). El campo adoptado tiene **el mismo
`fieldId` en todos los productos**, así que los valores de los tickets, el índice de la bandeja, las automatizaciones y
mover o dividir funcionan sin cambiar su forma, y por primera vez se puede filtrar, mostrar e informar un campo a
través de productos.

| Tema | Recomendación |
|---|---|
| Forma | Un agregado nuevo, `OrganizationCustomFieldCatalog`, un documento por organización (§1) |
| Adopción | Opcional, producto por producto; nunca automática (§2) |
| Qué se comparte | `key`, `type`, `fill`, `source`, `trust`, `label`, `help` y opciones fijas (§3) |
| Qué queda en el producto | Orden, `defaultRule`, reglas por tema, condición, `visibleToCustomer`, `sharedWithIntegrations`, archivo local (§3) |
| Límite | Un campo adoptado cuenta en los 20 activos del producto; la organización tiene su propio tope (§4) |
| Choque de `key` | Promover un campo de un producto conserva su id; unificar otros productos reescribe sus referencias en una tarea de fondo (§5) |
| Quién administra | `tenantAdmin` define; `PRODUCT_ADMIN` adopta y configura en su producto; todo auditado (§6) |
| API, claims y widget | Rutas nuevas de la organización; la forma de `tasuke_fields`, `tasuke_context`, `field-values` y `/v1/me/form` no cambia (§11) |

## Contexto

ADR-0118 creó campos personalizados **por producto**: cada producto tiene su `CustomFieldCatalog` y cada campo su
`fieldId` propio. Para una organización con varios productos eso deja cuatro huecos:

- **Informes entre productos.** El mismo dato del negocio (`projectId`, `companyId`, `plan`) vive en campos distintos en
  cada producto, con ids distintos. El filtro de la bandeja exige un producto (422 `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`,
  notas de la fase 3 de ADR-0118) y el índice `{ tenantId, customFields.fieldId, customFields.value }` busca por id, no
  por `key`. El ADR futuro de informes personalizados (ADR-0118 §13) no tendría una dimensión común.
- **Definiciones que se desincronizan.** Cinco productos que piden «Plan» escriben cinco veces el nombre y las opciones.
  Basta que uno agregue «Enterprise» y otro no para que el dato deje de compararse.
- **Widget de un grupo de productos** ([ADR-0116](0116-grupos-de-productos-en-el-widget.md)). El cliente elige un alias
  y ve los campos del producto de ese alias (ADR-0118 §10). Si cada producto define «Obra» a su manera, el mismo cliente
  ve formularios distintos para el mismo dato. Las claims ya son planas por `key` en el token de un grupo (notas de la
  fase 3 de ADR-0118), así que solo falta que la definición sea una.
- **Vistas y reglas de la organización.** Un agente de varios productos no puede ver «todos los tickets del plan
  Enterprise», y una regla de automatización por campo se escribe y se mantiene en cada producto.

ADR-0118 cita el patrón del mercado: la definición del campo es reutilizable y la regla de dónde aparece vive aparte
(campos globales de Jira con su configuración por tipo de solicitud; campos de ticket de Zendesk con sus formularios).
Cuando se escribió ADR-0118, [11](../11-oportunidades-y-paridad.md) pedía «campos reutilizables»; ADR-0118 resolvió el
límite y la vista previa, pero no la reutilización entre productos.

Lo que **no** justifica este ADR, porque ya funciona:

- **Mover y dividir** hacia otro producto heredan por la misma `key` activa con el mismo `type` y `fill` (ADR-0118 §11).
- **El contexto del sistema** (página de origen, datos técnicos) ya es igual para todos los productos.
- **Los datos propios de un producto** siguen en su catálogo: este ADR no reemplaza el catálogo del producto.

El modelo actual, verificado en el código:

- `CustomFieldCatalog` (`apps/api/src/products/domain/custom-field-catalog.ts`) es un documento por producto en
  `custom_field_catalogs`, con `_id` igual al id del producto y control de versión. Valida juntos la `key` única
  (activos y archivados, sin distinguir mayúsculas), el límite de 20 activos, las condiciones de hasta dos niveles y que
  no se archive un campo que controla a otro.
- El ticket guarda en `customFields` el `fieldId`, la `key`, el `type`, el `fill` y el `trust`; el texto de los `TEXT`
  va en `pii.customFieldTexts`, también por `fieldId`.
- Las reglas por tema (`TopicTree`), las condiciones entre campos y las condiciones `CUSTOM_FIELD` de las
  automatizaciones apuntan al campo **por `fieldId`**. Una regla de automatización siempre pertenece a un producto.

## Decisión

### 1. Un agregado de la organización

- La organización tiene un catálogo propio, `OrganizationCustomFieldCatalog`, **un documento por organización** en la
  colección nueva `organization_custom_field_catalogs` (`_id` igual al `tenantId`), en el contexto `products`, junto al
  catálogo del producto.
- Cada `OrganizationCustomFieldDefinition` tiene los mismos datos de definición que un campo de ADR-0118 §2: `key`,
  `label`, `help`, `type`, `fill`, `source`, `trust` y `options` (solo las `STATIC`). No tiene regla por defecto,
  condición, visibilidad ni orden: eso es de cada producto (§3).
- Las reglas del catálogo de la organización se validan juntas, con control de versión: `key` única en la organización
  entre campos activos y archivados (sin distinguir mayúsculas), el formato de `key` de ADR-0118 y un tope de campos
  activos (§4).
- `key`, `type`, `fill`, `source` y `trust` no cambian una vez creado, igual que en ADR-0118 §2.
- Se descarta una marca «compartido» en cada definición de producto: obligaría a copiar cada cambio a todos los
  productos y a resolver conflictos entre copias (ver «Alternativas consideradas»).

### 2. Un producto adopta el campo

- **La adopción es opcional y por producto.** El campo de la organización no aparece en ningún producto hasta que se
  adopta. Adoptarlo automáticamente agregaría campos a formularios que no los necesitan y gastaría el límite de 20 de
  cada producto.
- Adoptar agrega al `CustomFieldCatalog` del producto una entrada con `scope: ORGANIZATION` y **el mismo `fieldId`** que
  el campo de la organización. El `fieldId` es un UUID único, así que no choca con los campos propios del producto.
- La entrada guarda una copia de lo inmutable (`key`, `type`, `fill`, `source`, `trust`): con eso el catálogo del
  producto valida solo su `key` única, sus condiciones y su límite, sin leer otro agregado. Como no cambian nunca, la
  copia no se desincroniza.
- Lo que sí cambia y se comparte (`label`, `help`, `options`) **no se copia**: se lee del catálogo de la organización al
  componer la vista del catálogo, el formulario (`GET /v1/me/form`) y las lecturas del ticket. Cambiar el nombre o las
  opciones en la organización vale en todos los productos a la vez, sin reescribir documentos.
- No se adopta un campo archivado en la organización, ni uno cuya `key` ya usa un campo propio del producto (activo o
  archivado): para ese caso está la unificación (§5).
- El administrador de la organización puede adoptar un campo en varios productos desde la página de la organización,
  como atajo. Cada adopción entra con la `defaultRule` `HIDDEN` para que no cambie ningún formulario hasta que el
  administrador del producto lo decida (ver «Preguntas resueltas»).

### 3. Qué se comparte y qué queda en el producto

| Dato | Dónde vive | Por qué |
|---|---|---|
| `key`, `type`, `fill`, `source`, `trust` | Organización (copia inmutable en el producto) | Son la identidad del dato: si difieren, no se comparan |
| `label`, `help` | Organización | El mismo dato se llama igual en todos los productos y en el widget de un grupo |
| Opciones `STATIC` | Organización | Si un producto agrega una opción y otro no, el informe deja de sumar |
| Opciones `HOST` | Token del cliente, sin cambios | Ya son planas por `key` en `tasuke_fields` |
| Orden en el formulario | Producto | Cada formulario tiene su propio orden |
| `defaultRule`, reglas por tema, condición | Producto | El temario es de cada producto (ADR-0118 §4, §5) |
| `visibleToCustomer` | Producto | Un producto puede mostrar el dato al cliente y otro no |
| `sharedWithIntegrations` | Producto | Los canales de Slack y los proyectos de Linear son de cada producto (ver «Preguntas resueltas») |
| Archivo | Ambos (§7) | La organización retira el dato; el producto deja de usarlo |

- Una condición de un producto puede tener como controlador un campo propio o uno adoptado, con las mismas reglas de
  ADR-0118 §5. Un campo adoptado también puede ser controlado por uno propio.
- El valor del ticket no cambia de forma: `{ fieldId, key, value, label? }` (ADR-0118 §3).

### 4. Límites

- Un campo adoptado y activo **cuenta en los 20 campos activos del producto** (ADR-0118 §2). El límite protege el
  formulario que ve el cliente, y un campo adoptado aparece ahí igual que uno propio.
- El catálogo de la organización tiene un tope propio de **30 campos activos** (constante de la plataforma). No es un
  formulario sino una lista de datos comunes; más que eso sugiere que se está usando como catálogo de cada producto.
- Un producto puede adoptar todos los que quiera dentro de sus 20.

### 5. Choque de `key` y promoción de un campo existente

Staging y producción ya tienen catálogos y tickets con valores. Dos operaciones, ambas del administrador de la
organización y auditadas:

**Promover** el campo de un producto a la organización:

- El campo de la organización nace **con el mismo `fieldId`** del campo promovido, sus datos de definición y sus
  opciones. La entrada del producto pasa a `scope: ORGANIZATION`.
- No se toca ningún ticket, regla por tema, condición ni automatización de ese producto: todos apuntan al mismo id.
- Se rechaza si la `key` ya existe en la organización o si el campo está archivado.

**Unificar** el campo propio de otro producto con un campo de la organización de la misma `key`:

- Requisitos: mismo `type`, `fill`, `source` y `trust`; en un `STATIC`, cada valor de opción usado por el campo local
  tiene que existir en el de la organización. Si no se cumplen, la página dice cuál falla y no ofrece unificar.
- Lo hace una **tarea de fondo** del planificador (`scheduled_tasks`), no una migración del despliegue, porque la pide
  un administrador. Reescribe, en lotes, idempotente y reanudable, el `fieldId` local por el de la organización en:
  `customFields` y `pii.customFieldTexts` de los tickets del producto, las reglas del `TopicTree`, las condiciones del
  catálogo y las condiciones `CUSTOM_FIELD` de las reglas de automatización del producto. El `label` de la instantánea
  de una opción se conserva.
- El campo local queda archivado con `mergedInto` (el id de la organización): las entradas viejas de la historia del
  ticket y de la auditoría, que nombran el id local, siguen resolviendo su nombre. Su `key` deja de reservarse para que
  la entrada adoptada la use, y no cuenta en el límite.
- Mientras corre, el campo local queda de solo lectura en el panel. Un ticket abierto durante la tarea que todavía
  guarda el id local lo toma la última pasada, que corre hasta que no queden documentos con ese id.

Las colecciones y los índices nuevos se crean con migración hacia adelante; los documentos existentes no necesitan
migración: una entrada de catálogo sin `scope` se lee como `PRODUCT`, igual que un campo sin `source` se lee como
`STATIC` (ADR-0118, fase 3).

### 6. Quién administra y auditoría

- Crear, editar, archivar, restaurar, promover y unificar campos de la organización es del **administrador de la
  organización** (`tenantAdmin`, [ADR-0017](0017-roles-y-permisos.md)), como el resto de la configuración de la
  organización. No necesita ver tickets para hacerlo: el mínimo privilegio de ADR-0017 se mantiene. La unificación
  muestra cuántos tickets afectará, no cuáles.
- Adoptar, dejar de usar y configurar lo que queda en el producto (§3) es del **`PRODUCT_ADMIN`** de ese producto, como
  en ADR-0118 §2.
- Cada cambio emite su evento y queda auditado ([ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md)), sin el
  `label` ni las opciones en el evento (solo `fieldId` y `key`). La tarea de unificación emite un evento al empezar y
  otro al terminar, con la cantidad de documentos reescritos.

### 7. Archivo

- **Archivar en la organización** retira el campo de todos los productos que lo adoptaron: deja de aparecer en
  formularios nuevos y sus valores siguen en los tickets, legibles y filtrables (ADR-0118 §2). Se rechaza mientras el
  campo controle un campo activo en algún producto, nombrando los productos, como hoy en un catálogo de producto.
- **Dejar de usar en un producto** archiva solo su entrada, sin afectar a los demás, y descarta sus reglas por tema
  (ADR-0118 §4). Volver a adoptarlo restaura la misma entrada, con el mismo id, sujeto al límite.
- Restaurar en la organización no restaura las entradas de los productos: cada producto lo vuelve a usar si quiere.
- Un campo de la organización no se borra, como uno de producto.

### 8. Mover y dividir, automatizaciones y bandeja

- **Mover y dividir** ([ADR-0095](0095-mover-un-ticket-a-otro-producto.md)) heredan igual que hoy (misma `key` activa
  con mismo `type`, `fill`, `trust` y `source`). Con un campo adoptado en ambos productos, el id es el mismo y las
  opciones fijas son las mismas, así que el valor siempre pasa. No cambia la regla.
- **Automatizaciones** ([ADR-0085](0085-automatizaciones-de-tickets.md)): una regla sigue siendo de un producto y su
  condición sigue apuntando al `fieldId`. Con un campo adoptado, la misma condición vale en cualquier producto que lo
  use, y copiar una regla a otro producto no exige rehacerla. Reglas de la organización, que corran en todos los
  productos, quedan fuera: las decidiría otro ADR.
- **Bandeja**: el filtro y la columna por un campo de la organización **no exigen producto**. Se aplican sobre los
  tickets que el agente ya puede ver (sus productos), con el mismo índice multivalor de ADR-0118. Un campo propio de un
  producto sigue exigiendo `productId` (422 `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`).
- **Informes**: el ADR futuro de informes personalizados (ADR-0118 §13) agrupará entre productos solo por campos de la
  organización; por un campo propio, solo dentro de su producto.

### 9. Integraciones y datos personales (regla de oro 7)

- Nada cambia en las reglas de ADR-0118 §12: un `TEXT` es texto escrito por personas y necesita el contenido de
  mensajes de ADR-0070 encendido; los demás tipos necesitan `sharedWithIntegrations` en ese producto; un `CONTEXT` con
  `trust: PAGE` y el contexto del sistema nunca salen.
- El texto de los valores sigue en `pii.customFieldTexts`; la tarea de unificación (§5) lo reescribe sin leer ni
  registrar los valores. Los logs, trazas y métricas solo llevan `fieldId`, `key`, `tenantId` y conteos.
- La guía del administrador repite la advertencia de ADR-0118 §12: ningún campo, de la organización o del producto, es
  lugar para el correo, el teléfono o un documento de identidad del cliente.

### 10. Widget de un grupo de productos

- El widget de un grupo ([ADR-0116](0116-grupos-de-productos-en-el-widget.md)) sigue mostrando los campos del producto
  del alias elegido. Si los productos del grupo adoptan el mismo campo, el cliente ve el mismo nombre y las mismas
  opciones en todos, y un valor de `field-values` o de `tasuke_fields` vale igual para cualquiera de ellos.
- No se agrega un formulario propio del grupo.

### 11. API, contratos, SDK, claims y widget

- **Rutas nuevas** de la organización, para `tenantAdmin`: listar, crear, editar, archivar y restaurar campos
  (`/v1/organization/custom-fields`), promover un campo de producto y pedir una unificación, con su estado.
- **Rutas del producto**: adoptar un campo de la organización y dejar de usarlo. La vista del catálogo del producto suma
  `scope` (`PRODUCT` u `ORGANIZATION`) en cada campo; el resto de su forma no cambia. Editar en el producto lo
  compartido de un campo adoptado responde 409 con un código propio.
- **Sin cambios de forma**: `GET /v1/me/form`, la vista del ticket del agente y del cliente, `openTicketRequestSchema`,
  las claims `tasuke_fields` y `tasuke_context`, y los atributos y métodos del widget (`field-values`, `context`,
  `setFieldValues`, `setContext`). El widget no necesita una versión nueva.
- Los esquemas nuevos van en `packages/contracts` y el SDK se regenera.

### 12. Panel

- Una página nueva **«Campos de la organización»** en la configuración de la organización: alta, edición, archivo,
  promoción, unificación con su avance, y en qué productos está adoptado cada campo.
- La página «Formulario» del producto (ADR-0118 §9) muestra los campos adoptados con la marca «De la organización», con
  lo compartido de solo lectura y un enlace a la página de la organización, y suma «Agregar un campo de la organización».
- El texto se explica con palabras, como pide ADR-0118 §9; `scope`, `ORGANIZATION` y `mergedInto` no se muestran.

### 13. Fases

1. **Catálogo de la organización y adopción** (§1 a §4, §6, §7, §11, §12): campos nuevos de la organización, adopción
   por producto y vistas compuestas. Sin promoción ni unificación.
2. **Promoción** (§5, primera parte): un campo existente pasa a la organización sin tocar tickets. Es lo que necesita
   un dato que ya vive en un solo producto del piloto.
3. **Bandeja entre productos** (§8): filtro y columna sin producto para los campos de la organización.
4. **Unificación** (§5, segunda parte), confirmada por el dueño del producto (ver «Preguntas resueltas»): hoy más de un
   producto tiene su propio campo con la misma `key`, y sin unificar no podrían adoptar el de la organización (§2). Es
   la única fase que reescribe datos existentes.

Los informes entre productos los trae el ADR de informes personalizados, sobre esta base.

## Alternativas consideradas

- **Convención de `key` compartida, sin cambiar el modelo.** El ticket ya guarda la `key`, así que un informe podría
  agrupar por `key` entre productos. Pero nada garantiza que el `type`, el modo de llenado o las opciones coincidan, el
  nombre y las opciones se desincronizan, el índice de la bandeja es por `fieldId` (haría falta otro por `key`) y no hay
  un lugar para administrar el dato. Sirve como paso intermedio, no como modelo.
- **Plantillas que se copian a cada producto.** Resuelven la primera escritura, no la desincronización: una vez copiada,
  cada definición cambia por su lado y los ids siguen siendo distintos.
- **Marca «compartido» en la definición de cada producto, sincronizada.** Mantiene un solo agregado, pero cada cambio
  tiene que escribirse en todos los productos y una escritura a medias deja copias distintas.
- **Adopción automática en todos los productos.** Cambia formularios que nadie revisó y gasta el límite de 20 de cada
  producto.
- **Que el campo de la organización reemplace al catálogo del producto** (todos los campos globales, como Jira). Es un
  cambio mayor del modelo de ADR-0118 sin un caso que lo pida: los datos propios de un producto están bien donde están.
- **Unificar con una lista de ids equivalentes** (`aliases`) en vez de reescribir. Evita reescribir tickets, pero cada
  lector (filtro, automatizaciones, mover, informes) tendría que expandir la lista para siempre. Reescribir una vez deja
  un solo id.
- **Nombre propio del campo en cada producto.** Daría flexibilidad, pero el widget de un grupo mostraría el mismo dato
  con nombres distintos y los informes tendrían que elegir uno (ver «Preguntas resueltas»).

## Consecuencias

- Un dato común se define una vez y se compara entre productos: bandeja, informes futuros y reglas copiables.
- Los productos de un grupo ofrecen al cliente el mismo campo con el mismo nombre y las mismas opciones.
- El producto pierde control sobre el nombre y las opciones fijas de un campo adoptado: si necesita otras, usa un campo
  propio.
- Las lecturas del catálogo, del formulario y del ticket componen dos agregados; un cambio en la organización se ve al
  instante en todos los productos, sin reescribir documentos.
- La unificación reescribe tickets en producción: es la parte de mayor riesgo y por eso va última, en una tarea
  reanudable, con conteos auditados y sin leer valores.
- Validar un cambio en la organización (opciones, archivo) exige leer los catálogos de los productos que adoptaron el
  campo, porque sus condiciones pueden depender de él.

## Preguntas resueltas

Respondidas por el dueño del producto el 2026-11-23:

1. **Unificación**: sí, se ofrece (fase 4). Más de un producto ya tiene su propio campo con la misma `key` (por
   ejemplo, `projectId`); como la `key` es única entre campos activos y archivados del producto, sin unificar esos
   productos nunca podrían adoptar el campo de la organización.
2. **Nombre propio en cada producto**: no. El `label` y la `help` son siempre los de la organización.
3. **`sharedWithIntegrations`**: lo decide cada producto, y por defecto no se comparte (regla de oro 7).
4. **Adopción en varios productos a la vez**: el campo entra oculto (`defaultRule` `HIDDEN`) hasta que cada producto lo
   configure.
5. **Tope del catálogo de la organización**: 30 campos activos, como constante de la plataforma.

## Notas de implementación

Fase 1 (2026-11-23). Las rutas están en [04](../04-casos-de-uso.md) y los permisos en [18](../18-roles-y-permisos.md).

- §7: archivar en la organización archiva, en la misma unidad de trabajo, la entrada de cada producto que adoptó el
  campo y descarta sus reglas por tema. Se rechaza con 409 `ORGANIZATION_CUSTOM_FIELD_IN_USE` y los `productIds` mientras
  el campo decide sobre un campo activo en algún producto; dentro del archivo, el producto rechaza con
  `CUSTOM_FIELD_CONTROLS_OTHERS` y todo vuelve atrás. Quitar en la organización una opción que compara una condición de
  un producto se rechaza igual.
- §7: si una entrada adoptada queda archivada en la organización mientras todavía decide sobre un campo activo del
  producto, sigue activa en el catálogo guardado del producto (las lecturas la muestran archivada) y se archiva en la
  primera escritura del producto después de que nada dependa de ella. Rechazar en ese momento bloquearía todas las
  escrituras del producto, también la que quita la condición; archivar o limpiar los campos que dependen de ella
  cambiaría datos sin avisar.
- §6, §12: leer el catálogo de la organización (`GET /v1/organization/custom-fields`) puede el administrador de la
  organización y el `PRODUCT_ADMIN` de algún producto, que lo necesita para adoptar. Solo el administrador de la
  organización recibe `adoptedBy` (los productos que usan cada campo); para el `PRODUCT_ADMIN` el miembro no viene, no
  está vacío, y no se lee ningún otro catálogo de producto (mínimo privilegio de ADR-0017): qué otros productos usan un
  campo es configuración de la organización.
- §2: la adopción en varios productos a la vez corre una unidad de trabajo por producto y responde el resultado de cada
  uno, en el orden pedido: `ADOPTED`, `ALREADY_ADOPTED` (un producto que ya lo usa queda igual, sin escritura) o el código
  que daría una adopción sola. Un campo `CONTEXT` entra con `OPTIONAL` en vez de `HIDDEN`, porque un campo de contexto
  no tiene regla por tema (ADR-0118).
- §2: adoptar en un producto toma la `defaultRule` pedida, `OPTIONAL` si no viene. Adoptar uno que el producto dejó de
  usar restaura su entrada; restaurar la entrada con la ruta del campo propio se rechaza.
- §1: los repositorios del catálogo de la organización lanzan un error de aislamiento si se guarda un catálogo cuyo id no
  es la organización actual, también al crearlo (ADR-0030).
- §9: el diálogo de alta y edición de un campo, también en la página «Campos de la organización», repite el aviso
  de la regla de oro 7: ningún campo es lugar para el correo, el teléfono ni el documento de identidad del cliente.

Fase 2 (2026-11-24), promoción (§5, primera parte):

- §5: `POST /v1/organization/custom-fields/promotions` con `{ productId, fieldId }` en el cuerpo y no una ruta bajo
  `:fieldId`, porque el campo todavía es del producto y no de esa colección. Responde 201 con el mismo id.
- §5: la entrada del producto conserva su lugar y toda su parte (regla, reglas por tema, condición, visibilidad,
  integraciones) y deja de guardar nombre, ayuda y opciones, que pasan a leerse de la organización. El campo de un
  producto que decide sobre otro, o cuya condición depende de otro campo propio, también se puede promover: las
  condiciones apuntan al mismo id.
- §5: se rechaza con los errores que ya existían, sin códigos nuevos: `CUSTOM_FIELD_ARCHIVED` (archivado),
  `CUSTOM_FIELD_SHARED_WITH_ORGANIZATION` (ya es de la organización), `ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN` y
  `ORGANIZATION_CUSTOM_FIELD_LIMIT_REACHED`. Un producto que ya tiene la `key`, aunque archivada, no puede adoptar el
  campo promovido desde otro producto hasta la unificación (fase 4).
- §6: solo el catálogo de la organización registra el evento `products.organization-custom-field-promoted`
  (`fieldId`, `key`, `productId`); el del producto cambia sin evento propio, en la misma unidad de trabajo.
- §12: en «Formulario», «Pasar a la organización» aparece solo para el administrador de la organización, en un campo
  propio y activo (también en «Contexto»). El diálogo dice qué pasa y cuándo no se puede, y no deja enviarlo si la
  organización ya tiene la clave o su máximo de campos activos.

Fase 3 (2026-11-24), bandeja entre productos (§8), en la API:

- §8: sin `productId`, las cláusulas de `customField` se comprueban contra el catálogo de la organización (campos activos y
  archivados, con sus opciones). Si todas nombran campos de la organización, el filtro se aplica sobre el alcance que el
  agente ya tiene (sus productos); nunca lo amplía. Si alguna nombra un campo propio de un producto, o un id que la
  organización no tiene, sigue el 422 `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`. Con `productId`, todo sigue como en ADR-0118:
  el catálogo de ese producto, con sus campos adoptados.
- §8: el mismo filtro vale en la lista, en los conteos por estado y en la búsqueda. La columna (`customFieldColumn`) ya no
  exigía producto: los valores, con la etiqueta de la opción como instantánea, salen del ticket.
- §8: la consulta no cambia: cada cláusula es un `$elemMatch` por `fieldId` y valor que responden el índice del alcance o
  el índice multivalor de ADR-0118; no hace falta un índice ni una migración nuevos.
- §12: el panel no ofrece los campos de la organización sin producto, porque la bandeja del panel siempre trabaja
  dentro de un producto. Con un producto elegido, los campos adoptados ya aparecen en el filtro y en las columnas. El
  dueño del producto decidió el 2026-11-24 cerrar la fase 3 con la API (SDK, API pública y el futuro ADR de informes) y
  dejar una bandeja de todos los productos para un ADR propio, porque cambia la navegación del panel.

Fase 4 (2026-11-25), unificación (§5, segunda parte, §6, §7, §9, §12):

- §5: `POST /v1/organization/custom-fields/:fieldId/unifications` con `{ productId, localFieldId }`, bajo el campo de la
  organización porque es el destino y ya es de esa colección (a diferencia de la promoción). `GET` en la misma ruta da
  los productos candidatos y las unificaciones hacia el campo; `GET .../:unificationId`, una con su avance. Solo el
  administrador de la organización; una solicitud repetida responde la que está en curso y vuelve a agendar su tarea,
  que es como se retoma una tarea que falló del todo. Hay a lo más una en curso por campo local: un índice único parcial
  (`tenantId, localFieldId` de las que están en curso) hace que de dos solicitudes simultáneas la segunda choque, se
  reintente y responda la primera. Cada intento lee el campo de la organización dentro de su unidad de trabajo. Un
  `unificationId` que no es un id es 404 `CUSTOM_FIELD_UNIFICATION_NOT_FOUND`, como el de otro campo.
- §5: los requisitos se comprueban en el dominio (`key` sin distinguir mayúsculas, tipo, llenado, origen, confianza y
  las opciones `STATIC` del campo local en las de la organización) y, en el almacén, que ningún ticket guarde un valor
  que la organización no tenga (`VALUES`), sin leer los valores. Se rechaza con 409
  `CUSTOM_FIELD_UNIFICATION_INELIGIBLE` y el motivo en `reason`; la página lo dice con palabras y no ofrece unificar.
  Solo un campo propio y activo es candidato: uno archivado con la misma `key` sigue impidiendo adoptar el campo.
- §5: la unificación es un agregado propio (`custom_field_unifications`, creada con la migración
  `2026-11-24-001-custom-field-unifications`, con dos índices que empiezan por `tenantId`) para que cada lote cuente sus
  tickets en su propia transacción sin chocar con quien edita los catálogos. Los tickets no necesitan índice nuevo: se
  encuentran por `customFields.fieldId` con el índice multivalor de ADR-0118.
- §5, §9: la tarea `products.unify-custom-field` reescribe, en lotes de 200 en una unidad de trabajo cada uno, la
  entrada del valor (`fieldId` y `key`) y su texto en `pii.customFieldTexts` con `$set` posicional en el almacén, sin leer
  valores; el `label` de la opción no cambia. La versión del ticket no se sube, para no perder la edición de un agente
  que guarda un ticket cargado antes del lote (rechazarla como conflicto la perdería): antes del cambio de producto
  vuelve a escribir el id local y lo toma la pasada siguiente; desde el cambio, el almacén de tickets guarda la fusión
  (`custom_field_merges`, del contexto de tickets, creada por la misma migración) y el repositorio de tickets escribe un
  valor del campo fusionado con el id y la `key` del campo de la organización, conservando el valor y su `label`. Cuando ningún ticket tiene el id local,
  una sola unidad de trabajo cambia el producto al campo de la organización: el campo local se archiva con `mergedInto`,
  la entrada adoptada toma su lugar con su parte del producto, las condiciones del catálogo, las reglas por tema y las
  condiciones `CUSTOM_FIELD` de las automatizaciones pasan al id de la organización. Después, la última pasada corre
  hasta que no quede ningún ticket con el id local, y la unificación termina con su evento: la unidad de trabajo que la
  termina vuelve a contar los tickets con el id local y, si alguno lo tiene, hace otra pasada. Cada corrida hace una
  parte de los lotes y se vuelve a agendar; una que falla se reintenta, hasta 10 veces.
- §5, §9: un ticket que ya tiene un valor del campo de destino conserva ese valor, y la tarea le quita, en el mismo lote
  y sin leer valores (`$pull` por id en el almacén), la entrada del campo de origen y su texto en `pii.customFieldTexts`.
  Vale en los dos sentidos: al unificar se queda el valor del campo de la organización (el que la escritura de un ticket
  ya fusionado deja junto al id local); al devolver los tickets de una unificación fallida (`REVERT`), el del campo
  local. Así un ticket nunca tiene dos valores de un mismo campo y la cuenta de tickets con el id de origen llega a cero,
  de modo que la unificación termina.
- §5: mientras la tarea corre, una edición de un agente sobre un ticket ya reescrito encuentra el valor por su `key`
  (sin distinguir mayúsculas) y lo reemplaza o lo borra, en vez de dejar dos valores con la misma `key`. Solo lo busca
  bajo el id de un campo unificado con el editado (el de la organización hacia el que se unifica, o el local ya
  fusionado) y del mismo tipo: el valor huérfano de otro campo con la misma `key` nunca se toma. Mientras tanto,
  el filtro y las automatizaciones sobre el campo ven los tickets a medio reescribir; la tarea es corta.
- §5, §7: mientras corre, el campo local es de solo lectura (definición, archivo, promoción, reglas por tema) y también
  el campo de la organización (editarlo o archivarlo), con 409 `CUSTOM_FIELD_UNIFYING`. Al cambiar el producto se
  vuelven a comprobar los requisitos contra el campo de la organización tal como está (un cambio que se cruzó con la
  solicitud). Si ya no cumple, o el campo de la organización ya no existe o está archivado, no se fusiona nada y la
  unificación falla con un motivo fijo (`KEY`, `TYPE`, `FILL`, `SOURCE`, `TRUST`, `OPTIONS` u
  `ORGANIZATION_FIELD_UNAVAILABLE`, nunca un valor): la tarea devuelve, en lotes y solo en los tickets del producto,
  los valores que ya había reescrito al campo local y su `key` (paso `REVERT`, todavía `RUNNING`, con los dos campos de
  solo lectura); la unidad de trabajo que la termina vuelve a contar los tickets del producto con el id de la
  organización y, si no queda ninguno, libera el campo local y la deja `FAILED` con `failureReason` y `failedAt`. Los
  dos campos vuelven a ser editables y el campo local, que sigue siendo del producto, se puede volver a unificar (una
  unificación nueva). Al quedar `FAILED` emite `products.organization-custom-field-unification-failed` con los ids, la
  `key`, el motivo y los conteos de lo que alcanzó a reescribir, y queda en la auditoría como los otros dos eventos.
  «Unificar productos» la muestra como «No se pudo unificar» con el motivo en palabras y ofrece «Volver a intentar»
  (la misma confirmación) mientras el campo se pueda unificar.
- §5: la historia del ticket conserva el id local; la lectura del catálogo del producto nombra el campo unificado con el
  nombre del campo de la organización (`mergedInto`), así que la historia y la auditoría siguen diciendo su nombre.
  «Formulario» no lo lista entre los archivados ni deja restaurarlo.
- §6: los eventos `products.organization-custom-field-unification-started` (con `tickets`), `-completed` (con
  `tickets`, `topicRules`, `conditions` y `automationRules`) y `-failed` (los mismos conteos y `reason`) llevan ids, la `key` y conteos; la auditoría guarda los
  conteos solo en esos eventos. Al cambiar el producto se registran también el archivo del campo local y la adopción.
- §12: «Unificar productos», en el menú de cada campo de «Campos de la organización», muestra cada producto con un campo
  propio de la misma clave, cuántos tickets tienen un valor, si se puede unificar o por qué no, una confirmación y el
  avance mientras corre. «Formulario» muestra el campo local de solo lectura mientras se unifica. La página vuelve a
  leer los campos cada vez que ve una unificación terminada (también si la primera respuesta ya la trae terminada) y al
  cerrar el diálogo mientras una corre; una lectura que falla se dice y se repite, esperando el doble cada vez.

