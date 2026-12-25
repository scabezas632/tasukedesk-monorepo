# ADR-0057: Lectura de contactos en el panel

- Estado: Aceptada (2026-10-15)
- Implementación: Completa
- Fecha: 2026-10-14
- Modifica a: [ADR-0032](0032-contactos-resolucion-y-administracion.md) (Actualización del 2026-10-08: «No hay lista de
  clientes ni lectura de contactos») y [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§6: lo que ve el
  especialista, solo para este directorio)
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§10: un producto también conoce a quien abrió uno de sus
  artículos)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0017](0017-roles-y-permisos.md) y [ADR-0030](0030-workspace-multi-tenant.md) §4 (el administrador de la
  organización no tiene una vista propia de los contactos),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (una mesa de ayuda por producto),
  [ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md) (lectura de empresas),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (historial por empresa y vínculo desde el ticket)

## Contexto
Hoy no hay rutas para leer ni listar contactos ([04](../04-casos-de-uso.md), Contactos): a un cliente se llega solo desde
uno de sus tickets, y su historial es el listado de tickets filtrado por `contactId` o por `companyId`
([ADR-0032](0032-contactos-resolucion-y-administracion.md), Actualización del 2026-10-08). La regla se tomó porque
ningún documento decía quién podía ver el correo y el nombre de un cliente, que son datos personales.

El panel necesita un directorio de clientes: la mesa de ayuda busca a alguien que llama o escribe por fuera del ticket, y
el especialista quiere ver qué más le pasó a ese cliente antes de trabajar una derivación. El contacto guarda un correo
normalizado y un nombre en el subdocumento `pii`, el id de su empresa e identidades externas por producto; no hay índice
de texto sobre él. Un producto **conoce** a un contacto cuando un token del producto lo identificó o cuando tiene al
menos un ticket en él (ADR-0032).

El dueño del producto decidió los puntos de este ADR de forma explícita (2026-10-14).

## Decisión

### 1. Alcance del piloto: listar, buscar y ver
- Entra en el piloto: **listar**, **buscar** y **ver** contactos en el panel, con su historial de tickets.
- Queda en el backlog: **editar** un contacto, **crearlo** a mano y **bloquearlo**. **Fusionar** dos contactos sigue
  rechazado (ADR-0032: una afirmación no decide quién es otra persona). **Anonimizar** sigue en la Fase 4
  ([08](../08-roadmap.md)).
- Casos de uso nuevos: `ListContacts` (`GET /v1/contacts`, con búsqueda y páginas por cursor) y `GetContact`
  (`GET /v1/contacts/:contactId`). Solo agentes.

### 2. Quién ve un contacto
- Los miembros (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`) de un producto que **conoce** al contacto (identidad o ticket
  en ese producto, ADR-0032) lo ven. Un contacto que ninguno de sus productos conoce no aparece en el listado y su
  lectura es 404 `CONTACT_NOT_FOUND`, igual que uno que no existe: no se revela su existencia.
  > Modificado por [ADR-0170](0170-academia-para-clientes.md) §10: también lo conoce el producto del que abrió un artículo.
- El administrador de la organización (`PLATFORM_ADMIN`; `TENANT_ADMIN` en el código, ADR-0030 §4) **no** tiene una
  vista de todos los contactos de la organización: los ve igual que cualquier miembro, solo a través de sus membresías
  de producto, y el correo solo si es miembro del equipo de mesa de ayuda de ese producto (punto 3). Sin membresías no
  ve ninguno. Se mantiene así el mínimo privilegio de [ADR-0017](0017-roles-y-permisos.md): la marca de plataforma no da
  acceso a datos personales de clientes. El operador del servicio nunca los ve (ADR-0030 §4).
- Todo queda dentro de la organización: la consulta empieza por `tenantId` (ADR-0030 §2).

### 3. Qué ve y cómo busca cada uno
- **Mesa de ayuda:** quien es miembro del equipo de mesa de ayuda de un producto que conoce al contacto
  ([ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)) ve el nombre, la empresa **y el correo**, y busca por nombre y
  por correo.
- **Especialistas:** quien solo es miembro de equipos que no son de mesa de ayuda ve el nombre, la empresa y el
  historial de tickets, **sin el correo**. El correo **no viaja en la respuesta**: no es un dato oculto en la interfaz.
  Busca por nombre y por empresa solamente; un texto con forma de correo no se compara con el correo de nadie, así que la
  búsqueda nunca confirma si una dirección existe (no sirve de oráculo).
- Que alguien sea de mesa de ayuda o especialista lo decide su pertenencia a un equipo, nunca su rol
  ([ADR-0017](0017-roles-y-permisos.md)): un `SUPERVISOR` o `PRODUCT_ADMIN` que no es miembro del equipo de mesa de
  ayuda del producto recibe la vista **sin correo**, como un especialista. El teléfono, cuando exista, sigue la misma regla que el correo (regla de oro 7).

### 4. Historial de tickets del contacto
- **Mesa de ayuda:** los tickets de ese contacto en sus productos, con el alcance de siempre del listado de tickets
  (`GET /v1/tickets?contactId=...`, [04](../04-casos-de-uso.md)).
- **Especialista:** solo los tickets que puede leer, es decir, los que pasaron por una derivación a uno de sus equipos
  (acceso de solo lectura de [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §6). Es la misma regla que ya
  aplican las lecturas de derivaciones: un ticket que el actor no puede leer no se nombra (commit `6445d262`).
- Ningún filtro amplía lo que el agente ve: el historial es el listado de tickets con un filtro más.

### 5. Dónde se decide
- La autorización vive en una política del caso de uso (`ContactReadPolicy`), nunca en el guard ni en el panel (regla de
  oro 9). Los roles y las membresías salen de Tasuke Desk en cada petición.
- La política decide también la **proyección** de cada contacto (con correo o sin él) y qué campos admite la búsqueda;
  el adaptador HTTP solo serializa lo que recibe. El esquema de respuesta declara el correo como opcional, y un test fija
  que la proyección del especialista no lo lleva.

### 6. Lo que este ADR modifica
- Levanta la regla «no hay rutas para leer ni listar contactos» de [ADR-0032](0032-contactos-resolucion-y-administracion.md)
  (Actualización del 2026-10-08) y de [04](../04-casos-de-uso.md) (Contactos). La administración (`LinkContactToCompany`)
  no cambia.
- Modifica [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §6 **solo** para que el especialista vea, en este
  directorio, el nombre, la empresa y el historial de un contacto que el producto conoce, aunque ninguna derivación lo
  haya traído. Lo demás de §6 no cambia: el ticket derivado se lee en solo lectura y sin el correo ni el teléfono del
  cliente.
- No cambia [ADR-0017](0017-roles-y-permisos.md) ni [ADR-0030](0030-workspace-multi-tenant.md) §4: entre un directorio
  completo para el administrador de la organización y el mínimo privilegio de ADR-0017, gana ADR-0017; su marca no le da
  acceso a los contactos.

## Consecuencias
- El panel gana una sección de clientes; el historial de un cliente deja de depender de abrir antes uno de sus tickets.
- Hace falta un índice de búsqueda de contactos acotado por organización (`tenantId` primero), con el nombre normalizado
  para buscar sin distinguir mayúsculas ni acentos y el correo normalizado para la mesa de ayuda; su forma concreta se
  decide al implementarlo.
- Saber qué productos conocen a un contacto se resuelve con lo que ya existe (identidades del contacto y el puerto
  `ContactTicketPresenceReader` de `ticketing`); un listado necesita además esa presencia por producto de forma indexada.
- La respuesta tiene dos formas según quién lee; el SDK y el panel tratan el correo como opcional.
- Los eventos no cambian: leer no emite eventos ni escribe auditoría con datos personales (regla de oro 7).
- Editar, crear y bloquear contactos siguen sin ruta; cuando lleguen, necesitan su propio ADR.

## Alternativas consideradas
- **Seguir sin lectura de contactos:** obliga a encontrar un ticket para llegar al cliente y no permite buscar a quien
  llama o escribe por otro medio.
- **Ocultar el correo del especialista solo en la interfaz:** el correo viajaría en la respuesta y cualquier cliente de
  la API lo leería (regla de oro 7).
- **Dejar que el especialista busque por correo sin mostrárselo:** confirmaría si una dirección es cliente (oráculo).
- **Directorio por producto en vez de por organización:** duplicaría al cliente que escribe a varios productos, que es un
  solo contacto (ADR-0032, ADR-0030 §6).
- **Un directorio completo para el administrador de la organización:** expondría el correo de todos los clientes a
  quien no trabaja sus tickets, contra el mínimo privilegio de ADR-0017.
- **Que el especialista vea todo el historial del cliente:** expondría tickets que no puede leer; se sigue la regla de
  lectura de tickets.
