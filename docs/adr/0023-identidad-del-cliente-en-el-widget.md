# ADR-0023: Identidad del cliente en el widget

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (emisor único en toda la instalación, en el directorio global),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (el widget también se monta con la clave de un grupo, cuyo emisor verifica el token),
  [ADR-0170](0170-academia-para-clientes.md) («Token»: `companyScope` también deja ver el avance de la empresa
  en la academia, si el producto lo enciende),
  [ADR-0176](0176-portal-de-la-academia.md) (un segundo token del producto, que abre una sesión en el portal de la academia, y un token propio
  de Tasuke Desk para esa sesión)
- Fecha: 2026-10-03

## Contexto
ADR-0011 y ADR-0016 fijan que el cliente se autentica con un JWT firmado por su producto
(audiencia `tasuke-contact`), pero faltaba definir cómo se verifica y cómo se convierte en un
contacto. El modelo de dominio mencionaba una consulta a un "directorio de usuarios", que
acoplaría Tasuke Desk a los sistemas de cada producto.

## Decisión

### Token
JWT firmado con un algoritmo asimétrico de una lista permitida (nunca `none` ni HMAC), con
audiencia `tasuke-contact` y vigencia corta (minutos). Claims: `iss`, `aud`, `sub` (id del
usuario en el producto), `exp`, `email`, `name`, `company` y opcionalmente `companyScope`
(vigente solo si el producto lo envía explícitamente). Se puede reutilizar mientras no expire:
a diferencia del traspaso de agentes, no se registra `jti`.

### Claves de verificación
Cada producto configura su emisor (`iss`) y **una** fuente de claves:
- **URL de JWKS** (opción por defecto): solo HTTPS, con timeout y tope de tamaño; las claves se
  guardan en caché y se refrescan al ver un `kid` desconocido, con límite de frecuencia.
- **Clave pública configurada** (una o más, para rotar): solo si el producto no puede publicar
  un JWKS.

No se usan claves estáticas cuando existe JWKS. La configuración es de `PRODUCT_ADMIN`
(ADR-0017) y cada cambio queda auditado (ADR-0021).

### Verificación
El widget identifica el producto con `product-key`. La API verifica el token **solo** con las
claves de ese producto y exige que `iss` coincida con su emisor configurado: un token de un
producto no abre tickets de otro. `ContactAuthGuard` produce el `ActorRef` de contacto
(`contactId`, `productId`, `companyScope`).

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §2: el widget de un grupo de productos se monta con
> `group-key` en lugar de `product-key`, y el token se verifica solo con las claves y el emisor del grupo.

### Del token al contacto
El `ContactResolver` mapea las claims en su paso de usuario del sistema: busca el contacto por
`(productId, sub)` y, si no existe, lo crea con `email`, `name` y `company`; si cambian, los
actualiza. No hay consulta a ningún directorio de usuarios ni llamada de vuelta al producto
(se elimina `UserDirectoryPort`). El ticket guarda una instantánea del contacto.
Los demás pasos de la cadena (correo conocido, dominio de empresa) siguen para correo y API.

### Separación de audiencias (regla de oro 10)
Los tokens de cliente y de agente nunca son intercambiables: audiencias distintas
(`tasuke-contact` y `tasuke-agent`) y configuración de emisores separada. Un emisor configurado
como proveedor de agentes no sirve para clientes y viceversa. Los endpoints de agente rechazan
tokens de cliente y los de cliente rechazan tokens de agente.

### Datos personales
`email` y `name` de las claims no se registran en logs ni trazas (regla de oro 7).

## Consecuencias
- Tasuke Desk no depende de la disponibilidad de los sistemas del producto para identificar a un
  cliente, salvo el JWKS (con caché).
- El producto es responsable de autenticar a su usuario; Tasuke Desk confía en `email` y
  `company` que firma ese producto.
- Una URL de JWKS configurable es un vector de SSRF: se limita a `PRODUCT_ADMIN`, solo HTTPS,
  con timeout y tope de tamaño, y se audita. La implementación (nombre público, solo direcciones públicas
  al conectar, sin redirecciones, un emisor por producto) está descrita en ADR-0032.
- La rotación de claves del producto no requiere cambios en Tasuke Desk si usa JWKS.
- Un token robado sirve hasta que expire; la vigencia corta es la mitigación.

## Alternativas consideradas
- **Consultar un directorio de usuarios del producto:** datos siempre frescos, pero acopla
  Tasuke Desk a cada producto y agrega una dependencia en línea.
- **Claves estáticas para todos los productos:** más simple, pero la rotación exige coordinar
  un cambio en Tasuke Desk.
- **Un solo secreto compartido (HMAC):** cualquier servicio que lo conozca podría emitir tokens.
- **Token de un solo uso con `jti`:** el widget necesitaría un token nuevo por petición.
