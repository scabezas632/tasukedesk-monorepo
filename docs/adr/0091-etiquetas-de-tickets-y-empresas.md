# ADR-0091: Etiquetas de tickets y de empresas

- Estado: Aceptada (2026-10-30)
- Implementación: Completa (catálogo por producto, §1; etiquetas del ticket, §2; etiquetas de la empresa por producto, §3;
  campo de lectura `companyTagIds` y filtros de la bandeja, §4; condiciones y acciones de las automatizaciones, §5;
  privacidad comprobada, §6: solo las vistas de agente las llevan, nunca el widget, las vistas del cliente, los correos y
  avisos, Slack ni Linear; historial y auditoría solo con ids, §7; API y panel, §8)
- Decidida por: el dueño del producto (aceptada el 2026-10-30)
- Modificada por: [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) (§1: una etiqueta archivada se puede editar; §4: el recorrido de una empresa es una tarea programada, con más causas de refresco)
  y [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (aceptada el 2026-11-25: §6, las etiquetas pueden llegar a un
  cliente MCP con el permiso de los datos del ticket)
- Modificada por: [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (§4: la fila muestra la primera etiqueta y «+n»)
- Fecha: 2026-10-29
- Modifica: [ADR-0085](0085-automatizaciones-de-tickets.md) (§2: condiciones por etiqueta del ticket y
  de la empresa; §3: agregar y quitar una etiqueta del ticket como acción)
- Decisiones de producto (2026-10-29): las etiquetas son marcas internas y múltiples (por ejemplo, «riesgo de
  churn») que complementan al tema, que sigue siendo la clasificación única y estable del ticket. Un catálogo por
  producto; solo el `PRODUCT_ADMIN` crea, renombra y archiva etiquetas, también desde el selector escribiendo un
  nombre nuevo; los agentes solo aplican etiquetas activas. Las etiquetas en uso se archivan, no se borran. Nombre único
  por producto y color opcional. Los tickets `CLOSED` y descartados también se etiquetan. Las etiquetas de empresa se asignan por empresa y producto, solo por el
  `PRODUCT_ADMIN` del producto y desde la vista de la empresa; el ticket no las copia y la bandeja las muestra leídas
  de la empresa. La bandeja muestra y filtra por etiquetas del ticket y de la empresa; no ordena por ellas. Las
  automatizaciones las usan como condición y agregan o quitan etiquetas del ticket. Nunca las ve el cliente. Los cambios
  quedan en el historial del ticket.
- Relacionada con: [ADR-0042](0042-temas-jerarquicos.md) y [ADR-0020](0020-valores-iniciales-de-un-producto.md)
  (temas), [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (quién cambia el tema),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (empresas de la organización),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (empresa del ticket y su evento),
  [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§3: una política por empresa y producto),
  [ADR-0064](0064-vista-kanban-de-la-bandeja.md) y [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (lectura de la
  bandeja sin pipelines de agregación), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (integraciones),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (importador de Zendesk),
  [ADR-0084](0084-edicion-masiva-de-tickets.md) (edición masiva), [08](../08-roadmap.md) (campos personalizados),
  [11](../11-oportunidades-y-paridad.md) (etiquetas con filtro en la bandeja)

## Contexto
El tema (`Topic`, ADR-0020 y ADR-0042) es la clasificación del ticket: uno por ticket, jerárquico y estable, la base
de los informes. La mesa de ayuda necesita además marcas transversales y temporales que no son una clasificación:
«riesgo de churn», «cliente en migración», «revisar con ventas». Pueden ser varias a la vez y a veces describen a la
empresa más que al ticket. Hoy no hay dónde ponerlas: un tema más rompería la clasificación única, y una nota interna no
se filtra.

Antes de proponer se revisó la documentación de Zendesk, Intercom, Help Scout y Front (investigación de 2026-10):

- **Zendesk:** etiquetas libres; no hay un ajuste nativo para permitir solo las existentes: o están apagadas o
  cualquiera crea una nueva. Para mantener la coherencia recomienda campos desplegables y macros
  ([Enabling and disabling ticket tags](https://support.zendesk.com/hc/en-us/articles/4408829424794-Enabling-and-disabling-ticket-tags)).
- **Intercom:** recomienda atributos de conversación para los informes y etiquetas para campañas o casos puntuales;
  advierte que las etiquetas libres se fragmentan («billing query» frente a «billing issue»)
  ([When should I use conversation topics, attributes and tags](https://www.intercom.com/help/en/articles/7126365-when-should-i-use-conversation-topics-attributes-and-tags)).
- **Help Scout:** etiquetas con color, filtro en las vistas y tendencias por etiqueta en los informes
  ([Adding tags](https://docs.helpscout.com/article/13-adding-tags)).
- **Front:** etiquetas como condición y acción de las reglas, archivar en lugar de borrar y etiquetado obligatorio
  ([Front: tags](https://help.front.com/en/articles/2106)).

Conclusión: el problema conocido de las etiquetas es su proliferación. Un catálogo que administra el producto lo evita
sin perder lo que las hace útiles (varias por ticket, filtro, reglas).

La bandeja se lee hoy de la colección de tickets: `TicketListReader`
(`apps/api/src/ticketing/application/ports/ticket-list.reader.ts`) filtra por campos del documento del ticket, entre
ellos `contact.companyId` de la instantánea del contacto (índice `{tenantId, contact.companyId, createdAt, _id}` en
`ticket.schema.ts`). El aislamiento por organización pasa por `TenantScopedCollection`, que a propósito no ofrece
pipelines de agregación: `$lookup` o `$unionWith` podrían leer sin el filtro del tenant (ADR-0064 §5, ADR-0082).

## Decisión

### 1. El catálogo de etiquetas del producto
- La etiqueta (`Tag`) pertenece a un producto y vive en `products`, junto a los temas y la configuración de SLA. Tiene
  id, nombre, color opcional (de una paleta fija, para que se lea en los dos temas del panel) y estado activo o
  archivado.
- **Solo el `PRODUCT_ADMIN`** del producto (ADR-0017) crea, renombra, cambia el color, archiva y restaura. Puede crear
  una desde el propio selector de etiquetas, escribiendo un nombre que no existe; para los demás agentes el selector
  solo ofrece las activas y no permite escribir una nueva.
- **Nombre único en el producto, sin distinguir mayúsculas ni formas Unicode**, como los temas (ADR-0042) y las
  respuestas rápidas (ADR-0080). Es justo la fragmentación que el catálogo quiere evitar: «Churn» y «churn» serían dos
  filtros para lo mismo. La unicidad incluye las archivadas, porque siguen apareciendo en tickets y en filtros;
  escribir el nombre de una archivada ofrece restaurarla.
- **Archivar, no borrar:** una etiqueta archivada no se ofrece para aplicar, pero sigue en los tickets y empresas que la
  tienen y en los filtros, marcada como archivada. Renombrar cambia el nombre en todas partes, porque todo guarda el id.
  Una archivada se puede renombrar y cambiar de color sin restaurarla (decisión del dueño del producto, 2026-11-01,
  [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §5).
- Todo miembro del producto lee el catálogo, como lee los temas (ADR-0038).

### 2. Etiquetas del ticket
- El ticket guarda una lista de ids de etiquetas (`tagIds`), sin repetidos y con un tope (50).
- **Quién:** todo agente con un rol en el producto del ticket, trabaje el ticket o solo lo lea: los mismos que cambian
  el tema y la prioridad (ADR-0063 §2, `readerOf`). Una etiqueta es una marca de contexto como el tema, no una
  escritura de trabajo de ADR-0063 §5. El caso de uso `ChangeTicketTags` recibe las etiquetas a agregar y a quitar,
  así dos agentes que etiquetan a la vez no se pisan.
- Solo se agregan etiquetas **activas** del producto del ticket; quitar acepta también una archivada.
- A diferencia del tema, un ticket `CLOSED` o descartado **sí** cambia sus etiquetas (decisión del dueño del producto,
  2026-10-29): sirve para marcar tickets pasados, por ejemplo todos los de un incidente ya resuelto. Etiquetar no es
  una escritura de trabajo: no reabre el ticket, no cambia su estado ni toca sus relojes de SLA.
- Evento `ticketing.ticket-tags-changed` (`ticketId`, `productId`, `added`, `removed`: ids).

### 3. Etiquetas de la empresa, por empresa y producto
- La empresa es de la organización (ADR-0032) y el catálogo es de cada producto, así que la asignación es **por empresa
  y producto**, como la política de SLA de ADR-0060 §3: una empresa puede tener «riesgo de churn» en un producto y no en
  otro. La guarda `products`, con un índice por empresa, como las asignaciones de políticas.
- **Solo el `PRODUCT_ADMIN`** de ese producto la cambia, desde la vista de la empresa en el panel (la misma donde
  asigna la política de SLA). Los agentes la ven, no la cambian.
- **El ticket no copia las etiquetas de la empresa.** Son de la empresa: quitarle una la quita de la vista de todos sus
  tickets, abiertos o no. La empresa de un ticket es la de su instantánea del contacto (`contact.companyId`, ADR-0041).
- Evento `products.company-tags-changed` (`companyId`, `productId`, `tagIds`: el conjunto vigente, no la diferencia).

### 4. La bandeja: mostrar y filtrar
- Cada fila muestra las etiquetas del ticket y, aparte y distinguibles, las de su empresa en ese producto.
- Filtros nuevos en `TicketListCriteria`: `tagIds` (etiquetas del ticket) y `companyTagIds` (etiquetas de la empresa),
  con la semántica de los filtros existentes: varios valores de un filtro son cualquiera de ellos (OR) y los filtros se
  combinan entre sí (AND). Se suman también a los conteos por estado (ADR-0064) y a las filas de una búsqueda
  (ADR-0082), que comparten los criterios.
- **Las etiquetas filtran, no ordenan.** Un campo ordenable de la empresa (por ejemplo, el valor del contrato) es un
  campo personalizado, que sigue en el backlog de [08](../08-roadmap.md); queda fuera de este ADR.
- **Cómo se lee, sin pipelines:** la bandeja no puede cruzar con la colección de empresas en la consulta (`$lookup`,
  vedado por `TenantScopedCollection`). Las etiquetas de la empresa se mantienen en el documento del ticket como un
  **campo de lectura** (`companyTagIds`), fuera del agregado: ningún caso de uso del ticket lo escribe, no entra en sus
  eventos ni en su historial, y existe solo para la consulta.
  - Lo mantiene un consumidor idempotente (outbox) de `products.company-tags-changed`, que programa la tarea
    `ticketing.refresh-company-tags`, y esa tarea reescribe el campo en todos los tickets de esa empresa en ese producto por
    páginas de ids, una transacción por página ([ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §7); y de
    `ticketing.ticket-company-changed`, `ticket-opened`, `ticket-imported` y `ticket-triaged`, que lo recalculan para ese
    ticket (ADR-0096 §8).
  - Como lleva el conjunto vigente y no la diferencia, un evento repetido o fuera de orden converge al mismo estado.
  - A diferencia de la instantánea del contacto, que protege la historia de un ticket cerrado (ADR-0041), este campo se
    reescribe también en los `CLOSED` y descartados: no es historia del ticket sino un reflejo de la empresa, y la
    decisión es que quitar la etiqueta la quite de todas las vistas.
  - Índices: `{tenantId, tagIds}` y `{tenantId, companyTagIds}` (multivalor), que cumplen la auditoría de índices.
  - Hay un desfase entre el cambio en la empresa y la bandeja: el del relay del outbox más el de la tarea, que recorre
    los tickets después de procesar el evento, no mientras se procesa. El filtro se actualiza poco después. Se acepta: es
    contexto, no una regla de seguridad.

### 5. Automatizaciones (modifica ADR-0085 §2 y §3)
- **Condiciones (§2):** «el ticket tiene / no tiene la etiqueta X» y «la empresa del ticket tiene / no tiene la etiqueta
  X», combinables con «todas» y «alguna» como las demás. La condición de empresa lee las etiquetas vigentes de la
  empresa en el producto de la regla, no el campo de lectura de §4, para no depender del desfase.
- **Acciones (§3):** agregar y quitar una etiqueta del ticket, con `ChangeTicketTags` y el actor de la automatización
  (ADR-0085 §5). Solo etiquetas activas del producto de la regla; una etiqueta archivada después hace que la acción no
  se pueda aplicar y se registre en el historial de la regla (ADR-0085 §4). Las reglas no cambian las etiquetas de una
  empresa.
- Ejemplo: «Ticket creado · la empresa tiene "riesgo de churn" → prioridad alta y etiqueta "seguimiento comercial"».
- **Sin encadenar** (ADR-0085 §4): una etiqueta que agrega una regla no dispara otras reglas. No se suma un disparador
  «cambiaron las etiquetas» (ver preguntas abiertas).
- **Sin repetirse:** un cambio de etiquetas del ticket o de su empresa cuenta como cambio del ticket para registrar que
  la condición de una regla por tiempo dejó de cumplirse (ADR-0085 §4).

### 6. Privacidad y reglas de oro
- **Solo internas** (regla de oro 2): nunca aparecen en el widget, en los correos al cliente, en las vistas del cliente
  de la API ni en las variables de las plantillas de los avisos del sistema. El contrato del cliente no las expone.
- Los nombres los escribe el administrador; no deben llevar datos personales, y el panel lo recuerda al crear una.
  Eventos, logs y auditoría llevan ids, nunca nombres.
- **Slack:** en esta versión los mensajes de Slack no muestran etiquetas. Si se suman, será solo en canales
  internos y nunca en un canal `external`, que no recibe datos internos (regla de oro 2, ADR-0070). Tampoco van a
  Linear.

### 7. Historial y auditoría
- Agregar o quitar etiquetas de un ticket es un hecho del historial (ADR-0067 §3, «Ticket»): quién, qué etiquetas
  entraron y cuáles salieron, por id, mostradas con su nombre vigente.
- Los cambios en las etiquetas de una empresa no entran en el historial de cada ticket: son de la empresa y quedan en la
  auditoría, como la asignación de una política de SLA.

### 8. API y panel
- Por la API pública (ADR-0016): el catálogo por producto, las etiquetas del ticket, las de la empresa por producto y
  los filtros de `GET /v1/tickets`, como cambios aditivos en `/v1`.
- Panel: el catálogo en la configuración del producto; el selector en el detalle del ticket; la sección de etiquetas en
  la vista de la empresa; las etiquetas y los filtros en la bandeja; las condiciones y acciones en el editor de reglas.

## Consecuencias
- La mesa de ayuda marca y encuentra tickets y clientes con contexto temporal sin tocar la clasificación por tema ni
  los informes que dependen de ella.
- El catálogo exige que un `PRODUCT_ADMIN` cree cada etiqueta; a cambio no hay variantes del mismo nombre.
- El documento del ticket gana un campo que no es suyo (`companyTagIds`) y un consumidor que lo reescribe en lote; una
  empresa con muchos tickets hace un recorrido largo por páginas, fuera de la petición del administrador.
- ADR-0085 suma condiciones y acciones; el motor y el editor de reglas crecen en consecuencia.
- Las combinaciones con el SLA se expresan con reglas (riesgo de churn → prioridad alta), sin tocar la política
  contractual de la empresa.

## Alternativas consideradas
- **Etiquetas libres (Zendesk):** cualquiera crea una al escribirla; se descartó por la fragmentación que documentan
  Zendesk e Intercom.
- **Usar el tema:** el tema es uno por ticket y estable; marcas múltiples y temporales lo convertirían en un cajón de
  sastre y romperían los informes por tema.
- **Una política de SLA más estricta como marca de churn:** la política de SLA es una por empresa y producto y es
  contractual (ADR-0060). Usarla como marca reemplazaría la política real del contrato y ensuciaría el cumplimiento
  por política. Las etiquetas son contexto temporal y se combinan con el SLA por automatizaciones.
- **Copiar las etiquetas de la empresa al ticket al crearlo:** quedarían viejas al cambiar la empresa y contradicen la
  decisión de que quitar una la quite de todas las vistas.
- **Filtrar por etiqueta de empresa en dos pasos** (leer las empresas con la etiqueta y filtrar `contact.companyId` con
  `$in`): evita el campo de lectura, pero la lista de empresas no tiene tope, la consulta crece con ella y no se apoya
  en un índice propio. Puede bastar para mostrar las etiquetas de una página, pero no para el filtro.
- **Un `$lookup` a las empresas en la consulta de la bandeja:** vedado por `TenantScopedCollection` (ADR-0064, ADR-0082).
- **Ordenar por etiqueta:** una etiqueta no tiene orden; un valor ordenable es un campo personalizado (backlog).

## Preguntas abiertas
1. **Importación desde Zendesk:** el importador (ADR-0078,
   `apps/api/src/ticketing/infrastructure/import/zendesk/`) hoy descarta las etiquetas. Mapearlas al catálogo (crear
   las que no existen, o solo las que el administrador elija) es una posibilidad posterior, no decidida.
2. **Edición masiva:** agregar y quitar etiquetas como acción de la edición masiva (ADR-0084), no decidido.
3. **Informes por etiqueta:** tickets, tiempos o CSAT por etiqueta en `analytics`, no decidido.
4. **Disparador «cambiaron las etiquetas»** en las reglas por evento de ADR-0085 §1, no decidido; las condiciones de §5
   ya se evalúan con los disparadores existentes.
