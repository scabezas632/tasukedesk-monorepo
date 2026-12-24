# ADR-0052: Instalación propia sin fricción

- Estado: Aceptada (2026-10-12)
- Implementación: Completa
- Decidida por: el usuario (decisión de producto P14 del 2026-10-12)
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§1: una segunda dirección, opcional y solo para
  páginas públicas)
- Modifica: [ADR-0030](0030-workspace-multi-tenant.md) (§7, solo para el modo `single`),
  [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§10, el primer administrador de la instalación propia)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0028](0028-producto-open-source-servicio-gestionado.md)
  (instalación propia y servicio gestionado), [ADR-0031](0031-perfiles-de-instalacion.md) (perfiles),
  [ADR-0048](0048-canal-de-correo.md) (canal de correo)
- Fecha: 2026-10-12

## Contexto
Instalar Tasuke Desk en una empresa pedía dos nombres DNS con su certificado (panel y API), generar a mano cinco
secretos con comandos de `openssl` y `node`, y buscar el identificador (`sub`) de la cuenta de Google de la primera
persona administradora para escribirlo en `BOOTSTRAP_ADMIN_SUBJECT` antes de arrancar. Cada paso es una ocasión de
error y ninguno aporta a quien solo quiere probar el producto. El modo alojado (`TENANCY_MODE=hosted`, S9) tiene otras
necesidades y no debe cambiar.

## Decisión
Todo lo que sigue vale **solo en el modo `single`** (la instalación propia). El modo `hosted` no cambia.

### 1. Un solo nombre público, rutas por camino
- La instalación se publica en **un** nombre (`https://desk.tuempresa.com`): `/v1/*` va a la API y todo lo demás al
  panel. Las rutas del BFF del panel viven bajo `/api/*` y nunca chocan con `/v1/*`.
- El widget y los backends de los productos llaman a `<PUBLIC_URL>/v1`.
- Los dos nombres de antes (panel y API por separado) siguen funcionando como alternativa.

### 2. `PUBLIC_URL`
- Una sola variable, la misma para la API y el panel: la dirección pública de la instalación, solo el origen
  (`https://desk.tuempresa.com`). `http` se acepta solo en `localhost` o `127.0.0.1` (por ejemplo
  `http://localhost:3001` con `kubectl port-forward`), igual que la URL base del panel alojado.
- De ella se derivan, cuando no se fijan a mano: el origen del panel (`NUXT_PANEL_ORIGIN`), la URL pública de la API
  (`API_PUBLIC_URL`, el mismo origen, porque las rutas ya empiezan por `/v1`), el espacio de nombres de los errores
  (`PROBLEM_TYPE_BASE_URI` = `<PUBLIC_URL>/problems`) y la dirección de retorno de los proveedores OIDC de
  `AGENT_IDENTITY_PROVIDERS` que no la declaran (`<PUBLIC_URL>/auth/oidc/callback`).
- Precedencia: la variable explícita gana siempre sobre la derivada.
- `PUBLIC_URL` impide arrancar en modo `hosted` (API) y junto con `NUXT_PANEL_BASE_URL` (panel).

### 3. Secretos generados y guardados
- El chart de Helm crea, en la primera instalación, un Secret propio con la clave que firma los tokens de los agentes
  (Ed25519, PKCS8, generada por la función `genPrivateKey` de Helm), su id, el secreto de las sesiones, el llavero que
  sella secretos y la contraseña de la cookie del panel. En cada actualización lee los valores que ya existen y los
  conserva; si el Secret no existe en una actualización, el chart falla en vez de generar claves nuevas (perder el
  llavero deja ilegibles los secretos sellados). Un Secret propio del operador sigue aceptado y gana.
- El kit de Compose trae un script de primer arranque que escribe esos secretos una sola vez en un archivo local y
  nunca lo sobrescribe.
- Los secretos generados se respaldan aparte de la base de datos ([14](../14-operacion.md)).

### 4. Primer administrador con un código de configuración
- Mientras la organización no tiene ningún administrador activo y no se configuró `BOOTSTRAP_ADMIN_*`, la API genera
  al arrancar un **código de un solo uso** (150 bits aleatorios, en base32 de Crockford), guarda solo su SHA-256 con
  vencimiento de 24 horas y lo escribe **una vez** en el log, con nivel `WARN`. Cada arranque sin reclamar agrega un
  código nuevo; con varias réplicas hay varios códigos válidos y el reclamo los quema todos.
- El panel muestra «Configurar Tasuke» mientras la instalación no tiene administrador. La persona escribe el código e
  inicia sesión con un proveedor del flujo de código (Google Workspace, Google u OIDC) configurado en la instalación;
  al volver queda como administradora de la organización (`TENANT_ADMIN`). El alta la registra el sistema
  (`installation-setup`) en los eventos de auditoría. El código se quema en la misma transacción.
- Un código equivocado recibe el 401 genérico de cualquier ingreso fallido. Los intentos con código tienen un límite
  propio por dirección.
- `BOOTSTRAP_ADMIN_*` sigue funcionando: si está configurado, no se genera ningún código. Un proveedor puente se
  sigue configurando con `BOOTSTRAP_ADMIN_*`.
- Regla de oro 9: el rol sale de Tasuke (del código y de que no exista otro administrador), nunca de un claim del
  token.
- El modo `hosted` nunca genera ni acepta un código.

### 5. Página «Instalación»
- Una página de ajustes de la instalación (estado, direcciones de retorno para copiar, cliente OAuth de Gmail sellado
  en la base) existe solo en el modo `single` y llega en una tarea propia (SP-12b).
- En el modo `hosted`, el cliente OAuth de Gmail es la aplicación verificada del operador y se configura por entorno.

## Consecuencias
- Instalar se reduce a un registro DNS con su certificado, la dirección de MongoDB y los datos del cliente de Google;
  luego se abre el panel y se escribe el código del log.
- El código aparece en el log del arranque: quien lee esos logs puede reclamar la instalación mientras nadie lo hizo.
  Vence a las 24 horas y deja de servir apenas existe un administrador.
- Las claves generadas viven en el clúster o en el servidor: hay que respaldarlas.

## Alternativas consideradas
- **Generar la clave Ed25519 en la API al primer arranque** y guardarla sellada en la base: evita depender de Helm, pero
  la clave de sellado tendría que venir de otro lado y el arranque de varias réplicas compite. `genPrivateKey` de Helm
  ya produce PKCS8.
- **Un Job de inicialización** que cree el Secret: necesita permisos sobre Secrets en el espacio de nombres.
- **Elegir al primer administrador por el primer ingreso**: cualquiera que llegue antes al panel se queda con la
  instalación.
