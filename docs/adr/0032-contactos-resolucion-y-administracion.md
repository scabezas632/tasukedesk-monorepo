# ADR-0032: Contactos y empresas: resolución, unicidad, administración y datos personales

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (contactos y empresas por organización),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (lectura, búsqueda y listado de contactos en el panel),
  [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md) (paso 4: el contacto sin empresa también
  se vincula cuando su dominio se agrega a una empresa),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) («Clave del widget y emisor por producto»: un emisor pertenece a un producto
  **o** a un grupo; el contacto se resuelve también por `(groupId, sub)`),
  [ADR-0170](0170-academia-para-clientes.md) (§10: un producto también conoce a quien abrió uno de sus artículos),
  [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (el anonimizador pasa a ser un borrado: el contacto se elimina)
- Fecha: 2026-10-04

## Contexto
ADR-0023 fija cómo se verifica el token del cliente y que el `ContactResolver` lo convierte en un
contacto, pero deja abierto cómo se modela el contacto, qué garantiza la unicidad bajo concurrencia,
quién administra empresas y vínculos (docs/04 no lo dice) y cómo se aíslan los datos personales para
poder anonimizarlos después (Ley 21.719, Fase 4). Este ADR recoge decisiones nuevas de la
slice 6; no cambia ADR-0017 ni ADR-0023.

## Decisión

### Modelo
- `Company` y `Contact` son globales, no por producto: la misma persona o empresa puede escribir a
  varios productos. Cada agregado va en su propio documento; los eventos llevan solo ids (más el
  dominio de una empresa, acotado por un patrón de nombre de host). Nunca llevan correo, nombre,
  id externo ni nombre de empresa (regla de oro 7); los contratos de eventos son estrictos y la
  auditoría los filtra por lista de claves.
- El correo se guarda normalizado (minúsculas, dominio en punycode; una etiqueta `+tag` forma parte de
  la dirección). Los nombres se miden y guardan en NFC. Un nombre con caracteres de control se rechaza:
  termina en cabeceras de mensajes.
- Un contacto tiene identidades externas `{ productId, externalUserId }` (el `sub` del token del producto),
  a lo sumo 20; una persona puede tener varias cuentas de un mismo producto.

### Cadena de resolución (`ResolveContact`)
1. Identidad externa del token firmado del producto.
2. Contacto conocido por correo; un token con un correo que ya tiene un contacto le vincula la identidad.
3. Empresa por el dominio del correo, excluidos los proveedores gratuitos (lista estática ampliable;
   dominio completo, no sufijo). Una empresa nunca puede registrar un proveedor gratuito.
4. Contacto sin empresa, vinculable después. Mientras no tenga empresa, cada resolución reintenta el
   paso 3; el dominio nunca reemplaza una empresa ya vinculada.
   > Modificado por [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md): el contacto sin
   > empresa también se vincula cuando su dominio (completo) se agrega a una empresa, sin esperar a que vuelva a
   > resolverse; el que ya tiene una empresa no cambia, y quitar el dominio no desvincula a nadie.

Reglas de seguridad: solo los claims de un token actualizan un contacto (el nombre de una cabecera de
correo no es confiable); un token no toma un correo que tiene otro contacto (no se fusionan dos
personas por un claim); un claim `company` solo nombra una empresa existente (nunca la crea) y gana
sobre el dominio. Una resolución sin cambios no escribe: ocurre en cada petición autenticada.

### Unicidad y concurrencia
Un contacto por correo y uno por identidad externa, y una empresa por nombre y por dominio: índices
únicos **parciales** (un arreglo vacío se indexaría como un valor `undefined` y dos contactos sin
identidades colisionarían). Cada consulta repite el filtro de su índice parcial o el planificador
recorre la colección. MongoDB aborta la transacción ante una clave duplicada, así que no se puede
releer dentro de ella: el perdedor suele ser reintentado por el driver tras un conflicto de escritura
transitorio y, si el duplicado llega como error, `ResolveContact` repite la resolución una vez en una
unidad de trabajo nueva, que encuentra al ganador. Esa segunda pasada exige ser la unidad de trabajo
más externa; dentro de una transacción del llamador, el reintento es el del driver sobre todo el
callback. Un conflicto persistente se devuelve como error (409).

### Administración
- Crear empresas y agregarles dominios (`CreateCompany`, `AddCompanyDomain`): `PLATFORM_ADMIN`. El
  registro es compartido por todos los productos, por lo que ningún rol de producto lo representa;
  nombres y dominios no son contenido de tickets.
- Vincular un contacto a una empresa o desvincularlo (`LinkContactToCompany`): `PRODUCT_ADMIN` de un
  producto que **conoce** al contacto, es decir, cuyo token lo identificó. El caso de uso devuelve «no
  encontrado» para un contacto que el producto no conoce. Un contacto conocido solo por correo será
  vinculable cuando `ticketing` registre en qué productos escribió (slice 7).
- No hay endpoints HTTP en esta slice; el panel y el SDK llegarán con la API de administración.

### Datos personales y retención
Todo lo que identifica a una persona vive aparte: el subdocumento `pii` del contacto (correo y nombre) y los
ids externos dentro de `identities`. Anonimizar un contacto será una actualización que vacía `pii` y
`identities`; el vínculo a la empresa es un id y se conserva. Una prueba fija esa forma del documento.
El anonimizador no existe todavía (Fase 4).

### Clave del widget y emisor por producto
- Hasta que existan las claves de widget (fuentes de ingreso), `product-key` es el id del producto. Un
  id no es secreto ni abre nada sin un token firmado con las claves de ese producto. Cuando lleguen las
  claves solo cambia el adaptador.
- Un emisor pertenece a **un** producto (índice único parcial): si dos productos compartieran emisor, un
  token del primero abriría tickets del segundo. `tasuke` no puede ser emisor de clientes.
- La configuración (emisor, URL de JWKS, algoritmos asimétricos permitidos) es de `PRODUCT_ADMIN` y su
  cambio se audita sin el contenido. Todavía no hay clave pública estática (ADR-0023 la prevé solo para
  productos sin JWKS).

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §1 y §3: un emisor pertenece a un producto **o** a
> un grupo de productos, nunca a los dos, y la identidad externa del contacto en un grupo es `(groupId, sub)`.

### `ContactAuthGuard` y la URL de JWKS (SSRF)
- Verifica el token solo con las claves y el emisor del producto del `product-key`, con audiencia
  `tasuke-contact`, algoritmos del producto, vigencia máxima de 15 minutos y `sub`, `email`, `name`
  obligatorios (`company` y `companyScope` opcionales; `companyScope` solo vale con una empresa). Todo
  fallo es un 401 genérico con `WWW-Authenticate: Bearer`; si el JWKS del producto no responde, 503.
- Al configurar la URL: solo HTTPS, sin credenciales ni fragmento, puerto por defecto, nombre DNS
  público (sin direcciones IP en ninguna notación, sin etiquetas únicas, sin sufijos internos).
- Al leerla: el `lookup` del socket solo acepta direcciones públicas (cubre el rebinding de DNS; todas
  las direcciones a las que resuelve el nombre deben serlo), no se sigue ninguna redirección, el cuerpo
  se lee hasta 64 KiB, el timeout lo pone `jose` y no se mantiene la conexión.
- Límite conocido: un servidor público puede mentir; el tope de tamaño y el parser de JWKS lo acotan
  y conviene además un filtro de salida de red.

## Consecuencias
- Una persona escribiendo por correo y por el widget es un solo contacto; una empresa registrada después
  recoge a los contactos sin empresa en su siguiente resolución.
- Cada petición autenticada de un cliente hace lecturas (producto, contacto, empresa) pero ninguna
  escritura si nada cambió; si resulta caro, se cachea la configuración del producto invalidándola con
  `products.customer-identity-configured`, nunca por TTL solamente.
- Un producto sin identidad de cliente configurada no autentica clientes.
- El claim `company` casa por nombre: una empresa renombrada deja de casar hasta que el producto lo actualice.
- El vínculo hecho a mano puede ser reemplazado por el claim `company` en el siguiente inicio de sesión.
- Quitar un dominio y una API de lectura quedan fuera de esta slice.
- El registro de empresas lo lleva la plataforma, pero un `PRODUCT_ADMIN` de cualquier producto puede leerlo
  ([ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md)).

## Alternativas consideradas
- **Empresa o contacto por producto:** aísla, pero duplica a quien escribe a varios productos y rompe la
  resolución por correo y por dominio.
- **Crear la empresa desde el claim `company`:** cualquier producto crearía empresas basura.
- **Fusionar contactos cuando un token trae un correo ajeno:** una afirmación de un producto no debe
  decidir quién es otra persona.
- **Resolver dentro de la transacción del ticket y releer tras un duplicado:** MongoDB no permite
  continuar una transacción abortada por una clave duplicada.
- **Fijar solo la validación de la URL, sin comprobar la dirección al conectar:** un nombre público que
  después resuelve a una dirección privada (rebinding) pasaría.
- **Que `PRODUCT_ADMIN` administre empresas:** no tiene un producto al que atarse; permitiría a cualquiera
  de ellos editar el registro de todos.

## Actualización (2026-10-08): quién conoce a un contacto, renombrar, quitar un dominio e historial
Cambios posteriores a la slice 6, decididos con el panel de administración (slice 8c). Ninguno cambia lo decidido arriba sobre unicidad, resolución ni datos personales.

- **Un producto conoce a un contacto** cuando un token del producto lo identificó **o** cuando tiene al menos un ticket en él, sea cual sea el canal por el que llegó (una API key, un correo).
  Con eso se cumple lo que este ADR dejó anotado para la slice 7: el cliente que solo escribió por correo o por el servidor del producto es vinculable por el `PRODUCT_ADMIN` de ese
  producto. `contacts` lo pregunta por un puerto (`ContactTicketPresenceReader`) que `ticketing` implementa con una lectura indexada; ningún contexto importa al otro. Un contacto sin
  token del producto y sin tickets en él sigue siendo «no encontrado», y un ticket de otro producto no abre nada.
  > Modificado por [ADR-0170](0170-academia-para-clientes.md) §10: un producto también conoce a quien abrió uno de sus
  > artículos, y lo muestra en Contactos. Para vincularlo a una empresa sigue haciendo falta un token o un ticket.
- **Renombrar una empresa** (`PUT /v1/companies/:companyId/name`, solo `PLATFORM_ADMIN`): las mismas reglas de nombre que al crear (recortado, NFC, de 1 a 200 caracteres, único sin distinguir
  mayúsculas ni la forma de los acentos, por `companyNameKey`). El nombre que ya tiene responde 204 y no escribe nada; cambiar solo las mayúsculas sí es un cambio. El evento
  `contacts.company-renamed` lleva el id de la empresa y nunca el nombre. Los contactos vinculados siguen vinculados: el vínculo es el id.
- **Quitar un dominio** (`DELETE /v1/companies/:companyId/domains/:domain`, solo `PLATFORM_ADMIN`): el dominio se normaliza como al agregarlo. Quitar uno que la empresa no tiene **no es un
  error** (204, no escribe nada), igual que agregar uno que ya tiene: es idempotente y el administrador que pierde una carrera relee una vez. Lo que no es un nombre DNS simple es 422
  `INVALID_COMPANY_DATA`. Un proveedor gratuito sigue pudiendo quitarse si la lista creció después de agregarlo. Los contactos ya vinculados **siguen vinculados** (el dominio nunca reemplaza
  a una empresa vinculada); el dominio solo deja de encontrar a la empresa para direcciones nuevas, y queda libre para otra empresa. El evento `contacts.company-domain-removed` lleva el id de
  la empresa y el dominio, que no es un dato personal.
- **Historial.** `GET /v1/tickets` acepta `companyId` (los tickets cuya instantánea del contacto tiene esa empresa, ADR-0041) y `contactId` (los de ese cliente, un id que el agente ya tiene de un
  ticket). Son el mismo listado con un filtro más: el alcance de lo que el agente ve es parte de la consulta y los filtros solo quitan. La empresa tiene un índice propio
  (`contact.companyId`, `createdAt`, `_id`); el cliente usa el de «mis tickets». No hay lista de clientes ni lectura de contactos: se llega a un cliente desde uno de sus tickets.
  > Modificado por [ADR-0057](0057-lectura-de-contactos-en-el-panel.md): los miembros de los productos que conocen a un
  > contacto lo listan, buscan y ven en el panel; el correo, solo la mesa de ayuda.
- **Vincular desde el ticket** cambia además la empresa de la instantánea de ese ticket y, a pedido, la de los demás tickets abiertos del cliente: ADR-0041.
