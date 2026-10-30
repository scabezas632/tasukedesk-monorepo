# ADR-0080: Respuestas rápidas por producto, con alcance de producto, de equipo o personal

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-22, que incluye la aceptación del ADR): los tres
  alcances dentro de un producto y que una respuesta rápida pertenece siempre a un solo producto; los adjuntos dentro
  del alcance (punto 7), que cualquier miembro activo de un equipo administra sus respuestas (punto 2), los topes y el
  largo máximo (puntos 4 y 6), el nombre del equipo en el selector en lugar de un campo (puntos 4 y 6) y el borrado
  definitivo de una respuesta de producto o de equipo ya archivada (punto 8). Una decisión posterior del mismo día
  reemplaza la del selector de Slack en la misma entrega que el panel: en esta entrega el modal de Slack solo enlaza al
  panel, y el selector de Slack queda para una entrega posterior con su propia decisión (punto 9)
- Fecha: 2026-10-22
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles de producto; el `PRODUCT_ADMIN` configura las respuestas
  rápidas), [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (una mesa de ayuda por producto),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo
  completo), [ADR-0039](0039-asunto-y-extracto-del-ticket.md) (el asunto reescrito es interno),
  [ADR-0042](0042-temas-jerarquicos.md) (temas), [ADR-0048](0048-canal-de-correo.md) (§8 firma de la respuesta),
  [ADR-0049](0049-adjuntos.md) (adjuntos: tipos, límites, escaneo),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén y retención de adjuntos),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) y [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (plantillas con
  campos permitidos), [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (notas de la derivación),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido en las integraciones),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (respuesta común)
- Modificada por: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (§6: las respuestas rápidas se
  guardan en markdown del subconjunto, con imágenes y archivos intercalados; el formato enriquecido deja de estar fuera
  de alcance)

## Contexto
Las respuestas rápidas figuran en la Fase 2 de [08](../08-roadmap.md) y en el modelo de [03](../03-modelo-de-dominio.md)
(contexto `canned-responses`, «personal o de equipo, filtrable por tema»), pero no hay código ni decisión. El caso de uso
de [04](../04-casos-de-uso.md) dice «Variables resueltas al enviar», [ADR-0017](0017-roles-y-permisos.md) le da su
configuración al `PRODUCT_ADMIN` y el modal de Slack de [06](../06-integraciones.md) promete elegir una respuesta rápida.

El análisis competitivo ([10](../10-analisis-competitivo.md)) marca dos cosas: las macros fáciles de buscar ahorran
tiempo, y en Zendesk las macros de todas las marcas aparecen mezcladas. [11](../11-oportunidades-y-paridad.md) pide que
el producto sea una dimensión de primera clase también en las respuestas rápidas.

Lo que ya existe y este ADR reutiliza:
- `ReplyToCustomer` es el único camino de un agente al cliente (regla de oro 1): exige ser de la mesa de ayuda dueña del
  ticket, crea la respuesta `PUBLIC` con su ventana para deshacer (regla de oro 4) y le agrega la firma del producto
  (ADR-0048 §8). `AddInternalNote` y `AddEscalationNote` (ADR-0056 §1) crean contenido interno (regla de oro 2).
- ADR-0050 y ADR-0053 ya definen plantillas del administrador con un **conjunto cerrado de campos**, rechazo al guardar
  de un campo desconocido y una regla compartida en el núcleo. ADR-0053 fija `{{contact.firstName}}`.
- Los temas del producto son un árbol (ADR-0042) y la pertenencia a un equipo decide si un agente es de la mesa de ayuda
  o especialista (ADR-0017).
- Los adjuntos se suben como **pendientes**, ligados a quien los subió y a un ticket, y el caso de uso que crea el
  mensaje los vincula; los pendientes sin vincular se borran a las 24 horas (ADR-0049 §1). Tipos permitidos, límites y
  estado del escaneo son de ADR-0049 §2, §3 y §5; el almacén (GridFS o S3) y la retención por ticket, de ADR-0072.

## Decisión
Los nombres marcados *(propuesto)* todavía no existen en el código.

### 1. Una respuesta rápida es solo una ayuda para escribir
- Una respuesta rápida (`CannedResponse` *(propuesto)*, contexto `canned-responses`) es un texto guardado, con adjuntos opcionales (punto 7), que el agente
  **inserta en un compositor** del panel (y, en una entrega posterior, del modal de Slack; punto 9), y que puede editar
  antes de enviar. **Nunca envía nada por
  sí misma**, no cambia el estado del ticket ni crea mensajes.
- Lo que se envía sigue su camino de siempre: una respuesta al cliente por `ReplyToCustomer`, con su autorización, su
  ventana para deshacer y sus efectos en `ReplyDelivered` (reglas de oro 1 y 4); una nota por `AddInternalNote` o
  `AddEscalationNote`. Esos casos de uso no saben si el texto vino de una respuesta rápida y no cambian.
- La firma no forma parte de la respuesta rápida: `ReplyToCustomer` la agrega como hoy (ADR-0048 §8).

### 2. Siempre de un producto, con tres alcances
- Cada respuesta rápida pertenece a **exactamente un producto** (`productId`) y solo se ofrece en tickets y derivaciones
  de ese producto. No hay respuestas rápidas globales ni compartidas entre productos.
- Dentro del producto tiene **un alcance** (`scope` *(propuesto)*):

| Alcance | Quién la usa | Quién la crea, edita y archiva |
|---|---|---|
| `PRODUCT` | Todo agente con membresía en el producto | El `PRODUCT_ADMIN` del producto (ADR-0017) |
| `TEAM` (`teamId`) | Los miembros activos de ese equipo: la mesa de ayuda o un equipo especialista | Cualquier miembro activo del equipo (`AGENT` incluido) y el `PRODUCT_ADMIN` |
| `PERSONAL` (`ownerAgentId`) | Solo su dueño | Solo su dueño, que necesita una membresía en el producto |

- Nadie más ve una respuesta rápida personal: ni el `PRODUCT_ADMIN` ni el administrador de plataforma. Si su dueño pierde
  la membresía en el producto o se desactiva, sus respuestas personales quedan guardadas e inaccesibles; si la recupera,
  vuelven.
- Un agente que sale de un equipo deja de ver las respuestas de ese equipo. Hoy un equipo no se borra ni se desactiva
  (solo cambian su nombre, su nivel y sus miembros): un equipo que se queda sin miembros conserva sus respuestas rápidas,
  que el `PRODUCT_ADMIN` sigue administrando. Si más adelante se agrega borrar o desactivar un equipo, ese cambio decide
  qué pasa con ellas (lo esperado es archivarlas).
- Pasar una respuesta personal a equipo o a producto es **duplicarla** en el otro alcance, por quien puede crear en él; no
  hay «mover».

### 3. Uso: respuesta al cliente o solo notas
- Cada respuesta rápida declara su uso (`usage` *(propuesto)*), obligatorio al crearla:
  - `ANY`: se ofrece en el compositor de respuesta al cliente y en los de notas.
  - `INTERNAL_ONLY`: se ofrece **solo** en los compositores de notas internas del ticket y de notas de la derivación.
- **Una respuesta `INTERNAL_ONLY` nunca se inserta en una respuesta al cliente** (regla de oro 2). Lo hace cumplir la
  API, no la interfaz: la lista y la resolución (punto 5) reciben el compositor de destino y rechazan esa combinación.
  Lo mismo vale para sus adjuntos (punto 7).
- Las respuestas de equipo de un equipo especialista son siempre `INTERNAL_ONLY`: sus miembros nunca responden al cliente
  (regla de oro 1, ADR-0003). Ese uso **se deriva del nivel actual del equipo** al listar y al resolver (punto 5), no se
  guarda: el nivel de un equipo puede cambiar (ADR-0019), así que una respuesta de equipo guardada como `ANY` se trata
  como `INTERNAL_ONLY` mientras su equipo no sea la mesa de ayuda, y vuelve a ofrecerse al cliente si el equipo pasa al
  nivel 1.
- El compositor de respuesta al cliente solo existe para quien puede usar `ReplyToCustomer`, así que un especialista ve
  las respuestas `ANY` del producto únicamente en sus notas.

### 4. Campos permitidos
- Texto plano, de hasta 5.000 caracteres contados como en ADR-0050 (puntos de código del texto recortado y en NFC).
  Puede estar vacío si la respuesta rápida tiene al menos un adjunto, como un mensaje (ADR-0049 §7).
  > Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §1 y §6: el texto es markdown del
  > subconjunto, de hasta 10.000 caracteres medidos sobre el markdown guardado, y los campos se insertan escapados.
- Un **conjunto cerrado de campos** *(propuesto)*:
  - `{{contact.firstName}}`: la regla de ADR-0053 (primera palabra del nombre del contacto, hasta 40 caracteres, vacío si
    no hay nombre).
  - `{{ticket.number}}`: el número del ticket (`IBU-1042`).
  - `{{product.name}}`: el nombre del producto.
  - `{{agent.displayName}}`: el nombre visible del agente que inserta, como en la firma (ADR-0048 §8).
- Quedan fuera, explícitamente: el correo y el teléfono del contacto y su nombre completo (regla de oro 7), el asunto del
  ticket, que puede ser interno (ADR-0039), el contenido de cualquier mensaje y todo dato de una derivación. Tampoco
  `{{team.name}}`: de dónde viene una respuesta rápida lo dice el selector (punto 6), no el texto.
- Un campo desconocido se rechaza **al guardar** (422 `INVALID_CANNED_RESPONSE` *(propuesto)*). La regla vive en el mismo
  núcleo compartido que la del acuse y el aviso de derivación, con su propio conjunto de campos.

### 5. Los campos se resuelven al insertar, no al enviar
- Al elegir una respuesta rápida, el cliente pide su texto resuelto para un ticket o una derivación y un compositor
  (`RenderCannedResponse` *(propuesto)*). La API comprueba que el agente puede usarla (alcance, producto del ticket o la
  derivación, uso según el compositor) y devuelve el texto con los campos reemplazados. El agente ve el texto final y lo
  edita libremente.
- Reemplaza el «Variables resueltas al enviar» de [04](../04-casos-de-uso.md). Razones: el agente ve exactamente lo que
  enviará (un `{{contact.firstName}}` vacío se nota y se corrige antes); `ReplyToCustomer` y las notas reciben solo texto y
  no cambian; el deshacer y la vista previa muestran lo mismo que llega al cliente.
- El texto resuelto viaja solo al compositor de quien lo pidió. Lo que se publique después en Slack es el mensaje enviado,
  con las reglas de siempre (ADR-0070, regla de oro 7).

### 6. Búsqueda, orden y nombres
- Cada respuesta rápida tiene un **título** obligatorio (hasta 80 caracteres), un **atajo** opcional (`reembolso`,
  minúsculas, dígitos y guiones, hasta 30) y **temas** opcionales del producto (ADR-0042). No hay etiquetas libres.
- El selector busca por título, atajo y texto, y filtra por tema, por alcance (personal, equipo, producto) y por equipo,
  entre los equipos del agente. En el compositor del panel, escribir `/` y el atajo la propone directamente.
- Orden: primero las que tienen el tema del ticket o uno de sus ancestros; dentro de eso, agrupadas por alcance
  (personal, equipo, producto) y por título.
- **Cada resultado muestra de dónde viene:** su alcance y, en las de equipo, el nombre del equipo dueño, para que el
  agente distinga dos respuestas con el mismo título. Si tiene adjuntos, muestra cuántos.
- **Título y atajo únicos por dueño del alcance** (el producto, el equipo o el agente), sin distinguir mayúsculas y entre
  las no archivadas (409 `CANNED_RESPONSE_NAME_TAKEN` *(propuesto)*). Entre alcances distintos pueden repetirse: el
  selector muestra las dos, ninguna oculta a la otra.
- Topes: 500 de producto, 200 por equipo y 100 personales por agente y producto (`CANNED_RESPONSE_LIMIT_REACHED`
  *(propuesto)*), aceptados por el dueño del producto para el piloto junto con el largo del punto 4.

### 7. Adjuntos
- **Una respuesta rápida puede llevar adjuntos**, con las reglas de ADR-0049 sin cambios: los tipos permitidos y
  prohibidos detectados por el contenido (§3) y el límite por archivo (§2). Por respuesta rápida: **hasta 10 archivos y
  18 MB en total**, los límites de una respuesta saliente, para que quepa entera en una.
- **Guardado:** los archivos son de la respuesta rápida, no de un ticket. Se guardan en el mismo almacén configurado
  (`AttachmentStore`, GridFS o S3 por ADR-0072 §1, claves sin nombres de archivo) y sus metadatos en el contexto
  `canned-responses` (`canned_response_attachments` *(propuesto)*), con el nombre bajo `pii`. Se escanean al subirlos
  como cualquier adjunto (ADR-0049 §5). Su vista previa y su descarga pasan por la API y el BFF, autorizadas como leer la
  respuesta rápida (ADR-0049 §4).
- **Al insertar se copian, no se referencian:** por cada archivo, la resolución (punto 5) crea una **copia pendiente**
  del ticket, ligada al agente que inserta (ADR-0049 §1), y devuelve sus ids. El compositor la muestra como un adjunto
  más del borrador, que el agente puede quitar. Nada sale hasta que `ReplyToCustomer` o `AddInternalNote` vinculan las
  copias en su transacción; una copia que no se usa se borra a las 24 horas como cualquier pendiente.
- **Retención:** la copia vinculada es un adjunto del ticket como cualquier otro y sigue la retención de ADR-0072 (§5 a
  §8). Los archivos de la respuesta rápida no dependen de ningún ticket: se conservan mientras ella exista, también
  archivada, y se borran del almacén al borrarla (punto 8). Archivar o borrar una respuesta rápida no toca las copias ya enviadas.
- **Escaneo:** solo se inserta un archivo `CLEAN` o `NOT_SCANNED` (este último, como hoy, solo cuando la instalación no
  tiene escáner). Uno `PENDING` o `INFECTED` no se copia: la resolución lo informa y el panel lo muestra bloqueado en la
  respuesta rápida, como en un mensaje. La copia lleva el resultado del original, porque tiene los mismos bytes (se
  comprueba el SHA-256).
- **Cambio de almacén:** el comando `attachments copy-store` de ADR-0072 copia también los archivos de las respuestas
  rápidas (`canned_response_attachments`), con la misma verificación, para que cambiar de GridFS a S3 no deje ninguno
  atrás.
- **Uso:** los adjuntos de una respuesta `INTERNAL_ONLY` solo se copian a notas internas, nunca a una respuesta al
  cliente (regla de oro 2, ADR-0049 §6). El compositor de notas de la derivación no admite adjuntos: allí se inserta solo
  el texto y el panel avisa que los archivos no se agregaron.

### 8. Archivar y borrar
- Las de producto y de equipo se **archivan** y se pueden restaurar; una archivada no se ofrece.
- Una de producto o de equipo **ya archivada** se puede **borrar definitivamente** (decisión del dueño del producto del
  2026-10-22). Solo desde el estado archivado: primero se archiva, después se borra (409
  `CANNED_RESPONSE_NOT_ARCHIVED` *(propuesto)* si no lo está). La borran las mismas personas que administran su
  alcance: el `PRODUCT_ADMIN` las de producto; cualquier miembro activo del equipo o el `PRODUCT_ADMIN` las de equipo.
- Las personales se archivan o se borran directamente, solo por su dueño.
- Borrar quita del almacén los archivos propios de la respuesta rápida (punto 7). Las copias ya enviadas en tickets no
  se tocan: siguen la retención de ADR-0072.
- Ningún mensaje guarda una referencia a la respuesta rápida usada, así que archivar o borrar no toca el historial.

### 9. Superficies
- **Panel:** el selector está en el compositor de respuesta al cliente, en el de notas internas y en el de notas de la
  derivación. La configuración vive en Producto › Respuestas rápidas (alcance producto), en la página de cada equipo
  (alcance equipo) y en «Mis respuestas rápidas» del agente (alcance personal), con vista previa de los campos con datos
  de ejemplo, como el editor de ADR-0053. Todos los textos de la interfaz van por claves i18n; el texto de una respuesta
  rápida es del producto y no se traduce.
- **Slack, en esta entrega:** el modal «Responder al cliente» ([06](../06-integraciones.md)) **no tiene selector**. Muestra
  solo un enlace al ticket en el panel para usar las respuestas rápidas allí. Nada de una respuesta rápida (texto ni
  adjuntos) se envía por Slack, y el modal sigue como hoy. Slack es opcional: el panel cubre todo (ADR-0037).
- **Slack, en una entrega posterior:** el selector en el modal queda pospuesto por decisión del dueño del producto
  (2026-10-22) y necesita su propia decisión, que tendrá que resolver los límites de Slack encontrados al mapear el
  código: el campo de respuesta del modal admite hasta 1.200 caracteres (una respuesta rápida, hasta 5.000);
  `private_metadata` admite hasta 3.000 caracteres; la respuesta inmediata (`immediate()`) no permite E/S, así que no
  hay búsqueda con `block_suggestion`; y un `static_select` admite como máximo 100 opciones. Si se construye, los
  archivos **nunca se suben a Slack** (regla de oro 7): el modal mostraría solo sus nombres, con un enlace al ticket en
  el panel, y lo que se refleje en el hilo seguiría las reglas de ADR-0070 y de la regla de oro 7.
- **API** *(propuesto)*: `GET /v1/canned-responses` (producto, ticket o derivación, compositor, búsqueda, tema),
  `POST /v1/canned-responses`, `PATCH /v1/canned-responses/:id`, `POST /v1/canned-responses/:id/archive` y `/restore`,
  `DELETE` para las personales y para las de producto o de equipo archivadas, `POST` y `DELETE /v1/canned-responses/:id/attachments` para sus archivos y
  `POST /v1/canned-responses/:id/render`, que devuelve el texto y los ids de las copias pendientes, y
  `GET /v1/canned-responses/:id/history` para el historial de una de producto o de equipo (punto 10). Solo agentes, nunca
  un token de cliente ni una API key de producto. Errores en Problem Details (RFC 9457); quien no puede ver una respuesta
  rápida recibe 404.

### 10. Eventos y auditoría
- Eventos con **ids solamente**: `canned-responses.canned-response-created`, `-updated`, `-archived`, `-restored` y
  `-deleted` *(propuestos)*, con producto, alcance, equipo y actor. Nunca el título, el texto ni nombres de archivo; de
  los adjuntos, como mucho cantidad, tipo y tamaño (ADR-0049 §6).
- Crear, editar (incluidos sus adjuntos), archivar, restaurar y borrar las de producto y de equipo se audita con el
  actor y sin el texto (ADR-0021). Como cualquier miembro de un equipo cambia las respuestas del equipo, el historial de
  cada una muestra quién hizo cada cambio y cuándo, para el equipo y el `PRODUCT_ADMIN`. El borrado
  definitivo se audita con el actor y el id, sin texto ni nombres de archivo. Las personales no se auditan: sus eventos
  existen igual (con alcance `PERSONAL`), pero la proyección de auditoría los descarta, así que ninguna entrada de
  auditoría las nombra.
- El historial de una respuesta de producto o de equipo es una **lectura de sus entradas de auditoría** (por agregado,
  la más reciente primero): quién, qué cambio y cuándo, sin texto. La autoriza la misma regla que administrarla (punto 2);
  quien no puede verla recibe 404.
  Usar una respuesta rápida no se registra en este ADR.

## Puntos resueltos al implementar (2026-10-22)
Al mapear el código antes de construirlo aparecieron seis diferencias entre este ADR y lo que existe. Las cinco primeras
se resuelven sin cambiar ninguna decisión del dueño del producto; la sexta, con una decisión suya:
1. **Auditoría de las personales (punto 10):** la proyección de auditoría registra todo evento del outbox. Los eventos de
   una respuesta personal se emiten igual y la proyección los filtra por su alcance `PERSONAL`.
2. **Historial (punto 10):** se sirve con un endpoint de lectura sobre las entradas de auditoría de una respuesta rápida,
   que ya existen por agregado; no hay otra colección.
3. **Equipos que dejan de existir (punto 2):** no hay borrado ni desactivación de equipos; el texto describe el ciclo de
   vida actual.
4. **Equipos especialistas (punto 3):** el `INTERNAL_ONLY` de sus respuestas se deriva del nivel actual del equipo al
   listar y al resolver, porque el nivel puede cambiar.
5. **Cambio de almacén (punto 7):** `attachments copy-store` también recorre los archivos de las respuestas rápidas.

6. **Slack (punto 9):** el selector del modal choca con los límites de Slack (respuesta de 1.200 caracteres,
   `private_metadata` de 3.000, sin E/S en `immediate()` y por lo tanto sin búsqueda con `block_suggestion`,
   `static_select` de hasta 100 opciones). El dueño del producto decidió el 2026-10-22 posponerlo: en esta entrega el
   modal solo enlaza al ticket en el panel, y el selector espera su propia decisión.

Al construir los adjuntos (punto 7) se resolvieron además estos puntos, sin cambiar ninguna decisión del dueño del producto:

7. **Rutas de los archivos (punto 9):** se suben con `POST /v1/canned-responses/:id/attachments` (multipart, campo `file`) y se
   quita uno con `DELETE /v1/canned-responses/:id/attachments/:attachmentId`. Los suben y los quitan las mismas personas que
   administran la respuesta rápida; una archivada no los acepta (409 `CANNED_RESPONSE_ARCHIVED`). El último archivo de una
   respuesta sin texto no se puede quitar.
8. **Topes y concurrencia (punto 7):** la respuesta rápida guarda el id y el tamaño de cada archivo, así que los 10 archivos y
   18 MB se comprueban en el agregado con su versión: dos subidas a la vez no pasan el tope. Se comprueban antes de guardar
   ningún byte y otra vez con el tamaño medido por el almacén; si la escritura falla, los bytes guardados se borran.
9. **Topes junto con el borrador (punto 7):** la resolución copia todos los archivos que se pueden insertar, sin mirar lo que el
   borrador ya tiene. Los topes de un mensaje (ADR-0049 §2) se comprueban al vincular las copias en `ReplyToCustomer` o
   `AddInternalNote`, con lo que el borrador ya traía (`TOO_MANY_ATTACHMENTS`, `ATTACHMENT_TOO_LARGE`); el panel avisa antes.
10. **Quién recibe copias (punto 7):** solo quien puede subir archivos al ticket (la regla de subida de ADR-0063 §7: el equipo
    dueño, un supervisor del producto, el asignado actual). Quien solo lee el ticket recibe el texto, y los archivos vuelven
    como no insertados.
11. **Lo que devuelve la resolución (puntos 5 y 7):** además de `cannedResponseId` y `text`, `attachments` (id de cada copia
    pendiente, nombre, tamaño y escaneo) y `skipped` (nombre y un motivo cerrado: `SCAN_PENDING`, `INFECTED`,
    `COMPOSER_WITHOUT_FILES` para las notas de la derivación, `UPLOAD_NOT_ALLOWED` y `NOT_AVAILABLE` si sus bytes ya no están).
12. **Eventos (punto 10):** subir o quitar un archivo registra `canned-responses.canned-response-updated`, con los mismos ids y
    sin cantidad, tipo, tamaño ni nombre; no hay un evento propio de los archivos.
13. **Borrado (punto 8):** las filas de los archivos se borran en la misma transacción que la respuesta rápida, y sus bytes
    después de confirmarla. Si el almacén falla en ese momento, se registra una línea con los ids (nunca el nombre) y el
    borrado no falla.
14. **Cambio de almacén (punto 7):** `attachments copy-store` recorre `attachments` y `canned_response_attachments` en un único
    orden de `_id` (UUIDv7), con un solo punto de control por organización y par de almacenes.
15. **Vista previa y descarga (punto 7):** `GET /v1/canned-responses/:id/attachments/:attachmentId` entrega un archivo propio
    a quien ve la respuesta rápida (quien la usa o la administra), también archivada, porque su página la sigue mostrando.
    Se sirve como un adjunto de un ticket (ADR-0049 §4): `attachment` salvo una imagen pedida con `disposition=inline`,
    `nosniff`, `CSP: sandbox` y sin caché. Un archivo `PENDING` o `INFECTED` nunca se entrega: 409
    `ATTACHMENT_NOT_AVAILABLE`, el mismo código que el de un ticket. Quien no ve la respuesta, o un archivo de otra, recibe 404.

Al construir las páginas de configuración del panel (punto 9) se resolvieron además estos puntos:

16. **Dónde viven (punto 9):** no hay una página por equipo, así que las respuestas de equipo están en una sola página,
    Producto › Respuestas del equipo, con un selector: el agente elige entre sus equipos del producto y el `PRODUCT_ADMIN`
    entre todos, la mesa de ayuda primero. Las tres páginas (Respuestas rápidas, Respuestas del equipo y Mis respuestas
    rápidas) están en el grupo Canales del riel; las dos últimas se muestran a todo miembro del producto, no solo a su
    administrador.
17. **Texto vacío (punto 4):** los archivos se suben a una respuesta ya creada, así que una respuesta nueva necesita texto;
    puede quedar vacío después, cuando ya tiene archivos.
18. **Uso de un equipo especialista (punto 3):** el formulario muestra «Solo notas internas» sin dejar cambiarlo. Una
    respuesta nueva de ese equipo se guarda `INTERNAL_ONLY`; una ya guardada conserva su uso, porque el efectivo se deriva
    del nivel actual del equipo.
19. **Límites en el panel (puntos 4, 6 y 7):** el panel comprueba antes de guardar lo mismo que la API (título, atajo,
    texto, campos permitidos, 20 temas, 10 archivos, 10 MB cada uno y 18 MB en total) y muestra cada rechazo de la API en
    el campo que nombra. El tope de respuestas por dueño cuenta las archivadas, así que la página las lee siempre.

Al construir el selector de los compositores y el enlace del modal de Slack (puntos 6, 7 y 9) se resolvieron además estos puntos:

20. **Dónde se abre (punto 9):** un botón «Respuestas rápidas» en el compositor de respuesta al cliente, en el de notas internas
    y en el compositor de la actividad de la derivación cuando escribe una nota, no al preguntar ni al responder (desde el
    ticket y desde la página de la derivación; antes era el diálogo de nota, que el rediseño de 2026-10-23 reemplazó por ese
    compositor). El selector se abre debajo del texto, no flotando, para que funcione igual en un teléfono. Busca, filtra
    por alcance y por equipo, y muestra los resultados en el orden de la API.
21. **Los equipos del filtro (punto 6):** son los de las respuestas que el selector ya recibió. La API solo ofrece las de los
    equipos del agente, así que el panel no lee otra lista; un equipo sin respuestas para ese compositor no aparece.
22. **El atajo (punto 6):** `/` abre el selector solo al comienzo de una palabra (al inicio del texto o después de un espacio o
    de un salto de línea) y seguido solo de caracteres de atajo (minúsculas, dígitos y guiones); `/` solo lista todas, y una
    barra dentro de una palabra (`y/o`, una dirección) no lo abre. Lo escrito después de la barra se busca como cualquier
    búsqueda (título, atajo y texto), no solo en el atajo. El foco queda en el texto: las flechas eligen, Enter inserta y
    Escape cierra; Enter sin resultados es un salto de línea, y un atajo cerrado con Escape no se vuelve a abrir hasta que el
    cursor sale de él.
23. **Insertar (puntos 5 y 7):** el texto resuelto reemplaza el `/atajo` escrito, o va donde estaba el cursor (en lugar de lo
    seleccionado). Las copias pendientes entran al borrador como archivos ya subidos, que se pueden quitar; una copia que pasa
    los 10 archivos del mensaje se muestra rechazada y no se envía. Lo mismo con los 18 MB de una respuesta al cliente: se
    suman los archivos que el borrador ya traía y luego las copias en orden, y una copia que pasaría el total se muestra
    rechazada, con el motivo en palabras, y no se envía (el panel toma el tope de la misma constante que los 10 archivos).
    Una nota interna no suma en el panel: su total es el entrante y lo comprueba la API al enviar. Los archivos que no se
    insertaron se listan con su motivo en palabras hasta la próxima inserción o hasta enviar.
24. **Slack (punto 9):** el modal «Responder al cliente» agrega un bloque de contexto con un enlace al ticket en el panel
    (`PUBLIC_URL` + `/inbox/<id del ticket>`, como el enlace de los hilos); sin `PUBLIC_URL`, la misma frase sin enlace. El
    enlace lleva solo el id del ticket, y la metadata del modal no cambia (regla de oro 7).

## Fuera de alcance
- **Macros** (respuesta rápida más acciones: estado, campos, prioridad, etiquetas): necesitan su propio ADR, porque una
  acción pasa por el flujo y sus validadores (regla de oro 6) y por la autorización de cada caso de uso.
- Versiones por idioma, formato enriquecido, estadísticas de uso y ordenar por frecuencia.
  > Modificado por [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §6: el formato enriquecido deja de
  > estar fuera de alcance; las respuestas rápidas se guardan en markdown, con imágenes y archivos intercalados.
- Respuestas rápidas en el widget o para el cliente.

## Consecuencias
- Cada producto tiene sus respuestas rápidas aisladas: ningún agente ve las de otro producto en un ticket, que es la queja
  de Zendesk que [10](../10-analisis-competitivo.md) recoge.
- Las reglas de oro 1, 2, 4 y 7 no cambian: la respuesta rápida solo produce texto y copias pendientes de adjuntos en un
  borrador, y el uso `INTERNAL_ONLY` impide desde la API llevarlos a una respuesta al cliente.
- Resolver al insertar cambia la descripción del caso de uso de [04](../04-casos-de-uso.md); el texto enviado ya no
  depende de datos del momento del envío (por ejemplo, un nombre del contacto corregido durante la ventana para deshacer).
- **Costo de espacio aceptado:** cada inserción con adjuntos copia los archivos al ticket (hasta 18 MB por respuesta).
  A cambio, la retención y la purga de ADR-0072 no cambian, como en ADR-0076.
- Los archivos propios de una respuesta rápida ocupan espacio hasta que se borra; borrar una archivada lo libera sin
  afectar lo enviado. Exigir archivar antes de borrar evita perder por error una respuesta compartida en uso.
- Aparecen el contexto `canned-responses` con su agregado, las colecciones `canned_responses` y
  `canned_response_attachments`, los casos de uso de
  administración y `RenderCannedResponse`, cinco eventos y un conjunto más de campos en el núcleo de plantillas, todos
  *(propuestos)*. El contexto lee de `products` los equipos, las membresías y los temas por puertos, no por imports.
- Al aceptarse se actualizan [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md), [06](../06-integraciones.md)
  (en esta entrega, el enlace al panel desde el modal) y las filas de [11](../11-oportunidades-y-paridad.md).
- **Aditivo:** colección nueva, sin migración de datos del piloto.

## Alternativas consideradas
- **Respuestas rápidas globales con etiquetas de producto:** es el modelo de Zendesk que mezcla marcas; un olvido de la
  etiqueta muestra el texto de un producto en otro. Descartada.
- **Resolver los campos al enviar:** el agente no vería el texto final, `ReplyToCustomer` tendría que conocer las
  plantillas y un campo vacío se descubriría tarde. Descartada.
- **Un solo alcance (producto) o dos (personal y de equipo, como dice hoy [03](../03-modelo-de-dominio.md)):** descartado
  por la decisión del dueño del producto de tener los tres.
- **Insertar las `INTERNAL_ONLY` en cualquier compositor y advertir:** una advertencia se ignora; la regla de oro 2 pide
  que la API lo impida.
- **Etiquetas libres para filtrar:** duplican los temas del producto y crecen sin control; los temas ya ordenan los
  tickets.
- **Macros en este ADR:** mezcla una ayuda de texto sin riesgo con acciones que cambian tickets.
- **Que el mensaje referencie el archivo de la respuesta rápida en lugar de copiarlo:** la retención de ADR-0072 cuenta
  por ticket y borra el contenido al vencer; un archivo compartido exigiría contar referencias antes de purgar, y
  archivar o editar la respuesta rápida cambiaría mensajes ya enviados. Descartada, como en ADR-0076.
- **Subir los adjuntos a Slack en el modal:** contradice la regla de oro 7. Descartada.
- **`{{team.name}}` como campo:** el nombre del equipo sirve para que el agente sepa de dónde viene la respuesta, no para
  el cliente; se muestra en el selector (punto 6). Descartado por el dueño del producto.

## Preguntas abiertas
El dueño del producto decidió el 2026-10-22 las cuatro preguntas de la primera versión: quién administra las respuestas
de equipo (punto 2), el selector de Slack en la misma entrega (punto 9, reemplazada después: el selector se pospone),
los topes y el largo (puntos 4 y 6) y el nombre
del equipo en el selector en lugar de un campo (puntos 4 y 6), y después el borrado definitivo de una respuesta de
producto o de equipo archivada (punto 8). No quedan preguntas abiertas.
