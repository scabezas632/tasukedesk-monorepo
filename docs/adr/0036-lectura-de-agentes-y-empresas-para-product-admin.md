# ADR-0036: Lectura de agentes y empresas para PRODUCT_ADMIN

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-07
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles y permisos; la administración de agentes sigue siendo solo de plataforma), [ADR-0032](0032-contactos-resolucion-y-administracion.md) (el registro de empresas lo lleva la plataforma)
- Extendida por: [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) (todo miembro de un producto lee su configuración; los agentes, en una vista reducida)

## Contexto
El panel de administración (ADR-0016: un cliente más de la API) tiene que dejar que un `PRODUCT_ADMIN` configure su producto
sin pedirle nada a la plataforma. Para armar un equipo necesita **elegir agentes** que ya trabajan en su producto (ADR-0025,
ADR-0027); para vincular un contacto a una empresa necesita **elegir la empresa** (ADR-0032). Hasta ahora las dos lecturas eran
solo del administrador de plataforma: el `PRODUCT_ADMIN` podía agregar un miembro o vincular un contacto, pero no veía a
quién ni a qué, y tenía que conocer los ids de memoria.

## Decisión

### 1. Agentes: el `PRODUCT_ADMIN` lee los de su producto
- Un `PRODUCT_ADMIN` lista y lee los agentes que tienen un rol en un producto del que **es** `PRODUCT_ADMIN`.
- El listado queda acotado a un producto: para él, el filtro `productId` de `GET /v1/agents` es **obligatorio** (422
  `INVALID_LIST_QUERY` que nombra `productId` si falta) y debe ser un producto que administra (403 `INSUFFICIENT_ROLE`, exista
  o no el producto). El administrador de plataforma no cambia: lista todos, con el filtro opcional.
- Leer un agente que no tiene rol en ninguno de sus productos es 404 `AGENT_NOT_FOUND`, igual que un agente que no existe: no
  se revela su existencia.
- Lo que lee es lo que ya expone el listado (nombre, estado, marca de plataforma, proveedores vinculados): nunca el correo ni
  el sujeto. Sus roles se recortan a sus productos: el rol que el agente tiene en otro producto es de ese producto.
- Otorgar y revocar roles, la marca de administrador de plataforma, la desactivación, el registro de agentes y la vinculación
  de identidades siguen siendo **solo** del administrador de plataforma (ADR-0017).

### 2. Empresas: el `PRODUCT_ADMIN` de cualquier producto lee el registro
- Un `PRODUCT_ADMIN` (de cualquier producto) lista y lee las empresas (`GET /v1/companies`, `GET /v1/companies/:companyId`),
  solo lectura. El registro es compartido por todos los productos y no tiene datos personales, así que no hay recorte por producto.
- Crear empresas y agregar dominios siguen siendo solo del administrador de plataforma (ADR-0032).
- Un agente que no es administrador de plataforma ni `PRODUCT_ADMIN` recibe 403 `COMPANY_ADMINISTRATION_NOT_ALLOWED` antes de
  que se consulte nada.

### 3. Dónde se decide
En los casos de uso (regla de oro 9): la política decide y el guard solo autentica. Los roles salen de Tasuke en cada
petición, nunca de un token.

## Consecuencias
- El panel puede ofrecer agentes y empresas a un `PRODUCT_ADMIN` sin darle más poder: ninguna escritura cambia de dueño.
- `GET /v1/agents` y `GET /v1/agents/:id` dejan de ser exclusivas de la plataforma; las dos rutas ya declaraban
  los mismos errores (403, 422 y, el detalle, 404), así que el contrato HTTP no cambia de forma y nada se rompe.
- La política de lectura de agentes sale de las acciones de administración (`AgentAdministrationPolicy.readScope`) y deja de
  llevar `LIST_AGENTS` y `VIEW_AGENT`.
- Un agente con roles en varios productos se ve distinto según quién lo lee: cada `PRODUCT_ADMIN` ve solo sus propios productos.
- Un `PRODUCT_ADMIN` sabe que un id de agente existe si ese agente tiene un rol en su producto, y nada más.

## Alternativas consideradas
- **Solo `PLATFORM_ADMIN` (lo anterior):** el panel de un `PRODUCT_ADMIN` no puede armar equipos ni vincular contactos sin que la
  plataforma intermedie cada paso.
- **Listado de agentes sin recorte por producto para el `PRODUCT_ADMIN`:** expone a todos los agentes de la plataforma y sus roles
  en productos ajenos.
- **Una ruta nueva por producto (`/v1/products/:productId/agents`):** duplica el contrato; el filtro existente ya expresa lo mismo.
- **Mostrar los roles completos del agente:** revela la pertenencia a otros productos.
