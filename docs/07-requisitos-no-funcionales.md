# 07 — Requisitos no funcionales

## Seguridad y autorización

- La autorización vive en los casos de uso (políticas de dominio), no solo en la UI o en
  guards. Aplica igual para panel, Slack, correo, Linear y API.
- Toda escritura tiene un actor identificado; los actores no mapeados se rechazan.
- Verificación de firma en todos los webhooks (Slack, Linear, correo entrante por webhook). El ingreso de correo por
  sondeo de la casilla ([ADR-0048](adr/0048-canal-de-correo.md)) no recibe webhooks: lo autentica la llamada a la API
  del proveedor con la credencial de la casilla. Slack en Socket Mode ([ADR-0054](adr/0054-modelo-de-instalacion-de-slack-autohospedado.md))
  tampoco recibe webhooks: la conexión la abre la API con el token de nivel de app; la verificación de firma rige cuando
  se use el transporte HTTP. Las señales de una herramienta de monitoreo
  ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6) no traen firma: las autentica la clave de su conexión, que solo
  sirve para enviarlas ([09](09-autenticacion.md#herramientas-de-monitoreo-adr-0173)).
- **Límites de las señales de monitoreo** (`POST /v1/monitoring/signals`): 256 KiB por mensaje y 120 por minuto y por conexión, que
  se cuentan después de aceptar la clave. Un mensaje más grande no se lee, pero también cuenta. Pasado el ritmo, 429 `RATE_LIMITED`
  con `Retry-After`. Son fijos, y cada proceso cuenta por su cuenta: N réplicas dejan pasar N veces el ritmo.
- **Límite de las páginas de estado** (`GET /v1/public/status/…`, [ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §8): 300 por
  minuto y por dirección (IPv6, por `/64`), porque una oficina entera sale por una sola y todos la abren cuando algo falla. Es uno
  solo para todas las páginas, también en sus dominios. Después, 429 con `Retry-After` y una página que pide volver a intentarlo
  (`RATE_LIMITED` queda en el registro). Es fijo, y también lo cuenta cada proceso. Los pedidos de una misma página que llegan
  mientras se lee comparten esa lectura, y no se guarda nada después: el siguiente ve lo que haya en ese momento.
- **Límite de los portales de la academia** ([ADR-0176](adr/0176-portal-de-la-academia.md) §4): 300 por minuto y por dirección
  (IPv6, por `/64`), entre su página, el ingreso y el token corto de la academia. También es fijo y lo cuenta cada proceso
  (`academy_portal_rate_limited` en el registro). Lo que la academia lee después no gasta de ahí.
- Los permisos se definen por producto, equipo y rol de producto (`AGENT`, `SUPERVISOR`,
  `PRODUCT_ADMIN`), más la marca global `PLATFORM_ADMIN` que no da acceso a tickets
  (ADR-0017).
- **Límites del intercambio de tokens** (`POST /v1/auth/exchange`, el único endpoint que cualquiera alcanza antes de
  autenticarse y cuyo intento puede costar la descarga de un JWKS). Quien llama es un servidor (el BFF del panel), así que
  todos los inicios de sesión de todos los agentes llegan desde una sola dirección: por eso el presupuesto que importa es el de
  la **identidad verificada** (proveedor y sujeto), que se cuenta cuando el proveedor ya respaldó el token (por defecto 30 por
  60 segundos y por identidad; cada agente tiene el suyo, y una cuenta ajena del proveedor sin agente también gasta el suyo). La
  dirección del cliente (IPv6 agrupada por /64) solo es un **freno**: cada intento gasta una unidad (por defecto 600 por 60
  segundos) **antes** de validar el cuerpo ni verificar nada, de forma atómica (una ráfaga concurrente no puede pasar del límite
  entre mirar y contar), y la unidad se **devuelve** solo cuando el intercambio termina con un token emitido. Así cuentan la
  basura, las caídas del proveedor (503), las identidades verificadas que ningún agente activo tiene y el rechazo del presupuesto
  de una identidad, y un inicio de sesión legítimo nunca gasta presupuesto de dirección (el BFF inicia las sesiones de muchos
  agentes desde una dirección; solo lo acota el presupuesto de cada identidad). Pasado cualquiera de los dos límites, 429 `RATE_LIMITED` con `Retry-After` (los segundos que
  quedan de su ventana; RFC 6585 y RFC 9110), declarado en el OpenAPI. Qué es verdad con el cuerpo: en Express el middleware que
  lee el cuerpo corre antes que los guards (un cuerpo que no es JSON es un 400 antes de llegar al freno), pero el freno de la
  dirección se gasta antes de validar el esquema del cuerpo y de verificar el token, de modo que una petición rechazada no cuesta
  una verificación (un cuerpo con forma inválida es un 429, no un 422). Los números salen del entorno (opcionales, con valores
  por defecto, y un valor mal formado falla el arranque nombrando solo la variable): `EXCHANGE_RATE_LIMIT_IDENTITY` y
  `EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS` (30 y 60), `EXCHANGE_RATE_LIMIT_ADDRESS` y
  `EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS` (600 y 60). Límites honestos del diseño: una ventana fija deja gastar el doble
  del límite en el borde entre dos ventanas; cada proceso cuenta por su cuenta (N réplicas dejan pasar N veces el límite;
  compartir los contadores es una decisión de despliegue, no tomada); las tablas de clientes están acotadas (10.000), por lo que
  una inundación desde muchas direcciones no hace crecer el proceso a costa de olvidar clientes; y tras un proxy inverso la
  dirección es la del proxy mientras la app no confíe en él (ver el siguiente punto). Ni la dirección ni el sujeto son datos que se repitan: deciden a quién se cuenta y no salen, ni en el problema ni en
  el log (un evento constante dice qué puerta se cerró).
- **Consulta pública de una organización por su `slug`** (`GET /v1/tenants/by-slug/{slug}`, S9). El panel la usa para su
  subdominio y guarda cada respuesta un minuto (`Cache-Control: public, max-age=60`). Tiene un límite propio por dirección,
  aparte del freno del ingreso y del de las opciones de ingreso, solo contra quien recorra `slug` para descubrir
  organizaciones: `TENANT_LOOKUP_RATE_LIMIT` y `TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS` (opcionales, 1200 y 60; un valor mal
  formado falla el arranque nombrando la variable). Pasado el límite, 429 `RATE_LIMITED` con `Retry-After`. Un `slug`
  desconocido, reservado o de una organización suspendida recibe el mismo 404 `TENANT_NOT_FOUND`.
- **Proxies de confianza y dirección del usuario final** (`TRUSTED_PROXIES`). *Riesgo operativo:* sin proxies de confianza, el
  freno por dirección ve siempre la dirección del BFF, de modo que **todos los inicios de sesión del panel comparten un solo
  freno**: una caída del proveedor de identidad (cada intento fallido gasta una unidad) o unas pocas cuentas abusivas del
  proveedor pueden agotar el presupuesto por dirección de la ventana (`EXCHANGE_RATE_LIMIT_ADDRESS`, ver su valor por defecto arriba) y bloquear el inicio de sesión de todo el panel hasta que termine. Para
  evitarlo, el BFF reenvía la dirección del usuario final en `X-Forwarded-For` y la API confía en los saltos configurados, de modo
  que `request.ip` (y con él el freno y la devolución de la unidad en un inicio de sesión correcto) es la del usuario final.
  *Configuración:* variable opcional `TRUSTED_PROXIES`, lista separada por comas de direcciones IPv4/IPv6, rangos CIDR
  (`10.0.0.0/8`) o las palabras clave de Express `loopback`, `linklocal` y `uniquelocal`. Sin definir o en blanco no se confía en
  ningún proxy (el comportamiento anterior: la dirección es la del socket); una entrada mal formada, o un rango CIDR más ancho que el prefijo mínimo, falla el
  arranque nombrando la variable y la posición de la primera entrada rechazada (por ejemplo «entry 2», contando solo las entradas escritas), nunca su valor. *Qué se comprueba, exactamente*, por cada entrada CIDR: (1) IPv4, prefijo `/8` o más largo; (2) IPv6,
  prefijo `/16` o más largo; (3) como `proxy-addr` compara un par IPv4 con un rango IPv6 en su forma mapeada (`::ffff:a.b.c.d`), se mira qué direcciones IPv4 cubre el rango IPv6: un rango **dentro** del bloque
  mapeado (`::ffff:0:0/96` y más largos) se juzga como el IPv4 `/(n-96)` y se rechaza si es más ancho que `/8`; un rango que **contiene** todo el bloque mapeado (prefijo hasta `/96` cuyos primeros bits son
  los de `::ffff:0:0`: `::/80`, `::/16`, `::/48`, `::ffff:0:0/95`...) cubre todo IPv4 y se rechaza. Se aceptan, por ejemplo, `::/81` y `::/96` (no contienen el bloque mapeado), `::ffff:10.0.0.0/104` y `2001:db8::/32`.
  La regla solo mira cada entrada por separado: no detecta que varias juntas cubran un espacio muy amplio (por ejemplo muchos `/8`), ni sustituye a elegir un rango ajustado. Las palabras clave `loopback`,
  `linklocal` y `uniquelocal` siguen permitidas, y son la forma de confiar en redes privadas amplias: un valor que antes arrancaba, como `fc00::/7` (privadas IPv6; su prefijo `/7` es más ancho que el mínimo `/16`), ahora
  falla el arranque; se sustituye por `uniquelocal` (o `linklocal` para `fe80::/10`). No hay despliegues previos que migrar. Valores recomendados: en producción, la dirección o el rango del BFF o del balanceador que de verdad está delante de
  la API (sin definir si la API se expone directamente); en desarrollo local con el BFF en la misma máquina, `loopback`. Con
  varios saltos de confianza, Express lee `X-Forwarded-For` de derecha a izquierda y toma como cliente la primera dirección que
  no es de confianza: lo que un cliente escriba a la izquierda no le da un presupuesto nuevo. *Advertencia:* un proxy de confianza
  **debe** sobrescribir o añadir `X-Forwarded-For` correctamente (añadir la dirección que él ve al final de lo recibido, o
  sustituirlo); si lo reenvía sin cuidado, o si se confía en un rango que alcanza a clientes, cualquiera puede falsificar su
  dirección y esquivar el freno. Confiar en un proxy también hace que Express acepte de él `X-Forwarded-Proto` y
  `X-Forwarded-Host`: configura solo saltos que controlas.
- **Sesión del panel** (`POST /v1/auth/sessions`, `/refresh` y `/revocation`, [ADR-0040](adr/0040-sesion-del-panel-con-refresh-en-el-servidor.md)).
  El token de agente dura 15 minutos y el token del puente de usuarios de los productos es de un solo uso (la API lo hace cumplir por proveedor: guarda cada `jti` hasta que el token caduca y rechaza un `exp - iat` mayor que `maxTokenAgeSeconds`, 60 s por defecto; ver [09](09-autenticacion.md)), así que el BFF no puede volver a intercambiarlo; por eso
  guarda en su sesión cifrada un refresh token opaco (`tsr_…`, solo su hash está en la API) que rota en cada refresco. *Límites:* abrir una sesión usa los del intercambio
  (presupuesto de la identidad y freno por dirección); refrescar y revocar usan el mismo freno por dirección (un refresco correcto devuelve su unidad) y el refresco tiene
  además un presupuesto por sesión, `AGENT_SESSION_REFRESH_LIMIT` por `AGENT_SESSION_REFRESH_WINDOW_SECONDS` (10 por 60 s), con 429 y `Retry-After`. *Vida de la sesión,
  opcionales con valores por defecto, un valor mal formado o fuera de rango (900 a 2.592.000 s) falla el arranque nombrando solo la variable:* `AGENT_SESSION_MAX_SECONDS`
  (36000, 10 horas desde la apertura, sin alargarse) y `AGENT_SESSION_IDLE_SECONDS` (7200, 2 horas sin refrescar). *Rotación:* presentar un token ya retirado revoca la sesión
  entera, salvo el recién retirado (el inmediatamente anterior al vigente): dentro de los 30 segundos siguientes a su rotación se interpreta como la repetición de un refresco cuya respuesta se perdió y se responde con el **mismo** sucesor (derivado con un secreto del servidor, `AGENT_SESSION_TOKEN_SECRET`: al menos 32 bytes aleatorios; ver cómo generarlo en [09](09-autenticacion.md)), sin cambiar la sesión (ADR-0040, segunda modificación 2026-10-08). Quien tenga ese token recibe el mismo par que el dueño durante esos 30 s; pasados, usarlo revoca la sesión. Devolver la unidad del freno por dirección tras una rotación es de mejor esfuerzo. *Compromiso de baja:* deshabilitar
  solo la identidad en el proveedor **ya no corta** el acceso en 15 minutos, porque el refresco no consulta al proveedor: la sesión puede durar hasta 10 horas. Lo que corta el
  acceso al instante es **desactivar al agente** en Tasuke (revoca sus sesiones y su token de acceso deja de servir en la siguiente petición); esa desactivación es obligatoria en
  toda baja. Desvincular la identidad corta en el siguiente refresco (hasta 15 minutos). Como en el intercambio, los contadores son por proceso. Nunca se registran ni se
  auditan el token, su hash ni el sujeto; se audita el inicio y el fin anticipado de la sesión, no cada refresco.

## Privacidad y datos personales

- **Minimización hacia terceros:** Slack, Linear y notificaciones internas no reciben
  correo ni teléfono del cliente.
- **Borrar a una persona** ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md), con el reglamento europeo, RGPD, como
  base). Quien tiene el permiso «Responsable de privacidad» registra la solicitud, revisa qué se elimina y lo confirma. Se
  elimina lo personal y queda lo estadístico de sus tickets; nunca se enmascara. Cómo se hace, qué no se encuentra solo y qué
  hacer ante una filtración: [Datos personales](14-operacion/11-datos-personales.md).
  - **Ver los datos o llevárselos** es un archivo que el responsable prepara, revisa y entrega: Tasuke Desk no se lo envía a la
    persona. No lleva textos internos y reemplaza los datos de otras personas. Se elimina a los 7 días o al cerrar la solicitud, y
    cada descarga queda registrada.
  - **Cada colección declara qué guarda de las personas,** cuánto dura y quién la borra. Una prueba falla si falta una, así que
    nadie agrega datos personales sin decidir cómo se eliminan.
  - **Un respaldo restaurado trae de vuelta a quien se eliminó.** Un registro fuera de la base permite eliminarlo otra vez antes
    de abrir el servicio (`privacy reapply`), y `doctor` avisa si falta. Guarda ids y huellas, nunca una dirección.
  - **Congelar los datos** los guarda sin usarlos: los lee solo el responsable, nadie cambia esos tickets y no salen a ninguna
    integración, regla ni encuesta. **Corregirlos** cambia el nombre o el correo en el contacto y en sus tickets.
  - **Todavía a mano:** las copias en Slack, Linear y Gmail (etapa 5).
- **Cuánto se guarda** ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §6): tickets, contactos sin tickets, eventos y
  auditoría tienen plazo, y los adjuntos uno propio ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md)). Nada vence
  hasta que el administrador de la organización guarda los plazos. Un ticket vencido conserva solo lo estadístico.
- Diseñar desde el inicio considerando la Ley 21.719 de protección de datos personales
  (rige desde el 15 de octubre de 2027: la Ley 21.855 la postergó desde el 1 de diciembre de 2026): finalidad,
  minimización, derechos de los titulares (acceso, rectificación, supresión) y registro de terceros que procesan datos.
- Adjuntos en almacenamiento privado, descargados solo a través de la API (y del BFF del panel) con la misma
  autorización que el mensaje, nunca con URLs públicas ni prefirmadas; escaneo antivirus opcional detrás de un puerto
  ([ADR-0049](adr/0049-adjuntos.md)), con ClamAV dentro de la propia instalación: el archivo nunca sale de ella
  ([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md)).
- Las imágenes de los artículos se guardan en el mismo almacén, en una carpeta propia, y se descargan del mismo modo. Se
  vuelven a codificar al subirlas, sin los metadatos del archivo original (por ejemplo, el lugar de una foto). Quien solo
  lee recibe únicamente las que muestra un artículo publicado; una imagen que ningún artículo usa se borra a los siete
  días ([ADR-0170](adr/0170-academia-para-clientes.md) §1).
- **Los videos de los artículos son lo único que viaja directo entre el navegador y el almacén**, que sigue privado. La API
  comprueba el permiso y firma una dirección para un solo archivo, de una hora como máximo. Quien la tenga abre el video
  mientras dure: por eso vale solo para la academia, que ya ven todos los clientes del producto, y nunca para un adjunto de
  un ticket. Las direcciones no se guardan ni aparecen en registros, eventos o la auditoría
  ([ADR-0170](adr/0170-academia-para-clientes.md) §1). El original no sale del equipo de quien lo sube, y uno que ningún
  artículo usa se borra a los siete días.
- **El audio de un video sale de la instalación solo si alguien conecta un servicio que escribe los subtítulos,** y solo el del
  video para el que una persona los pide. Con Amazon Transcribe, la política que impide que AWS use los audios va primero
  ([ADR-0179](adr/0179-un-video-por-articulo.md) §7).
- Lo que un cliente escribe en el widget y todavía no envió se usa solo para comparar con los artículos del producto, si este
  los ofrece: viaja en el cuerpo de la petición y no se guarda ni aparece en registros, trazas o eventos
  ([ADR-0170](adr/0170-academia-para-clientes.md) §4). Vale lo mismo para lo que busca en la academia, que además se resuelve
  en la memoria de la API: nunca llega a la base de datos, que podría dejar una consulta lenta en su registro (§11). Y para lo
  que busca un agente con «Insertar artículo», que puede nombrar a un cliente.
- La academia guarda de cada cliente qué artículo abrió, dónde, cuándo y si le sirvió, durante **12 meses**. El widget se lo
  avisa bajo las sugerencias, y la academia, en su inicio y arriba de cada artículo. Lo ve quien puede leer el ticket que
  abrió después y, en la ficha del contacto, quien tiene un rol en Desk en ese producto (un rol solo en Dojo, nunca). El
  administrador del producto puede borrarlo antes, desde esa ficha, y la auditoría guarda ese
  borrado solo con ids ([ADR-0170](adr/0170-academia-para-clientes.md) §10).
  - Los indicadores se calculan con esas lecturas, así que lo borrado deja de contar. Cuántas veces se mostró un artículo se
    guarda aparte, como una cuenta por hora sin ningún dato de la persona, y también se borra a los 12 meses.
  - **Lo que completa no vence:** los artículos, los cursos y las rutas que terminó y los exámenes que aprobó, con el día, quedan hasta que
    se pida borrarlos. Los ve la persona, y también los editores del producto, con su nombre y su empresa. La academia se lo
    avisa antes del primer «Marcar como leído» y en cada examen. El mismo borrado desde la ficha del contacto se lleva las
    lecturas, los intentos, el avance y los certificados.
  - **Su empresa ve lo que completó o aprobó, y cuándo, solo si el producto lo enciende** (viene apagado). Lo lee quien el
    producto marca en su token con `companyScope`, y solo de quienes hoy pertenecen a esa empresa: el nombre, los títulos y los
    días; nunca el correo, la nota, los intentos ni lo que respondió (§10). Lo ve por persona, o por contenido (rutas,
    cursos y artículos): son los mismos datos. El mismo aviso ya nombra a la empresa, esté encendido o no.
  - **Un certificado guarda el nombre de la persona**, tal como lo mandaba su producto el día en que lo abrió, hasta que se pida
    borrarlo. Nunca su correo ni su nota (§7). Lo ven ella y los editores del producto. Emitirlo, corregirlo y anularlo queda en
    la auditoría solo con ids: ni el nombre ni el motivo.
  - **Su página pública le muestra ese nombre a quien tenga el enlace**, sin cuenta. Hacen falta dos permisos, los dos apagados al
    empezar: el del producto y el de la propia persona, para cada certificado (§7). El enlace termina en un código con 128 bits
    al azar, que no aparece en los registros de la API, los eventos ni la auditoría. La página pide no aparecer en buscadores y
    deja de responder apenas falta uno de los dos permisos, o mientras el producto está desactivado, porque entonces la persona
    no puede retirar el suyo. La de uno anulado ya no dice de quién era, y la vista previa que guarda el sitio donde se
    comparte nunca lleva el nombre.
  - **De un examen no se guarda qué respondió cada persona.** Se corrige en la API, que nunca manda al navegador cuál es la
    respuesta correcta. De cada intento quedan **12 meses** el día, cuántas acertó y cuáles falló (§6). El panel dice cuánta
    gente falla cada pregunta, sin nombres, y al administrador del producto, cuántos intentos guarda de una persona.
  - **Entrar a un portal guarda la sesión** 8 horas, con el contacto y la empresa que sigue, y durante unos minutos lo que
    dijo el token (nombre y correo incluidos), para terminar el ingreso y no aceptarlo dos veces. Las dos cosas se borran solas
    ([ADR-0176](adr/0176-portal-de-la-academia.md) §5). La página usa solo las dos cookies de ese ingreso, sin ninguna de terceros.
  - Quien abre o completa un artículo, o hace un examen, aparece en los Contactos del producto, aunque haya entrado por el
    widget de un grupo y nunca abra un ticket. Ahí ven su nombre y su empresa los agentes del producto, y su correo, solo la mesa de ayuda
    ([ADR-0057](adr/0057-lectura-de-contactos-en-el-panel.md)). Borrar lo que leyó no lo quita de Contactos.
- **«Me pasa lo mismo» guarda de cada cliente qué incidente le pasó y cuándo** ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md)
  §10). Quién es lo ve solo la mesa de ayuda de un producto que lo conoce, con su nombre y su empresa; los demás, cuántos son.
  Se borra **90 días** después de resuelto el incidente, o antes con los datos de esa persona, y queda solo la cantidad. No
  aparece en los registros de la API, los eventos ni la auditoría.
- **Una página de estado no recoge nada de quien la abre** (el mismo ADR, §8): no tiene scripts, cookies ni formularios, y la API no
  registra quién fue. Muestra nombres de sistemas y los textos de los comunicados que son para todos los clientes; nunca uno
  dirigido a algunas empresas, un dato de un cliente ni a cuántos les pasa.

### Registro de terceros que procesan datos (versión alojada)

Qué datos de la mesa llegan a cada tercero cuando una organización de la versión alojada lo habilita. Por ahora registra
los clientes MCP; las demás integraciones se suman a medida que se documenten.

| Tercero | Cómo llega | Qué puede recibir | Quién lo habilita |
|---|---|---|---|
| Anthropic (Claude) | Cliente MCP con OAuth por agente ([ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md)) | Hechos del ticket y, por tipo, la conversación pública, las notas internas, el diálogo de las derivaciones y los datos del ticket (etiquetas y campos compartidos con integraciones), con el correo exacto del cliente reemplazado ([ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md)). Nunca el contenido de los adjuntos | `TENANT_ADMIN`, por tipo, en «Asistentes de IA», y el interruptor de cada producto |
| OpenAI (ChatGPT) | Cliente MCP con OAuth por agente ([ADR-0132](adr/0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)) | Lo mismo que Claude. Su retención y su uso para entrenamiento no están verificados | Igual que Claude |
| Google (Antigravity y Gemini CLI) | Cliente MCP con OAuth por agente ([ADR-0132](adr/0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)) | Lo mismo que Claude. Su retención y su uso para entrenamiento no están verificados | Igual que Claude |
| Cursor | Cliente MCP con OAuth por agente ([ADR-0132](adr/0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)) | Lo mismo que Claude. Su retención y su uso para entrenamiento no están verificados | Igual que Claude |
| La aplicación de IA que elige cada agente (por `mcp-remote`) | Cliente MCP con OAuth por agente, por el puente `mcp-remote` en la máquina del agente ([ADR-0133](adr/0133-mcp-remote-como-cliente-mcp-local.md)) | Lo mismo que Claude. Tasuke Desk no sabe qué aplicación corre el puente ni a qué proveedor llega el contenido | Igual que Claude |
| Slack (Slackbot) | Cliente MCP con la identidad de Slack del agente ([ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md)) | Lo mismo que Claude. La respuesta puede quedar en un canal `external` (Slack Connect) compartido con otra empresa, porque Tasuke Desk no conoce el canal | Igual que Claude |

Cada tipo de contenido sale solo con sus dos llaves encendidas (el permiso del cliente y el interruptor del producto),
todas apagadas por defecto, y su activación queda en la auditoría.

La organización también puede permitir que un asistente responda a los clientes en nombre del agente
([ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md)). En ese caso, lo que escribe la IA del tercero llega al cliente
como respuesta del agente, con su firma y 60 segundos después. Esa acción tiene sus propias dos llaves, apagadas por
defecto: el permiso «Responder a los clientes» del asistente y el interruptor «Responder desde asistentes de IA» del
producto. Además, el agente la autoriza al conectar el asistente y cada agente tiene un límite de respuestas por hora.
Slackbot no puede responder.

## Auditoría

Timeline inmutable por ticket y derivación: cambios de estado, asignación, equipo,
prioridad, visibilidad, envíos y cancelaciones, con actor y fecha. Útil como evidencia
para controles de ISO 27001. Se deriva de los eventos de dominio persistidos en el outbox
(proyección `audit_entries`), guarda ids de actor y hechos, nunca cuerpos de mensajes ni datos de
contacto del cliente. Cada entrada se borra al cumplir su plazo (ADR-0191 §6); mientras tanto conserva el id de un contacto borrado. Los cambios de estado, el
descarte (con su motivo, que es un código cerrado y no texto libre), la restauración y la reapertura de un ticket
`SOLVED` por un mensaje del cliente (actor `SYSTEM`, con los ids del mensaje que la causó) quedan en
esa proyección con actor y fecha; un ticket nacido de otro (seguimiento o división) guarda el tipo de origen y los ids en su
`TicketOpened`. También quedan: toda concesión, cambio y revocación de rol, de la marca `platformAdmin`, la creación y desactivación
de agentes, la vinculación de identidades (solo el proveedor), la creación y revocación de claves de API (id, producto, prefijo,
sin etiqueta, secreto ni hash), la creación, el cambio y la revocación de una conexión con el monitoreo y los cambios de su clave
(id y prefijo, sin nombre, secreto ni hash; nunca las señales), qué componentes afecta cada servicio del monitoreo cuando alguien lo
decide (ids, nunca el nombre) y el intercambio de tokens: `identity.token-exchanged` (agente y proveedor) cuando entra un agente
activo. Lo demás **no** se audita: un token que no verifica no prueba a nadie, y una identidad que el proveedor respaldó pero que
ningún agente activo tiene es una cuenta del proveedor, no de Tasuke; cada intento sería una fila del outbox y otra de la auditoría, que duran meses, y
cualquier cuenta corriente del proveedor podría hacerlas crecer. Esos casos se registran en el log con una razón constante (y el
nombre del proveedor, un slug de configuración, nunca el sujeto ni una referencia suya: un hash de un correo se invierte con un
diccionario) y están limitados por tasa. Ni el token, ni el sujeto, ni los claims, ni el correo ni el nombre del agente van en un
evento.

La auditoría es el registro completo e interno. Quien atiende un ticket ve sus hechos en otra vista de producto, el
historial del área «Actividad» del ticket ([ADR-0067](adr/0067-actividad-del-ticket-conversacion-e-historial.md)): una
proyección propia (`ticket_activity`), filtrada por quién lee, con los mismos límites de datos personales.

## Rendimiento de consultas

Los listados paginan por cursor opaco (25 por página, máximo 100), nunca por desplazamiento;
cada forma de consulta tiene un índice que termina en el orden de la página, y se lee una fila
de más para saber si hay página siguiente sin contar el total. Los de agentes y claves de API (slice 8a) van por id, el más nuevo
primero, y un test lee los planes sobre datos y comprueba cuántos documentos examina el filtro por producto.
En la configuración (slice 8b) lo mismo vale para productos, equipos y empresas; los temas de un producto son un solo documento (ADR-0042) y la página se corta de él con el mismo cursor; las versiones del flujo van por su número, con el índice único que ya las protege; cada
lectura tiene su proyección (una lista de versiones no trae sus aristas) y su test de planes sobre datos.

## Confiabilidad

- Outbox para no perder eventos (desde la Fase 1, con Mongo como réplica set); consumidores
  idempotentes.
- Scheduler con reclamo atómico, seguro con varias réplicas.
- Concurrencia optimista en agregados.
- Idempotencia de ingreso por `{productId, source, externalId}` (ADR-0034).
- Un seguimiento por ticket y una división por mensaje (ADR-0035): índices únicos parciales sobre `origin`, que son el único
  control sin carrera. Quien pierde la carrera se revierte entera y lee al ganador en una transacción nueva (hasta tres intentos).

## Calidad

- TDD obligatorio; cada invariante de dominio tiene al menos un test. Vitest es el único ejecutor
  (ADR-0022).
- Tests de contrato para repositorios; fixtures reales para adaptadores.
- Código, comentarios, commits y PRs en inglés; Conventional Commits validados con
  commitlint.

## Observabilidad

Logs estructurados con `ticketId`, `escalationId`, `productId` y `correlationId`;
métricas de colas (profundidad, DLQ), latencia de entrega de respuestas, tareas
programadas atrasadas y errores de integraciones. Desde el piloto, la API expone métricas operativas en el formato de
Prometheus en un puerto interno propio, apagadas por defecto (`METRICS_ENABLED`): HTTP, scheduler, outbox, ingreso de
correo, entrega de respuestas, avisos automáticos, almacén de adjuntos y migraciones pendientes. Sus etiquetas son
conjuntos cerrados, nunca ids, direcciones ni contenido (regla de oro 7); catálogo y alertas sugeridas en
[14](14-operacion/04-salud-y-metricas.md#métricas). Los fallos del intercambio de tokens y los rechazos por tasa se registran con una
razón constante (`token_exchange_failed reason=...`, `token_exchange_rate_limited scope=identity|address`), nunca el token, el sujeto ni la dirección.
