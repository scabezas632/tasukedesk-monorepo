---
# Published on the documentation site by apps/site (Starlight).
title: "La página «Instalación» y primeros pasos"
description: "La página «Instalación» del panel, el primer producto, su SLA y la lista de primeros pasos."
slug: guias/instalacion/pagina-instalacion-y-primeros-pasos
sidebar:
  order: 1.06
---

# La página «Instalación» y primeros pasos

Lo que el administrador encuentra en el panel una vez reclamada la instalación. Forma parte de la guía de [instalación autohospedada](../13-instalacion.md).

## La página «Instalación»

Una vez reclamada, el administrador de la organización tiene **Organización › Instalación** en el panel (solo en la
instalación propia, `TENANCY_MODE=single`; en el modo `hosted` la página y sus rutas no existen,
[ADR-0052 §5](../adr/0052-instalacion-sin-friccion.md)). En la barra lateral, «Instalación» se despliega en tres páginas,
cada una con su dirección:

- **General** (`/platform/installation`): las comprobaciones, las direcciones para copiar, el enlace a **Primeros
  pasos** y el acceso a las otras dos páginas.
- **Slack** (`/platform/installation/slack`): la app de Slack, el contenido de los mensajes en las integraciones y el
  canal de triage ([Slack](07-gmail-y-slack.md#conectar-slack)).
- **Gmail** (`/platform/installation/gmail`): el cliente OAuth de Gmail.

Lo que muestran:

- **Comprobaciones:** las mismas de `doctor` (configuración, MongoDB y su replica set, migraciones, reloj, almacén de
  adjuntos y de videos, proveedores de ingreso, `PUBLIC_URL`, dirección para clientes, dominios de las páginas de estado, cliente
  de Gmail y casillas), corridas por la propia API con su entorno, cada una con su resultado y, si es un problema, su causa y su
  solución. El texto es el del informe de `doctor`. Una revisión sirve 30 segundos (las pruebas salen a la red); «Revisar de
  nuevo» corre otra pasado ese tiempo, y cada administrador tiene un límite de lecturas por minuto (429 con `Retry-After`). Nunca
  muestra un secreto.
- **Direcciones para copiar:** `PUBLIC_URL`, la de retorno del ingreso de agentes (`<PUBLIC_URL>/auth/oidc/callback`) y
  la de las casillas de Gmail (`GMAIL_OAUTH_REDIRECT_URI`, o `<PUBLIC_URL>/mailboxes/callback`), cada una con un botón
  para copiarla tal cual en el cliente OAuth. Las de cada proveedor del entorno aparecen en su comprobación.
- **Cliente OAuth de Gmail** (página **Gmail**): de dónde viene, su ID (nunca su secreto), la dirección de retorno que hay que autorizar en
  él y los pasos de Google Cloud. Si las variables `GMAIL_OAUTH_CLIENT_ID` y `GMAIL_OAUTH_CLIENT_SECRET` están puestas,
  mandan siempre y la sección es de solo lectura. Si no, el administrador escribe aquí el ID y el secreto y los guarda:
  el secreto queda sellado en la base del directorio (hace falta `SECRET_SEALING_KEYS`) y el cliente se usa desde ese
  momento (otra réplica lo toma en hasta 30 segundos). Hace falta `PUBLIC_URL` (o `GMAIL_OAUTH_REDIRECT_URI`) para saber
  la dirección de retorno. Un permiso de Google pertenece al cliente que lo dio: guardar un cliente con **otro ID**
  desconecta primero todas las casillas conectadas (el panel avisa cuántas y pide confirmar), que hay que volver a
  conectar en **Organización › Casillas de correo**; un secreto nuevo del mismo cliente las deja conectadas. `doctor` y
  esta página informan también el cliente guardado (`GMAIL_CLIENT_SAVED`). En el modo `hosted` el cliente es siempre
  el de las variables.

La API la sirve en `GET /v1/installation/status` y `GET`/`PUT /v1/installation/gmail-client`, solo para un
`TENANT_ADMIN`.

## Primeros pasos

Con la instalación verificada, el administrador inicial crea el primer producto desde el panel, sin usar la API:
**Organización › Productos › Nuevo producto**. Pide el nombre y el prefijo de los tickets (de 2 a 5 letras, como `IBU`
en `IBU-1042`; único en la organización, no se puede cambiar después y `TRI` está reservado para el triage) y la zona
horaria del producto (una zona IANA, como `America/Santiago`), la del horario laboral con el que se miden los plazos
del SLA. La casilla
«Ser su administrador inicial» viene marcada: quien lo crea queda como `PRODUCT_ADMIN` y miembro de la mesa de ayuda
que el producto trae de serie, y el panel lo lleva a la configuración del producto nuevo
([ADR-0030 §4](../adr/0030-workspace-multi-tenant.md)). Si la desmarca, el producto se crea igual y después le da el rol a
otra persona en **Organización › Agentes**.

**SLA.** Un producto nuevo nace con el SLA activado y valores por defecto: calendario de lunes a viernes de 09:00 a
18:00 en su zona horaria, sin feriados, y metas de primera respuesta y resolución por prioridad en una política
«Estándar». Su `PRODUCT_ADMIN` los revisa en **Producto › SLA**: en **General**, el encendido, el calendario con sus
feriados y la pausa en revisión interna (apagada por defecto); en **Políticas**, las metas del cliente y las de cada nivel de derivación; en **Empresas**, qué política
tiene cada empresa (las demás usan la política por defecto). Solo reciben reloj los tickets creados con el SLA
activado, y un cambio de metas vale para los relojes que empiezan después.

### La lista de primeros pasos

Después del reclamo, el panel muestra al administrador de la organización una tarjeta «Primeros pasos de la
instalación» que lleva a **Primeros pasos** (también desde la página «Instalación»). Cada paso se marca solo, a partir
del estado real de la organización, y lleva a la pantalla donde se hace:

| Paso | Hecho cuando |
|---|---|
| Crear el primer producto | existe un producto |
| Conectar la casilla de soporte | hay una casilla conectada (en solo lectura si otra mesa de ayuda lee la misma casilla: [Piloto en paralelo](07-gmail-y-slack.md#piloto-en-paralelo-con-otra-mesa-de-ayuda-solo-lectura)) |
| Dejar entrar a los compañeros por el dominio de la empresa | el alta automática (JIT) está activa para el dominio del correo del administrador en un proveedor habilitado |
| Revisar el triage | algún agente pertenece a un equipo (quien tiene equipo trabaja el triage) |
| Sumar a los agentes | otro agente activo tiene un rol en algún producto |

El paso de JIT es la opción sugerida: con un clic, y tras una confirmación que explica qué hace, activa el alta
automática para el dominio del correo del administrador en un proveedor de la organización `OIDC` o `GOOGLE_WORKSPACE`
(en este, solo si el dominio está entre sus dominios). Es la misma edición del proveedor, con todas sus reglas
([09, «Alta automática»](../09-autenticacion.md#alta-automática-jit-adr-0046-13)): nunca un dominio de correo público ni
cuentas personales de Google. En un proveedor del entorno (`AGENT_IDENTITY_PROVIDERS`) el panel muestra lo que hay que
agregar a su entrada (`"jit": { "enabled": true, "allowedDomains": ["<dominio>"] }`), porque esos proveedores no se
cambian desde el panel. «Ocultar los primeros pasos» los guarda para toda la organización.
