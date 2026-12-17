# ADR-0157: Adjuntos en los clientes MCP

- Estado: Aceptada (2026-12-16)
- Implementación: Parcial (construidos los pasos 1 a 4 del rollout: el tipo «Adjuntos» con sus dos llaves, el alcance,
  el consentimiento, los avisos y el panel; `files` en `get_ticket_conversation`, `get_attachment` con la imagen y el
  texto por páginas; el enlace de un solo uso; el hecho en el «Historial»; falta el spike en staging con Claude Code del
  paso 5, antes de ofrecer el permiso en producción)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-16. Ese día pidió poder tomar un ticket que llega a la mesa por una falla de
  sistema y que el agente obtenga toda la información y solucione la falla bajo su supervisión, «eliminando la friccion
  de entrar a descargar archivos». El asistente no responde al cliente. Ese día eligió una herramienta MCP con un tipo de
  contenido nuevo, en lugar de un token personal con una skill local, y decidió cinco preguntas:
  - qué adjuntos: según su mensaje (punto 2);
  - qué tipos: todos (punto 3);
  - el correo del cliente: se reemplaza en los archivos de texto (punto 4);
  - el enlace de descarga: para todos los adjuntos, y además dentro de la respuesta para imágenes y texto (puntos 3 y 5);
  - el registro: un hecho en el «Historial» del ticket, con «vía {cliente}» (punto 6).

  El resto son decisiones técnicas de este ADR.
- Fecha: 2026-12-16
- Modifica a: las reglas de oro 2 y 7 de `CLAUDE.md` (aplicadas en `CLAUDE.md` al aceptarse, el 2026-12-16, punto 1),
  [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (§2: un quinto tipo de contenido y «Lo que nunca
  sale»; §5: `get_ticket_conversation` da los ids de los adjuntos; §7: una marca más en el cliente y en el producto; §8:
  un aviso más; «Fuera de alcance»: el contenido de los adjuntos) y
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§3: un alcance nuevo; §6: un permiso nuevo en cada entrada de
  `mcpClients`; §7: el texto del consentimiento)
- Relacionada con: [ADR-0049](0049-adjuntos.md) (adjuntos, antivirus y tipos permitidos),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (retención), [ADR-0123](0123-grabacion-de-pantalla-desde-el-widget.md)
  (videos), [ADR-0131](0131-tokens-de-acceso-personal.md) (la alternativa descartada) y
  [ADR-0156](0156-modificar-tickets-desde-un-cliente-mcp.md) (§11: la marca «vía {cliente}»)

## Contexto
Desde ADR-0104 un asistente lee la conversación, las notas internas, el diálogo de la derivación y los datos de un
ticket. De los adjuntos solo recibe hasta 5 nombres por mensaje, sin id ni tipo: «Lo que nunca sale, se encienda lo que
se encienda: el contenido de los adjuntos» (ADR-0104 §2). La regla de oro 7 dice lo mismo para toda integración.

Cuando un ticket trae una falla de sistema, lo que más sirve para diagnosticarla suele estar en los adjuntos: la captura
del error, el log que mandó el cliente, el CSV que no se importó o la grabación de pantalla (ADR-0123). Hoy el agente
tiene que abrir el panel, bajar cada archivo y pasárselo a su asistente (por ejemplo, Claude Code en su equipo).

### Lo que ya existe
- **`OpenAttachment`** (`apps/api/src/ticketing/application/open-attachment.ts`) entrega el contenido de un adjunto con
  el `ActorRef` del agente y la misma política que el panel: el agente tiene que leer el ticket, el archivo tiene que ser
  de ese ticket, el antivirus tiene que haberlo liberado (409) y la retención no tiene que haberlo vencido (410). Un
  agente lee también los archivos de las notas internas.
- **Tipos y tamaño** (ADR-0049, ADR-0123): hasta 10 MiB por archivo; imágenes PNG, JPEG, GIF, WebP y HEIC, PDF, texto,
  CSV y log, Office y OpenDocument, correos `.eml`, y videos WebM y MP4.
- **Las derivaciones no tienen adjuntos.** Los adjuntos están en los mensajes del ticket: públicos o notas internas.
- **El servidor MCP** solo devuelve hoy un bloque de texto con los datos en JSON y `structuredContent`.

### Lo que cambia con un asistente en el medio
- **Lo que no se puede limpiar.** Las protecciones de ADR-0104 §4 son de texto: el correo exacto del cliente se
  reemplaza, el texto se recorta. Una captura, un PDF, un documento o un video salen como están, con los datos
  personales que traigan.
- **El tamaño.** Claude Code avisa cuando una respuesta pasa de 25.000 tokens y la guarda en un archivo; por HTTP, una
  respuesta de más de 16 MiB falla ([documentación de Claude Code](https://code.claude.com/docs/en/mcp.md)). Un
  archivo de 10 MiB en base64 ocupa unos 13,3 MiB. Que Claude Code guarde en disco un archivo embebido que no es una
  imagen no está documentado.
- **El contenido es de terceros.** Lo que el cliente adjuntó llega a un asistente que puede tener una terminal en el
  equipo del agente. La supervisión del agente es el control, como en ADR-0153 y ADR-0156.

## Decisión
**En una línea:** un quinto tipo de contenido, «Adjuntos», con sus dos llaves apagadas por defecto, solo para los
clientes OAuth. Una herramienta nueva, `get_attachment`, entrega un adjunto de un mensaje que el cliente ya puede leer:
un enlace de descarga de un solo uso para cualquier tipo, y además la imagen o el texto dentro de la respuesta. El
«Historial» del ticket registra cada entrega con «vía {cliente}».

| Tema | Decisión |
|---|---|
| Tipo de contenido | `attachments`, quinto tipo de ADR-0104, con alcance `mcp:attachments` y sus dos llaves (punto 1) |
| Qué adjuntos | Los de un mensaje que el cliente ya puede leer: públicos con «Conversación pública», de notas internas con «Notas internas» (punto 2) |
| Herramienta | `get_attachment` *(propuesto)*, de solo lectura; `get_ticket_conversation` da los ids (punto 3) |
| Tipos | Todos los permitidos. Imágenes PNG, JPEG, GIF y WebP también como imagen; TXT, CSV, LOG y `.eml` también como texto, por páginas (punto 3) |
| Correo del cliente | Reemplazado en los archivos de texto, dentro de la respuesta y en la descarga; los demás tipos salen como están (punto 4) |
| Descarga | Un enlace por archivo, que vence a los 5 minutos y sirve una vez (punto 5) |
| Registro | Un hecho en el «Historial»: «{agente} obtuvo el adjunto «{archivo}» vía {cliente}» (punto 6) |
| Clientes | Solo los OAuth. Slackbot queda fuera (punto 1) |

### 1. Un quinto tipo de contenido y la enmienda de las reglas de oro 2 y 7
- **Decisión:** `attachments` se suma a `McpContentKind` (ADR-0104 §2) con las mismas dos llaves, apagadas por defecto:
  - **Permiso por cliente:** la marca `attachments` en la entrada de `mcpClients` (ADR-0103 §6), que decide
    `TENANT_ADMIN` en «Asistentes de IA». `ConfigureMcpClients` la rechaza para Slackbot, como los permisos de
    ADR-0156 §9.
  - **Interruptor por producto:** `mcpContent.attachments`, «Adjuntos», junto a los otros cuatro. Lo enciende
    `TENANT_ADMIN` aunque no sea miembro, y `PRODUCT_ADMIN` en sus productos si la organización delegó el contenido
    (`mcpContentByProductAdmins`, ADR-0104 §7, una sola marca para los cinco tipos).
  - **Alcance OAuth:** `mcp:attachments`, que nunca se agrega en silencio a un grant existente (ADR-0156 §7).
  - **Auditoría:** `installation.mcp-clients-configured` y `products.mcp-content-configured` llevan la marca nueva.
  - **Dónde se guarda:** campos opcionales en los documentos que ya existen; sin el campo, apagado. Sin migración.
- **Regla de oro 2:** se agrega que los adjuntos de las notas internas son contenido interno y siguen la misma excepción.
  Redacción aplicada en `CLAUDE.md` el 2026-12-16:

> 2. Messages have `visibility: PUBLIC | INTERNAL`. Internal content never leaves through a customer channel or an
>    `external` Slack channel. The one exception is an MCP client enabled for the organization that the organization
>    allows to receive internal notes (and, when it also allows attachments, their attachments: ADR-0157), escalation
>    dialogue or ticket data (tags and custom field values): it may receive that content, only for products where it is
>    turned on, even though Tasuke Desk cannot know whether the client's answer lands in an `external` Slack channel
>    (ADR-0104).

- **Regla de oro 7:** la última oración gana una excepción. Redacción aplicada en `CLAUDE.md` el 2026-12-16:

> Attachments are never uploaded to an integration; at most their file names, linking to the ticket in the panel. The
> one exception is an MCP client that the organization allows to receive attachments: for products where that kind is
> turned on, it may receive the content of the attachments of the messages it may already read, inline or through a
> single-use download link, with the customer's exact email replaced in text files only (ADR-0157).

- **Regla de oro 1: sin cambios.** `get_attachment` solo lee; no llega al puerto de salida hacia el cliente.
- **Razón:** es el patrón de ADR-0104: el agente ya baja esos archivos en el panel, y el cliente MCP los lee como él. Lo
  nuevo es que salen hacia el LLM de un tercero y hacia el equipo del agente, por eso se decide por cliente y por
  producto, se avisa y queda en el «Historial».

### 2. Qué adjuntos
- **Decisión** (decidida por el dueño del producto el 2026-12-16): un adjunto sale solo si se cumplen las cuatro
  condiciones:
  1. El agente puede abrirlo en el panel (`OpenAttachment`, con su política y sus respuestas 404, 409 y 410).
  2. Las dos llaves de `attachments` están encendidas para ese cliente y el producto del ticket.
  3. Las dos llaves del tipo de su mensaje también lo están: «Conversación pública» para un mensaje `PUBLIC`, «Notas
     internas» para uno `INTERNAL`. Los mensajes importados siguen su visibilidad.
  4. El mensaje cuenta como entregado, igual que su texto en `get_ticket_conversation`: los archivos de una respuesta
     programada que todavía no salió quedan fuera.
- Solo los archivos de un mensaje. Quedan fuera los que no están en ninguno (los que el agente subió y todavía no envió,
  los de los campos de tipo archivo de ADR-0143) y los de las solicitudes internas (ADR-0110).
- Cualquier condición que falle da el mismo resultado fijo que «no existe» (ADR-0104 §3), salvo el antivirus y la
  retención, que el agente ya ve en el panel: «El archivo todavía no está disponible» y «El archivo venció».
- **Razón:** el asistente nunca recibe un archivo de un mensaje que no puede leer como texto. Encender «Adjuntos» no
  abre las notas internas.

### 3. Herramientas
- **`get_ticket_conversation`:** con las dos llaves de `attachments` encendidas, cada mensaje suma `files`
  *(propuesto)*: hasta 10 (el máximo por mensaje), cada uno con `id`, nombre, tipo y tamaño. El nombre pasa por el mismo
  reemplazo del correo que hoy. Sin esas llaves, nada cambia: siguen hasta 5 nombres en `attachments`.
- **`get_attachment`** *(propuesto)*, de solo lectura (`readOnlyHint`), con el alcance `mcp:attachments`, y en
  `tools/list` solo para los clientes con el permiso:
  - **Argumentos:** `ticket` (el número exacto, como `IBU-1042`, igual que las demás herramientas), `attachmentId` y `offset` opcional, solo para los archivos de texto.
  - **Siempre:** nombre, tipo, tamaño y el enlace de descarga del punto 5, con su vencimiento.
  - **Imágenes** PNG, JPEG, GIF y WebP de hasta **5 MiB** *(propuesto)*: además, un bloque `image` que el modelo ve.
    Las más grandes y las HEIC, solo por el enlace.
  - **Texto** (TXT, CSV, LOG y `.eml`): además, el texto en UTF-8 con el correo reemplazado, en páginas de **40.000
    caracteres** *(propuesto)* desde `offset`, con `nextOffset` si queda más. Así una página queda por debajo de los
    50.000 caracteres a partir de los que Claude Code guarda la respuesta en un archivo.
  - **Los demás tipos** (PDF, Office, OpenDocument, video): solo el enlace.
  - **Las páginas siguientes** (`offset` mayor que 0) traen solo el texto: sin enlace ni hecho nuevo en el «Historial».
- **El servidor MCP** aprende a devolver un bloque `image` además del texto. `structuredContent` nunca lleva el base64.
- **Decisión de tipos** (decidida por el dueño del producto el 2026-12-16): todos los tipos permitidos, porque el
  agente los procesa en su equipo (por ejemplo, saca cuadros de un video o abre un documento).
- **Razón:** dentro de la respuesta va solo lo que el modelo lee y entra en el tamaño; todo lo demás, por el enlace.
  Un cliente sin terminal (Claude Desktop o claude.ai) igual recibe imágenes y texto.

### 4. Protecciones
- **Correo del cliente** (decidido por el dueño del producto el 2026-12-16): en los archivos de texto se reemplaza el
  correo exacto del cliente con la misma marca de ADR-0104 §4, dentro de la respuesta **y** en la descarga. Las
  imágenes, PDF, documentos y videos salen como están: el aviso del punto 7 lo dice.
  - **Codificación:** antes de reemplazar el correo, el texto se decodifica por su marca de orden de bytes (UTF-8,
    UTF-16) o, sin marca, como UTF-8 con Windows-1252 de respaldo; así un archivo UTF-16 de Windows también se limpia.
    Se entrega siempre en UTF-8 (la descarga de un archivo de texto es una copia derivada).
  - **Correo `.eml`:** solo se revisa el texto legible; las partes codificadas como quoted-printable o base64 no se
    decodifican.
  - **Nombre del archivo:** el mismo nombre protegido de la respuesta (texto plano, con el correo reemplazado) va en
    `Content-Disposition`, tanto en `filename` como en `filename*`.
- **El enlace es la única copia que se baja:** la herramienta nunca da la ruta del panel ni la del almacenamiento.
- **Registros y trazas:** nunca el contenido, el nombre del archivo ni el token del enlace; sí ids y el tipo.
- **Encabezados de la descarga:** los mismos que la del panel: `Content-Disposition: attachment`, `nosniff`,
  `CSP: sandbox`, `no-store`, y además `Referrer-Policy: no-referrer`.

### 5. Enlace de descarga de un solo uso
- **Decisión** (decidida por el dueño del producto el 2026-12-16: un enlace para todos los adjuntos, y además dentro de
  la respuesta para imágenes y texto):
  - `get_attachment` crea un enlace `GET /v1/mcp/attachment-downloads/{token}` *(propuesto)* para ese archivo, que
    vence a los **5 minutos** y sirve **una vez**. El token tiene la forma `tsd_{organización}.{256 bits aleatorios}` y
    se guarda solo el hash del token completo, con la organización, el ticket, el adjunto, el agente, el cliente, el
    vencimiento y si ya se usó, en una colección con índice TTL. La organización del token se valida como el `tid` de un
    token de agente (ADR-0030 §3): una organización desconocida o suspendida se rechaza. Conocer el id de la
    organización no da acceso.
  - **Al usarlo,** se marca usado de forma atómica y se vuelven a comprobar las condiciones del punto 2 con el agente
    que lo pidió (las dos llaves y su acceso; el alcance del token ya se comprobó al crearlo): si cambió algo en esos
    minutos, responde 404. El enlace se gasta antes de esa comprobación, así que un 409 o un 410 también lo consume.
  - Un proxy o un ingress puede registrar la ruta con el token en su registro de acceso; para entonces el enlace ya
    está usado.
  - Un archivo de texto se descarga con el correo reemplazado; los demás, tal como están.
  - Quitar el permiso del agente no corta un enlace ya emitido: vence a los 5 minutos como máximo.
  - Claude Code lo baja con `curl` a una carpeta del equipo del agente y lo procesa desde ahí.
- **Razón:** un archivo de 10 MiB no entra bien en la respuesta de una herramienta (Contexto). Un enlace puede copiarse,
  pero vence a los 5 minutos y sirve una vez; se descartó un enlace que dure más o que sirva varias veces.

### 6. Registro en el «Historial»
- **Decisión** (decidida por el dueño del producto el 2026-12-16): cada llamada a `get_attachment` que entrega un
  enlace (la primera página) deja un hecho `ATTACHMENT_OBTAINED` *(propuesto)* en el «Historial» del ticket:
  «{agente} obtuvo el adjunto «{archivo}» vía {cliente}». Lleva el id del adjunto y el `viaMcpClient` de ADR-0156 §11.
  Lo ve quien ve el «Historial» del ticket; nunca llega al cliente.
- Bajar un archivo desde el panel sigue sin dejar hecho.
- **Razón:** es la salida de datos más sensible del MCP; el equipo del ticket tiene que poder ver qué salió y por qué
  cliente.

### 7. Consentimiento, avisos y panel
- **Consentimiento** del alcance `mcp:attachments` (ADR-0103 §7): «leer y descargar los adjuntos de los mensajes que ya
  puede leer, en su nombre».
- **Aviso de tercero** al encender el permiso en un cliente o el interruptor en un producto (ADR-0104 §8): los archivos
  que el cliente ya puede leer (imágenes, documentos, videos y archivos de texto) los procesa el LLM de {proveedor} y se
  pueden descargar al equipo de quien usa el asistente. Tasuke Desk reemplaza el correo del cliente solo en los archivos
  de texto; en imágenes, PDF, documentos y videos no puede ocultar datos personales.
- **Panel:** la casilla «Adjuntos» en cada cliente (no en Slackbot), el interruptor «Adjuntos» en la sección del
  contenido de cada producto, y el hecho nuevo en el «Historial». Todos los textos pasan por claves de i18n, en español
  neutro.

## Consecuencias
- El agente le pide a su asistente que tome un ticket y diagnostique la falla con las capturas, los logs y los
  documentos del cliente, sin abrir el panel para bajarlos.
- **Las reglas de oro 2 y 7 cambian** en los términos del punto 1; la 1 no cambia.
- **Salen datos que Tasuke no puede limpiar:** imágenes, PDF, documentos y videos, con lo que traigan. Para acotarlo
  están las dos llaves apagadas por defecto, la regla del mensaje (punto 2), el aviso, el enlace de un solo uso y el
  hecho en el «Historial».
- `tools/list` cambia solo para los clientes con el permiso nuevo. `get_ticket_conversation` suma un campo opcional.
- Staging tiene datos: las marcas nuevas son opcionales y la colección de enlaces es nueva. Sin migración de datos.

## Rollout
1. **El tipo y sus llaves:** `attachments` en `McpContentKind`, el permiso del cliente, el interruptor del producto, el
   alcance, el consentimiento, los avisos y el panel. Todavía sin la herramienta.
2. **La herramienta:** los `files` en `get_ticket_conversation`, `get_attachment` con la imagen y el texto por páginas,
   y el bloque `image` en el servidor MCP.
3. **El enlace:** la colección, la ruta de descarga de un solo uso y la nueva comprobación al usarlo.
4. **El «Historial»:** el hecho `ATTACHMENT_OBTAINED` con «vía {cliente}».
5. **Spike en staging con Claude Code:** comprobar la imagen, el texto por páginas y la descarga con `curl`. Los
   resultados se anotan antes de ofrecer el permiso en producción.

## Fuera de alcance
- Adjuntos de los campos de tipo archivo (ADR-0143), de las solicitudes internas (ADR-0110) y los que no están en un
  mensaje.
- Subir adjuntos desde el MCP (ADR-0156, «Fuera de alcance»).
- Extraer texto de PDF u Office en el servidor.
- Slackbot.

## Alternativas consideradas
- **Token personal y una skill local** (ADR-0131): sin cambios en el producto, pero el token tiene todos los permisos
  del agente, Tasuke no se entera de lo que sale y solo sirve en clientes con terminal. Descartada por el dueño del
  producto el 2026-12-16.
- **El archivo embebido en base64:** sin enlace, pero un archivo de 10 MiB queda cerca del corte de 16 MiB y que Claude
  Code lo guarde en disco no está documentado.
- **Extraer el texto de PDF y Office en el servidor:** suma librerías que abren documentos que mandó el cliente, y el
  video no saldría.
- **Solo el enlace:** más simple, pero un cliente sin terminal no podría ver ni una captura.
- **Solo los adjuntos públicos:** dejaría fuera los logs que la mesa adjunta en una nota interna.
- **Un límite propio por hora:** la puerta ya limita 60 llamadas por minuto y cada enlace sirve una vez; se agrega si el
  spike muestra abuso.

## Preguntas abiertas
Ninguna. Las decisiones de producto se tomaron el 2026-12-16.
