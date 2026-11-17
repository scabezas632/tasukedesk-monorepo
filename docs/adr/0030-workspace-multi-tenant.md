# ADR-0030: Organización (`Tenant`) como límite de aislamiento por encima de Producto

- Estado: Aceptada (2026-10-09; reemplaza la propuesta del 2026-10-04)
- Implementación: Parcial (falta el operador del servicio: no hay API ni consola para crear y suspender
  organizaciones, fijar cuotas o designar administradores)
- Modifica: [ADR-0015](0015-panel-exclusivo-de-tasuke.md) (modelo de una sola empresa), [ADR-0017](0017-roles-y-permisos.md)
  (`PLATFORM_ADMIN` y `ActorRef`), [ADR-0018](0018-triage-y-numeracion.md) (prefijo, numeración y triage),
  [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (emisores), [ADR-0026](0026-sin-autoadministracion-de-roles.md)
  (administradores mínimos y dueño inicial del producto), [ADR-0032](0032-contactos-resolucion-y-administracion.md)
  (contactos y empresas)
- Modificada por: [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§7 y la consecuencia sobre los
  proveedores de identidad: tipos, administración y elección de la organización al iniciar sesión),
  [ADR-0052](0052-instalacion-sin-friccion.md) (§7 en el modo `single`: un solo nombre público y `PUBLIC_URL`),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (§3 y §6: el directorio global guarda también el emisor de cada grupo, y la
  organización se deduce también de la clave del grupo)
- Resuelve: conflictos C2 y C3 de [11](../11-oportunidades-y-paridad.md)
- Fecha: 2026-10-09

## Contexto
La versión alojada ([ADR-0028](0028-producto-open-source-servicio-gestionado.md)) atenderá a muchas
organizaciones; la instalación propia, a una. Hasta ahora el límite de configuración era el producto y varias
decisiones eran globales a la instalación (C2). No hay datos desplegados: es el momento más barato para agregar el
límite.

## Decisión

### 1. Nombre
- `Tenant` en el código y en la API; **organización** en la documentación y en la interfaz. «Workspace» ya designa a
  Google Workspace, al workspace de Slack y a los pnpm workspaces (C3).
- `Company` sigue siendo la empresa del solicitante (los clientes que abren tickets). Una organización tiene muchas.

### 2. Almacenamiento híbrido
- Todo agregado, documento, índice, evento y entrada de auditoría lleva `tenantId`; los índices compuestos
  empiezan por `tenantId`. Las políticas validan el tenant antes que el producto.
- **Organizaciones chicas:** colecciones compartidas en el cluster compartido; el aislamiento lo garantiza la
  aplicación, con pruebas de aislamiento entre tenants en CI.
- **Organizaciones grandes o con requisitos estrictos:** su propia base de datos o su propio cluster, con el mismo
  código y el mismo campo `tenantId`. Mover una organización es mover sus datos y actualizar el directorio.
- Motivo: la guía de MongoDB Atlas recomienda una base por tenant solo para «hasta unos cientos» de tenants y menos
  de 1000 archivos de datos (colecciones e índices) por nodo; Tasuke tiene unas 80–90 por tenant y crece.
- Instalación propia: una única organización por defecto, oculta en la interfaz.

### 3. Directorio global
- Una base chica y compartida guarda qué pertenece a qué organización y dónde viven sus datos: organizaciones (con
  su subdominio y su ubicación), `productId`, emisor del token del cliente, hash de API key, identidad del agente y,
  cuando lleguen, la casilla de correo de ingreso y el workspace de Slack.
- Toda petición se resuelve a una organización desde lo que trae: `product-key`, API key, sesión del agente o
  subdominio del panel. Los ids siguen siendo únicos en toda la instalación.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §1-2: el directorio guarda también el emisor de cada
> grupo de productos, y una petición se resuelve a una organización también por `group-key`.

### 4. Roles
- `PLATFORM_ADMIN` pasa a ser el **administrador de la organización** (`TENANT_ADMIN` en el código): lo mismo que
  hoy, acotado a su tenant. Sigue sin ver tickets salvo que sea miembro de un equipo (ADR-0017).
- Nuevo **operador del servicio**, fuera de las organizaciones: crea y suspende organizaciones, fija cuotas y
  ubicaciones. **Nunca** accede a tickets, mensajes, contactos ni configuración de una organización. En la
  instalación propia no se usa.
- Un agente pertenece a **una sola** organización.
- El último administrador de una organización no se puede quitar ni desactivar. Se recomiendan dos, sin exigirlos.
  Si el único pierde el acceso, el operador designa uno nuevo: acción excepcional y auditada, sin acceso a datos.
- **Dueño inicial del producto:** quien crea un producto recibe `PRODUCT_ADMIN` y la membresía en su equipo de mesa
  de ayuda sembrado, salvo que lo desmarque; queda auditado. Así una organización de una sola persona puede operar.
  La regla de ADR-0026 (nadie se otorga permisos sobre lo que ya existe) no cambia.

### 5. Prefijos, numeración y triage
- El prefijo de producto y el número de ticket (`{PREFIJO}-{secuencia}`, ADR-0018) son únicos **por organización**;
  se descarta el correlativo «TCK» de la propuesta original.
- El equipo de triage y la numeración `TRI-n` son por organización.
  > Modificado por [ADR-0051](0051-triage-para-todos-los-agentes.md): no hay equipo de triage; la cola de triage de
  > cada organización la atiende cualquiera de sus agentes que pertenece al menos a un equipo.

### 6. Clientes
- `Contact` y `Company` son por organización: se comparten entre sus productos, nunca entre organizaciones. Los
  dominios de correo de una empresa son únicos por organización.
- El emisor (`iss`) del token del cliente es único **en toda la instalación** y está en el directorio: un token
  emitido para un producto nunca sirve en el producto de otra organización. El token no lleva `tenantId`; la
  organización se deduce de `product-key`.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §1-2: el emisor de un grupo de productos también es
> único en toda la instalación, y la organización se deduce también de `group-key`.

### 7. Panel y dominios
- Un subdominio por organización (`<organizacion>.<dominio-del-producto>`), servido por **un único** despliegue del
  panel con DNS comodín. El BFF deduce la organización del `Host`, solo para subdominios que existen en el
  directorio, y con eso elige el proveedor de identidad, el origen permitido y el `redirect_uri`.
- Lista de subdominios reservados (`www`, `app`, `api`, `admin`, `ops`, `console`, `status`, `docs`, `mail`,
  `help`, entre otros) validada al crear una organización.
- La consola del operador vive en un dominio registrable distinto del producto, no publicado.
- Una instancia dedicada usa el mismo subdominio, con su DNS apuntando a ella. Los dominios propios de una
  organización quedan como extensión futura.
- Aclaración (S9): el panel alojado se configura con una URL base (`NUXT_PANEL_BASE_URL`, `https`; `http` solo en
  `localhost`); la API corre con `TENANCY_MODE=hosted`, sin organización por defecto. El BFF lee solo el
  encabezado `Host` (nunca `X-Forwarded-Host`: el proxy debe conservar `Host`) y acepta el dominio base o
  exactamente una etiqueta DNS debajo de él, en el mismo puerto; cualquier otro `Host` recibe 404. La
  organización se consulta en la API (`GET /v1/tenants/by-slug/{slug}`, pública, con límite propio) con una caché
  acotada en el proceso (60 s si existe, 10 s si no). Un subdominio desconocido, reservado o de una organización
  suspendida muestra la misma página «organización no encontrada» (404) con un enlace al dominio base; la
  suspensión nunca se revela a un visitante anónimo. Si la API no responde, el panel falla cerrado con 503, nunca
  con «no encontrada». Ninguno de esos casos llama a la API para iniciar sesión. El dominio base muestra un
  formulario que solo lleva a `<slug>.<base>/login`: no lista organizaciones ni dice si una existe. El origen de
  cada organización se reconstruye desde la configuración y el `slug`, nunca desde la petición, y es el que usan
  la comprobación de `Origin` y las dos direcciones de retorno. La sesión del panel queda ligada a la organización
  de su subdominio, y las cookies llevan el prefijo `__Host-` cuando el panel es `https`. La creación autoservicio
  de organizaciones necesita su propio ADR (ver [08](../08-roadmap.md)).
  > Modificado por [ADR-0052](0052-instalacion-sin-friccion.md), solo en el modo `single`: la instalación propia se
  > publica en un solo nombre (`PUBLIC_URL`), con `/v1/*` hacia la API y el resto hacia el panel. `PUBLIC_URL` no
  > se admite en el modo `hosted` ni junto con `NUXT_PANEL_BASE_URL`.

## Consecuencias
- Cambio transversal: `tenantId` en todo el modelo, en los índices, en `ActorRef`, en eventos y en auditoría, con
  pruebas de aislamiento en CI. Sin migración de datos (no hay entornos desplegados).
- Los proveedores de identidad de los agentes pasan de configuración de la instalación a configuración por
  organización.
- Las cuotas por organización y las herramientas del operador se diseñan en ADRs propios.

## Alternativas consideradas
- **Una instalación por cliente:** aislamiento total y sin cambios de código, pero costosa por cliente y con una
  migración futura si se quisiera compartir.
- **Una base de datos por organización para todas:** buen aislamiento, pero limita la cantidad de organizaciones por
  cluster (archivos por colección e índice).
- **Colección por organización:** MongoDB la desaconseja.
- **Un solo dominio con paso previo de organización:** más simple de operar, pero agrega un paso al login.
