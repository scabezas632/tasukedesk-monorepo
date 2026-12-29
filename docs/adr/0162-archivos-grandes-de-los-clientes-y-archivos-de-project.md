# ADR-0162: Archivos grandes de los clientes y archivos de Microsoft Project

- Estado: Aceptada (2026-12-22)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-12-22. Un cliente puede mandar hasta 35 MB de archivos, por correo o desde
  el widget; los `.mpp` se aceptan en los dos, y los archivos más grandes siguen llegando como enlace.
- Fecha: 2026-12-22
- Modifica: [ADR-0049](0049-adjuntos.md) (§2: un límite propio para lo que manda el cliente; §3: `mpp` como tipo que la
  instalación puede agregar), [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (§2 y §6: ese límite, y el
  widget lee los límites y los tipos de la API)
- Modificada por: [ADR-0180](0180-excel-antiguo-sin-macros.md) (§2: la instalación también puede aceptar `xls`, solo sin macros)
- Relacionada con: [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (campos de archivo),
  [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (página de los campos que faltan),
  [ADR-0048](0048-canal-de-correo.md) (§6, el contenido del correo entrante),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén y retención)

## Contexto

Un cliente mandó por correo un programa de obra de Microsoft Project de 13 MB y el ticket se abrió sin él: superaba los
10 MB por archivo de ADR-0049 §2. Con un límite mayor se habría rechazado igual por su tipo: un `.mpp` es un archivo
compuesto (OLE), el mismo contenedor de un instalador `.msi` y de los documentos de Office anteriores a 2007, y Tasuke
los rechaza a todos.

El límite por archivo es uno solo para el correo, el widget, el panel y las respuestas, y no puede superar lo que admite
una respuesta (18 MB). Pero quien escribe un correo no elige ese límite ni lo ve: cuando el correo llega, ya se envió.

Gmail recibe correos de unos 50 MB ya codificados, unos 36 MB de archivos; la cifra exacta depende de la edición de
Google Workspace. Un archivo de 100 MB no puede llegar como adjunto: llega como enlace, en el texto del mensaje.

## Decisión

### 1. Un límite propio para lo que manda el cliente
- `ATTACHMENT_MAX_CUSTOMER_BYTES` es el tamaño de los archivos de un mensaje del cliente, sumados. También es el máximo de
  cada uno: un solo archivo puede ocuparlo entero.
- **Vale igual en todos los canales del cliente:** el correo entrante, los mensajes y el formulario del widget, y la
  página de los campos que faltan. Un cliente no tiene que saber por dónde entra un archivo y por dónde no.
- **Sin la variable no cambia nada:** siguen los límites de ADR-0049 §2 (10 MB por archivo y 25 MB en total). La
  instalación la activa cuando la API tiene la memoria que hace falta (§4). Valor recomendado: 36700160 (35 MB).
- No puede ser menor que `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES` ni mayor que 50 MB; si lo es, la API no arranca y nombra
  la variable.
- La cuota de los campos de archivo de un ticket (ADR-0143 §5) es al menos ese límite, también cuando un agente los
  cambia: si no, no podría tocar los campos de un ticket que el cliente llenó.
- Lo que sube un agente, las respuestas y la importación conservan sus límites. Un archivo del cliente que supere lo que
  admite una respuesta se descarga, pero no se puede reenviar en una respuesta.
- En un correo, lo que no entra se sigue rechazando archivo por archivo, y el mensaje conserva su nombre, su tamaño y el
  motivo.

### 2. Los archivos de Microsoft Project, como tipo que la instalación agrega
- `ATTACHMENT_EXTRA_TYPES` acepta `mpp` además de `zip`. Vale para todos los canales, como cualquier tipo.
- Se reconoce por su contenido: la raíz del archivo compuesto tiene `CompObj` y las propiedades y los datos de una misma
  versión (`Props9`, `Props12` o `Props14`: Project 2000 a 2003, 2007, y 2010 en adelante). Cualquier otro archivo
  compuesto (`msi`, `doc`, `xls`, `ppt`) se sigue rechazando, también si se llama `.mpp`.
- **Puede llevar macros, y por eso no está en la lista de todas las instalaciones.** No se rechazan los que las llevan:
  los que guardan las versiones recientes de Project traen un proyecto de VBA aunque nadie haya escrito una macro, así
  que se rechazaría casi todo. Project pide permiso antes de ejecutarlas.
- Se entrega siempre como descarga, nunca en línea.
- En un campo de archivo entra en la categoría «Otros», como `zip`.

### 3. El widget lee los límites y los tipos de la API
- `GET /v1/me/attachments/rules` responde, a un cliente autenticado, el máximo por archivo, por mensaje y de cantidad, y
  las extensiones que acepta la instalación. Es configuración: no lleva datos personales.
- El widget lo lee una vez por cliente y con eso filtra el selector, revisa cada archivo antes de subirlo y escribe la
  ayuda. Hasta ahora usaba una copia de los valores predeterminados y rechazaba los tipos que la instalación agregaba.
- Si la API no responde, usa los valores predeterminados. Es solo una ayuda: la API decide al recibir el archivo.

### 4. Memoria de la API
La API lee cada correo entero en memoria, y lo hace **antes** de mirar los límites: también para rechazar un archivo.
También lee entera cada subida del widget. Medido con el analizador real, un correo con 35 MB de archivos suma unos 450 MB mientras se procesa, y uno con 13 MB,
unos 200 MB. Con el límite de 768 MiB del chart queda sin margen: la instalación que active 35 MB debe dar a la API al
menos 1,5 GiB (`api.resources.limits.memory`).

**Lo que los clientes suben a la vez tiene un tope por réplica: 100 MB**, sumando el widget y la página de los campos que
faltan. Cada subida reserva su tamaño antes de que se lea nada:
- Si no hay lugar, espera su turno sin ocupar memoria. A los 30 segundos se rechaza con 503 `ATTACHMENT_UPLOADS_BUSY` y
  `Retry-After`; el widget pide volver a intentarlo, y la página, volver a enviar el formulario.
- Lo que pesa menos de 1 MB no espera ni cuenta: una foto o un formulario sin archivos no queda detrás de las subidas
  grandes. Una subida grande sí puede esperar, o ser rechazada, detrás de otras que avanzan lento: la reserva dura todo el
  envío, hasta los 5 minutos que Node da a una petición.
- El lugar se devuelve cuando el archivo quedó guardado o rechazado, o si la conexión se corta antes de que llegue
  entero. Un cliente que pasa 20 segundos sin mandar nada se corta, para que no retenga el lugar de los demás.
- Medido: 30 subidas simultáneas de 34 MB suman unos 200 MB de memoria en lugar de casi 1,2 GB, y terminan todas.
- El límite de ritmo de ADR-0111 §3 no alcanza para esto: cuenta después de leer el archivo.
- No es configurable. Las subidas de los agentes (10 MB) y los correos quedan fuera. Cada casilla procesa sus correos de
  a uno, pero varias casillas pueden recibir uno grande al mismo tiempo.

## Consecuencias
- Los programas de obra que mandan los clientes quedan en el ticket.
- El almacén crece más rápido; la retención de ADR-0072 alcanza a estos archivos como a cualquiera.
- Los tipos nuevos se activan cuando todas las réplicas tienen esta versión: una anterior no conoce `mpp`.
- Un correo que ya se procesó no se vuelve a leer: el archivo rechazado se busca en la casilla.

## Alternativas consideradas
- **Subir el límite único a 18 MB:** no alcanza, porque Gmail deja enviar 25 MB, y agranda también las subidas, que
  pasan enteras por la memoria del panel y de la API.
- **Un límite para el correo y otro para el widget:** el mismo archivo entraría por un canal y por el otro no.
- **Guardar archivos de 100 MB:** no pueden llegar por correo. Exigiría subirlos por partes desde el panel y el widget;
  es otro proyecto.
- **Aceptar cualquier archivo compuesto con extensión `.mpp`:** la extensión no dice qué es el archivo; un instalador
  pasaría con solo cambiarle el nombre.
- **`mpp` en la lista de todas las instalaciones:** contradice la regla de ADR-0049 §3 sobre las macros sin que cada
  instalación lo decida.
