# ADR-0038: Lectura de la configuración de un producto para todos sus miembros

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§1: quien solo tiene un rol en Tasuke Dojo lee el
  nombre, los temas y la marca del producto)
- Fecha: 2026-10-07
- Extiende a: [ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md) (lectura de agentes y empresas para `PRODUCT_ADMIN`)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles y permisos; la marca de plataforma no da acceso a un producto), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo)

## Contexto
Con [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) el panel es el espacio de trabajo completo, y un agente de
la mesa de ayuda trabaja en él su bandeja y sus tickets. Un ticket y sus mensajes solo traen ids: `statusId`, `topicId`, `ownerTeamId`,
`assigneeId`, `companyId` y el autor de cada mensaje. Hasta ahora la configuración (estados, temas, equipos, versiones del flujo) la leía solo
el `PRODUCT_ADMIN` del producto, y los nombres de los agentes solo los administradores (ADR-0036). Un `AGENT` o un `SUPERVISOR` no podía saber qué
estado, tema, equipo o persona hay detrás de un id, así que la bandeja no se podía leer.

## Decisión

### 1. Todo agente con un rol en el producto lee su configuración
- Un agente que tiene un rol (`AGENT`, `SUPERVISOR` o `PRODUCT_ADMIN`) **en ese producto** lee: el producto (nombre, prefijo y si está activo), el catálogo
  de estados (con los archivados marcados), los temas (con los archivados), los equipos (nombre, nivel y miembros por id; en lista y por id) y **todas** las versiones
  publicadas del flujo (en lista y por número: un ticket conserva la versión con la que nació).
- Los productos que lista un agente son aquellos donde tiene un rol, sea cual sea. El administrador de plataforma sigue viendo todos.
- La marca de plataforma **sin rol** no da esta lectura (ADR-0017: la marca no da acceso a un producto), y un rol en otro producto tampoco: 403
  `PRODUCT_ADMINISTRATION_NOT_ALLOWED`, que la política decide **antes** de leer nada, de modo que no revela si el producto existe.
- Las empresas (`GET /v1/companies` y por id) las lee el administrador de plataforma y **cualquier agente con un rol en algún producto**. El registro es compartido por
  todos los productos y no tiene datos personales (ADR-0036 lo abrió al `PRODUCT_ADMIN`; aquí se abre a los demás roles porque un ticket nombra a su empresa).

### 2. Qué sigue siendo de los administradores
- **Escribir** la configuración (crear y cambiar equipos, estados, temas, publicar el flujo) sigue siendo del `PRODUCT_ADMIN` del producto; crear productos, empresas
  y dominios, y administrar agentes y claves de API, del administrador de plataforma. Esta decisión no cambia ninguna escritura.
- **Cómo verifica un producto a sus clientes** (`customerIdentity`: emisor, host de las claves y algoritmos) lo leen solo el administrador de plataforma y el `PRODUCT_ADMIN`
  del producto. Para los demás miembros el campo llega `null`. Se eligió esto frente a un esquema de producto distinto para no cambiar la forma de `Product` (ver
  «Alternativas»); la consecuencia es que `null` significa «sin configurar o sin permiso para leerla».

### 3. Los agentes del producto: una ruta nueva con una vista reducida
- Nueva ruta `GET /v1/products/{productId}/agents`, para todo agente con un rol **en ese producto**: lista los agentes que tienen un rol en él con solo `id`,
  `displayName` y `active` (nunca correo, identidades, roles ni marca de plataforma). Se listan también los desactivados, marcados como inactivos: los
  tickets que atendieron siguen nombrándolos. Páginas por cursor sobre el id, el más nuevo primero; la consulta es estricta (`limit`, `cursor`).
- Quien no es miembro recibe 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` (el mismo código que toda lectura de configuración de un producto) antes de que se sepa si el producto existe. La política (`ProductMemberReadPolicy`) y el error viven en el kernel compartido, porque identidad no puede importar el contexto de productos; el contexto de productos los reexporta.
- `GET /v1/agents` y `GET /v1/agents/{id}` **no cambian** (ADR-0036): siguen siendo la vista completa de los administradores.

### 4. Dónde se decide
En los casos de uso (regla de oro 9): una política pura (`ProductMemberReadPolicy`) decide quién lee, con los roles que Tasuke guarda y nunca los de un token. Los guards solo autentican.
Un cliente (token firmado por un producto) o una clave de API reciben 401: estas rutas son de agentes.

## Consecuencias
- Un agente de la mesa de ayuda puede resolver por nombre los ids de sus tickets, sin depender de un administrador.
- `GET /v1/products` deja de responder una página vacía a un `AGENT` o un `SUPERVISOR`: responde los productos donde tiene un rol. El cambio es aditivo para el contrato.
- Los nombres de los agentes de un producto los ve ahora todo miembro del producto. Es un dato de trabajo (el nombre que ya se muestra en Slack y en los
  tickets) y la vista omite lo demás.
- Las lecturas de configuración ya no se explican por «quien puede cambiarla»: la regla es «quien trabaja en el producto». Los documentos [03](../03-modelo-de-dominio.md) y
  [04](../04-casos-de-uso.md) y la skill `auth-and-identity` se actualizan en el mismo cambio.

## Alternativas consideradas
- **Dejar la configuración solo para el `PRODUCT_ADMIN` (lo anterior):** el panel de un agente no puede mostrar estado, tema ni equipo de un ticket sin intermediarios.
- **Embeber en cada ticket los nombres de su estado, tema, equipo y asignado:** duplica datos en cada respuesta, acopla el ticket a la configuración y no sirve para
  las listas de filtros ni para el panel de un producto.
- **Cambiar `GET /v1/agents` para que devuelva la vista reducida a los miembros:** el esquema `Agent` lleva datos de administración (roles en todos los productos, marca de
  plataforma, proveedores) y pasaría a depender de quién lee; sería un contrato de forma variable y un riesgo de fuga si una política se equivoca. Una ruta propia con un esquema
  propio y pequeño hace imposible, por construcción, que la vista de un colega lleve lo del administrador, y deja intacto un contrato publicado.
- **Un esquema `Product` distinto para los miembros, o hacer opcional `customerIdentity`:** hacer opcional un campo de respuesta obligatorio es un cambio incompatible
  para los consumidores del SDK. Se prefirió conservar la forma y devolver `null` a quien no administra.
- **Dar la lectura también a la marca de plataforma:** contradice ADR-0017 (la marca no da acceso a ningún producto).
