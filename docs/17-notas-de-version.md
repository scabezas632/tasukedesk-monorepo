---
# Published on the documentation site by apps/site (Starlight).
title: "Notas de versión"
description: "Qué trae cada versión de Tasuke Desk, cómo actualizar y qué publica cada una."
slug: guias/notas-de-version
sidebar:
  order: 5
---

# Notas de versión

Cada versión se publica con un tag `vX.Y.Z` (ver [Versiones y publicación](16-versiones-y-publicacion.md)). Mientras
Tasuke Desk esté en `0.x`, una versión menor puede traer cambios que rompen; se indica siempre en su sección.

## 0.54.0 — 2027-01-02

Publicada desde la etiqueta `v0.54.0` (commit `7db4e0084`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Descargar un archivo que el antivirus no pudo revisar ahora pide confirmación, al agente y al cliente. Sin migraciones, sin variables
nuevas y sin cambios que rompan en `/v1`. Solo importa a quien tenga el antivirus encendido.

### Qué trae (0.54.0)

- **Confirmar la descarga de un archivo sin revisar** ([ADR-0195](adr/0195-confirmar-la-descarga-de-un-archivo-sin-revisar.md)). Un archivo
  con contraseña, o que supera los límites del antivirus, sigue pasando, pero nadie lo descarga sin leer antes que no se pudo revisar.
  - El agente lee el nombre del archivo y el posible motivo. Vale en los mensajes, dentro de su texto, en los campos de archivo, en las
    solicitudes internas y en las respuestas rápidas.
  - El cliente lee «No pudimos comprobar si … es seguro», sin mención de un antivirus. Vale en los mensajes de su consulta y en sus campos.
  - No pregunta por un archivo que nunca se analizó: una instalación sin antivirus sigue igual que antes.
- **Para quien usa la API:** cada archivo de un campo puede traer `unscannable: true`, opcional y presente solo si no se pudo analizar. Los
  archivos de un mensaje ya lo decían con `scanStatus`. La API no exige la confirmación: la hace cada cliente.

### Cambios que rompen (0.54.0)

Ninguno. En `/v1` solo se agrega un campo opcional.

### Actualizar desde 0.53.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Una actualización progresiva (`rolling`) basta, y en Kubernetes
ClamAV no se reinicia.

- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.54.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.54.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`). Un widget anterior sigue funcionando,
  pero descarga sin preguntar.
- **Desde 0.52.1 o antes:** vale además lo de [«Actualizar desde 0.52.1»](#actualizar-desde-0521).

**Volver a 0.53.0:** con `helm rollback` o la versión anterior de las imágenes. No hay migraciones que lo impidan.

### Limitaciones conocidas (0.54.0)

Siguen las [limitaciones de 0.53.0](#limitaciones-conocidas-0530). Además, una respuesta por correo lleva el archivo adjunto, y ahí no se
puede preguntar: el agente lee el aviso antes de enviarla.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.54.0` (`sha256:c50ea6de68a71f0058f72587df3f8b373a4549b884b85dea18db0e9740fad4e3`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.54.0` (`sha256:9b8dde2de198bce2c60ae3262cef4fe79ac03182406f963e001da4424e63656b`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.54.0` (`sha256:53ba3ebd4f6b2204ee7898e1d2bdca4ce5c0f0fcac433c3592342eac3a93fb46`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.54.0` |

## 0.53.0 — 2027-01-02

Publicada desde la etiqueta `v0.53.0` (commit `cf9390104`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Un cliente puede enviar archivos aunque el antivirus no responda, y actualizar Tasuke Desk en Kubernetes ya no reinicia ClamAV. Sin
migraciones, sin variables nuevas y sin cambios que rompan en `/v1`. Solo importa a quien tenga el antivirus encendido.

### Qué trae (0.53.0)

- **Cuarentena para los archivos de los clientes** ([ADR-0194](adr/0194-cuarentena-para-los-archivos-de-los-clientes.md)). Si ClamAV no
  responde, el cliente envía su mensaje igual. El archivo queda bloqueado y se analiza solo cuando ClamAV vuelve: hasta entonces no lo
  descarga nadie, tampoco un agente.
  - El cliente lee «Estamos revisando este archivo» en su consulta. Si pasa, aparece para descargar. Si está infectado, lee «No pudimos
    aceptar este archivo», sin el motivo.
  - Un agente que adjunta un archivo sigue recibiendo el error y reintenta, porque el suyo sale hacia el cliente.
  - Si ClamAV responde pero no logra terminar con un archivo en 5 intentos, ese archivo se libera con el aviso «No se pudo analizar», como
    ya pasaba con los del correo.
- **Actualizar ya no reinicia ClamAV en Kubernetes.** Antes, cada versión reemplazaba su pod aunque nada suyo hubiera cambiado. Ahora solo
  lo reemplaza un cambio en su imagen o en su configuración.
- **Para quien usa la API:** en la vista del cliente hay dos listas nuevas y opcionales, `heldAttachments` en cada mensaje y `heldFiles` en
  cada campo de archivo, con `state` `CHECKING` o `NOT_ACCEPTED`. `attachments` y `files` siguen siendo solo lo que se puede descargar. Un
  cliente que sube un archivo puede recibir un 201 con `scanStatus: PENDING` donde antes recibía un 503.

### Cambios que rompen (0.53.0)

Ninguno. En `/v1` solo se agregan campos opcionales.

### Actualizar desde 0.52.1

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Una actualización progresiva (`rolling`) basta.

- **En Kubernetes, con el antivirus encendido, ClamAV se reinicia una última vez,** porque esta versión cambia su pod. Mientras arranca,
  que puede tardar alrededor de un minuto, los agentes no pueden adjuntar archivos. Los clientes tampoco, hasta que la API nueva los
  atienda; desde ahí, sus archivos esperan bloqueados.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.53.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.53.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`). Un widget anterior sigue funcionando,
  sin el aviso: en un campo de archivo muestra el identificador en lugar del nombre hasta que el archivo se libera.
- **Desde 0.51.0 o antes:** vale además lo de [«Actualizar desde 0.51.0»](#actualizar-desde-0510), con sus cuatro migraciones.

**Volver a 0.52.1:** con `helm rollback` o la versión anterior de las imágenes. No hay migraciones que lo impidan. ClamAV se reinicia otra
vez, y los archivos retenidos se siguen analizando.

### Limitaciones conocidas (0.53.0)

Siguen las [limitaciones de 0.52.0](#limitaciones-conocidas-0520). Además, un cliente que ya se fue de la página no se entera de que su
archivo no fue aceptado: el agente lo ve en el ticket y puede pedirle otro.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.53.0` (`sha256:749758fb222bb3f7b211ac3bbbc1f0910f0e8dd5451a1e93992efafef25fdc19`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.53.0` (`sha256:ad783602bb7017f52985c1e13544679f5cf775ff838d56a6be7d58c880560a64`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.53.0` (`sha256:14bf142433bb173a6341bbd26f433dfb46d3ca6228b06cc5f3fff4b406cb8369`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.53.0` |

## 0.52.1 — 2027-01-02

Publicada desde la etiqueta `v0.52.1` (commit `540f558f3`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Corrige el arranque del antivirus: un ClamAV nuevo podía trabajar unos diez minutos con firmas antiguas. Lo demás es trabajo interno. Sin
migraciones, sin variables nuevas y sin cambios en `/v1`. Solo importa a quien tenga el antivirus encendido.

### Qué trae

- **Corregido: las firmas de un ClamAV nuevo** ([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md)). Si las firmas terminaban de descargarse
  antes de que ClamAV estuviera listo, el aviso se perdía y seguía con las de la imagen, que pueden tener semanas. `doctor` lo mostraba como
  `ANTIVIRUS_SIGNATURES_OLD`. Ahora la descarga empieza cuando ClamAV responde, en Kubernetes y en Compose.
- **«Cambios recientes»** cuenta dos novedades de 0.52.0 que faltaban: el antivirus, y el borrado de las copias en Slack, Linear y Gmail.
- **Trabajo interno:** el código del ticket se repartió en archivos más chicos. Hace lo mismo que antes y guarda los mismos datos.

### Cambios que rompen

Ninguno. Sin cambios en `/v1`.

### Actualizar desde 0.52.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Una actualización progresiva (`rolling`) basta.

- **Con el antivirus encendido, ClamAV se reinicia.** Mientras arranca, que puede tardar alrededor de un minuto, los clientes no pueden
  adjuntar archivos y los que llegan por correo esperan bloqueados. Después siguen solos.
- **Con Compose y el antivirus,** actualizar también `compose.clamav.yaml`: la corrección está en ese archivo.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.52.1/tasuke-widget.js` y
  `<api-url>/v1/widget/0.52.1/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.51.0 o antes:** vale además lo de [«Actualizar desde 0.51.0»](#actualizar-desde-0510), con sus cuatro migraciones.

**Volver a 0.52.0:** con `helm rollback` o la versión anterior de las imágenes. No hay migraciones que lo impidan.

### Limitaciones conocidas (0.52.1)

Siguen las [limitaciones de 0.52.0](#limitaciones-conocidas-0520).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.52.1` (`sha256:323745fefa245d082931f17bc6d4bc5ff765c3d9b7511f67f9ce6ba78489ea5c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.52.1` (`sha256:edc7445f4a280e1006c3be8d6e7d903aa493868cd631a57d16287e28f0936a22`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.52.1` (`sha256:db05c6eceb25f2b2002a6fd90756e8fd1c8ec82205a039e57deab3f196c9b99c`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.52.1` |

## 0.52.0 — 2027-01-02

Publicada desde la etiqueta `v0.52.0` (commit `647e5abe2`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Tasuke Desk puede atender lo que una persona pide sobre sus datos: verlos, llevárselos, corregirlos, congelarlos o eliminarlos. En
«Informes», los equipos arman tableros con gráficos. Y los adjuntos se pueden analizar con un antivirus, que es opcional. Trae cuatro
migraciones y cambios que rompen en `/v1`; ninguna variable nueva es obligatoria.

> **Antes de eliminar datos de clientes reales o de guardar plazos en producción,** un abogado tiene que confirmar los puntos marcados con
> ⚖ en [ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md). **Actualizar no elimina nada:** nadie tiene el permiso hasta que el
> administrador de la organización se lo dé, y ningún plazo corre hasta que alguien lo guarde.

### Qué trae

- **Solicitudes sobre datos personales** ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md),
  [guía](14-operacion/11-datos-personales.md)). El administrador de la organización elige en «Personas» a un responsable de privacidad,
  que nunca es él mismo. Esa persona atiende las solicitudes en «Privacidad», con su plazo, y recibe un aviso antes de que venzan.
  - **Ver los datos o llevárselos:** prepara un archivo con lo que se guarda de la persona, para leer y en JSON, con sus adjuntos.
  - **Eliminarlos:** el responsable revisa qué se elimina y lo confirma. Empieza 24 horas después, y hasta entonces se puede cancelar. Se
    van los datos, los textos y los archivos. Quedan el número, las fechas, el tema, el estado y los tiempos de cada ticket, que en la
    bandeja dice «Datos eliminados».
  - **Congelarlos:** los datos se guardan sin usarse. Solo los lee el responsable de privacidad, nadie los cambia, y no van a Slack, a
    Linear, a un asistente de IA, a una regla ni a una encuesta.
  - **Corregirlos:** el nombre o el correo cambian en el contacto y en sus tickets. Los mensajes quedan como se escribieron.
- **Lo copiado afuera también se elimina.** Después de un borrado, Tasuke Desk elimina sus mensajes de Slack y manda a la papelera los
  correos de Gmail. Los issues de Linear se vacían o se eliminan, a elección del responsable. Lo que no pudo eliminar queda a la vista, con
  el motivo y el botón «Reintentar».
- **Cuánto se guarda cada dato.** En «Retención de datos», el administrador elige los plazos de los tickets terminados, de los clientes sin
  tickets y de la auditoría. Mientras nadie los guarde, no se elimina nada.
- **Tableros de informes** ([ADR-0192](adr/0192-tableros-de-informes.md)). Un tablero reúne gráficos de los tickets, las derivaciones y las
  solicitudes internas.
  - Cada tarjeta mide una cosa: volumen, tiempos de atención, cumplimiento de SLA o tiempo en estado. Se agrupa por fecha, tema, equipo,
    empresa, etiqueta o campo del formulario, entre otros, y se puede filtrar.
  - Los crean los supervisores y los administradores del producto, que eligen quién ve cada uno. Las cifras por agente son solo para ellos.
  - Las tarjetas se arrastran a cualquier lugar y cambian de tamaño desde cualquier borde, también con el teclado.
  - Al elegir una cifra se abren los tickets que la forman. La tabla se descarga en CSV.
  - Cada producto empieza con el tablero «General», que se puede editar o eliminar.
  - **De varios productos a la vez:** en «Organización», «Informes», para quien supervisa dos o más.
  - **«Tiempo en estado» ahora es un tablero** de cada producto, con las mismas cifras y para el mismo rol que su página.
- **Antivirus para los adjuntos, opcional** ([ADR-0193](adr/0193-antivirus-para-los-adjuntos.md)). Apagado por defecto: sin encenderlo, nada
  cambia. Con ClamAV, cada archivo nuevo se analiza antes de que alguien pueda descargarlo o enviarlo, y nunca sale del servidor.
  - Un archivo infectado queda bloqueado. Un cliente no puede subirlo; si llegó por correo, el ticket se abre igual.
  - Uno que no se puede analizar, como los que tienen contraseña, se puede descargar y enviar, con el aviso «No se pudo analizar».
  - Si el antivirus deja de responder, el correo sigue entrando: el ticket se abre y sus archivos esperan, bloqueados, hasta que vuelva.
  - Los adjuntos que ya estaban guardados no se analizan.
- **Restaurar un respaldo con Compose.** `restore.sh` vuelve a eliminar a quien se eliminó después del respaldo, antes de abrir el servicio.
- **Tasu también habla según su categoría** ([ADR-0190](adr/0190-frases-de-tasu-por-categoria.md)). Si en «Marca» se eligió una, el
  panel saluda distinto al iniciar sesión y agrega una frase cuando no hay nada que mostrar. Con General todo sigue igual.
- **Corregido:** con Docker 29, MongoDB podía detenerse al restaurar un respaldo por falta de archivos abiertos (`Too many open files`).

### Cambios que rompen (0.52.0)

**Se quita una ruta:**

- `PUT /v1/products/{productId}/time-in-status-report`, que guardaba quién veía la página «Tiempo en estado». Ahora se elige en el tablero.
  Solo la usaba el panel. Las lecturas de esa página siguen, marcadas como obsoletas.

**Hay valores nuevos donde la lista era cerrada.** Quien valide los valores conocidos tiene que agregarlos:

| Dónde | Campo | Valor nuevo | Cuándo aparece |
|---|---|---|---|
| `GET /v1/me/notifications` y `GET /v1/me/account-notices` | `kind` | `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE` | Solo para un responsable de privacidad |
| `GET /v1/escalations/{id}` | `relatedLinkSkips[].reason` | `FROZEN` | Al derivar junto con un ticket congelado |
| Doce respuestas con adjuntos: tickets, respuestas rápidas, firmas y archivos subidos | `scanStatus` | `UNSCANNABLE` | Solo con ClamAV encendido. El archivo se puede descargar |

Una integración que lea tickets también puede ver `DATA_FROZEN` como motivo de una respuesta que no salió. Lo demás es aditivo.

### Actualizar desde 0.51.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Respaldar antes.

- **Con Compose, actualizar también `compose.yaml` y `scripts/restore.sh`.** El primero le da a MongoDB los archivos abiertos que
  necesita para restaurar, y el segundo vuelve a eliminar a quien corresponda. Sin ellos, una restauración puede fallar o traer a alguien
  de vuelta.
- **Cuatro migraciones,** en cada base de organización. Solo agregan y se pueden repetir:

  | Migración | Qué hace |
  |---|---|
  | `2026-12-31-001-report-dashboards` | Crea el tablero «General» de cada producto y tres índices |
  | `2027-01-01-001-time-in-status-dashboards` | Crea el tablero «Tiempo en estado» de cada producto y un índice |
  | `2027-01-02-001-data-retention` | Crea cinco índices y anota en cada contacto la fecha de hoy como última actividad: su plazo empieza con esta versión |
  | `2027-01-03-001-data-freeze` | Crea dos índices |

  Con muchos tickets, contactos o auditoría, los índices pueden tardar.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Hasta que termine:
  - los tableros y «Privacidad» pueden mostrar un error;
  - no confirmar un borrado, no congelar a nadie ni guardar plazos;
  - un producto creado en ese momento puede quedar sin «General». Se crea a mano.
- **Slack:** los mensajes directos que se enviaron con versiones anteriores no se pueden encontrar para eliminarlos. Si hace falta, cada
  agente elimina los suyos.
- **Antivirus:** no hay que hacer nada para seguir sin él. Encenderlo aparte, cuando la actualización haya terminado:
  - Compose: agregar `compose.clamav.yaml` a `COMPOSE_FILE`. El servidor necesita 4 GB de memoria más ([Configuración,
    «Antivirus»](13-instalacion/03-configuracion.md#antivirus)).
  - Kubernetes: `clamav.enabled: true`. El nodo necesita 3 GiB de memoria libres (límite de 4), hasta 4 GiB de disco para analizar y 2 GiB
    para las firmas ([valores del chart](15-despliegue-en-kubernetes/04-valores-e-instalacion.md)).
  - En los dos, salida HTTPS a `database.clamav.net` y un servidor `linux/amd64`. `doctor` comprueba que funcione.
  - Variables, todas opcionales: `MALWARE_SCANNER` (`none` o `clamav`), `CLAMAV_HOST`, `CLAMAV_PORT` y `CLAMAV_TIMEOUT_MS`.
- **Páginas abiertas:** quien tenga abierto el panel tiene que recargar para ver los cambios.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.52.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.52.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.50.0 o antes:** vale además lo de [«Actualizar desde 0.50.0»](#actualizar-desde-0500).

**Volver a 0.51.0:** por las migraciones, 0.51.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es restaurar el respaldo. Con
`MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual, porque solo agregan, pero esa vuelta no se probó. **No volver si ya se eliminó o se congeló
a alguien:** el respaldo trae los datos eliminados, y 0.51.0 no sabe eliminarlos otra vez ni reconoce lo congelado. Un borrado confirmado que
todavía no empezó hay que cancelarlo antes.

### Limitaciones conocidas (0.52.0)

**Datos personales:**

- Oponerse a un uso se registra con su plazo, pero lo que pide se hace a mano.
- El borrado busca a la persona por su correo y su nombre completo. Un nombre de pila solo, y las derivaciones y los campos de tickets de
  otras personas, no se revisan. El original de un ticket importado se elimina a mano en Zendesk.
- La persona sigue en los respaldos hasta que vencen. Un respaldo tampoco trae lo que se congeló o se corrigió después de hacerlo.
- Al vaciar un issue, Linear conserva las versiones anteriores de la descripción. Gmail guarda 30 días lo que va a la papelera.
- La eliminación de las copias se probó contra simuladores de Slack, Linear y Gmail, todavía no con cuentas reales.

**Tableros:**

- Tienen hasta 12 tarjetas, y un producto hasta 20 tableros. El período llega a 366 días.
- Una tarjeta calcula hasta 20 000 tickets, o 4 000 si usa horas hábiles o el tiempo en estado. Si hay más, pide un período más corto. Estos
  topes no se midieron todavía con muchos datos.
- Usan el tema, el agente, la empresa y las etiquetas que el ticket tiene hoy, así que un período pasado puede cambiar.
- En los de varios productos no hay cifras por agente, tema, estado ni etiqueta: cada producto tiene los suyos.
- Un ticket vencido no cuenta en «Resolución en plazo» hasta que se resuelve.

Siguen las [limitaciones de 0.51.0](#limitaciones-conocidas-0510).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.52.0` (`sha256:78c7fbf81d4e08d29d31b6b5a78e959b45885a8794d37632a4a5980df4be5d5d`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.52.0` (`sha256:d0e9846b88275b5d4ed2566e897faa4ed654e66190497cad2f18f7d7d7710436`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.52.0` (`sha256:05442a2669e2c17769a63c3233ce7120c7f64f20d9c7d37b56161006d1cbde27`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.52.0` |

## 0.51.0 — 2026-12-31

Publicada desde la etiqueta `v0.51.0` (commit `c0065cb2`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El portal de la academia tiene un diseño nuevo, sin columna al costado. Su buscador encuentra también cursos y lo que dicen los videos,
cada página tiene su dirección, y un artículo puede terminar con un botón que abre la pantalla que explica. Sin migraciones ni variables
nuevas. El contrato de `/v1` es compatible.

### Qué trae

- **El portal, sin columna lateral** ([ADR-0186](adr/0186-portal-sin-columna-lateral.md)). El video y el texto usan todo el ancho.
  - En una lección, el contenido del curso está al lado del video, en una pestaña junto a «Lo que dice el video». En una lectura va al
    lado del texto.
  - Cada paso dice si es una lectura, un video o un examen, y cuánto toma.
  - «Mi avance» reemplaza a «Mis certificados»: junta los cursos en marcha, las rutas, los certificados y lo completado.
  - El tamaño del texto y «Salir» están en el menú de tres puntos, arriba a la derecha. El nombre de la academia lleva al inicio.
  - En un teléfono, las páginas del menú van al pie de la pantalla.
  - La página para entrar dice qué hay adentro: respuestas, cursos y certificados.
- **El buscador encuentra más** ([ADR-0187](adr/0187-cursos-y-videos-en-el-buscador-de-la-academia.md)). Muestra cursos en el portal, y en
  toda academia, los artículos cuyo video dice lo que se busca. Al abrir uno de esos, el video empieza en ese momento. Los videos cuentan
  solo si tienen subtítulos.
- **Cada página tiene su dirección** ([ADR-0188](adr/0188-direccion-propia-de-cada-pagina-de-la-academia.md)). En el portal se puede
  compartir el enlace a un curso, recargar una lección sin perder el curso y volver con el botón «atrás». Quien entra desde un enlace llega
  a esa página después de iniciar sesión.
- **«Hazlo ahora»** ([ADR-0189](adr/0189-de-un-articulo-a-la-pantalla-que-explica.md)). En el editor de Dojo, un artículo puede llevar el
  nombre y la dirección de la pantalla que explica. En el portal termina con un botón que la abre en otra pestaña. Es opcional, y cada
  idioma lleva la suya.
- **Corregido:** las pestañas al lado de un artículo de Dojo («Detalles», «Examen» y «Actividad») podían quedar sin alto, y no se podían
  presionar, cuando los detalles no entraban en la ventana.
- **«Cambios recientes» empieza por «General».** Después siguen Desk, Dojo y Shirase, en todas las versiones y en el aviso de una nueva.

La academia que está dentro de un producto conserva su diseño.

### Actualizar desde 0.50.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Mientras quede una réplica de 0.50.0, el panel nuevo puede no
  guardar un artículo y la academia nueva puede mostrar un error. Conviene no editar artículos hasta que termine.
- **Páginas abiertas:** quien tenga abiertos el panel o la academia tiene que recargar para ver los cambios. El navegador puede
  guardar el archivo anterior hasta cinco minutos.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.51.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.51.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Memoria de la API:** guarda los subtítulos publicados para el buscador, hasta unos 60 MB por réplica.
- **Los enlaces a artículos** (`?tasuke-article=<id>`) siguen valiendo. Un producto que quiera direcciones para el resto de su academia
  las suma con el ejemplo del README del paquete; sin hacer nada, sigue como hasta ahora.
- **Desde 0.49.0 o antes:** vale además lo de [«Actualizar desde 0.49.0»](#actualizar-desde-0490).

**Volver a 0.50.0:** arranca sin restaurar el respaldo, y el portal vuelve al diseño anterior. Los enlaces a cursos y a otras páginas
abren el inicio. «Hazlo ahora» no se muestra: vuelve al actualizar otra vez, salvo en los artículos que se guarden o publiquen mientras
tanto, que lo pierden.

### Limitaciones conocidas (0.51.0)

- La dirección de «Hazlo ahora» es la misma para todos los clientes. Tasuke Desk no le agrega la empresa, el proyecto ni otro dato de la
  cuenta. Si el producto los necesita, tiene que tener una página que los resuelva, y esa es la dirección que se escribe.
- Tasuke Desk no comprueba que esa dirección exista: conviene probarla antes de publicar.
- Siguen las [limitaciones de 0.50.0](#limitaciones-conocidas-0500).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.51.0` (`sha256:55c206133283b76ac5e32071c6fabbbfcd36b11255e4464a534ee554a6dfc5bd`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.51.0` (`sha256:1e9278958c9dd2776b82508bd679b8188171d5a6218f2dbfe419538f5f6944e0`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.51.0` (`sha256:493772e8417e61aa7153b191cfb491e02cfa5b373231d2aa4e77ba904c5b325d`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.51.0` |

## 0.50.0 — 2026-12-30

Publicada desde la etiqueta `v0.50.0` (commit `8f9951fa`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

En el portal de la academia, el video puede ocupar el lugar de lo que dice. En el panel, «Cambios recientes» agrupa los cambios de cada
versión por aplicación. Sin migraciones ni variables nuevas. El contrato de `/v1` no cambia.

### Qué trae

- **«Expandir video» en el portal de la academia** ([ADR-0181](adr/0181-titulo-sobre-el-video-del-articulo.md)). Un botón en la barra
  del video esconde «Lo que dice el video» y el video ocupa su lugar; «Reducir video» devuelve la lista.
  - El curso sigue a la vista en su columna. Se puede usar junto con «Ampliar», que pliega el curso.
  - El navegador recuerda la elección para los próximos videos.
  - El botón está solo cuando la lista va al costado del video. En pantallas angostas va debajo y se ve siempre.
- **«Cambios recientes» por aplicación.** Dentro de cada versión, los cambios van bajo Desk, Dojo o Shirase. Los que son de todo el
  panel, o de más de una aplicación, van en «General». El aviso de una versión nueva los agrupa igual. Las versiones anteriores
  también quedan agrupadas.

### Actualizar desde 0.49.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API).
- **Páginas abiertas:** quien tenga abiertos el panel o la academia tiene que recargar para ver los cambios. El navegador puede
  guardar el archivo anterior hasta cinco minutos.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.50.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.50.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.48.0 o antes:** vale además lo de [«Actualizar desde 0.48.0»](#actualizar-desde-0480).

**Volver a 0.49.0:** arranca sin restaurar el respaldo. La lista vuelve a verse siempre al costado del video.

### Limitaciones conocidas (0.50.0)

- Siguen las [limitaciones de 0.49.0](#limitaciones-conocidas-0490).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.50.0` (`sha256:0b99e3cb4de66bdbc781f440eba71f44a4249c127791070a4f7dfb3b0cea51c3`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.50.0` (`sha256:52283906585d9130615920680762214c9d5c45d3edf9b5226ed4179af67af1b8`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.50.0` (`sha256:87510dae45c1b95c09aa406750df8a09ac3c5b95d3b971327adaced3e4e24de8`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.50.0` |

## 0.49.0 — 2026-12-30

Publicada desde la etiqueta `v0.49.0` (commit `2ccc11e0`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

La academia y la marca se adaptan mejor al rubro de cada empresa: hay 108 dibujos para los cursos, el portal puede tener su propio
color de encabezado, y Tasu, la mascota, tiene una versión para empresas de construcción. Sin migraciones ni variables nuevas. El
contrato de `/v1` es compatible.

### Qué trae

- **Galería de imágenes de los cursos por categorías** ([ADR-0184](adr/0184-galeria-de-imagenes-de-los-cursos-por-categorias.md)).
  Pasa de 12 dibujos a 108, en nueve categorías: General, Construcción, Salud, Educación, Transporte, Comercio, Industria,
  Tecnología y Finanzas. Cada dibujo se puede elegir con fondo oscuro o claro. Ningún curso cambia de imagen con la actualización.
- **Color propio del encabezado en el portal** ([ADR-0183](adr/0183-color-propio-del-encabezado-del-portal.md)). Es opcional: sin él,
  el portal sigue usando el de la marca. No cambia el botón de ayuda ni las demás páginas.
- **Tasu por categoría de empresa** ([ADR-0185](adr/0185-tasu-por-categoria-de-empresa.md)). En «Marca», la organización o un producto
  elige entre General, el de siempre, y Construcción, con casco y herramientas de obra.
  - Los clientes lo ven en el widget y en la academia. El equipo ve en el panel el de la organización.
  - Quien no elige nada ve al de siempre.

### Actualizar desde 0.48.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). El color del portal, el Tasu de Construcción y los dibujos
  nuevos se eligen cuando termina: la 0.48.0 no los conoce.
- **Páginas abiertas:** quien tenga abiertos el panel, la academia o el widget tiene que recargar para ver los cambios. El navegador
  puede guardar el archivo anterior hasta cinco minutos.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.49.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.49.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Si una página limita sus imágenes** (`img-src`), tiene que permitir las de la API para mostrar al Tasu de Construcción. Quien ya
  ve ahí el logo de su marca no tiene que cambiar nada. Si no las permite, se ve el de siempre.
- **Desde 0.47.0 o antes:** vale además lo de [«Actualizar desde 0.47.0»](#actualizar-desde-0470).

**Volver a 0.48.0:** arranca sin restaurar el respaldo. El portal vuelve al color de la marca y Tasu es el de siempre. Un curso con un
dibujo de las categorías nuevas muestra el automático, y para guardar cambios en él hay que elegir otra imagen. Lo elegido queda
guardado y vuelve al actualizar otra vez, salvo la imagen de los cursos que se editen mientras tanto.

### Limitaciones conocidas (0.49.0)

- Tasu tiene por ahora dos categorías. Las otras siete de la galería de cursos no tienen todavía el suyo.
- «Marca» compara el destacado con el encabezado de la marca. Si el portal tiene un color propio, conviene mirar su vista previa.
- Siguen las [limitaciones de 0.48.0](#limitaciones-conocidas-0480).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.49.0` (`sha256:096d9dc7858cb96a4c1c39e165986ad16fb3d9d5336b6324ec024e1be9a8a37c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.49.0` (`sha256:e9066f276355922a047c224b92090419e26271c6db4ce5b8101f8c48256b9acf`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.49.0` (`sha256:4c3c964015758761f3c070395624e60955a34cc822e39c67ad02eb607a5cea59`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.49.0` |

## 0.48.0 — 2026-12-29

Publicada desde la etiqueta `v0.48.0` (commit `69aff9c9`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El portal de la academia tiene un diseño nuevo, con más contraste y sus partes mejor separadas. Cada curso tiene una imagen, la marca
puede llevar un color de destacado, y el video de un artículo tiene sus propios controles. Sin migraciones ni variables nuevas. El
contrato de `/v1` solo agrega, con [dos valores nuevos en un aviso](#cambios-que-rompen-0480).

### Qué trae

- **Portal de la academia, rediseñado** ([ADR-0176](adr/0176-portal-de-la-academia.md)). Solo cambia el portal: la academia dentro de
  un producto conserva su diseño.
  - **Las secciones se distinguen por su fondo,** y en el teléfono los pasos del curso empiezan plegados.
  - **«Cursos» separa** los que están en curso, los que faltan empezar y los terminados. Las paradas de una ruta son tarjetas.
  - **Al terminar un curso** hay una página que lo dice y propone con cuál seguir.
  - Desde un artículo se puede volver al anterior, y un examen muestra la lista de sus preguntas.
- **Imagen de los cursos** ([ADR-0182](adr/0182-color-de-destacado-e-imagen-de-los-cursos.md)). Cada curso tiene un dibujo desde el
  primer día, sin hacer nada. En Dojo se puede elegir otro de los doce, subir una imagen (JPG, PNG o WebP de hasta 5 MB) o volver al
  automático. Se ve en el portal.
- **Color de destacado, opcional** (ADR-0182). «Marca» suma un color que en el portal señala dónde seguir: el botón, el avance y el
  paso actual. «Marca» avisa si se distingue poco. Sin él, el portal usa los colores de siempre.
- **Controles propios del video** ([ADR-0179](adr/0179-un-video-por-articulo.md)). La calidad, los subtítulos, el audio y la velocidad
  se eligen en un engranaje sobre la imagen, también a pantalla completa. Son iguales en el widget, la academia y Dojo.
- **El título va arriba del video** ([ADR-0181](adr/0181-titulo-sobre-el-video-del-articulo.md)), en todos los lugares donde se lee un
  artículo. En el portal, lo que dice el video se lee a su lado: presionar una línea lo reproduce desde ahí.

### Cambios que rompen (0.48.0)

No se quita ni se renombra nada, pero hay valores nuevos donde antes la lista era cerrada:

- **Los avisos de contraste** de la marca, el widget y las páginas públicas (`contrastWarnings[].pair`) pueden valer
  `highlight/headerBackground` y `highlightInk/highlight`, y `field` puede terminar en `highlight`. Quien tenga la lista cerrada tiene
  que agregarlos.

Lo demás es aditivo: `colors.light.highlight` y `colors.dark.highlight` en la marca, `image` en un curso, y una operación para que
el cliente lea la imagen que se subió.

En el widget y la academia, `article-video-quality`, `article-video-subtitles` y `article-video-audio` son ahora líneas del menú del
engranaje y ya no listas desplegables: revisar los estilos propios que usen esos `::part`.

### Actualizar desde 0.47.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API).
- **Páginas abiertas:** quien tenga abiertos el panel, la academia o el widget tiene que recargar para ver los cambios. El navegador
  puede guardar el archivo anterior hasta cinco minutos.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.48.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.48.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.46.0 o antes:** vale además lo de [«Actualizar desde 0.46.0»](#actualizar-desde-0460).

**Volver a 0.47.0:** arranca sin restaurar el respaldo, y no muestra ni el destacado ni las imágenes de los cursos. **Las imágenes
subidas para un curso se borran a los siete días,** porque esa versión no sabe que se usan: guardar una copia. El destacado y los
dibujos elegidos se conservan.

### Limitaciones conocidas (0.48.0)

- Con más de doce cursos los dibujos se repiten, y antes también puede pasar. Se resuelve eligiendo otro.
- Un producto que hereda un destacado puede cambiarlo, pero no quitarlo.
- En un iPhone, a pantalla completa se ve el reproductor de Apple, sin el engranaje: la calidad y el audio se eligen antes.
- Siguen las [limitaciones de 0.47.0](#limitaciones-conocidas-0470).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.48.0` (`sha256:2e7807e0cd16c0a2ffc27e98b175e8dff31d04d009bd43eb04e642f1234e3b0f`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.48.0` (`sha256:5a9216531adbc8abd9d8ccdd0dd25932c1e833d17bf5a2ac6f6b9f16158bd965`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.48.0` (`sha256:72902e9009fa3aefbe113d6224ad9337bdd1f4903c1bb02db00d67504c654d50`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.48.0` |

## 0.47.0 — 2026-12-29

Publicada desde la etiqueta `v0.47.0` (commit `d3316558`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Cada artículo de la academia lleva ahora un video, que el cliente ve arriba de todo, con subtítulos y audio en cada idioma. Las
instalaciones pueden aceptar además archivos de Excel antiguos (`.xls`), solo si no tienen macros. Sin migraciones ni variables
obligatorias. El contrato de `/v1` es compatible, con [un cambio en cómo se guarda un artículo](#cambios-que-rompen-0470).

> **Si la instalación guarda videos,** agregar `GET` a la regla CORS del bucket antes de actualizar. Los pasos están en
> [«Actualizar desde 0.46.0»](#actualizar-desde-0460).

### Qué trae

- **Un video por artículo** ([ADR-0179](adr/0179-un-video-por-articulo.md)). Se sube en una tarjeta propia, arriba del texto, y es
  el mismo en todos los idiomas.
  - **El cliente lo ve primero,** con su portada, y debajo el título y el texto. No empieza solo.
  - **Es opcional.** Un artículo sin video se ve como antes.
- **Subtítulos en cada idioma** (ADR-0179 §5). Se suben en `.vtt` o `.srt`, se corrigen línea por línea en Dojo y se descargan.
- **Audio en cada idioma** (ADR-0179 §6). Se sube solo el audio, y el navegador lo une a la imagen. El cliente lo elige debajo del
  video, junto con los subtítulos y la calidad.
- **Subtítulos escritos por un servicio, opcional** (ADR-0179 §7). Con Amazon Transcribe conectado, «Generar» deja un borrador que
  una persona revisa. Viene apagado.
- **Imágenes que se mueven** (ADR-0179 §9). El texto de un artículo admite GIF y WebP animado de hasta 5 MB, con un botón para
  pausarlos.
- **Excel de antes de 2007** ([ADR-0180](adr/0180-excel-antiguo-sin-macros.md)). La instalación puede aceptar `.xls`. Tasuke Desk
  revisa cada uno, rechaza el que tiene macros o una contraseña y dice por qué. Viene apagado.
- **Qué es cada cosa en Dojo.** Las páginas de artículos, cursos y rutas lo explican en una línea.

**Seguridad:** hasta 0.46.0, un `.docx`, `.xlsx` o `.pptx` armado a propósito podía esconder que tenía macros y entrar como si no
las tuviera. Ahora se rechaza ([ADR-0049](adr/0049-adjuntos.md)).

### Cambios que rompen (0.47.0)

El contrato no cambia, pero una petición que antes servía ahora se rechaza. Solo afecta a quien guarde artículos por la API:

- **Guardar un artículo con un video dentro del texto responde 422.** El video va en `video`. Quien no lo menciona al guardar lo
  deja como estaba.

Lo demás es aditivo. `videos` sigue en el artículo, con el que muestra. `rejectedAttachments[].reason` de un mensaje puede valer
`MACROS`, y el rechazo de un `.xls` lleva `reason: "MACROS"`: quien tenga la lista cerrada tiene que agregarlo.

### Actualizar desde 0.46.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones. Respaldar antes.

**1. Si la instalación guarda videos, agregar `GET` a la regla CORS del bucket**
([Videos de los artículos](13-instalacion/03-configuracion.md#videos-de-los-artículos)). Con el módulo
`deploy/terraform/attachments-bucket`, volver a aplicarlo. Sin ese método todo funciona, menos sumar un audio a un video ya subido;
`doctor` lo avisa.

**2. Actualizar.**

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). No escribir en Dojo mientras dura: una réplica de 0.46.0 no
  conoce el video de un artículo, y si lo guarda, lo quita.
- **Páginas abiertas:** quien tenga abiertos el panel, la academia o el widget tiene que recargar para ver los videos. El navegador
  puede guardar el archivo anterior hasta cinco minutos.
- **Los videos que estaban dentro de un texto dejan de verse.** El artículo se sigue leyendo sin ellos. Para que vuelvan, subir uno
  en la tarjeta del artículo.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.47.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.47.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.45.0 o antes:** vale además lo de [«Actualizar desde 0.45.0»](#actualizar-desde-0450).

**3. Opcional, cuando todas las réplicas tengan esta versión:**

- **Aceptar `.xls`:** agregar `xls` a `ATTACHMENT_EXTRA_TYPES`. Una réplica anterior no arranca con ese valor.
- **Generar subtítulos:** seguir [«Subtítulos de los videos»](13-instalacion/03-configuracion.md#subtítulos-de-los-videos) en orden.
  **Primero va la política de AWS Organizations** que le impide a AWS usar los audios para mejorar su servicio. Tasuke Desk no puede
  ponerla ni comprobarla. Después van los permisos, y al final `ARTICLE_CAPTIONS_GENERATOR=transcribe` (en Helm,
  `api.articleVideos.captionsGenerator`).

**Volver a 0.46.0:** arranca sin restaurar el respaldo. Antes, quitar `xls` de `ATTACHMENT_EXTRA_TYPES`. Los videos subidos con 0.47.0
no se ven hasta actualizar otra vez, y guardar en 0.46.0 un artículo que lleva video se lo quita.

### Limitaciones conocidas (0.47.0)

- La imagen del video es una sola para todos los idiomas, y la portada no se puede elegir.
- Dojo corrige el texto de los subtítulos, no sus tiempos. El buscador no los lee.
- Generar subtítulos exige los videos en S3 de AWS.
- **Falta probar** Amazon Transcribe con un video real, también con el bucket cifrado con una clave propia; un video de 30 minutos,
  y Safari en el teléfono a pantalla completa.
- Un `.xls` que en realidad es una página HTML o un CSV, como los que exportan algunos sistemas, se rechaza.
- Siguen las [limitaciones de 0.46.0](#limitaciones-conocidas-0460).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.47.0` (`sha256:41a811a132514651d2d268efd6fd544d2312072878b418dcc64c281b2734db76`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.47.0` (`sha256:e58af3221e322a0de68037601d571d5a3c1eb69a98e41d98277ca2a2226f906c`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.47.0` (`sha256:aa93c1727cf764d03220d63f01b74918c318e876f45007235cba6e116c86640d`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.47.0` |

## 0.46.0 — 2026-12-29

Publicada desde la etiqueta `v0.46.0` (commit `b81d494f`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

La academia pasa a tener la forma de otras plataformas de aprendizaje: cursos con secciones, y rutas que juntan cursos. Antes de
empezar, el cliente ve cuánto dura un curso y para quién es. Sin migraciones ni variables nuevas. **Rompe en `/v1`:** lo que hasta
0.45.0 se llamaba «ruta» ahora es «curso».

> **Antes de actualizar,** comprobar que no haya rutas creadas con 0.45.0 o antes. No se convierten solas. Los pasos están en
> [«Actualizar desde 0.45.0»](#actualizar-desde-0450).

### Qué trae

- **Cursos con secciones** ([ADR-0177](adr/0177-cursos-secciones-y-rutas-de-cursos.md)). Un curso es una lista ordenada de
  artículos, lo que antes era una ruta. Se escribe en Tasuke Dojo › Cursos.
  - **Las secciones son opcionales:** hasta 20 por curso, cada una con su título. El cliente ve cuánto lleva de cada una.
  - **Nada bloquea.** El orden guía, y se puede abrir cualquier artículo.
- **Rutas que juntan cursos** (ADR-0177). Se arman en Tasuke Dojo › Rutas, con hasta 20 cursos del mismo producto.
  - **Un curso puede estar en varias rutas.** Completarlo una vez cuenta en todas.
  - **El certificado de una ruta es opcional,** y no depende del de sus cursos.
  - **«Rutas» aparece en la academia solo si hay una publicada.** «Avance de tu empresa» también las cuenta.
- **Cuánto dura y para quién es** ([ADR-0178](adr/0178-duracion-de-los-cursos-y-para-quien-son.md)).
  - **La duración se calcula sola,** con el texto y los videos. La tienen los artículos, los cursos y las rutas, también los ya
    publicados. No cuenta los exámenes.
  - **«Para quién es»** es una línea opcional que se escribe en el curso, en cada idioma. Informa: no esconde el curso a nadie.

### Cambios que rompen

En `/v1`, aceptados por el dueño del producto el 2026-12-28 (`.github/oasdiff/accepted-breaks-v0.45.0.txt`). El panel, el SDK, el
widget y la academia de esta versión ya los siguen. Solo tiene que cambiar quien llame a la API por su cuenta:

| Hasta 0.45.0 | Desde 0.46.0 |
|---|---|
| `/v1/knowledge/learning-paths` y `GET /v1/me/learning-paths/{id}`, con `articleIds` y `articles` | `/v1/knowledge/courses` y `GET /v1/me/courses/{id}` |
| — | `/v1/knowledge/learning-paths` y `GET /v1/me/learning-paths/{id}` son ahora las rutas de cursos: llevan `courseIds` y no tienen examen |
| `path` como `{kind}` en `/v1/knowledge/exams/{kind}/{id}` | `course` |
| `PATH` como `kind` de un examen, un certificado o un contenido de «Avance de tu empresa» | `COURSE`. En los dos últimos, `PATH` es una ruta de cursos |
| `paths` en `GET /v1/me/academy` | `courses` y `learningPaths` |
| `paths` y `pathCount` en `GET /v1/me/company-progress/people` y en `/people/{id}` | `courses` y `learningPaths`; `courseCount` y `learningPathCount` |

Los eventos `knowledge.learning-path-*` también cambian de sentido: los de un curso son `knowledge.course-*`.

Lo demás es aditivo: `sections` y `audience` en los cursos, y `minutes` en lo que lee el cliente y en las listas de Dojo.

### Actualizar desde 0.45.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

**1. Comprobar que no haya rutas de antes.** Con `mongosh`, sobre la base de la organización. Solo lee:

```js
db.learning_paths.countDocuments({})
db.exams.countDocuments({ kind: 'PATH' })
db.certificates.countDocuments({ kind: 'PATH' })
db.learning_progress.countDocuments({ 'paths.0': { $exists: true } })
```

Si las cuatro dan 0, seguir. **Si alguna da otro número, no actualizar:** esta versión leería esas rutas como rutas de cursos, y la
academia fallaría. Hace falta una migración que esta versión no trae.

**2. Actualizar.**

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.45.0 no conoce los cursos: crear el
  primero recién cuando termine.
- **Academias abiertas:** quien tenga la academia abierta mientras se actualiza tiene que recargar la página. El navegador puede
  guardar el archivo anterior hasta cinco minutos.
- **El avance de cada cliente se conserva.** Los artículos que ya completó cuentan en los cursos nuevos.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.46.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.46.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`).
- **Desde 0.44.0 o antes:** vale además lo de [«Actualizar desde 0.44.0»](#actualizar-desde-0440).
- **Volver a 0.45.0:** arranca sin restaurar el respaldo mientras nadie haya creado un curso o una ruta. Después, hay que
  restaurarlo.

### Limitaciones conocidas (0.46.0)

- Un examen es de un artículo o de un curso: no hay examen de una sección ni de una ruta.
- Una ruta no junta cursos de varios productos.
- «Avance de tu empresa» dice quién terminó. No dice quién falta.
- «Para quién es» está en los cursos, no en las rutas.
- **API:** quien cambie el idioma original de un curso sin enviar `audience` pierde esa línea.
- Siguen las [limitaciones de 0.45.0](#limitaciones-conocidas-0450).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.46.0` (`sha256:31d723d23914419b5624647ebc0844b0879714865fc4769f992e47a260bf220c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.46.0` (`sha256:293069bb84a09171c6e227a442174e6fa8c9e83a121183ce93819e3276980664`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.46.0` (`sha256:7a42e7e58629c22e816972cf0e7fa7aeb513e3bdc90ae65c1d89747f7f72ac86`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.46.0` |

## 0.45.0 — 2026-12-28

Publicada desde la etiqueta `v0.45.0` (commit `aa7f1b0f`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una empresa puede tener su academia en un dominio propio, sin programar el sitio: Tasuke Desk la sirve con su marca, y el cliente
entra con la cuenta que ya tiene en el producto. Viene apagada. Sin migraciones ni variables obligatorias, y compatible en `/v1`.

### Qué trae

- **Portal de la academia** ([ADR-0176](adr/0176-portal-de-la-academia.md), etapa 1). Es la misma academia que se incrusta en un
  producto, con el mismo avance, los mismos exámenes y los mismos certificados.
  - **De un producto o de un grupo.** Se configura en Tasuke Dojo › Configuración › Portal de la academia. El de un grupo, en la
    pestaña del mismo nombre del grupo.
  - **Con la marca de la empresa.** Se eligen el nombre, la bienvenida, el idioma y hasta tres enlaces; el logotipo y los colores
    salen de «Marca». Una vista previa lo muestra en computador y en teléfono antes de encenderlo.
  - **El cliente ve su ruta al lado,** con el paso que sigue y el certificado al final.
  - **Entra con la cuenta del producto.** Quien programa el producto crea una sola página, y la guía trae un
    [ejemplo para copiar](06-integraciones.md#portal-de-la-academia). La sesión dura 8 horas y abre solo la academia: nunca los
    tickets ni nada del equipo.
  - **Los enlaces a artículos de las respuestas llevan al portal** mientras está encendido, si el producto no guardó otra
    dirección para su academia.

**Correcciones**

- **Páginas de estado:** al darle a una página la dirección que otra dejó de mostrar, el panel dice antes de guardar qué página
  abre hoy ese enlace y que pasa a la nueva.
- **New Relic:** la indicación para enviar las entidades aclara que cada alerta tiene que tener una. Si falta, New Relic no guarda
  el cuerpo.
- **Instalación:** en un teléfono, un hallazgo del diagnóstico con una carpeta o una variable de nombre largo hacía la pantalla
  más ancha que la ventana.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.44.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables obligatorias. Respaldar
antes.

- **Docker Compose: copiar juntos el `Caddyfile` y el `compose.yaml` de esta versión.** El `Caddyfile` nuevo lee una variable que
  le pasa ese `compose.yaml`.
- **Kubernetes:** sin `academyPublicUrls`, el chart genera los mismos objetos que 0.44.0.
- **Colecciones nuevas:** al arrancar, la API crea las de los portales y sus sesiones. No toca las que ya existen.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.44.0 no conoce los portales y deja
  fallidos sus eventos, que no llegan a la auditoría. Configurar uno recién cuando termine la actualización.
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.45.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.45.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`). La academia incrustada en un
  producto se ve igual que en 0.44.0.
- **Desde 0.43.0 o antes:** vale además lo de [«Actualizar desde 0.43.0»](#actualizar-desde-0430).
- **Volver a 0.44.0:** arranca sin restaurar el respaldo. Los portales dejan de responder, y lo que se configuró queda guardado
  hasta volver a esta versión.

**Para empezar con un portal:**

1. Quien opera la instalación agrega el dominio, con su registro DNS y su certificado: `ACADEMY_PUBLIC_URLS`, o
   `academyPublicUrls` en el chart. Con un solo portal puede ser la dirección para clientes
   ([Configuración](13-instalacion/03-configuracion.md#dominios-para-los-portales-de-la-academia)).
2. Quien programa el producto crea la página que identifica al cliente, con el ejemplo de la guía.
3. En Tasuke Dojo, el administrador configura el portal, mira la vista previa y lo enciende.

### Limitaciones conocidas (0.45.0)

- **Pide un desarrollo chico en el producto.** Entrar con un código por correo no está, ni tiene fecha.
- **Una sesión sigue a una sola empresa,** la que nombró el producto al entrar.
- **Quien pierde el acceso al producto** puede seguir leyendo la academia hasta que venza su sesión: 8 horas como máximo.
- El portal tiene solo la academia: no muestra las consultas del cliente ni el botón de ayuda.
- Con varias organizaciones en una instalación, un portal no puede tener un dominio propio, así que no se puede encender.
- Siguen las [limitaciones de 0.44.0](#limitaciones-conocidas-0440).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.45.0` (`sha256:855fbd7f7e9d49b885260f06e1edf49cc870b7bd20e941fbc304373181cfe37c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.45.0` (`sha256:da12c629f7915f2aa7f4c008da2250da3f1c135ecdbea74c69f62f2b6ecea2f3`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.45.0` (`sha256:ad014c99545656a7dabb740693ae9fe09685d051cbc581529f815a490092a949`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.45.0` |

## 0.44.0 — 2026-12-28

Publicada desde la etiqueta `v0.44.0` (commit `94f3ed29`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El cliente puede agrandar el texto del widget y de la academia, y Shirase tiene a mano la configuración de la organización que
usa. Sin migraciones, variables nuevas ni cambios en `/v1`.

### Qué trae

- **Tamaño del texto en el widget y en la academia**
  ([ADR-0175](adr/0175-tamano-del-texto-del-widget-y-la-academia.md)). Dos botones, «A−» y «A+», pasan por cuatro tamaños: 100,
  115, 130 y 150 %.
  - **En el widget** se abren con «Aa», en la cabecera. **En la academia** están arriba en cada página.
  - **Crece solo el texto de Tasuke Desk,** no el del producto. El navegador recuerda el tamaño para todo el sitio.
  - **Se usan con el teclado,** y un lector de pantalla dice el tamaño nuevo.
- **La configuración de la organización, también en Shirase** ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §9).
  Quien administra la organización encuentra ahí «Productos», «Grupos», «Marca», «Páginas públicas», «Personas» y «Acceso». Son
  las mismas páginas de Desk, con los mismos permisos.

**Correcciones**

- **Páginas de estado:** una página rechazaba una dirección como «de otra página» aunque ninguna la mostrara. Era el final que
  guardaba una página con dominio propio. Ahora se le da a quien lo pide y, si otra página sí lo usa, el panel dice cuál.
- **New Relic:** el cuerpo que recomienda el panel nombra la política de alertas y no la entidad, que puede faltar.
- **Widget:** con el texto grande, el panel podía desplazarse entero y dejar su cabecera fuera de la vista.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.43.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables nuevas. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API).
- **Los archivos del widget y de la academia** de esta versión son `<api-url>/v1/widget/0.44.0/tasuke-widget.js` y
  `<api-url>/v1/widget/0.44.0/tasuke-academy.js` (con SRI, cambiar la dirección y el `integrity`). Un producto que usa los dos
  conviene que los cambie juntos: el tamaño elegido vale para ambos.
- **La cabecera del widget cambia:** suma el botón «Aa» y, en un panel angosto o con el texto grande, el logotipo se ve solo en
  el inicio. La academia suma una fila arriba. Un producto que les da estilo con `::part` conviene que lo revise.
- **New Relic ya conectado:** el cuerpo anterior sigue funcionando. Al cambiarlo por el nuevo, los servicios llegan con el nombre
  de la política, y hay que decir en Shirase, «Monitoreo», qué componentes afecta cada uno.
- **Desde 0.42.0 o antes:** vale además lo de [«Actualizar desde 0.42.0»](#actualizar-desde-0420).
- **Volver a 0.43.0:** arranca sin restaurar el respaldo. El texto vuelve a su tamaño normal.

### Limitaciones conocidas (0.44.0)

- Las páginas públicas (encuesta, formulario de datos, certificado y estado) no tienen los botones del tamaño del texto: ahí vale
  el del navegador.
- En la academia, a 320 px de ancho y con el texto al 150 %, alguna palabra larga se parte en dos líneas.
- Siguen las [limitaciones de 0.43.0](#limitaciones-conocidas-0430).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.44.0` (`sha256:7684fdef2c7f61b3a15bace3bcd934d78c2728e35b7c2f7c04ce70bbc3df6f8c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.44.0` (`sha256:baec0c1f89c1cea0fd0dd51c034427601937add0b0ca3884ff12a562da6a57a0`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.44.0` (`sha256:d2ed9d9bdf653a3169fe292490485a9a2b2a9dbbeca2c34acd10146f418c9954`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.44.0` |

## 0.43.0 — 2026-12-28

Publicada desde la etiqueta `v0.43.0` (commit `361b4672`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Cada sistema puede tener una página de estado pública. Cualquiera con el enlace ve, sin iniciar sesión, cómo está y qué se
informó en los últimos 90 días. Muestra lo que el equipo publica en Tasuke Shirase. Sin migraciones ni variables obligatorias;
`/v1` solo suma rutas y campos. **Nada se hace público hasta que el administrador de la organización enciende una página.**

### Qué trae

- **Páginas de estado públicas** ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §8), en Shirase, «Página de
  estado». Hay una por grupo de componentes y una general, y cada una se enciende aparte.
  - **Muestra** los componentes con su estado, los incidentes abiertos, las mantenciones por venir y lo que se cerró en los
    últimos 90 días.
  - **Un comunicado para algunas empresas nunca sale ahí.** La página de un sistema no nombra a otro, y la general nombra solo
    los que tienen la suya encendida.
  - **Antes de encender una,** el panel nombra cada componente que se hace público y deja ver cómo queda.
  - **Usa la marca de la organización,** en español o en inglés según el navegador. No tiene scripts ni cookies, y pide no
    aparecer en buscadores.
- **Los últimos 90 días, de dos formas.** Una lista por mes, o una barra por día y por componente, con la lista debajo. El
  administrador elige una para todas las páginas; el panel recomienda la barra mientras haya un monitoreo conectado.
- **Una dirección para cada página.** Termina en un nombre corto que se puede cambiar, y la anterior lleva a la nueva. También
  puede responder en un dominio de ese sistema, como `status.ventas.com`, o en uno compartido, si quien opera la instalación lo
  agrega ([Dominios para las páginas de estado](13-instalacion/03-configuracion.md#dominios-para-las-páginas-de-estado)).
- **Quien publica sabe quién lo leerá.** El diálogo para publicar nombra las páginas que mostrarán el comunicado, y
  «Componentes» dice qué se ve en una. Si uno para algunas empresas pasa a ser para todas, el panel avisa que cualquiera podrá
  leerlo.

### Cambios que rompen

Ninguno. `/v1` solo suma:

- **Rutas:** `GET /v1/public/status` y las direcciones que siguen a esa, donde responde cada página; `GET /v1/status-pages`,
  `PATCH /v1/status-pages/settings`, `PUT /v1/status-pages/{page}/switch`, `PUT /v1/status-pages/{page}/address` y
  `GET /v1/status-pages/{page}/preview`.
- **Campos:** `statusPages` en `GET /v1/bulletins/{id}`; y, en `GET /v1/service-components`, `onStatusPage` en cada grupo y
  `ungroupedOnStatusPage`.

### Actualizar desde 0.42.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables obligatorias. Respaldar
antes.

- **Docker Compose: copiar juntos el `Caddyfile` y el `compose.yaml` de esta versión.** Con el `Caddyfile` nuevo y el
  `compose.yaml` anterior, Caddy no arranca.
- **Kubernetes:** sin `statusPublicUrls`, el chart genera los mismos objetos que 0.42.0.
- **Colección nueva:** al arrancar, la API crea la de las páginas de estado. No toca las que ya existen.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.42.0 no conoce las páginas: responde que
  no existen y deja fallidos sus eventos, que no llegan a la auditoría. Encender una recién cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.43.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Lo que ve el cliente en el widget es lo mismo que en 0.42.0.
- **Desde 0.41.0 o antes:** vale además lo de [«Actualizar desde 0.41.0»](#actualizar-desde-0410).
- **Volver a 0.42.0:** arranca sin restaurar el respaldo. Las páginas dejan de responder, también en los enlaces ya enviados, y
  lo que se configuró queda guardado hasta volver a esta versión.

**Para empezar con una página de estado:**

1. En Shirase, «Componentes», lo que se quiere mostrar de un sistema tiene que estar en un mismo grupo.
2. Si la página va a tener un dominio propio, quien opera la instalación lo agrega antes: `STATUS_PUBLIC_URLS`, o
   `statusPublicUrls` en el chart, con su registro DNS y su certificado.
3. En «Página de estado», el administrador de la organización la enciende y copia el enlace para sus clientes.

### Limitaciones conocidas (0.43.0)

- **La página vive en la misma instalación.** Si se cae todo Tasuke Desk, también se cae: sirve para fallas parciales.
- **Cuenta lo que se informó, no lo que se midió.** No dice un porcentaje de disponibilidad.
- **El texto de un comunicado es uno.** Si afecta a varios sistemas, cada página nombra solo los componentes del suyo, pero el
  título y los mensajes son los mismos en todas.
- No avisa por correo a quien la sigue.
- Con varias organizaciones en una instalación, las páginas no pueden tener un dominio propio.
- Siguen las [limitaciones de 0.42.0](#limitaciones-conocidas-0420), salvo la de la página pública.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.43.0` (`sha256:9cf3402f2a339a14ba4cb58dda428484d69d80e33e4914f6cdf600cbb4e1c806`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.43.0` (`sha256:999356d1d35acc558919dbbe0a0fb422d14abfced33559c8b0972ae6b65b6c5f`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.43.0` (`sha256:82f0c238ce74adb5689c947f525c9f1e49e21aface6ffded79f26e6272410c44`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.43.0` |

## 0.42.0 — 2026-12-27

Publicada desde la etiqueta `v0.42.0` (commit `070376ef`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una herramienta de monitoreo puede avisar a Tasuke Shirase cuando algo falla. Shirase prepara el incidente en borrador y una
persona decide: una alerta nunca publica ni cierra nada. Sin migraciones ni variables nuevas. **Nada cambia hasta que el
administrador de la organización conecta una herramienta.**

### Qué trae

- **La conexión con el monitoreo** ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6): New Relic, Datadog, Grafana,
  Alertmanager o cualquier herramienta que pueda llamar a una dirección web
  ([Monitoreo](06-integraciones.md#monitoreo-tasuke-shirase)).
  - **Una conexión por herramienta,** no una por servicio. Una guía da la dirección, la clave y el mensaje listos para pegar, y
    avisa cuando llega la primera señal.
  - **La clave solo sirve para enviar señales.** Se muestra una vez y se puede cambiar sin perder alertas: la anterior sirve 24
    horas más, o se corta en el momento.
  - **La página de la conexión muestra las señales de los últimos 7 días:** qué hizo cada una, o por qué se ignoró.
- **Qué nota el cliente cuando falla un servicio.** En «Servicios», quien publica dice qué componentes afecta cada servicio del
  monitoreo. Los que nadie conocía aparecen solos, en «Sin componente». El nombre técnico nunca llega a un cliente.
- **El borrador que deja una alerta.** Llega con sus componentes, la hora en que empezó y un texto prudente. Falta lo que la
  alerta no sabe: si cada componente está «Con problemas» o «Caído».
  - **Quien publica se entera** en la campana, con un aviso con sonido en el panel y, si los activó, por mensaje directo de Slack.
  - **Una misma falla no llena la lista.** Las alertas que siguen se suman al incidente abierto, y repetir una señal no crea otro.
    Si igual llegó como varios borradores, se juntan en uno o se suman a un incidente publicado.
  - **Un borrador que nadie publicó se descarta solo** 24 horas después de que se recuperan todas sus alertas.
- **Un incidente publicado sigue a sus alertas.** Si una trae otro componente, la página lo sugiere, y una persona lo agrega o lo
  ignora. Cuando se recuperan todas, sugiere pasar a «En observación».
- **En el teléfono,** el borrador de una alerta se revisa en una sola pantalla.
- **Un borrador descartado queda guardado** en «Descartados», con quién lo hizo y cuándo. Hasta 0.41.0 se borraba.
- **Correcciones del panel.** Las páginas de Shirase dicen cuándo no pudieron leer algo, en vez de quedar cargando o de mostrar
  datos viejos. Un descarte rechazado porque el borrador había cambiado se puede repetir. Y en una lista de varias opciones, como
  la de la encuesta de satisfacción, un texto largo ya no queda escrito sobre lo que está al lado.

### Cambios que rompen

En `/v1`, aceptados por el dueño del producto el 2026-12-27. Los dos primeros están en
`.github/oasdiff/accepted-breaks-v0.41.0.txt`; el tercero no lo detecta la comparación. Una integración que valide estas
respuestas contra las de 0.41.0 tiene que aceptarlos:

- **Comunicados:** `createdBy` puede ser `null` en `GET /v1/bulletins`, `GET /v1/bulletins/closed` y `GET /v1/bulletins/{id}`:
  nadie escribió lo que preparó el monitoreo.
- **Avisos:** `GET /v1/me/account-notices` y `GET /v1/me/notifications` pueden devolver el tipo nuevo `INCIDENT_DRAFTED` en
  `kind`.
- **Borradores:** `PUT /v1/bulletins/{id}/draft` responde a un incidente sin título con el código `INVALID_BULLETIN_DATA`, en vez
  de `VALIDATION_FAILED`; las dos respuestas son 422. Y tanto esa ruta como `POST /v1/bulletins` aceptan un componente con
  `impact` en `null`: se pide al publicar.

Lo nuevo es aditivo:

- **Rutas:** las de `/v1/monitoring/connections` y `/v1/monitoring/services`; `POST /v1/monitoring/signals`;
  `GET /v1/bulletins/discarded`; `POST /v1/bulletins/{id}/joined-drafts`; y
  `PUT /v1/bulletins/{id}/ignored-components/{componentId}`.
- **Campos:** `alerts`, `discarded` y `untouched` en los comunicados; `discardedCount` en `GET /v1/bulletins`; e `incident`,
  opcional, en los avisos.

### Actualizar desde 0.41.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en el
chart ni en los archivos de Docker Compose. Respaldar antes.

- **Colecciones nuevas:** al arrancar, la API crea las del monitoreo, con sus índices. No agrega índices a las que ya existen.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.41.0 no conoce el monitoreo: deja
  fallidos sus tareas y sus eventos, y no puede leer un incidente que preparó una alerta. Conectar una herramienta recién
  cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.42.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Lo que ve el cliente es lo mismo que en 0.41.0.
- **Desde 0.40.0 o antes:** vale además lo de [«Actualizar desde 0.40.0»](#actualizar-desde-0400), sobre todo definir `lang` en
  cada producto.
- **Volver a 0.41.0:** arranca sin restaurar el respaldo mientras el monitoreo no haya preparado ningún incidente. Si preparó
  alguno, 0.41.0 no puede leerlo: la lista de Shirase responde con un error y, si se publicó, también los comunicados del
  widget. En ese caso, restaurar el respaldo.

**Para empezar con el monitoreo:**

1. En Shirase, «Monitoreo», el administrador de la organización elige «Conectar una herramienta» y sigue la guía. La
   herramienta tiene que poder llegar a la dirección de la API.
2. En «Servicios», quien publica dice qué componentes afecta cada servicio. También se puede decir después, en el borrador.
3. Cuando llega una alerta, su borrador espera en «Comunicados», en «Por revisar».

El recorrido completo está en
[Una alerta del monitoreo, de punta a punta](05-flujos.md#una-alerta-del-monitoreo-de-punta-a-punta-adr-0173-6-y-7).

### Limitaciones conocidas (0.42.0)

- Los mensajes de New Relic y de Datadog salen de su documentación, y falta probarlos con una cuenta real. Los de Alertmanager
  0.35.1 y Grafana 13.3.2 sí se probaron.
- El texto que prepara una alerta está en español.
- Una instalación cerrada solo recibe señales de su propia red.
- Siguen las [limitaciones de 0.41.0](#limitaciones-conocidas-0410), salvo la del monitoreo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.42.0` (`sha256:7f7040b7461c2d834709c6ed01f761b89947da1bd570880de5a0e61b192b0371`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.42.0` (`sha256:f274bc0b6a840efe0de42ca3b15284ebe988320617091927c81afa35520a7638`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.42.0` (`sha256:3279f4bab126c1c670ee424b929a4c405f1c3ae37dde0d0ca0021aa371858d1d`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.42.0` |

## 0.41.0 — 2026-12-27

Publicada desde la etiqueta `v0.41.0` (commit `dde27db9`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una organización puede avisar a sus clientes de incidentes y mantenciones en el widget, antes de que abran un ticket. Los
publica en Tasuke Shirase, la tercera aplicación del panel. Además, la academia puede estar en español y en inglés. Sin
migraciones ni variables nuevas. **Un producto en español que no define `lang` en el widget tiene que agregarlo:** sin él,
el widget ahora sigue el idioma del navegador.

### Qué trae

- **Tasuke Shirase, para avisar de incidentes y mantenciones** ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md)). Los
  clientes no ven ningún cambio hasta que alguien publica.
  - **En el widget,** el cliente ve el incidente en el inicio y al empezar una consulta, con su última actualización. Puede
    decir «Me pasa lo mismo» sin abrir un ticket, o escribir por ese problema. Una mantención se anuncia con su día y su
    horario, en la hora de quien la lee. Nada de esto impide abrir un ticket.
  - **Cada cliente ve solo lo suyo.** La organización define sus componentes, los agrupa por sistema y elige en qué widgets se
    ve cada grupo. Un comunicado puede ser solo para algunas empresas. Lo decide la API, no el widget.
  - **Un rol nuevo, «Publicador»,** de toda la organización. Los borradores los escribe también quien tiene un rol en Desk,
    salvo «Lector»; publican solo el Publicador y el administrador de la organización. Quien solo tiene ese rol nunca ve un
    ticket ([Roles y permisos](18-roles-y-permisos.md#tasuke-shirase)).
  - **Los tickets de un incidente, juntos.** Se vinculan desde el ticket o desde el incidente, y los que el cliente abre por
    ese problema ya nacen vinculados. Shirase dice cuántos tiene cada producto y a cuántas personas les pasa lo mismo. La
    mesa de ayuda les responde con una sola respuesta, también al resolverlo. Ninguna actualización responde ni cierra un
    ticket sola.
- **La academia en español y en inglés** ([ADR-0172](adr/0172-articulos-en-varios-idiomas.md)): los artículos, los exámenes y las
  rutas.
  - **Cada idioma se escribe y se publica por separado,** en pestañas del mismo artículo. Cuando cambia el original, la
    traducción queda «Por actualizar», y «Sigue al día» quita la marca si el cambio no la afecta.
  - **El cliente lee en el idioma que eligió,** si no en el que pasa el producto en `lang`, y si no en el de su navegador. Lo que
    no está en ese idioma se muestra en el original, con la marca «En español» o «En inglés».
  - **Completar un artículo o aprobar un examen vale para los dos idiomas.**
- **Tasuke Dojo tiene en su menú la configuración que comparte con Desk:** los temas, la marca, la identidad de clientes, los
  productos, las personas y el acceso, para quien ya los administraba.
- **Los temas se encuentran más rápido en Dojo.** Al lado de los artículos hay un árbol que se pliega y un buscador. Una
  búsqueda de artículos muestra cada uno una sola vez, en «Resultados».
- **Correcciones del panel.** En una lista larga, un nombre de varios renglones ya no queda escrito sobre el siguiente: pasaba
  en los temas de una respuesta rápida o de un artículo y en las etiquetas de un ticket o de una empresa. Los artículos
  archivados de un tema archivado vuelven a aparecer. Y una búsqueda de artículos ya no puede quedar vacía cuando varias
  personas buscan a la vez justo después de una publicación o de una actualización.

### Cambios que rompen

**El idioma del widget y de la academia.** Sin `lang`, siguen el idioma del navegador; hasta 0.40.0 eran siempre en español.
`lang="es"` lo conserva ([Widget para clientes](06-integraciones.md#widget-para-clientes)).

En `/v1`, aceptados por el dueño del producto el 2026-12-26 y el 2026-12-27
(`.github/oasdiff/accepted-breaks-v0.40.0.txt`). Una integración que valide estas respuestas contra las de 0.40.0 tiene que
aceptarlos:

- **Avisos:** `GET /v1/me/account-notices` y `GET /v1/me/notifications` pueden devolver el tipo nuevo `MAINTENANCE_DUE` en
  `kind`.
- **Historial:** `GET /v1/tickets/{id}/activity` puede devolver los hechos `BULLETIN_LINKED` y `BULLETIN_UNLINKED`.
- **Respuesta común:** `GET /v1/common-replies/{id}` y `POST /v1/common-replies/{id}/cancel` pueden devolver el grupo `BULLETIN`
  en `group`.

Lo nuevo es aditivo:

- **Rutas:** las de `/v1/bulletins`, `/v1/service-components`, `/v1/component-groups` y `/v1/me/bulletins`;
  `PUT /v1/tickets/{id}/bulletin`; `PUT` y `DELETE` de `/v1/agents/{id}/bulletin-publisher`; y las de
  `/v1/knowledge/articles/{id}/translations/{language}`.
- **Campos:** `bulletinId`, opcional al abrir un ticket y presente en su vista de agente; `bulletinPublisher`, opcional, en los
  agentes y en `GET /v1/me`; `maintenance`, opcional, en los avisos; y `language`, `languages` y `translations` en lo que la
  academia lee y guarda.
- **Filtros:** `bulletinId` en `GET /v1/tickets`, en sus conteos por estado y en la búsqueda; `language` en las lecturas de la
  academia; y `BULLETINS` en `application`, en `GET /v1/agents`.

### Actualizar desde 0.40.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en el
chart ni en los archivos de Docker Compose. Respaldar antes.

- **Antes de actualizar, definir `lang`** en cada producto que use el widget o la academia: `lang="es"` si está en español. Si
  carga el widget sin una versión en la dirección, el cambio le llega apenas se actualiza la API.
- **Índices nuevos:** al arrancar, la API crea uno en `tickets`, uno en `contacts` y dos en `articles`, además de las colecciones
  de Shirase.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.40.0 no conoce Shirase ni las
  traducciones: deja fallidos sus eventos, que no llegan a la auditoría, y sus tareas, como el aviso de la hora de una
  mantención. Publicar comunicados y traducir recién cuando termine la actualización.
- **Avisar a los agentes** que el selector del menú suma Shirase.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.41.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando, sin los comunicados ni los idiomas.
- **Desde 0.39.0 o antes:** vale además lo de [«Actualizar desde 0.39.0»](#actualizar-desde-0390).
- **Volver a 0.40.0:** arranca sin restaurar el respaldo. Shirase deja de responder y los clientes leen cada artículo en su
  idioma original. Los comunicados, los vínculos y las traducciones quedan guardados hasta volver a esta versión, con dos
  excepciones:
  - 0.40.0 guarda un examen sin sus traducciones: no editar los que estén traducidos;
  - las tareas de Shirase que venzan mientras tanto quedan fallidas y no se reintentan. Son el aviso de la hora de una
    mantención y el borrado, a los 90 días, de quién dijo «Me pasa lo mismo».

**Para empezar con Shirase:**

1. En «Personas», el administrador de la organización da el rol «Publicador».
2. En Shirase, «Componentes», define lo que puede fallar, con el nombre que usa el cliente, y elige en qué widgets se ve.
3. Cuando algo falle, quien publica escribe el incidente. Antes de publicarlo ve qué widgets lo van a mostrar.

El recorrido completo está en [Un incidente, de punta a punta](05-flujos.md#un-incidente-de-punta-a-punta-adr-0173).

### Limitaciones conocidas (0.41.0)

- Un comunicado se ve en el widget y en el panel. No sale por correo ni por Slack, no tiene una página pública y no se conecta
  con una herramienta de monitoreo: siempre lo publica una persona.
- Un comunicado está en un solo idioma.
- Si Tasuke Desk tampoco responde, los clientes no pueden leer los comunicados.
- Las traducciones las escribe una persona. Los idiomas son dos, español e inglés, y los nombres de los temas y de la academia
  siguen en uno solo.
- El selector de idioma del artículo todavía no se probó en Safari.
- Siguen las [limitaciones de 0.40.0](#limitaciones-conocidas-0400), salvo la de las traducciones.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.41.0` (`sha256:001b07e6aaad128f743d2466d0142e242790d97cfc4e41306e5cb78c736b23ec`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.41.0` (`sha256:4320099e71db8f43d3609a69d9ff6068409016112c6e8eb4540e7866df71215f`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.41.0` (`sha256:5ecf633d4ea4f4fab306b3604199374dcd434c56fc01d65ffd0e9492eea28fcb`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.41.0` |

## 0.40.0 — 2026-12-26

Publicada desde la etiqueta `v0.40.0` (commit `2caa0e7a`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Los productos pueden ofrecer a sus clientes una academia: artículos que el widget sugiere antes de abrir un ticket, rutas de
aprendizaje, exámenes y certificados. El equipo la escribe en Tasuke Dojo, una segunda aplicación del panel. Además, las
bandejas cargan más al desplazarse. Sin migraciones ni variables obligatorias; `/v1` solo suma rutas y campos.

### Qué trae

- **Academia para clientes** ([ADR-0170](adr/0170-academia-para-clientes.md)). Los clientes no ven ningún cambio hasta que el
  equipo publica artículos y el producto los muestra, en el widget o en una página propia.
  - **Tasuke Dojo** es donde escribe el equipo; un selector en el menú pasa de Desk a Dojo. Un artículo se escribe sobre la
    misma hoja que leerá el cliente. Lleva temas, tablas, avisos, imágenes y videos, y tiene un borrador aparte de lo
    publicado, versiones, una persona a cargo y una fecha de revisión.
  - **Dos roles propios:** «Autor» escribe y «Editor» publica. Quien solo tiene uno de ellos nunca ve un ticket
    ([Roles y permisos](18-roles-y-permisos.md#tasuke-dojo)).
  - **Artículos sugeridos en «Nueva consulta»:** hasta tres, por el tema elegido y por lo que el cliente escribe. Nunca
    bloquean «Enviar consulta», y lo que el cliente no envía no se guarda.
  - **La academia dentro del producto,** con `<tasuke-academy>`: los artículos por tema, un buscador y rutas que los ordenan y
    guardan el avance de cada cliente.
  - **Exámenes y certificados,** opcionales. El examen se responde de a una pregunta, con un repaso antes de enviarlo. El
    certificado se ve como uno impreso, con el logotipo y los colores del producto, y su administrador elige el encabezado,
    el marco, la medalla, el título y la firma. Puede tener un enlace público, si lo permiten el producto y la persona: ahí
    lleva un código QR que abre su página, para comprobar que es auténtico.
  - **Avance por empresa:** quien sigue la capacitación de su empresa ve qué completó o aprobó su gente, y cuándo. Nunca la
    nota ni los intentos.
  - **En Desk,** el agente ve junto al ticket qué artículos abrió el cliente en las 24 horas anteriores, y en su ficha de
    Contactos, los últimos que abrió y si le sirvieron. En una respuesta puede enlazar uno con «Insertar artículo».
  - **Indicadores:** los editores ven qué escribir, los temas que reciben tickets y no tienen artículo, y qué mejorar, los
    artículos que no resuelven, terminan en un ticket o hay que revisar. También, cuántas veces se mostró, se abrió y sirvió
    cada uno.
  - **Datos personales:** quien abre un artículo aparece en los Contactos del producto, y su administrador puede borrar desde
    ahí todo lo que la academia guarda de esa persona.
- **Las bandejas cargan más al desplazarse** ([ADR-0171](adr/0171-las-bandejas-cargan-mas-al-desplazarse.md)). La bandeja, las
  derivaciones, el triage y cada columna del kanban ya no tienen un botón para ver más. La actualización de cada 30 segundos
  conserva todas las filas en pantalla; antes cortaba la lista en 150.
- **«Agentes» ahora se llama «Personas».** Cada persona aparece con todos sus roles, los de Desk y los de Dojo, y se busca por
  nombre, por aplicación y por producto.
- **Los correos se procesan sin releer la base.** Cada correo recibido leía todos los mensajes de la organización, y cada
  mensaje en un hilo de Slack, los hilos de su canal. Ahora usan los índices que ya existían.
- **Correcciones del panel.** En el teléfono, el editor de respuestas se ajusta al ancho y los botones de sus paneles ya no se
  superponen. Después de elegir en su menú «⋯» se sigue escribiendo en el texto. Y un diálogo que se vuelve a abrir enseguida
  ya no se cierra solo.

### Cambios que rompen

Ninguno. `/v1` solo suma:

- **Rutas:** las de `/v1/knowledge` (Tasuke Dojo) y las de `/v1/me` que usan el widget y la academia;
  `GET /v1/public/certificates/{code}`, `GET /v1/widget/tasuke-academy.js` y su dirección con versión,
  `GET /v1/tickets/topic-counts`, `POST /v1/agents/search`, y `PUT` y `DELETE` de
  `/v1/agents/{id}/knowledge-roles/{productId}`.
- **Campos:** `knowledgeMemberships`, opcional, en los agentes y en `GET /v1/me`; `suggestsArticles` en `GET /v1/me/form`; y lo
  que la academia tiene de un producto o de un tema, en los conteos previos a eliminarlos.
- **Un filtro:** `application` en `GET /v1/agents`.

### Actualizar desde 0.39.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni variables obligatorias.

- **Docker Compose: copiar juntos el `Caddyfile` y el `compose.yaml` de esta versión.** Con el `Caddyfile` nuevo y el
  `compose.yaml` anterior, Caddy no arranca.
- **Kubernetes:** mientras no se use nada de lo opcional, el chart genera los mismos objetos que 0.39.0.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.39.0 no conoce la academia y deja
  fallidos sus eventos, que no llegan a la auditoría: dar los roles de Dojo y escribir artículos recién cuando termine la
  actualización.
- **Avisar a los agentes** que el menú tiene un selector nuevo, Desk y Dojo, y que las bandejas cargan más al bajar.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.40.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando, sin las sugerencias.
- **Desde 0.38.0 o antes:** vale además lo de [«Actualizar desde 0.38.0»](#actualizar-desde-0380).
- **Volver a 0.39.0:** arranca sin restaurar el respaldo. Tasuke Dojo, la academia y los enlaces de los certificados dejan de
  responder, y sus datos quedan guardados hasta volver a esta versión. Mientras tanto, no eliminar productos: lo que la
  academia tiene de ellos quedaría en la base.

**Para empezar con la academia:**

1. En «Personas», el administrador de la organización da los roles «Autor» y «Editor».
2. En Tasuke Dojo, el equipo escribe y publica los artículos.
3. En la Configuración de Dojo, el administrador del producto enciende «Sugerir artículos en el widget».
4. Si el producto va a tener una página para la academia, agrega ahí `<tasuke-academy>`
   ([Widget para clientes](06-integraciones.md#widget-para-clientes)). Su administrador guarda el nombre, sin el que no se
   emiten certificados, y la dirección, que habilita «Insertar artículo».

**Lo opcional que hay que preparar antes:**

| Función | Qué necesita |
|---|---|
| Videos en los artículos | Un bucket S3 privado, o compatible, con una regla CORS: `ARTICLE_VIDEO_*`, o `api.articleVideos` en el chart ([Videos de los artículos](13-instalacion/03-configuracion.md#videos-de-los-artículos)) |
| Una dirección propia para los certificados públicos | Un nombre DNS y su certificado TLS: `CUSTOMER_PUBLIC_URL`, o `customerPublicUrl` en el chart. Definirla antes de encender «Certificados con enlace público», porque un enlace ya compartido no se corrige ([Dirección para clientes](13-instalacion/03-configuracion.md#dirección-para-clientes)) |
| Avance por empresa | `companyScope: true` en el token de quien sigue la capacitación, su empresa registrada en Tasuke Desk y «Las empresas ven el avance de su gente» encendido |

### Limitaciones conocidas (0.40.0)

- La academia es para clientes con una cuenta en el producto. No tiene páginas públicas de artículos, traducciones ni
  artículos solo para algunas empresas.
- Los videos los convierte el navegador de quien los sube, hasta 1080p. Se probó solo en Linux: Chrome puede, si el sonido ya
  es AAC, y Firefox no, y el editor lo dice.
- No se probó todavía cómo muestra LinkedIn el enlace de un certificado.
- «Avance de tu empresa» nombra solo a quien completó o aprobó algo, así que no dice quién falta. Quien cambia a una empresa
  que no está registrada en Tasuke Desk sigue en la lista de la anterior.
- Siguen las [limitaciones de 0.39.0](#limitaciones-conocidas-0390).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.40.0` (`sha256:b978ddeb76b732909ef568b5fce82234353885f46e9a39539f580166c7d7f5bc`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.40.0` (`sha256:7a5292a47f67dda822a4f93a88b01adf4a293bd950979f84dd64e2e5f01652fc`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.40.0` (`sha256:f578c6802dc71535ade55217c65daaf944312ed4cad4038c0b61cad38416017f`) |
| Archivos del widget y de la academia | `tasuke-widget.js` y `tasuke-academy.js`, cada uno con su `.sha384` y su `.map`, adjuntos a la GitHub Release `v0.40.0` |

## 0.39.0 — 2026-12-24

Publicada desde la etiqueta `v0.39.0` (commit `bcaa254d`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El historial que trae un correo se lee como una conversación dentro del ticket, entran las imágenes que se rechazaban por su
nombre o su formato, y la pausa del SLA en espera interna alcanza a los tickets abiertos. Sin migraciones, sin variables nuevas
y sin cambios en el chart; `/v1` solo suma un campo opcional.

### Qué trae

- **Historial del correo como conversación** ([ADR-0167](adr/0167-historial-del-correo-como-conversacion.md)). Cuando un
  correo trae una cadena anterior, el ticket la muestra en «Historial del correo», mensaje por mensaje, con su autor y su
  fecha. Reconoce los formatos de Gmail, Apple Mail, Thunderbird y Outlook, en español, inglés, portugués, francés y alemán.
  - **Los mensajes citados no son mensajes del ticket:** no crean contactos ni cuentan en las métricas. Sus autores y fechas
    vienen del texto del correo, sin verificar, y la sección lo dice.
  - **La cadena de Outlook ya no queda escondida detrás de «Firma»,** y Slack deja de recibirla cuando el correo es una
    respuesta. Lo que un correo reenvía sigue saliendo como antes.
- **Imágenes estándar** ([ADR-0166](adr/0166-imagenes-estandar-por-su-contenido.md)).
  - Una imagen permitida se acepta aunque su nombre diga otro formato de imagen: un JPEG llamado `image.png` se guarda como
    `image.jpg`.
  - Entran BMP, TIFF y AVIF. BMP y AVIF se ven en el panel; TIFF se descarga. SVG sigue sin permitirse.
  - Las imágenes que Outlook pega en el texto se ven en su lugar, en vez de `[cid:…]`.
- **La pausa del SLA en espera interna alcanza a los tickets abiertos**
  ([ADR-0168](adr/0168-la-pausa-en-espera-interna-alcanza-los-tickets-abiertos.md)). Al activar «Pausar en espera interna», los
  tickets abiertos recuperan el tiempo que ya pasaron en ese estado. Al desactivarla, sus relojes vuelven a correr desde ese
  momento. Los tickets resueltos no cambian.
- **Un correo armado para trabar la lectura ya no detiene la API.** Uno con decenas de miles de espacios o de líneas vacías la
  ocupaba durante minutos; ahora, unos segundos, y el mensaje conserva su texto completo.

### Cambios que rompen

Ninguno. En `/v1`, `email` suma `quotedMessages`, opcional, en los mensajes que ve un agente.

### Actualizar desde 0.38.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, migraciones ni cambios en
el chart.

- **Actualización progresiva:** sirve (`rolling`).
- **Si un producto ya tenía activada «Pausar en espera interna»,** desactivarla, guardar, volver a activarla y guardar, cuando
  todas las réplicas tengan esta versión. Solo así la pausa alcanza a sus tickets abiertos.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.39.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando, sin los formatos de imagen nuevos.
- **Desde 0.35.0 o antes:** vale además lo de [«Actualizar desde 0.35.0»](#actualizar-desde-0350).
- **Volver a 0.38.0:** los correos vuelven a mostrarse con la cita plegada. Un BMP, TIFF o AVIF ya guardado tiene un tipo que
  esa versión no conoce y puede no descargarse hasta volver a esta.

### Limitaciones conocidas (0.39.0)

- El historial y las imágenes solo cambian en lo que llega desde esta versión. Un archivo rechazado antes no se guardó: hay
  que pedirlo de nuevo.
- Una cita con respuestas entre sus líneas, sin autor o en un formato desconocido se ve como antes, sin separar.
- Un ticket resuelto cuando se activa la pausa, y que se reabre después, no recupera el tiempo hasta el siguiente cambio del
  SLA de su producto.
- Un ticket importado, o con un historial de estados incompleto, no recupera tiempo: solo se pausa desde ese momento.
- Un ticket con el SLA suspendido por un tiempo puede recuperar menos del que pasó en espera interna.
- Siguen las [limitaciones de 0.38.0](#limitaciones-conocidas-0380).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.39.0` (`sha256:4a5ba0f1f69206796a28aceaaae569c7bc960f7a053e71cf0fb8b23aa0850918`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.39.0` (`sha256:1c57cd5dcc0447e99c59bdc6ffa642c1564590e42599f92986d3375f0ca5cb04`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.39.0` (`sha256:596b6eef9093f4b6b36ce481019a67228782fe2fd1e5197c4d0a44c0bcf78891`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.39.0` |

## 0.38.0 — 2026-12-24

Publicada desde la etiqueta `v0.38.0` (commit `e96f27c6`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Otro sistema puede leer con una API key qué se resolvió cada día en un producto, por tema, por etiqueta y contra el SLA. Sin
migraciones, sin variables nuevas y sin cambios en el chart; `/v1` solo suma una ruta y el widget no cambia.

### Qué trae

- **Indicadores de resolución por tema para un servidor**
  ([ADR-0165](adr/0165-indicadores-de-resolucion-por-tema-para-un-servidor.md)).
  `GET /v1/resolution-indicators?date=AAAA-MM-DD`, con una API key que tenga «Leer métricas» (`analytics:read`), responde,
  en total y por tema, los conteos de los tickets del producto de esa clave que se resolvieron por primera vez en un día
  terminado:
  - **Resueltos,** sin los descartados ni los importados.
  - **A tiempo y vencidos,** según el SLA de resolución de cada ticket.
  - **Tiempo en cada categoría de estado** hasta resolverse, en segundos corridos.
- **Quien consulta elige qué contar.** `tag` (repetible, hasta 20 nombres exactos) deja solo los tickets con alguna de esas
  etiquetas, y `excludeRequestsTo` deja fuera los que abrieron una solicitud interna a ese producto.
- **Conteos, ids y nombres de tema:** nunca el contenido de un ticket ni datos de personas.

### Cambios que rompen

Ninguno. `/v1` solo suma `GET /v1/resolution-indicators`. Una clave que ya tenga `analytics:read` puede leer también estos
indicadores de su producto desde esta versión, con los nombres de sus temas.

### Actualizar desde 0.37.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, migraciones ni cambios en
el chart.

- **Actualización progresiva:** sirve (`rolling`). Mientras conviven las dos versiones, una API 0.37.0 responde 404 a la
  ruta nueva.
- **Para usar los indicadores,** sirve una API key del producto con «Leer métricas». Conviene empezar cuando todas las
  réplicas tengan esta versión, y pedir solo días terminados en la zona horaria del producto.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.38.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando igual.
- **Desde 0.35.0 o antes:** vale además lo de [«Actualizar desde 0.35.0»](#actualizar-desde-0350).
- **Volver a 0.37.0:** sin pasos especiales. La ruta nueva deja de existir.

### Limitaciones conocidas (0.38.0)

- Las etiquetas, el tema, el descarte y el SLA son los que el ticket tiene ahora, así que los conteos de un día pasado pueden
  cambiar. Conviene volver a pedir los últimos días.
- Un ticket sin SLA de resolución, con el SLA suspendido, o reabierto sin haber vencido cuenta como resuelto, pero no como a
  tiempo ni como vencido.
- Un ticket reabierto que pasa su plazo cuenta como vencido desde el siguiente cambio de su reloj, por ejemplo al resolverlo
  de nuevo.
- Si se renombra una etiqueta, la consulta que usa el nombre anterior se rechaza (`RESOLUTION_TAG_NOT_FOUND`) en lugar de
  responder cero.
- Siguen las [limitaciones de 0.37.0](#limitaciones-conocidas-0370).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.38.0` (`sha256:9758b5ce1368da39f3035b5c43872fe0d998801891092921af8d88c420e6b690`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.38.0` (`sha256:fee3125ea98d67bc964b627ac39aabac5ce5c2042e4cbd6c5aa0f6d921e356f0`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.38.0` (`sha256:345ccd79223ba5f5922a8593c33797705546fd30187e60a1e8f7f0461f4c789d`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.38.0` |

## 0.37.0 — 2026-12-23

Publicada desde la etiqueta `v0.37.0` (commit `407d36ba`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Otro sistema puede leer con una API key los indicadores de soporte de un producto, un día a la vez y sin contenido de los
tickets. Sin migraciones, sin variables nuevas y sin cambios en el chart; `/v1` solo suma una ruta y el widget no cambia.

### Qué trae

- **Indicadores de soporte para un servidor** ([ADR-0164](adr/0164-indicadores-de-soporte-para-un-servidor.md)).
  `GET /v1/support-indicators?date=AAAA-MM-DD`, con una API key que tenga «Leer métricas» (`analytics:read`), responde los
  conteos de un día terminado del producto de esa clave:
  - **Tickets creados y backlog,** con los que ya tienen más de cierta antigüedad aparte.
  - **Resoluciones de la mesa de ayuda, de las derivaciones y de las solicitudes internas,** y cuántas tardaron menos que el
    objetivo, en horas corridas. Las solicitudes internas vienen además por producto de destino.
  - **Encuestas de satisfacción** enviadas ese día, respondidas y positivas.
- **Cada empresa elige sus objetivos.** `targetHours` (24 por defecto) y `olderThanDays` (7 por defecto) se piden en la
  consulta, y la respuesta repite los que usó.
- **Conteos, nunca porcentajes:** así quien consulta puede sumar varios días y calcular el porcentaje al final.

### Cambios que rompen

Ninguno. `/v1` solo suma `GET /v1/support-indicators`. El alcance `analytics:read` ya existía, pero ninguna ruta lo aceptaba:
una clave que ya lo tenga puede leer los indicadores de su producto desde esta versión.

### Actualizar desde 0.36.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, migraciones ni cambios en
el chart.

- **Actualización progresiva:** sirve (`rolling`). Mientras conviven las dos versiones, una API 0.36.0 responde 404 a la
  ruta nueva.
- **Para usar los indicadores,** crear una API key del producto con «Leer métricas» cuando todas las réplicas tengan esta
  versión, y pedir solo días terminados en la zona horaria del producto.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.37.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando igual.
- **Desde 0.35.0 o antes:** vale además lo de [«Actualizar desde 0.35.0»](#actualizar-desde-0350).
- **Volver a 0.36.0:** sin pasos especiales. La ruta nueva deja de existir.

### Limitaciones conocidas (0.37.0)

- Los días anteriores a una importación de tickets no son fiables: esos tickets no traen todas las fechas de origen.
- Los conteos de un día pasado pueden cambiar un poco, por ejemplo cuando un cliente responde una encuesta. Conviene volver a
  pedir los últimos días.
- Un día con más de 20 000 tickets se rechaza (`SUPPORT_DAY_TOO_LARGE`) en lugar de responder un conteo parcial.
- Siguen las [limitaciones de 0.36.0](#limitaciones-conocidas-0360).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.37.0` (`sha256:19428b6aeb5d82594ad90b0aa7c358adbd03c5f257bf662b494b58b562c12805`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.37.0` (`sha256:d05bd44a6ef9aa40f298e2050e56ebb1df2c79ca7acd5b6512cd8437fc869cc3`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.37.0` (`sha256:39e19c28799feccad2c58e4916415a591b86fdf00792fbac6ea350424067b3b1`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.37.0` |

## 0.36.0 — 2026-12-22

Publicada desde la etiqueta `v0.36.0` (commit `e6ca1171`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El logotipo y los colores se cargan una sola vez, en «Marca», y los usan el widget, la encuesta de satisfacción y el
formulario de los datos que faltan. Las dos páginas tienen un diseño nuevo que se puede configurar, y el cliente puede
corregir lo que envió. La instalación puede aceptar archivos de clientes de hasta 50 MB y de Microsoft Project. Trae dos
migraciones por organización; `/v1` solo suma rutas. Una variable nueva, opcional, y sin cambios en el chart.

### Qué trae

- **Marca de la organización y de cada producto** ([ADR-0163](adr/0163-marca-y-paginas-publicas.md) §1 a §4).
  - **Una entrada nueva en el menú,** «Marca», con el logotipo, los colores y el radio de los bordes. Un producto hereda de la
    organización lo que no personalice, y cada valor dice de dónde viene.
  - **«Widget» conserva sus ajustes** y muestra qué marca usa. Todavía puede tener colores o un logotipo propios.
  - La marca no cambia el aspecto del panel ni de los correos.
- **Páginas públicas configurables** (ADR-0163 §5). «Páginas públicas», junto a «Marca», define el encabezado, el fondo, el
  tema, la calificación con caras o números y los textos en español y en inglés, con una vista previa en computador y
  teléfono.
- **La encuesta de satisfacción, rediseñada** (ADR-0163 §7). Usa la marca del producto, nombra los extremos de la escala,
  distingue mejor la opción elegida, pide los motivos en la misma pantalla y confirma el envío con una marca verde y el
  plazo para cambiar la respuesta. Ahora envía las mismas cabeceras de seguridad que el formulario.
- **El formulario de los datos que faltan** (ADR-0163 §8 y §9).
  - **Dice hasta cuándo sirve el enlace,** al abrirlo y al terminar, y confirma con una marca verde.
  - **El cliente puede agregar archivos** mientras el campo tenga lugar, y **reemplazar** lo que respondió desde ese enlace si
    nadie lo cambió después. La página nunca muestra lo enviado.
  - **Con archivos,** los lista con su tamaño, permite quitarlos, avisa si uno supera el límite y muestra el progreso. Sin
    JavaScript funciona igual, sin esas ayudas.
  - **El historial del ticket** distingue lo que el cliente completó, lo que reemplazó y los archivos que agregó. Un archivo
    reemplazado sigue en el ticket para el agente.
- **Archivos más grandes de los clientes** ([ADR-0162](adr/0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md)).
  Con `ATTACHMENT_MAX_CUSTOMER_BYTES`, la instalación acepta más de 10 MB por archivo en el correo, el widget y el
  formulario. Los límites de los agentes y de las respuestas no cambian.
- **Archivos de Microsoft Project** (ADR-0162 §2). `ATTACHMENT_EXTRA_TYPES` acepta `mpp`. Pueden llevar macros, por eso cada
  instalación decide.
- **El widget usa los límites y los tipos de la instalación** (ADR-0162 §3). Antes tenía una copia de los valores
  predeterminados y rechazaba los tipos agregados, como `zip`.
- **Topes para los archivos de los clientes.** Rigen siempre, sin configurar nada:
  - Cada réplica de la API recibe a la vez hasta 100 MB de archivos del widget y del formulario. Los que no entran esperan
    hasta 30 segundos; después se le pide al cliente que lo intente de nuevo (ADR-0162 §4).
  - Los archivos que un cliente da a los campos de un ticket después de abrirlo, contando los que reemplazó o quitó, llegan
    como mucho a cuatro veces la cuota de los campos: 40 archivos y 100 MB por defecto (ADR-0163 §8).

### Cambios que rompen

Ninguno. `/v1` solo suma rutas:

- `GET` y `PUT` de `/v1/installation/brand`, `/v1/installation/public-pages`, `/v1/products/{productId}/brand` y
  `/v1/products/{productId}/public-pages`, y `GET`, `PUT` y `DELETE` de `logos/{theme}` en cada una.
- `GET /v1/me/attachments/rules`: los límites y los tipos de archivo para el cliente.
- Las rutas `widget-appearance` conservan su forma y siguen cambiando solo el widget. Tras la migración, los colores, el
  radio y el logotipo que tenían figuran como heredados de la marca; el resultado es el mismo.

### Actualizar desde 0.35.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables obligatorias ni cambios en el
chart. Respaldar antes.

- **No editar la apariencia durante la actualización.** Un cambio que guarde una réplica de 0.35.0 después de la migración se
  pierde. Si reemplaza o quita un logotipo, además borra el archivo que usa la marca, y hay que subirlo de nuevo.
- **Dos migraciones,** hacia adelante e idempotentes, en cada base de organización: `2026-12-22-001-brand` copia los
  colores, el radio y el logotipo del widget a la marca, y `2026-12-22-002-public-pages-theme` copia su tema a las páginas
  públicas. El widget se ve igual que antes. Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API las aplica al
  arrancar; con `false`, correr `migrate` primero.
- **La encuesta y el formulario cambian de aspecto en todos los productos** al actualizar, sin configurar nada. Conviene
  revisarlos en «Páginas públicas».
- **Actualización progresiva:** sirve (`rolling`). Mientras conviven las dos versiones, «Marca» y «Páginas públicas» pueden
  mostrar un error si las atiende una API 0.35.0.
- **Para aceptar archivos de 35 MB,** opcional, cuando todas las réplicas tengan esta versión:
  1. Dar a la API al menos 1,5 GiB de memoria (`api.resources.limits.memory`).
  2. Definir `ATTACHMENT_MAX_CUSTOMER_BYTES=36700160`. El máximo es 50 MB.
  3. Revisar que el proxy delante de la API acepte envíos de ese tamaño.
- **Para aceptar archivos de Project,** agregar `mpp` a `ATTACHMENT_EXTRA_TYPES` cuando todas las réplicas tengan esta
  versión: una anterior no conoce ese tipo.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.36.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Un widget anterior sigue funcionando y toma la marca, pero aplica los límites de archivos
  predeterminados.
- **Desde 0.34.0 o antes:** vale además lo de [«Actualizar desde 0.34.0»](#actualizar-desde-0340).
- **Volver a 0.35.0:** por las migraciones, 0.35.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es restaurar
  el respaldo. Con `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual y muestra la apariencia que había antes de actualizar.
  Quitar antes `mpp` de `ATTACHMENT_EXTRA_TYPES`.

### Limitaciones conocidas (0.36.0)

- Un grupo de productos conserva su propia apariencia y no tiene una marca aparte.
- Lo que un cliente respondió antes de esta versión no se puede reemplazar desde el enlace: solo lo que envíe desde ahora.
- Un correo que ya se procesó no se vuelve a leer: un archivo rechazado antes por su tamaño o su tipo se busca en la casilla.
- Siguen las [limitaciones de 0.35.0](#limitaciones-conocidas-0350).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.36.0` (`sha256:f5dd13a49db7163598ef972f8d1b97c8b9aa77f879431bf7a1125bb54a76dd3b`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.36.0` (`sha256:5824897dc1741a17802193cdf2e98b2a33908a4c6ecf7cc4098c52e1f0ca1078`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.36.0` (`sha256:0d1cc61a0d1975dfaa428e979c58cf0185b09ca01361c8f5bc2eaf3bb690d194`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.36.0` |

## 0.35.0 — 2026-12-21

Publicada desde la etiqueta `v0.35.0` (commit `41230f69`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Las dos pantallas de derivaciones toman el diseño de la bandeja y suman «Vencidas» y «En riesgo», la bandeja y las
derivaciones se ordenan por cualquier columna, y el ticket ampliado conserva su número y su sello en la barra. Trae una
migración por organización; `/v1` suma parámetros opcionales y el widget no cambia. Sin variables nuevas ni cambios en
el chart.

### Qué trae

- **Las derivaciones, con el diseño de la bandeja**
  ([ADR-0161](adr/0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md)).
  - **Abren en «Abiertas».** «Derivaciones» y «Mis derivaciones» tienen una pestaña por estado, con su conteo salvo en
    «Resuelta» y «Devuelta».
  - **Lo que apura, a la vista.** «Vencidas» y «En riesgo» muestran cuántas derivaciones hay. En la cola de un equipo,
    «Asignadas a mí» reemplaza al selector «Asignada a»; en «Mis derivaciones», «Asignadas a mí» y «Derivé yo»
    reemplazan a las vistas y se excluyen entre sí.
  - **Cada dato en su columna.** La fila muestra la prioridad, el asunto con el número, el tema y la primera etiqueta
    debajo, el SLA con el reloj que mide («Tomar» o «Resolver»), el estado con hace cuánto se abrió o se cerró, el
    equipo con su nivel y el responsable. Quien puede tomar una derivación lo hace en un clic. Nada del cliente aparece en
    la fila.
  - **En el teléfono,** cada derivación es un bloque.
- **Ordenar por cualquier columna** (ADR-0161 §5). En la bandeja y en las dos pantallas de derivaciones, la cabecera de
  cada columna ordena la lista: el primer clic ordena, el segundo invierte y el tercero vuelve al orden de la pantalla.
  También ordenan los campos personalizados. En el tablero y en el teléfono, lo mismo está en «Orden». Lo que no tiene
  valor va al final en los dos sentidos, y con un texto buscado manda la relevancia.
- **El ticket ampliado conserva su número.** En «Ampliar», el sello, el número y el asunto del ticket quedan al principio
  de la barra de arriba.
- **Correcciones de la bandeja.** Las columnas de los campos personalizados vuelven a alinearse con su cabecera en anchos
  medianos, y en la densidad compacta la cabecera «Asignado» queda sobre su columna y el texto de ejemplo del buscador
  ya no se superpone.

### Cambios que rompen

Ninguno. `/v1` suma parámetros opcionales. Sin ellos, las respuestas y los cursores son los de antes.

- `GET /v1/tickets`: `sort` acepta además `subject`, `status`, `assignee`, `lastMessage` y `customField` (este, con
  `productId` y `sortCustomFieldId`), y `direction` (`asc` o `desc`) va con esos órdenes y con `priority` y `due`.
- `GET /v1/escalations`, `GET /v1/me/escalations` y sus conteos por estado: `breached` y `slaAtRiskOnly`. Las dos listas
  aceptan además `sort` (`priority`, `subject`, `due`, `state`, `team`, `assignee`, `opened`) y `direction`.

### Actualizar desde 0.34.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas ni cambios en el
chart. Respaldar antes.

- **Una migración,** hacia adelante e idempotente, en cada base de organización:
  `2026-12-21-001-escalation-queue-order` completa en cada derivación guardada cuándo vence, cuándo entra en riesgo y
  una copia de la prioridad y el asunto de su primer ticket, por lotes de 200 y sin cambiar su versión. Con
  `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API la aplica al arrancar; con `false`, correr `migrate` primero. Si
  la base no responde, la migración falla y vuelve a correr en el siguiente arranque.
- **Índices nuevos:** al arrancar, la API crea seis índices en `tickets`, para ordenar por asunto, por vencimiento y por
  último mensaje en los dos sentidos.
- **Actualización progresiva:** sirve (`rolling`). Mientras conviven las dos versiones, una API 0.34.0 rechaza los
  órdenes nuevos y los filtros de las derivaciones, así que el panel nuevo puede mostrar un error al usarlos hasta que
  termine. Lo que una réplica de 0.34.0 guarde en ese rato lo corrige la tarea `escalations.repair-queue-order`, que la
  migración deja en cada organización: corre cada hora durante un día y termina
  ([Diagnóstico y límites](14-operacion/05-diagnostico-y-limites.md#orden-y-filtros-de-sla-de-las-derivaciones)).
- **Avisar a los agentes** que las derivaciones abren en «Abiertas» y que el orden «Prioridad, luego más nuevos» de la
  bandeja ya no existe: un enlace guardado con `sort=priority` abre en el orden habitual de la bandeja.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.35.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.33.1 o antes:** vale además lo de [«Actualizar desde 0.33.1»](#actualizar-desde-0331).
- **Volver a 0.34.0:** por la migración, 0.34.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. Con `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual: no usa los datos nuevos y los conserva al
  guardar, pero no los actualiza. Al volver a 0.35.0, una derivación que cambió mientras tanto puede figurar mal en
  «Vencidas», en «En riesgo» o en el orden hasta su siguiente cambio.

### Limitaciones conocidas (0.35.0)

- Ordenar por un campo personalizado una pestaña con decenas de miles de tickets tarda más que los otros órdenes: unos
  200 ms con 58.500 tickets cerrados, medido en una máquina de desarrollo.
- Con un texto buscado, las cabeceras no ordenan: manda la relevancia.
- Siguen las [limitaciones de 0.34.0](#limitaciones-conocidas-0340).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.35.0` (`sha256:064dddd098ef52b31231b05967179ddec83784ca10104d2f113193ff881f31e7`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.35.0` (`sha256:9ac5bd936cef75fe85d0e88389847c5b43aaa390c4544a97a2fd42f77bb45386`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.35.0` (`sha256:e90d967d4eb8330ab22711a9c030945e2d021d815c865a150565dce2518b0d4e`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.35.0` |

## 0.34.0 — 2026-12-21

Publicada desde la etiqueta `v0.34.0` (commit `727ad92b`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

La bandeja cambia de diseño y abre en los tickets activos, los colores del panel se distinguen mejor entre sí, el número
y el sello del ticket quedan a la vista al desplazarlo, y el ticket o la derivación abiertos ya no se mezclan con otro
producto. No hay migraciones, variables nuevas ni cambios en el chart; `/v1` suma un filtro opcional y el widget no
cambia.

### Qué trae

- **La bandeja, rediseñada** ([ADR-0159](adr/0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md)).
  - **Abre en «Activos».** Una pestaña por estado, con su conteo, reemplaza al filtro «Estado». Los resueltos y los
    cerrados ya no se mezclan con los demás: están en sus pestañas, sin conteo. Un enlace guardado con filtros, el
    historial de un cliente y un número exacto siguen buscando en todos los estados.
  - **Cada dato en su lugar.** El asunto empieza siempre en la misma posición, con el número, el canal, el cliente y las
    etiquetas debajo. El SLA dice qué reloj es, y «Asignarme» toma en un clic un ticket que nadie tiene.
  - **Los filtros, en una línea.** «Vencidos» y «En riesgo» muestran cuántos tickets hay; un filtro activo muestra su
    valor en su propio botón, con una × para quitarlo, y «Más filtros» guarda el resto. Las columnas y la densidad pasan
    al menú «Vista». Al seleccionar tickets, la barra de acciones ocupa el lugar de las pestañas y la lista no se mueve.
  - **Kanban más angosto.** Una columna vacía se pliega a una franja que sigue recibiendo tarjetas. El encabezado de
    cada columna dice cuántos tickets hay y cuántos están vencidos, y las tarjetas son más bajas.
  - **En el teléfono,** cada ticket es un bloque, el estado se elige en un selector y «Filtros» abre una hoja con el orden
    y todos los filtros.
- **Colores que no se confunden** ([ADR-0160](adr/0160-colores-del-panel-que-se-distinguen.md)). «Resuelto» pasa a
  verde: antes llevaba casi el mismo rojo que un ticket urgente. La nota interna y los avisos dejan de parecerse, y en el
  tema oscuro se separan también las prioridades alta y normal, y los estados nuevo y en curso. Una respuesta enviada
  lleva una marca de verificación y una que no salió, un triángulo. El sello del widget sigue en rojo.
- **El número y el sello siempre a la vista.** Al desplazar el ticket en el panel del costado, el número y el sello del
  estado quedan, en pequeño, en la barra de arriba. El sello del encabezado tiene su propia columna, a la izquierda, y ya
  no tapa ningún texto; los campos ocupan todo el ancho, y las etiquetas que no caben en una línea esperan detrás de
  «+n más».
- **El producto en uso y lo que está abierto van juntos.**
  - Al elegir otro producto con un ticket o una derivación abiertos, el panel los cierra y muestra la lista del producto
    elegido. Antes quedaban abiertos y ofrecían las personas, los temas y los equipos del otro producto. La API ya
    rechazaba una asignación así.
  - Abrir por un enlace un ticket o una derivación de otro producto del agente pone ese producto en uso.
  - Cada pestaña del navegador conserva su producto. Una pestaña nueva o recargada empieza en el último elegido.
  - Al cambiar de producto, la lista deja los filtros propios del anterior (temas, equipos, personas, etiquetas, campos
    personalizados y número) y conserva los que valen en cualquiera, como el estado, la prioridad o las fechas.

### Cambios que rompen

Ninguno. `/v1` suma `slaAtRiskOnly`, un filtro opcional de `GET /v1/tickets`, de la búsqueda y de los conteos por estado:
los tickets en riesgo sin los vencidos. `slaAtRisk` no cambia y sigue incluyendo los dos.

### Actualizar desde 0.33.1

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart; una actualización progresiva (`rolling`) basta, y volver a 0.33.1 es posible con `helm rollback`.

- **Mientras conviven las dos versiones,** «En riesgo» falla en el panel nuevo si lo atiende una API 0.33.1, que rechaza
  el filtro que no conoce. Se corrige solo al terminar la actualización.
- **Avisar a los agentes** que la bandeja abre en «Activos»: los tickets resueltos y cerrados están en sus pestañas.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.34.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.33.0 o antes:** vale además lo de [«Actualizar desde 0.33.0»](#actualizar-desde-0330).

### Limitaciones conocidas (0.34.0)

- En la densidad compacta la mayoría de los asuntos se corta en una pantalla de 1440 px.
- Los conteos de las pestañas, de «Vencidos» y de «En riesgo» no se muestran con un texto buscado, porque la búsqueda no
  da totales.
- Siguen las [limitaciones de 0.33.0](#limitaciones-conocidas-0330).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.34.0` (`sha256:b211b2b335fec9960d9dc3bbfb172900bff6d88b228a61b8754b7e1732102688`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.34.0` (`sha256:4bc56b4336efcc6c0042b01f17720cf1eeb0f89c71e54718b690fe701951bedc`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.34.0` (`sha256:5e10acb43c2cd25429d6801a83b370ca9be79ab9aa568ae38bf14169135ab964`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.34.0` |

## 0.33.1 — 2026-12-18

Publicada desde la etiqueta `v0.33.1` (commit `c05def28`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

La barra superior del ticket queda fija mientras el ticket se desplaza. Solo cambia el panel: no hay migraciones,
variables nuevas ni cambios en el chart, `/v1` es el de 0.33.0 y el widget no cambia.

### Qué trae

- **La barra del ticket siempre a mano.** En el panel del ticket, junto a la lista o ampliado, la barra con «Derivar»,
  «Más acciones», «Ampliar» o «Reducir», las flechas y el cierre se queda arriba mientras se desplaza el ticket, como el
  pie con los botones de responder se queda abajo. Ampliado, la columna del lado empieza bajo la barra, y un control al
  que se llega con el teclado nunca queda tapado por ella. En una pantalla más angosta, donde el ticket ocupa el lugar
  de la lista, la barra se desplaza con el ticket, como antes.

### Cambios que rompen

Ninguno. Sin cambios en `/v1`.

### Actualizar desde 0.33.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart; una actualización progresiva (`rolling`) basta, y volver a 0.33.0 es posible con `helm rollback`.

- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.33.1/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.32.0 o antes:** vale además lo de [«Actualizar desde 0.32.0»](#actualizar-desde-0320).

### Limitaciones conocidas (0.33.1)

- Siguen las [limitaciones de 0.33.0](#limitaciones-conocidas-0330).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.33.1` (`sha256:6d7ef35aeca47fbc83e727067b90736302e78672f133c2d16bd8f25a5d3d40d9`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.33.1` (`sha256:d2be0996580b2fd603800af7a8a8cf5def8bb49af72c98febf410fdc3a693a35`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.33.1` (`sha256:6138e06e1f86604def03b7b5aadf2e2088a2fee7592f87fbdcf73399ff7952bb`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.33.1` |

## 0.33.0 — 2026-12-17

Publicada desde la etiqueta `v0.33.0` (commit `b8a1fc14`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

En la conversación de un ticket y en la de una solicitud interna se ve, sin tener que leer, quién escribió cada mensaje.
La vista previa del widget muestra a Tasu y el sello. Solo cambia el panel: no hay migraciones, variables nuevas ni
cambios en el chart, `/v1` es el de 0.32.0 y el widget no cambia.

### Qué trae

- **Quién escribe en la conversación** ([ADR-0158](adr/0158-quien-escribe-en-la-conversacion.md)).
  - Lo que escribe el lado del cliente va en el carril de la izquierda; las respuestas, las notas internas y los avisos
    de la mesa de ayuda, en el de la derecha. En «Todo», los hechos del historial quedan al centro, entre los carriles.
  - Cada mensaje lleva afuera de la tarjeta la marca de quien lo escribió: la foto o las iniciales de un agente, en su
    tono; las iniciales del cliente, en tono neutro; un disco liso para una automatización, una integración o un agente
    que el directorio no conoce.
  - La cabecera de cada mensaje dice el nombre, el lado («Cliente», «Solicitante» o «Mesa de ayuda») y la hora. Se
    quita el sello «Público»: lo privado se sigue distinguiendo por la tarjeta ámbar de la nota interna.
  - «Enviada» se muestra cinco segundos cuando una respuesta sale con la conversación abierta; después la respuesta no
    muestra estado, porque se da por enviada. Siguen siempre a la vista los estados que piden atención, «Enviada desde
    su correo», el aviso de entrega demorada y las marcas de respuesta común y del enlace para completar los campos.
  - La pestaña de una solicitud interna usa los mismos carriles: el producto de este ticket a la derecha y el otro
    producto a la izquierda, con el producto de cada lado como etiqueta en la cabecera.
- **Tasu y el sello en la vista previa del widget.** La vista previa suma «Vacío» (el inicio vacío, con Tasu) y
  «Resuelta» (una consulta resuelta, con el sello 済), cada una solo mientras la capa de marca y su interruptor están
  encendidos. Al cambiar uno de esos interruptores, la vista previa abre la vista donde aparece. Si las cuatro pestañas
  no caben, como en un teléfono con letra grande, se desplaza la fila de pestañas, nunca la página.
- **[ADR-0157](adr/0157-adjuntos-en-los-clientes-mcp.md) queda completa.** El dueño del producto probó los adjuntos con
  Claude en producción el 2026-12-17: siete adjuntos obtenidos y descargados, cada uno registrado en el historial. Ya no
  aplica la limitación de 0.32.0 que pedía probarlo antes de encender «Adjuntos» en producción.

### Actualizar desde 0.32.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). No hay migraciones, variables nuevas ni
cambios en el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). La API se comporta igual que en 0.32.0.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.33.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.31.0 o antes:** vale además lo de [«Actualizar desde 0.31.0»](#actualizar-desde-0310).
- **Volver a 0.32.0:** como no hay migraciones, 0.32.0 arranca sobre los mismos datos y el panel vuelve a la
  conversación anterior.

### Limitaciones conocidas (0.33.0)

- La conversación de una derivación (su página y la sección «Derivaciones» del ticket) conserva su diseño: los carriles
  llegan a la conversación del ticket y a la pestaña de las solicitudes internas.
- «Enviada» se muestra solo si la respuesta sale mientras esa conversación está abierta; quien abre el ticket después ve
  la respuesta sin estado.
- Siguen las [limitaciones de 0.32.0](#limitaciones-conocidas-0320), salvo la que pedía probar «Adjuntos» antes de
  encenderlo en producción, que ya no aplica.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.33.0` (`sha256:fde5ea0e0331ba0035d8a126c0828074e008bb400ba56060a343d06a21ff8fe1`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.33.0` (`sha256:3cfe4e8d1eb467ed437f317f0e4b3c6874a21140799fec7bbd0591384fba60fa`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.33.0` (`sha256:095e38b2ad105dcdacd977f480553e593ade45b98d34c30f07ccb0e7d5979307`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.33.0` |

## 0.32.0 — 2026-12-17

Publicada desde la etiqueta `v0.32.0` (commit `71178558`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Los asistentes de IA pueden leer y descargar los adjuntos de los mensajes que ya pueden leer, para que un agente
investigue un ticket desde su asistente (por ejemplo, Claude Code con los registros y las capturas de una falla) sin
entrar al panel a bajar archivos. Está apagado por defecto: hacen falta el permiso «Adjuntos» del cliente y el
interruptor «Adjuntos» del producto.

No hay migraciones, variables nuevas ni cambios en el chart. `/v1` suma campos opcionales, un alcance MCP y un hecho del
historial (ver «Cambios que rompen»).

### Qué trae

- **Adjuntos en los asistentes de IA** ([ADR-0157](adr/0157-adjuntos-en-los-clientes-mcp.md)).
  - Con el permiso, `get_ticket_conversation` suma en cada mensaje sus archivos (`files`, hasta 10), con id, nombre,
    tipo y tamaño.
  - La herramienta nueva `get_attachment` entrega un adjunto de un mensaje que el asistente ya puede leer: un adjunto de
    un mensaje público necesita además «Conversación pública», y uno de una nota interna, «Notas internas».
  - Siempre devuelve un enlace de descarga que vence a los 5 minutos y sirve una sola vez. Claude Code lo baja con
    `curl` al equipo del agente y trabaja desde ahí, con cualquier tipo de archivo.
  - Las imágenes PNG, JPEG, GIF y WebP de hasta 5 MiB llegan además dentro de la respuesta, para que el modelo las vea.
  - Los archivos de texto (TXT, CSV, LOG y `.eml`) llegan además como texto, en páginas de 40.000 caracteres.
- **El correo del cliente se reemplaza en los archivos de texto**, en la respuesta y en la descarga, con la misma marca
  que en la conversación. Antes de reemplazarlo, el texto se decodifica (UTF-8, UTF-16 o Windows-1252) y se entrega
  siempre en UTF-8. Las imágenes, los PDF, los documentos y los videos salen como están.
- **Dos llaves, apagadas por defecto.**
  - En «Asistentes de IA», quien administra la organización enciende «Adjuntos» por cliente y acepta un aviso de
    tercero.
  - Cada producto tiene su interruptor «Adjuntos» en la sección del contenido para asistentes de IA.
  - Slackbot no ofrece este permiso.
- **«Historial».** Cada adjunto entregado deja «{agente} obtuvo el adjunto «{archivo}» vía {cliente}» en el historial
  del ticket. Bajar un archivo desde el panel sigue sin dejar registro.
- **El alcance nuevo se pide aparte.** `mcp:attachments` aparece en el consentimiento como «leer y descargar los
  adjuntos de los mensajes que ya puede leer, en su nombre». Una autorización que ya existe no lo tiene: el agente
  autoriza de nuevo el cliente.

### Cambios que rompen

Aceptados por el dueño del producto el 2026-12-17 (`.github/oasdiff/accepted-breaks-v0.31.0.txt`). Una integración que
valide estas respuestas contra las de 0.31.0 tiene que aceptarlos:

- **Consentimiento MCP:** `GET /v1/oauth/transactions/{transaction}` puede devolver el alcance nuevo `mcp:attachments`
  en `scopes`.
- **Historial:** `GET /v1/tickets/{id}/activity` puede devolver el hecho `ATTACHMENT_OBTAINED`, con el id y el nombre
  del adjunto, y `viaMcpClient` en su `actor`.
- **Las autorizaciones MCP que ya existen no tienen el alcance nuevo.** Un grant vigente sigue leyendo como hasta ahora;
  `get_attachment` le responde `403 insufficient_scope` hasta que el agente autorice de nuevo.

Lo nuevo es aditivo:

- `attachments`, opcional, en cada cliente de `PUT /v1/mcp-clients`. `GET` y `PUT` lo devuelven en cada cliente.
  Slackbot no lo admite.
- `attachments`, opcional, en `PUT /v1/products/{productId}/mcp-content`. Un pedido sin él lo deja apagado. `GET` y
  `PUT` lo devuelven.
- `GET /v1/mcp/attachment-downloads/{token}`, la descarga de un solo uso. No es parte del contrato publicado: solo la
  usan los enlaces que entrega `get_attachment`.
- En el servidor MCP, la herramienta `get_attachment` y los `files` de `get_ticket_conversation`.

### Actualizar desde 0.31.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). No hay migraciones, variables nuevas ni
cambios en el chart: la colección de los enlaces de descarga se crea sola, con un índice que borra cada enlace una hora
después de vencer. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API), con tres cuidados mientras termina:
  - Una réplica de 0.31.0 ignora `attachments`. Si guarda la lista de clientes de «Asistentes de IA» o el contenido de
    un producto, deja apagado «Adjuntos».
  - No conoce el hecho nuevo del historial: el historial de un ticket que ya lo registró puede no cargar en ella.
  - No tiene la ruta de descarga: un enlace que ella atienda responde 404.

  Por eso, encender «Adjuntos» recién cuando termine la actualización.
- **No se enciende nada:** el permiso de cada cliente y el interruptor de cada producto empiezan apagados. Para usarlo,
  la organización los enciende y cada agente autoriza de nuevo su cliente.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.32.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.30.0 o antes:** vale además lo de [«Actualizar desde 0.30.0»](#actualizar-desde-0300).
- **Volver a 0.31.0:** como no hay migraciones, 0.31.0 arranca y deja de ofrecer `get_attachment`. Antes de volver,
  apagar «Adjuntos» en los clientes y en los productos, para que no quede encendido al regresar a 0.32.0. En 0.31.0, el
  historial de los tickets que registraron un adjunto obtenido puede no cargar.

### Limitaciones conocidas (0.32.0)

- En los correos `.eml`, las partes codificadas (quoted-printable o base64) no se decodifican: el correo del cliente
  puede quedar en ellas.
- Tasuke Desk no puede ocultar datos personales en imágenes, PDF, documentos ni videos.
- Las imágenes de más de 5 MiB y las HEIC llegan solo por el enlace. Los PDF y los documentos de Office no se convierten
  a texto en el servidor.
- Quitar el permiso no corta un enlace ya entregado: vence a los 5 minutos como máximo.
- No se obtienen los adjuntos de los campos de tipo archivo ni de las solicitudes internas, ni se suben adjuntos desde
  un asistente. Slackbot no recibe adjuntos.
- Falta probar en staging el flujo completo con Claude Code (imagen, texto por páginas y descarga). Hasta entonces,
  [ADR-0157](adr/0157-adjuntos-en-los-clientes-mcp.md) queda con implementación parcial, y conviene no encender
  «Adjuntos» en producción.
- Siguen las [limitaciones de 0.31.0](#limitaciones-conocidas-0310).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.32.0` (`sha256:18307defcb1cdc4a6db475658d65a123c5045dac1e09c36f4ae1a301780309d7`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.32.0` (`sha256:b570d57c53791dd86d59b41feae2de60be044d93fc03bbfff656bc74f249f28b`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.32.0` (`sha256:c0d5da09a164bc1023ef2486d9b79e01390dec58b85c13d3b7d0e8a4a1d7a4ab`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.32.0` |

## 0.31.0 — 2026-12-16

Publicada desde la etiqueta `v0.31.0` (commit `3633f126`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Los asistentes de IA, además de responder, pueden modificar tickets en nombre del agente:
- editar el estado (nunca a cerrado), el tema, el asignado, la prioridad, las etiquetas y los campos;
- dejar notas internas;
- derivar a otros equipos;
- crear el issue de Linear.

Todo está apagado por defecto: hacen falta el permiso del cliente y el interruptor del producto de cada grupo.

Además:
- una solicitud interna avisa cuando termina su ticket de origen, y suma un disparador para automatizarlo;
- la tabla y el kanban de las derivaciones muestran el tema y las etiquetas del ticket.

No hay migraciones, variables nuevas ni cambios en el chart. `/v1` suma rutas, campos opcionales, alcances MCP, tipos de
aviso, un disparador y hechos del historial (ver «Cambios que rompen»).

### Qué trae

- **Modificar tickets desde un asistente de IA** ([ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md)). Son
  cinco herramientas MCP nuevas, y cada una usa el mismo caso de uso que el panel, con sus reglas de autorización:
  - `get_ticket_options`: lista los valores que el asistente puede usar en un ticket. Son los estados alcanzables (sin los
    cerrados), los temas, las prioridades y los agentes asignables (solo el nombre). Con el permiso de datos del ticket,
    suma las etiquetas y los campos, sin los de archivo. Con el permiso de derivar, suma los equipos.
  - `update_ticket`: cambia la prioridad, el tema, el asignado, las etiquetas, los campos y el estado, en ese orden. Se
    detiene en el primer cambio rechazado, informa qué aplicó y no deshace nada. Nunca pasa un ticket a un estado de
    categoría cerrado. Las etiquetas y los campos necesitan además el permiso de datos del ticket.
  - `add_internal_note`: agrega una nota interna, solo texto.
  - `escalate_ticket`: deriva a un equipo, con motivo y resumen.
  - `open_linear_issue`: crea el issue de Linear del ticket, o devuelve el que ya existe.
- **Cuatro grupos de permisos, con dos llaves cada uno y apagados por defecto.**
  - En «Asistentes de IA», quien administra la organización enciende por cliente «Editar los tickets», «Agregar notas
    internas», «Derivar a otros equipos» y «Crear el issue de Linear». Al encender cada uno, acepta un aviso de tercero.
  - Cada producto tiene sus interruptores: «Editar tickets desde asistentes de IA», «Notas internas desde asistentes de
    IA», «Derivar desde asistentes de IA» e «Issues de Linear desde asistentes de IA».
  - La delegación a los administradores de producto es la misma que la de las respuestas.
  - Slackbot no ofrece estos permisos.
- **Límite de modificaciones.** «Modificaciones por agente y por hora», de 1 a 500 y 60 por defecto, suma lo que un agente
  modifica desde todos sus asistentes. Es aparte del límite de respuestas, y una llamada que no aplicó nada no cuenta.
- **«vía {cliente}» en el historial y en las notas.** Lo que hizo un asistente muestra «vía Claude» (o el cliente que
  sea) junto al agente, en el «Historial» y en las notas internas de la «Conversación». Solo se ve en el panel.
- **Los alcances nuevos se piden aparte.** `mcp:edit`, `mcp:note`, `mcp:escalate` y `mcp:linear` aparecen en el
  consentimiento con lo que permiten. Una autorización que ya existe no los tiene: el agente autoriza de nuevo el cliente.
- **Aviso cuando termina el ticket de origen de una solicitud interna**
  ([ADR-0154](adr/0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md)).
  - El ticket de la solicitud muestra «Ticket de origen resuelto el {date}» (o cerrado, o descartado).
  - El historial registra cuándo el origen se resolvió, se cerró, se descartó o se reabrió.
  - El asignado de la solicitud recibe un aviso la primera vez que el origen termina. Si no tiene asignado, lo reciben
    los miembros de su equipo dueño.
  - El disparador nuevo «Termina el ticket de origen», con su condición para elegir el caso, permite, por ejemplo,
    resolver la solicitud y dejar una nota. Ningún producto recibe una regla precreada.
- **Tema y etiquetas en las derivaciones**
  ([ADR-0155](adr/0155-tema-y-etiquetas-en-la-tabla-y-el-kanban-de-las-derivaciones.md)). La tabla y el kanban de las
  derivaciones muestran, debajo del asunto, la ruta del tema y las etiquetas del ticket de origen.
- **Corrección en «Probar con un ticket».** Los selectores de la prueba de una regla («Derivado a», «Solicitud a»,
  «Estado del ticket de origen») ya no dejan un espacio en blanco grande encima de «Número de ticket».

### Cambios que rompen

Aceptados por el dueño del producto el 2026-12-16 (`.github/oasdiff/accepted-breaks-v0.30.0.txt`). Una integración que
valide estas respuestas contra las de 0.30.0 tiene que aceptarlos:

- **Avisos:** `GET /v1/me/account-notices` y `GET /v1/me/notifications` pueden devolver el tipo nuevo
  `INTERNAL_REQUEST_ORIGIN_ENDED` en `kind`.
- **Automatizaciones:** las rutas `GET /v1/products/{productId}/automation-rules`, `…/{ruleId}` y `…/{ruleId}/runs`
  pueden devolver el evento `ORIGIN_TICKET_ENDED` y la condición nueva `ORIGIN_TICKET_STATE`.
- **Historial:** `GET /v1/tickets/{id}/activity` puede devolver los hechos `ORIGIN_TICKET_RESOLVED`,
  `ORIGIN_TICKET_CLOSED`, `ORIGIN_TICKET_DISCARDED` y `ORIGIN_TICKET_REOPENED`. Cada hecho puede llevar `viaMcpClient`,
  opcional, en su `actor`. Como los hechos se describen en línea, la comparación los cuenta a todos como nuevos.
- **Consentimiento MCP:** `GET /v1/oauth/transactions/{transaction}` puede devolver los alcances nuevos `mcp:edit`,
  `mcp:note`, `mcp:escalate` y `mcp:linear` en `scopes`.
- **Las autorizaciones MCP que ya existen no tienen los alcances nuevos.** Un grant vigente sigue leyendo y respondiendo
  como hasta ahora. Las herramientas nuevas le responden `403 insufficient_scope` hasta que el agente autorice de nuevo.

Lo nuevo es aditivo:

- `GET` y `PUT /v1/mcp-action-limit`: el límite de modificaciones por hora (`perHour`, de 1 a 500, y `updatedAt`).
- `editTicket`, `internalNote`, `escalate` y `linearIssue`, opcionales, en cada cliente de `PUT /v1/mcp-clients`. `GET` y
  `PUT` los devuelven en cada cliente. Slackbot no los admite.
- `editTicket`, `internalNote`, `escalate` y `linearIssue` en `GET` y `PUT /v1/products/:productId/mcp-actions`, junto a
  `reply`.
- `viaMcpClient`, opcional, en las notas internas de los mensajes de un ticket. Solo aparece para agentes.
- `topicId` y `tagIds`, opcionales, en el ticket de cada fila de las colas de derivaciones.
- En el servidor MCP, las cinco herramientas nuevas, con sus anotaciones.

### Actualizar desde 0.30.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). No hay migraciones, variables nuevas ni
cambios en el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API), con tres cuidados mientras termina:
  - Una réplica de 0.30.0 ignora los campos nuevos. Si guarda la lista de clientes de «Asistentes de IA», deja apagados
    los cuatro permisos nuevos.
  - No conoce el disparador nuevo ni los hechos nuevos del historial. El historial de una solicitud que ya registró que
    su origen terminó puede no cargar en una réplica de 0.30.0.
  - Por eso, encender los permisos y crear reglas con «Termina el ticket de origen» recién cuando termine la
    actualización.
- **No se enciende nada:** los permisos de cada cliente y los interruptores de cada producto empiezan apagados, y el límite
  vale 60. Para usar las herramientas nuevas, la organización las enciende y cada agente autoriza de nuevo su cliente.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.31.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.29.0 o antes:** vale además lo de [«Actualizar desde 0.29.0»](#actualizar-desde-0290).
- **Volver a 0.30.0:** como no hay migraciones, 0.30.0 arranca y deja de ofrecer las herramientas nuevas. Antes de volver:
  - apagar los interruptores y los permisos de los cuatro grupos, para que no queden encendidos al regresar a 0.31.0;
  - desactivar las reglas con «Termina el ticket de origen».

  En 0.30.0, el historial de las solicitudes que registraron que su origen terminó puede no cargar, y los avisos de ese
  tipo pueden no mostrarse.

### Limitaciones conocidas (0.31.0)

- Desde un asistente no se puede:
  - pasar un ticket a un estado de categoría cerrado;
  - adjuntar archivos a una nota ni cambiar campos de archivo;
  - cambiar el asunto, los participantes, la copia ni la empresa;
  - mover, dividir ni relacionar tickets, ni abrir solicitudes internas;
  - responder en el diálogo de una derivación, ni tomarla, asignarla o cerrarla;
  - modificar varios tickets en una llamada ni deshacer un cambio.
- `update_ticket` no deshace lo que aplicó antes del primer cambio rechazado.
- Slackbot no puede modificar tickets.
- Tasuke Desk no puede saber si el cliente MCP pide confirmación en cada llamada. Falta verificar en staging, cliente por
  cliente, si respeta las anotaciones y si muestra el cambio antes de llamar. Hasta entonces,
  [ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md) queda con implementación parcial, y conviene no
  encender los permisos en producción.
- Siguen las [limitaciones de 0.30.0](#limitaciones-conocidas-0300).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.31.0` (`sha256:c12b18b344c44837d07db058aeefdabbee20249a3e41d14202e048d3d72ee70f`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.31.0` (`sha256:f4294015530ea86c5363e3780fb3ad208008e0ee5985230ffee880f9425e0ccf`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.31.0` (`sha256:c1cf49450a49939df29f54ec04160627a317f3428b920f3531b53924bf74ca16`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.31.0` |

## 0.30.0 — 2026-12-16

Publicada desde la etiqueta `v0.30.0` (commit `b8513a20`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Los asistentes de IA (Claude, ChatGPT, Cursor y otros clientes MCP) pueden responder a los clientes en nombre del agente,
con la herramienta nueva `reply_to_ticket`. Está apagada por defecto: hacen falta el permiso del cliente en «Asistentes de
IA» y el interruptor «Responder desde asistentes de IA» de cada producto. Además, la página «Formulario» de la
configuración del producto es más clara. Sin migraciones, variables nuevas ni cambios en el chart; la actualización
progresiva (`rolling`) sirve si nadie enciende las respuestas antes de que termine. `/v1` suma rutas y campos opcionales y
un alcance nuevo en el consentimiento MCP (ver «Cambios que rompen»).

### Qué trae

- **Responder a un ticket desde un asistente de IA** ([ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md)). La
  herramienta `reply_to_ticket` recibe el número del ticket y el texto, y responde por el mismo caso de uso que el panel:
  las mismas reglas de autorización, firma y nombre del remitente, y los efectos (primera respuesta del SLA, cambio de
  estado) ocurren cuando la respuesta se entrega. Devuelve solo hechos: el número del ticket, el id del mensaje, cuándo
  sale y el enlace al ticket en el panel. Solo admite texto: sin adjuntos ni imágenes, sin copia y sin cambiar el estado.
- **Dos llaves, ambas apagadas por defecto.** El permiso «Responder a los clientes» de cada cliente, que decide quien
  administra la organización en «Asistentes de IA», y el interruptor «Responder desde asistentes de IA» de cada producto.
  Sin las dos, la herramienta no funciona. Leer y responder son permisos independientes.
- **Delegación a los administradores de producto.** En «Asistentes de IA», «Responder desde asistentes de IA en los
  productos» tiene la opción «Permitir que los administradores de producto lo activen en sus productos». Está apagada por
  defecto y es independiente de la que delega el contenido que lee la IA. Si se retira, los productos que ya tienen el
  interruptor encendido quedan como están.
- **Límite de respuestas.** «Límite de respuestas» fija las «Respuestas por agente y por hora» que un agente puede enviar
  desde todos sus asistentes sumados: de 1 a 100, por defecto 20. Pasado el límite, la herramienta responde con un error
  que dice cuándo se puede volver a intentar.
- **60 segundos para deshacer, siempre.** Una respuesta que llega por un asistente sale, como muy pronto, a los 60
  segundos, aunque la ventana del producto sea menor. Mientras tanto, el agente la deshace desde la conversación del panel.
- **«vía {cliente}» en la conversación.** Una respuesta escrita por un asistente muestra «vía Claude» (o el cliente que
  sea) junto al autor. Solo se ve en el panel; el cliente final nunca lo ve.
- **Avisos.** El consentimiento que ve el agente al autorizar al asistente dice «responder a los clientes en su nombre»,
  y al encender el permiso de un cliente la organización acepta un aviso de tercero: la IA del proveedor puede escribir
  respuestas que llegan a los clientes, Tasuke Desk no sabe si el agente las leyó, y lo que la IA lee, incluidas las notas
  internas si tiene permiso, puede terminar en una respuesta.
- **Slackbot queda fuera.** No ofrece el permiso, y su puerta nunca lista ni ejecuta la herramienta.
- **El catálogo de «Asistentes de IA» muestra un producto a la vez.** El selector «Producto» elige el producto cuyo
  contenido y acciones se ven. «Todos los productos» cambia un interruptor en cada producto de una vez, producto por
  producto, y dice cuántos quedaron guardados; si alguno falla, indica en cuántos se guardó. Los productos que se creen
  después empiezan apagados.
- **Página «Formulario» más clara** ([ADR-0152](adr/0152-pagina-formulario-mas-clara.md)). Cada campo ocupa una línea,
  con su detalle desplegable; la regla se elige con un control de tres opciones («Oculto», «Opcional», «Obligatorio») con
  su origen debajo; los avisos van en una sola franja plegada; el formulario, el contexto y los archivados van en
  pestañas; «Agregar campo» ofrece «Campo nuevo» y «De la organización»; los temas forman un árbol plegable, con
  «Formulario base» fijo arriba; y la sugerencia de pedir por correo los campos que faltan aparece solo en el tema
  elegido. Las reglas de cada campo, la herencia entre temas y la API no cambian.

### Cambios que rompen

- **Consentimiento MCP:** `GET /v1/oauth/transactions/{transaction}` puede devolver el alcance nuevo `mcp:reply` en
  `scopes`. Una integración que valide esa respuesta contra la de 0.29.0 tiene que aceptarlo. Es el único cambio que
  rompe, aceptado por el dueño del producto el 2026-12-16
  (`.github/oasdiff/accepted-breaks-v0.29.0.txt`).
- **Las autorizaciones MCP que ya existen no tienen `mcp:reply`.** Un grant vigente sigue leyendo como hasta ahora, pero
  no puede responder: el asistente recibe `403 insufficient_scope`, y el agente tiene que autorizar el cliente de nuevo
  para que lo pida en un consentimiento nuevo.

Lo nuevo es aditivo:

- `GET` y `PUT /v1/mcp-actions-delegation`: si los administradores de producto pueden activar las respuestas
  (`productAdminsMayConfigure`, `updatedAt`).
- `GET` y `PUT /v1/mcp-reply-limit`: el límite por hora (`perHour`, de 1 a 100, y `updatedAt`).
- `GET` y `PUT /v1/products/:productId/mcp-actions`: el interruptor del producto (`reply`) y si quien consulta puede
  cambiarlo (`mayConfigure`).
- `reply`, opcional, en cada cliente de `PUT /v1/mcp-clients`; `GET` y `PUT /v1/mcp-clients` lo devuelven en cada cliente.
  Slackbot no lo admite.
- `viaMcpClient`, opcional, en la entrega de una respuesta (`reply`) de los mensajes de un ticket: el cliente MCP cuyo
  asistente la escribió. Solo aparece para agentes, nunca en la vista del cliente.
- En el servidor MCP, la herramienta `reply_to_ticket` y las anotaciones propias de cada herramienta (las de lectura
  siguen con `readOnlyHint: true`).

### Actualizar desde 0.29.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en
el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.29.0 lee sin error lo que escribe
  una de 0.30.0 (el permiso `reply` de un cliente, `mcpActionsByProductAdmins`, `mcpReplyLimitPerHour`, `mcpActions` de un
  producto y `viaMcpClient` de un mensaje son campos opcionales que ignora), pero no conoce la herramienta ni el alcance
  nuevos: encender las respuestas y autorizar de nuevo los clientes recién cuando termine la actualización. Una réplica
  de 0.29.0 que guarda la lista de clientes de «Asistentes de IA» deja `reply` apagado.
- **No se enciende nada:** el permiso de cada cliente, el interruptor de cada producto y la delegación empiezan apagados, y
  el límite vale 20. Las respuestas por un asistente no se pueden usar hasta que la organización las encienda y cada
  agente autorice de nuevo su cliente.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.30.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.28.0 o antes:** vale además lo de [«Actualizar desde 0.28.0»](#actualizar-desde-0280).
- **Volver a 0.29.0:** sin migraciones, 0.29.0 arranca y deja de ofrecer la herramienta. Los campos nuevos quedan guardados
  y 0.29.0 los ignora. Antes de volver, apagar el interruptor «Responder desde asistentes de IA» de los productos y el
  permiso de los clientes, para que no queden encendidos al volver a 0.30.0. Una respuesta de un asistente que 0.29.0
  guarde de nuevo (por ejemplo, al entregarla) pierde su marca «vía {cliente}».

### Limitaciones conocidas (0.30.0)

- La herramienta solo envía texto: no admite adjuntos ni imágenes, cambios en la copia, incluir la conversación, pedir los
  campos que faltan, la marca «Esperar respuesta del cliente», cambiar el estado ni la respuesta común.
- Desde un asistente no se puede deshacer, editar ni reenviar una respuesta, ni dejar notas internas, tomar o derivar un
  ticket. Para deshacer, el agente usa la conversación del panel durante los 60 segundos.
- Slackbot no puede responder.
- Tasuke Desk no puede saber si el cliente MCP pide confirmación en cada llamada ni si el agente leyó la respuesta antes de
  que salga, y no detecta texto interno repetido en una respuesta. El cliente final no sabe que la respuesta la redactó una
  IA.
- Falta verificar en staging, cliente por cliente, si pide confirmación, si respeta `destructiveHint` y si muestra el
  texto antes de llamar. Hasta entonces, [ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md) queda con implementación
  parcial.
- Siguen las [limitaciones de 0.29.0](#limitaciones-conocidas-0290).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.30.0` (`sha256:aac994017e8b1b261046d25059678ad6899ceff8e08f89db13d5cc3e249794ba`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.30.0` (`sha256:ca1ecad379ea298bb4bf2d3023d56b4bdeb8348d23a5405c3afecde806a9ccb8`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.30.0` (`sha256:7a227a005d2c877cb104886ce72a38990e92071de374e536d451d30ebd2f253f`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.30.0` |

## 0.29.0 — 2026-12-15

Publicada desde la etiqueta `v0.29.0` (commit `1412d112`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una automatización puede correr cuando, desde un ticket, se abre una solicitud interna a otro producto, y preguntar a qué
producto fue: por ejemplo, agregar la etiqueta «Tecnología» al ticket cuando se le pide algo a TI. Cada opción de
«¿Cuándo se ejecuta?» explica ahora cuándo corre. Sin migraciones, variables nuevas ni cambios en el chart; la
actualización progresiva (`rolling`) sirve si nadie crea reglas con el disparador nuevo antes de que termine. Las reglas de
`/v1` suman un disparador y una condición (ver «Cambios que rompen»).

### Qué trae

- **Disparador «Se abre una solicitud interna»** ([ADR-0151](adr/0151-disparador-solicitud-interna-abierta.md)). Corre
  en el producto del ticket de origen cada vez que, desde ese ticket, se abre una solicitud interna a otro producto, y
  actúa sobre el ticket de origen, no sobre el ticket nuevo del otro producto. Si desde el mismo ticket se abren dos
  solicitudes, corre dos veces. La condición «Producto de la solicitud» (es / no es) dice a qué producto fue y solo se
  ofrece con este disparador.
- **Sin aviso al cliente con ese disparador.** Una regla de «Se abre una solicitud interna» no puede usar la acción
  «Enviar aviso al cliente», porque le diría al cliente que se le pidió algo a otro producto. Las acciones internas, como
  agregar una etiqueta o dejar una nota interna, sí.
- **«Probar con un ticket»** pregunta «Solicitud a» en una regla con ese disparador: el producto al que va la solicitud
  de la prueba.
- **Cada disparador explica cuándo corre.** En las dos listas de «¿Cuándo se ejecuta?» (al crear una regla y en el paso
  «Cuando» del editor), cada opción muestra debajo de su nombre una línea que dice cuándo corre.
- **Detalle del ticket:** el botón de la respuesta dice «Enviar», con un ícono, y ya no ocupa toda la barra del editor;
  el borde de foco del texto ya no lo tapa. La sección de Linear tiene el mismo margen que las demás secciones del
  ticket.

### Cambios que rompen

- **Reglas de automatización:** una regla puede traer el disparador nuevo `INTERNAL_REQUEST_OPENED`
  (`{ "type": "EVENT", "event": "INTERNAL_REQUEST_OPENED" }`) y la condición nueva `INTERNAL_REQUEST_PRODUCT` (`IS` o
  `IS_NOT`, con el id de otro producto de la organización). Las pueden devolver
  `GET /v1/products/:productId/automation-rules` y `GET /v1/products/:productId/automation-rules/:ruleId`, y el
  disparador también `GET /v1/products/:productId/automation-rules/:ruleId/runs`. Una integración que valide las reglas
  contra las de 0.28.0 tiene que aceptarlas.

Lo nuevo es aditivo:

- `internalRequestProductId`, opcional, en `POST /v1/products/:productId/automation-rules/trial`: el producto al que va
  la solicitud que se prueba.
- Una regla con `INTERNAL_REQUEST_PRODUCT` y otro disparador, con un producto que no es de la organización o que es el de
  la regla, o con `INTERNAL_REQUEST_OPENED` y la acción `SEND_CUSTOMER_NOTICE`, se rechaza con 422
  `INVALID_AUTOMATION_RULE`.

### Actualizar desde 0.28.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en
el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.28.0 no conoce el disparador ni la
  condición nuevos: crear reglas que los usen recién cuando termine la actualización.
- **Las reglas guardadas no cambian** ni se enciende ninguna. Las solicitudes abiertas antes de la actualización no
  disparan las reglas nuevas.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.29.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.27.0 o antes:** vale además lo de [«Actualizar desde 0.27.0»](#actualizar-desde-0270).
- **Volver a 0.28.0:** sin migraciones, 0.28.0 arranca. Antes de volver, eliminar o cambiar las reglas que usen «Se abre
  una solicitud interna» o «Producto de la solicitud», porque 0.28.0 no las sabe aplicar.

### Limitaciones conocidas (0.29.0)

- El producto de la solicitud solo se puede preguntar con «Se abre una solicitud interna», no con otros disparadores ni
  en las reglas por tiempo.
- Siguen las [limitaciones de 0.28.0](#limitaciones-conocidas-0280).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.29.0` (`sha256:6e16d64d75f8263ab5eda174bb4e08ce75f33c912c6e46548931a0d9fd2f999e`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.29.0` (`sha256:45f9be690ddd27ca1d4adbcb0c2c4f95993e19cc4d7473a784e1077c770eb509`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.29.0` (`sha256:529661ebb2013b2ab0579c8a8e6b9dfcbedb21c7895f5e8d70bb1466a50710ca`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.29.0` |

## 0.28.0 — 2026-12-15

Publicada desde la etiqueta `v0.28.0` (commit `7aca7023`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Cuando un agente responde desde su correo en el hilo de un ticket, ese correo ya no se pierde: queda como respuesta
pública si el cliente lo recibió, o como nota interna si no, aunque el agente no trabaje los tickets de ese producto.
Sin migraciones, variables nuevas ni cambios en el chart; la actualización progresiva (`rolling`) sirve. `/v1` solo suma
un campo opcional.

### Qué trae

- **El correo de un agente en el hilo de un ticket**
  ([ADR-0150](adr/0150-correo-de-un-agente-en-el-hilo-de-un-ticket.md)). Cuando un agente activo de la organización, de
  cualquier equipo y producto, responde por correo a un ticket (con su remitente autenticado por SPF o DKIM):
  - Si el **cliente recibió el correo**, es decir, si entre los destinatarios (`Para` y `CC`) está la dirección del
    contacto del ticket o la de alguien de la conversación por correo que no es agente, queda como **respuesta pública**
    de ese agente.
  - Si no, queda como **nota interna** del agente.
  - Los dos casos se guardan **aunque el agente no pueda trabajar el ticket en el panel**. Hasta 0.27.0 el correo era
    siempre una nota interna, y si el agente no trabajaba el ticket quedaba en cuarentena (`Tasuke/Error`) y no llegaba
    al ticket.
- **La respuesta desde el correo cuenta como respuesta de la mesa de ayuda:** cumple la primera respuesta del SLA, pasa
  un ticket nuevo o abierto al estado de espera del cliente, se avisa en el hilo de Slack y se comenta en Linear cuando
  el producto lo tiene. Tasuke Desk no la envía, porque el cliente ya la tiene. Un ticket resuelto no se reabre.
- **Ticket cerrado:** el correo entra en su ticket de seguimiento abierto. Sin seguimiento abierto, o en un ticket
  descartado, queda en cuarentena como antes. En un ticket en triage o en una solicitud interna es siempre una nota.
- **En el panel**, esa respuesta muestra a su autor y «Enviada desde su correo», sin reenviar ni deshacer, y el
  historial citado se pliega. **En el widget**, el cliente la ve como un mensaje de Soporte, sin el historial citado.

### API y SDK

Todo es aditivo en `/v1`: la comparación con 0.27.0 no encuentra cambios que rompen.

- `reply.fromAgentEmail: true`, opcional, en los mensajes de `GET /v1/tickets/:id`: la respuesta llegó desde el correo
  de un agente. Una respuesta enviada desde Tasuke Desk no lo trae.

### Actualizar desde 0.27.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios
en el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Mientras conviven, un correo que procese una
  réplica de 0.27.0 sigue la regla anterior.
- **Los correos que ya están en cuarentena no se procesan otra vez:** quitarles la etiqueta `Tasuke/Error` no los vuelve
  a leer. Si alguno era la respuesta de un agente, hay que copiarla a mano en su ticket.
- **El evento de log** `email_internal_note_refused` pasa a llamarse `email_agent_email_refused`. Cambiar las alertas o
  búsquedas que lo usen.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.28.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El archivo del widget no cambia en esta versión.
- **Desde 0.26.0 o antes:** vale además lo de [«Actualizar desde 0.26.0»](#actualizar-desde-0260).
- **Volver a 0.27.0:** sin migraciones, 0.27.0 arranca y lee todo. Las respuestas que llegaron desde el correo de un
  agente se ven como respuestas enviadas, con el historial citado también en el widget, y un correo nuevo de un agente
  vuelve a la regla anterior.

### Limitaciones conocidas (0.28.0)

- Lo que se envía desde la propia casilla de soporte (por ejemplo, responder desde Gmail con la cuenta de soporte) sigue
  sin entrar al ticket.
- El correo de un agente con un remitente no autenticado sigue abriendo un ticket nuevo.
- Siguen las [limitaciones de 0.27.0](#limitaciones-conocidas-0270).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.28.0` (`sha256:d1a825229121f387ce1229dae4daa050ac4edf776586e479bf88659e7c6f372b`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.28.0` (`sha256:b0b55ca3552e780fc8c5fb3179993ac6dc938a96d393271d8b9371fd57d27ebc`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.28.0` (`sha256:aa9d5ac97c7191960ca2aeaab57685d979187b682a4e9f80b3d74ca154d74fbc`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.28.0` |

## 0.27.0 — 2026-12-15

Publicada desde la etiqueta `v0.27.0` (commit `58b97915`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una automatización puede correr cada vez que un ticket llega a un equipo y preguntar a qué equipo llegó: por ejemplo,
agregar la etiqueta «Tecnología» a los tickets que se derivan a TI. Sin migraciones, variables nuevas ni cambios en el
chart; la actualización progresiva (`rolling`) sirve si nadie crea reglas con el disparador nuevo antes de que termine.
Las reglas de `/v1` suman un disparador y una condición (ver «Cambios que rompen»).

### Qué trae

- **Disparador «Se deriva a un equipo»** ([ADR-0149](adr/0149-disparador-derivacion-a-un-equipo.md)). Corre cada vez
  que el ticket llega a un equipo: cuando se abre una derivación, cuando el ticket se vincula a una derivación abierta y
  cuando la derivación se redirige a otro equipo. Corre aunque el ticket ya tenga otras derivaciones abiertas, y en cada
  ticket de una derivación que tiene varios. La condición «Equipo de la derivación» (es / no es) dice a qué equipo llegó
  y solo se ofrece con este disparador.
- **Sin aviso al cliente con ese disparador.** Una regla de «Se deriva a un equipo» no puede usar la acción «Enviar
  aviso al cliente», porque le diría al cliente a qué equipo interno fue el ticket. Las acciones internas, como agregar
  una etiqueta o dejar una nota interna, sí.
- **«Probar con un ticket»** pregunta «Derivado a» en una regla con ese disparador: el equipo al que llega la derivación
  de la prueba. Empieza con el equipo que nombra la regla.
- «Se crea una derivación» no cambia: sigue corriendo una sola vez, cuando el ticket pasa a tener una derivación abierta.

### Cambios que rompen

- **Reglas de automatización:** una regla puede traer el disparador nuevo `ESCALATED_TO_TEAM`
  (`{ "type": "EVENT", "event": "ESCALATED_TO_TEAM" }`) y la condición nueva `ESCALATION_TEAM` (`IS` o `IS_NOT`, con el
  id de un equipo del producto). Las pueden devolver `GET /v1/products/:productId/automation-rules` y
  `GET /v1/products/:productId/automation-rules/:ruleId`, y el disparador también
  `GET /v1/products/:productId/automation-rules/:ruleId/runs`. Una integración que valide las reglas contra las de 0.26.0
  tiene que aceptarlas.

Lo nuevo es aditivo:

- `escalationTeamId`, opcional, en `POST /v1/products/:productId/automation-rules/trial`: el equipo al que llega la
  derivación que se prueba.
- Una regla con `ESCALATION_TEAM` y otro disparador, o con `ESCALATED_TO_TEAM` y la acción `SEND_CUSTOMER_NOTICE`, se
  rechaza con 422 `INVALID_AUTOMATION_RULE`.

### Actualizar desde 0.26.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en
el chart. Respaldar antes.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.26.0 no conoce el disparador ni la
  condición nuevos: crear reglas que los usen recién cuando termine la actualización.
- **Las reglas guardadas no cambian** ni se enciende ninguna. Las derivaciones anteriores a la actualización no disparan
  las reglas nuevas.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.27.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.25.0 o antes:** vale además lo de [«Actualizar desde 0.25.0»](#actualizar-desde-0250).
- **Volver a 0.26.0:** sin migraciones, 0.26.0 arranca. Antes de volver, eliminar o cambiar las reglas que usen «Se deriva
  a un equipo» o «Equipo de la derivación», porque 0.26.0 no las sabe aplicar.

### Limitaciones conocidas (0.27.0)

- El equipo de la derivación solo se puede preguntar con «Se deriva a un equipo», no con otros disparadores ni en las
  reglas por tiempo.
- Siguen las [limitaciones de 0.26.0](#limitaciones-conocidas-0260).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.27.0` (`sha256:c7c97eaa4c1dad626bf8f00fde07e4b2a321b41b645822a8815f764d00867e7f`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.27.0` (`sha256:fab6bef0aeeae044c92aa3243289d25127a2b07d9243f278ca444dcfc9cc6696`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.27.0` (`sha256:ba5a635a2ab00b3b50ae4c9a5889cd5626c8ac045db05cb11fda5e6702b47a8d`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.27.0` |

## 0.26.0 — 2026-12-14

Publicada desde la etiqueta `v0.26.0` (commit `bfada894`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Un ticket que llega por correo puede pedirle al cliente los campos obligatorios que le faltan, archivos incluidos, con un
enlace a una página donde los completa. Las automatizaciones se rediseñan: la lista dice en una frase qué hace cada regla,
el editor va por pasos, una regla se prueba con un ticket antes de encenderla y puede llevarlo a un estado específico. Sin
migraciones, variables nuevas ni cambios en el chart; la actualización progresiva (`rolling`) sirve si nadie usa lo nuevo
de las reglas ni pide campos por correo antes de que termine. Las reglas de `/v1` suman una acción y una condición (ver
«Cambios que rompen»).

### Qué trae

- **Pedir por correo los campos que faltan** ([ADR-0145](adr/0145-pedir-por-correo-los-campos-que-faltan.md)). Un ticket
  de correo se abre sin los campos obligatorios de su tema. Ahora se le pueden pedir al cliente de dos formas:
  - **Con una regla.** La condición nueva «Campos obligatorios del cliente» (faltan o están completos) y dos datos nuevos
    para el aviso al cliente: `{{ticket.missingFields}}`, la lista de lo que falta, y `{{ticket.missingFieldsLink}}`, el
    enlace para completarlo. Una sola regla sirve para todos los temas del producto. «Formulario» señala los temas que
    ninguna regla pide por correo y ofrece crear la regla, o editar una que ya existe. Nada se enciende solo.
  - **Con «Pedir al cliente»,** el botón junto a «Faltan campos obligatorios» en el detalle del ticket. Abre una respuesta
    con un texto que nombra los campos y la marca «Incluye el enlace para completar los campos». Es una respuesta normal:
    se puede deshacer, cambia el estado y cuenta para el SLA.
  - **La página** usa el logotipo, los colores y el tema del widget del producto. Muestra solo los campos vacíos, primero
    los obligatorios, y nunca la conversación ni los valores que el ticket ya tiene. Guarda lo que llegó bien, y el cliente
    puede completarla en varias veces. El enlace vence a los 14 días, o antes si el ticket se resuelve, se cierra, se
    descarta, se mueve o cambia de contacto.
  - Solo se piden los campos que el cliente puede contestar. Un campo sugerido, de contexto o con opciones que manda el
    producto lo sigue completando el agente.
- **Automatizaciones rediseñadas** ([guía](14-operacion/10-reglas-de-automatizacion.md)).
  - **La lista** agrupa las reglas por lo que las pone en marcha y resume cada una en una frase, con un interruptor para
    encenderla o apagarla, la última vez que se aplicó y el aviso de las reglas que quedan fuera cuando una no sigue con
    las demás.
  - **El editor** va por pasos («Cuando», «Si», las acciones y «Después») y también funciona en un teléfono. Se puede
    empezar de una plantilla o de cero, insertar datos del ticket en los textos y ver el aviso como lo recibe el cliente.
    Los errores aparecen en su campo.
  - Cada regla abierta tiene su propia dirección, se puede duplicar, y el panel pregunta antes de descartar cambios sin
    guardar.
- **Probar una regla antes de encenderla** ([ADR-0148](adr/0148-prueba-e-historial-de-las-automatizaciones.md)). «Probar
  con un ticket» dice si la regla se aplicaría, qué condición falla y qué haría cada acción, sin cambiar el ticket ni
  avisar a nadie. El historial de cada regla suma el número y el asunto del ticket y qué cambió («Prioridad: Normal →
  Alta»).
- **Cambiar a un estado específico** ([ADR-0144](adr/0144-estado-especifico-en-las-automatizaciones.md)). La acción nueva
  «Cambiar estado» lleva el ticket al estado que se elige, y no solo a una categoría. Sirve donde la categoría no alcanza:
  por ejemplo, para pasar un ticket de «En revisión interna» a «En progreso» cuando el cliente responde. El panel avisa al
  guardar una regla que no podría cambiar el estado, y al publicar un flujo que dejaría alguna sin efecto.
- **El cliente original en las solicitudes internas** ([ADR-0147](adr/0147-cliente-original-en-las-solicitudes-internas.md)).
  Una solicitud interna muestra, en la cabecera y en la bandeja, el nombre y la empresa del cliente del ticket original.
  Quien la abrió pasa a «Solicitada por». Vale también para las solicitudes que ya existen, y nunca muestra el correo ni el
  teléfono.
- **Ancho de los paneles laterales** ([ADR-0146](adr/0146-ancho-de-los-paneles-laterales.md)). El ticket abierto junto a la
  lista, la columna lateral del ticket ampliado y el panel de la pizarra del flujo se agrandan o se achican arrastrando su
  borde, o con el teclado. Cada navegador recuerda el ancho elegido.

### Cambios que rompen

- **Reglas de automatización:** una regla puede traer la acción nueva `SET_STATUS` (con `statusId`) y la condición nueva
  `CUSTOMER_REQUIRED_FIELDS` (`MISSING` o `COMPLETE`). Las pueden devolver `GET /v1/products/:productId/automation-rules` y
  `GET /v1/products/:productId/automation-rules/:ruleId`, y `SET_STATUS` también
  `GET /v1/products/:productId/automation-rules/:ruleId/runs`. Una integración que valide las reglas contra las de 0.25.0
  tiene que aceptarlas.

Lo nuevo es aditivo:

- `GET` y `POST /v1/public/field-requests/:token`, la página del cliente (HTML, sin sesión), y `requestMissingFields`,
  opcional, en `POST /v1/tickets/:id/replies`. Sin una clave de sellado, esa respuesta se rechaza con 409
  `FIELD_REQUEST_LINK_UNAVAILABLE`.
- `POST /v1/products/:productId/automation-rules/trial` (la prueba), `POST …/automation-rules/status-check` y
  `POST /v1/products/:productId/workflow-versions/automation-check` (los dos avisos del estado). Solo leen.
- `lastRanAt` en la lista de reglas; `ticket` y `change` en el historial de una regla; `originCustomer` en los tickets que
  son solicitudes internas, y `origin: FIELD_REQUEST` en la entrada `CUSTOM_FIELDS_CHANGED` de la historia del ticket y en
  su evento.

### Actualizar desde 0.25.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, variables nuevas ni cambios en
el chart: las colecciones `field_requests` y `field_request_links` se crean solas, con sus índices. Respaldar antes.

- **Para usar el enlace de los campos** hacen falta tres cosas de la instalación: una clave de sellado
  (`SECRET_SEALING_KEYS`), la dirección pública de la API (`API_PUBLIC_URL`) y un proxy que acepte en ella envíos de hasta
  25 MB, por los archivos. Sin la clave, el aviso que lleva el enlace no sale. Todo lo demás funciona sin ellas.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.25.0 no conoce la acción, la
  condición ni los datos nuevos: crear reglas que los usen, y pedir campos por correo, recién cuando termine la
  actualización.
- **Las reglas guardadas no cambian** ni se enciende ninguna. Para pedir los campos, cada producto crea su regla desde
  «Formulario» o «Automatizaciones».
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.26.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.24.0 o antes:** vale además lo de [«Actualizar desde 0.24.0»](#actualizar-desde-0240).
- **Volver a 0.25.0:** sin migraciones, 0.25.0 arranca. Antes de volver, cambiar o eliminar las reglas que usen «Cambiar
  estado», «Campos obligatorios del cliente» o los datos de los campos que faltan, porque 0.25.0 no las sabe aplicar. Los
  enlaces ya enviados dejan de abrir.

### Limitaciones conocidas (0.26.0)

- Los campos se piden solo en tickets de correo. Lo que el cliente conteste respondiendo el correo, en lugar de usar el
  enlace, lo sigue copiando el agente.
- La página de los campos no tiene una apariencia propia: usa la del widget del producto.
- Si el tema lo pone otra regla, «Cuando cambia el tema» no se dispara. La regla que pide los campos tiene que usar el mismo
  disparador que la que pone el tema, y quedar después en la lista.
- La prueba evalúa una sola regla, con el ticket como está ahora, y no cuenta el límite de avisos por dirección de correo.
- Las ejecuciones anteriores a esta versión no dicen qué cambió.
- En una solicitud interna, los filtros por contacto y por empresa siguen usando a quien la abrió.
- Siguen las [limitaciones de 0.25.0](#limitaciones-conocidas-0250), salvo la primera: el agente ya puede pedirle el archivo
  al cliente en un ticket de correo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.26.0` (`sha256:864ea7482b784b19f958df8d2b392d4d607ccf323fba40f04c7e0b4bf944a737`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.26.0` (`sha256:9b02901917a9ba9f2a4b77d36a0495fc826c1b4ce80bc06d294ad8f947915aa3`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.26.0` (`sha256:9a21eeb236168077f1ab86aebcdd3b4cd2c41b330b2ed7bf04246372209c8846`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.26.0` |

## 0.25.0 — 2026-12-12

Publicada desde la etiqueta `v0.25.0` (commit `4294b5dd`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El formulario del ticket puede pedirle archivos al cliente con un campo de archivo, y la conversación del panel nombra a
quien responde un correo estando en copia. Sin migraciones ni cambios en el chart, con dos variables opcionales nuevas;
la actualización progresiva (`rolling`) sirve si nadie crea campos de archivo antes de que termine. Los campos
personalizados de `/v1` suman el tipo `FILE` (ver «Cambios que rompen»).

### Qué trae

- **Campo de archivo en el formulario** ([ADR-0143](adr/0143-campo-de-archivo-en-el-formulario.md)). Un tipo nuevo de
  campo personalizado, «Archivo», le pide al cliente uno o más archivos al abrir el ticket (una foto del daño, una
  factura) sin que tenga que acordarse de adjuntarlos al mensaje.
  - El administrador fija cuántos archivos admite el campo (hasta 10) y qué categorías acepta (imágenes, PDF,
    documentos, hojas de cálculo, presentaciones, videos u otros). Como los demás campos, vale por tema, puede ser
    obligatorio u opcional, una condición puede volverlo obligatorio y puede venir del catálogo de la organización. Solo
    lo llena la persona: no admite «Sugerido» ni «Contexto», y nunca controla una condición.
  - En el widget, cada campo tiene su selector con el avance de cada archivo, y «Enviar» se habilita cuando los
    obligatorios terminaron de subir. Después de enviar, el cliente puede agregar y quitar archivos de un campo visible
    para él mientras el ticket no esté resuelto, cerrado ni descartado.
  - En el panel, la sección «Campos» del ticket lista los archivos de cada campo con vista previa y descarga, y los que
    llegaron al abrir el ticket van también en el primer mensaje, con el nombre del campo. Con «Elegir de la
    conversación», un agente asigna al campo un archivo que el cliente ya mandó por el widget o por correo; nunca uno de
    una nota interna ni de una respuesta de un agente.
  - Los campos de archivo de un ticket tienen su propio cupo, aparte del mensaje: 10 archivos y 25 MB por defecto.
  - Un ticket que llega por correo o que abre un servicio con clave de API se abre sin el archivo, y el panel marca
    «Faltan campos obligatorios».
  - Al mover o dividir un ticket, el campo del producto destino recibe copias de los archivos que caben en él.
  - Los archivos nunca se suben a Slack, a Linear ni a un cliente MCP. Un campo compartido dice cuántos archivos tiene,
    y sus nombres solo si la organización lo permite: en Slack y Linear, con el contenido de los mensajes en las
    integraciones; en un cliente MCP, con el permiso de los mensajes públicos.
- **Quién responde un correo estando en copia.** Una persona en copia que responde el correo del cliente escribe con su
  propio contacto como autor ([ADR-0048](adr/0048-canal-de-correo.md)), pero la conversación del panel mostraba su
  mensaje con el nombre del contacto del ticket. Ahora muestra el nombre de quien lo escribió, también en los tickets
  existentes.

### Cambios que rompen

- **Tipo `FILE` en los campos personalizados:** una definición de campo puede traer el tipo nuevo `FILE`, con
  `maxFiles` y `accepts`, y el valor de un campo de archivo es una lista de archivos (`id`, `filename`, `size`,
  `contentType`, `expired`). Lo pueden devolver `GET /v1/me/form`, `GET /v1/organization/custom-fields`,
  `GET /v1/products/:productId/custom-fields`, `GET /v1/tickets`, `POST /v1/tickets/search`, `GET /v1/tickets/:id`,
  `PUT /v1/tickets/:id/custom-fields` y `PUT /v1/me/tickets/:id/custom-fields`. Una integración que valide el tipo
  contra los de 0.24.0 tiene que aceptarlo.

Lo nuevo es aditivo:

- Para un campo de archivo, `POST /v1/tickets` con el token del cliente y `PUT /v1/me/tickets/:id/custom-fields` aceptan
  los ids de subidas pendientes del cliente (`POST /v1/me/attachments`), y `PUT /v1/tickets/:id/custom-fields` los de
  archivos que el cliente mandó en la conversación. Un servicio que manda un valor para un campo de archivo recibe 403
  `ATTACHMENT_UPLOAD_NOT_ALLOWED`, como con `attachmentIds`.

### Actualizar desde 0.24.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones ni cambios en el chart.
Respaldar antes.

- **Variables nuevas, opcionales** ([Configuración](13-instalacion/03-configuracion.md)):
  `ATTACHMENT_MAX_FIELD_FILES` (10 por defecto, 100 como máximo) y `ATTACHMENT_MAX_FIELD_BYTES` (25 MiB por defecto),
  el cupo de los campos de archivo de un ticket.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.24.0 no puede leer un catálogo
  de campos que tenga un campo de archivo: crear campos de archivo recién cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.25.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget cambia en esta versión: trae el selector de los campos de archivo.
- **Desde 0.23.0 o antes:** vale además lo de [«Actualizar desde 0.23.0»](#actualizar-desde-0230).
- **Volver a 0.24.0:** sin migraciones, 0.24.0 arranca, pero no puede leer el catálogo de un producto ni el de la
  organización si tiene un campo de archivo, aunque esté archivado, y falla todo lo que lee ese catálogo (el formulario
  y los campos de sus tickets). Volver solo si nadie creó campos de archivo; si no, restaurar el respaldo.

### Limitaciones conocidas (0.25.0)

- El agente no puede pedirle el archivo al cliente desde el panel; queda para otro ADR. Un cliente que escribió por
  correo no tiene dónde subirlo, y el agente solo puede asignar al campo un archivo que el cliente ya mandó.
- Un servicio con clave de API no sube archivos: un ticket que abre con un tema que pide un archivo queda marcado.
- Las automatizaciones, la analítica y la búsqueda ignoran los campos de archivo.
- Siguen las [limitaciones de 0.24.0](#limitaciones-conocidas-0240).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.25.0` (`sha256:5c3cfa5098ba5de133de7eed44db240ec89db9aa336ce173ca6c1e61d5e59f54`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.25.0` (`sha256:5dffc915a5172d31ec5d3d0cb6d7ccb51a88374271f8052e8f035b658f66f3d4`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.25.0` (`sha256:f8be42fb6861c714c9890201ad88b4d4f10cf7bb7659fffb3888636b1bc1deed`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.25.0` |

## 0.24.0 — 2026-12-11

Publicada desde la etiqueta `v0.24.0` (commit `eaaee225`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El administrador de un producto puede pasar los tickets existentes a la versión vigente de su flujo, las fechas de la
bandeja y de los informes se eligen en un calendario, y los correos al cliente ya no llevan la página de redirección del
panel. Dos migraciones que no tocan datos existentes, sin variables nuevas ni cambios en el chart; la actualización
progresiva (`rolling`) sirve. La historia del ticket en `/v1` suma una entrada nueva (ver «Cambios que rompen»).

### Qué trae

- **Pasar los tickets a la versión vigente del flujo**
  ([ADR-0142](adr/0142-pasar-los-tickets-existentes-a-la-version-vigente-del-flujo.md)). Hasta ahora cada ticket
  seguía siempre con la versión del flujo con la que nació. Al publicar una versión, si hay tickets en versiones
  anteriores, el editor del flujo ofrece pasarlos en el mismo paso («Pasar los tickets» o «Ahora no»); después, la
  versión vigente ofrece la misma acción en la lista de versiones mientras queden tickets por pasar. Publicar sin
  elegirla no cambia ningún ticket.
  - Entran los tickets del producto que no están en un estado `CLOSED` ni descartados, también los resueltos.
  - Un ticket conserva su estado cuando la versión vigente le da salida. Para cada estado sin salida, el administrador
    elige un destino: de cualquier categoría menos `CLOSED`, y `SOLVED` solo para tickets que ya están en `SOLVED`. Si el
    destino es de otra categoría, el diálogo dice cuántos tickets cambian de categoría, porque eso puede cambiar su SLA y
    lo que ve el cliente.
  - La pasada corre en segundo plano, una a la vez por producto. La lista de versiones muestra el avance y, al terminar,
    los tickets que no se pudieron pasar, cada uno con su número y un enlace.
  - Cada ticket pasado suma a su historia «El flujo del ticket pasó de la versión N a la M». El paso queda en la
    auditoría, no dispara reglas de automatización y no le avisa al cliente.
  - Solo el administrador del producto, como para publicar una versión.
- **Fechas en un calendario.** Los filtros «Creado» y «Resuelto» de la bandeja, el «Informe de satisfacción» y «Tiempo
  en estado» eligen sus fechas en un calendario de un mes en lugar del campo de fecha del navegador. Un período sin fin
  vale desde ese día en adelante en la bandeja y hasta hoy en los informes, que no ofrecen días posteriores a hoy.
- **Enlaces directos en los correos al cliente**
  ([ADR-0108 §8](adr/0108-enlaces-del-panel-con-pagina-de-redireccion.md)). Un mensaje copiado del panel y pegado en el
  editor traía los enlaces de la página de redirección del panel (`<panel>/redirect?url=…`), que solo abre la sesión de
  un agente: el cliente llegaba a la página de inicio de sesión. El editor ahora guarda la dirección a la que lleva cada
  uno, y los correos al cliente (respuestas, firmas, la conversación bajo la respuesta y los avisos del sistema) quitan
  esa página también de lo ya guardado.
- **El panel no nombra su framework.** Las páginas del panel, también las de error, ya no envían
  `X-Powered-By: Nuxt` (la API dejó `X-Powered-By: Express` en 0.23.0).

### Cambios que rompen

- **Historia del ticket:** `GET /v1/tickets/:id/activity` puede devolver la entrada nueva `WORKFLOW_VERSION_CHANGED`
  (`fromVersion`, `toVersion`). Una integración que valide las entradas contra las de 0.23.0 tiene que aceptarla.

Lo nuevo es aditivo:

- `GET /v1/products/:productId/ticket-migrations/preview` (los tickets que pasaría una pasada y los estados que
  necesitan destino), `POST /v1/products/:productId/ticket-migrations` (202 con el `id` de la pasada) y
  `GET /v1/products/:productId/ticket-migrations/:migrationId` (estado, totales y tickets que no pasaron). Errores: 409
  `CONCURRENT_MODIFICATION` (la versión ya no es la vigente) y `TICKET_MIGRATION_IN_PROGRESS`, y 422
  `STATUS_MAPPING_REQUIRED` e `INVALID_STATUS_MAPPING`.
- Los eventos `ticketing.ticket-migration-requested`, `ticketing.ticket-workflow-version-changed` y
  `ticketing.ticket-migration-finished`.

### Actualizar desde 0.23.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas ni cambios en el
chart. Respaldar antes.

- **Dos migraciones,** hacia adelante e idempotentes, que no tocan datos existentes, en cada base de organización:
  `2026-12-11-001-ticket-workflow-version-index` crea el índice `ticket_workflow_version` en `tickets`, y
  `2026-12-11-002-ticket-migrations` crea la colección vacía `ticket_migrations` con sus índices. Con
  `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API las aplica al arrancar; con `false`, correr `migrate` primero.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.23.0 no sabe correr una pasada:
  pasar tickets recién cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.24.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.22.0 o antes:** vale además lo de [«Actualizar desde 0.22.0»](#actualizar-desde-0220).
- **Volver a 0.23.0:** por las migraciones, 0.23.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. Con `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual: no ofrece pasar tickets, una pasada en
  curso no termina, los tickets ya pasados siguen en la versión nueva y su historia guarda una entrada que 0.23.0 no
  conoce.

### Limitaciones conocidas (0.24.0)

- Se pasan todos los tickets de las versiones anteriores juntos: no se puede pasar un solo ticket ni elegir cuáles.
- Pasar tickets no vuelve atrás: para deshacerlo, se publica una versión igual a la anterior y se pasan los tickets a
  ella.
- Siguen las [limitaciones de 0.23.0](#limitaciones-conocidas-0230).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.24.0` (`sha256:f39fd6799e1a31937f6a99b1fc2d062acda1414353d75795fd9a82ce87d6fa6f`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.24.0` (`sha256:0541f3fff163765dbb120d7ee4d86f5451c5e417a1b784e28c020456d2e4f62e`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.24.0` (`sha256:7abf74b16360c810e55758224e5762d3c9682d0e9ffeffd08b3690fcce62af74`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.24.0` |

## 0.23.0 — 2026-12-07

Publicada desde la etiqueta `v0.23.0` (commit `e472c49e`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El panel suma «Cambios recientes», lo que trajo cada versión explicado para quien lo usa, y la API y el panel envían
las cabeceras de seguridad básicas en cada respuesta. Sin migraciones, sin variables nuevas, sin cambios en el chart ni
en `/v1`; la actualización progresiva (`rolling`) sirve.

### Qué trae

- **«Cambios recientes» en el panel.** El número de la versión, al pie del riel, abre `/changelog`: cada versión
  publicada, de la más nueva a la más vieja, con sus cambios en palabras simples, en español y en inglés, y la versión
  instalada marcada. Mientras un agente no abra la página después de una versión nueva, el número muestra «Nuevo». Una
  versión marcada como destacada abre sus cambios en un diálogo una vez por agente al cargar el panel; esta no lo es. Lo
  visto se guarda por agente en el navegador. Lo técnico (API, migraciones, configuración) sigue solo en estas notas
  ([Versiones y publicación](16-versiones-y-publicacion.md)).
- **Cabeceras de seguridad** (hallazgos bajos de un análisis con ZAP sobre `desk.ibuilder.com`). En Kubernetes el
  balanceador lleva `/v1` directo a la API y no agrega cabeceras, así que ahora las envían la API y el panel:
  - la API, en cada respuesta, también en un 404: `X-Content-Type-Options: nosniff` y
    `Strict-Transport-Security: max-age=31536000`, y ya no `X-Powered-By: Express`. Las rutas que sirven archivos
    siguen escribiendo las suyas: el archivo del widget conserva `Access-Control-Allow-Origin: *`
    ([ADR-0113](adr/0113-distribuir-el-widget-desde-la-api.md));
  - el panel suma `Strict-Transport-Security: max-age=31536000` a las que ya enviaba en cada página.

  HSTS no lleva `includeSubDomains`, así que no obliga a `https` a otros nombres del dominio. Un navegador lo ignora
  en una respuesta por `http`, así que una prueba local por `http://localhost` no cambia.

### Actualizar desde 0.22.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin migraciones, sin variables nuevas ni
cambios en el chart; no hace falta respaldo por esta versión, aunque sigue siendo lo indicado.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API).
- **Un proxy propio delante:** si ya agregaba `Strict-Transport-Security` (como el `Caddyfile` del kit de Compose),
  puede quedar repetida con el mismo valor; el navegador usa la primera y no cambia nada. Quitarla del proxy es
  opcional.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.23.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.21.0 o antes:** vale además lo de [«Actualizar desde 0.21.0»](#actualizar-desde-0210).
- **Volver a 0.22.0:** sin migraciones, basta con instalar 0.22.0.

### Limitaciones conocidas (0.23.0)

- Lo visto en «Cambios recientes» se guarda en el navegador: en otro navegador la versión vuelve a mostrar «Nuevo».
- Siguen las [limitaciones de 0.22.0](#limitaciones-conocidas-0220).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.23.0` (`sha256:0ae437480e241e65d75e8b1c11c81a8fef16ca96071b9eeec7cedecd34938c7e`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.23.0` (`sha256:49dc31a4bf73b9e08934abe99867ed6c7d57f483410e93a0225b3042845e4b6a`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.23.0` (`sha256:6fef9eb7278150db95df342990f130e08bc253483de7d477b19f2d5b871fbe71`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.23.0` |

## 0.22.0 — 2026-12-04

Publicada desde la etiqueta `v0.22.0` (commit `bb3a4857`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Los agentes pueden seguir contactos y empresas y recibir sus avisos por mensaje directo de Slack, la mesa de ayuda
agrega y quita personas en copia de un ticket de correo y el encabezado del ticket muestra cuándo se creó. Una migración
que solo crea una colección vacía, sin variables nuevas ni cambios en el chart; la actualización progresiva (`rolling`)
sirve. Trae tres cambios que rompen en `/v1`, todos por valores nuevos en respuestas (ver «Cambios que rompen»).

### Qué trae

- **Seguir contactos y empresas** ([ADR-0140](adr/0140-suscripcion-a-contactos-y-empresas.md)). En la ficha de un
  contacto o de una empresa, el botón «Seguir» avisa en la campana cuando:
  - ese contacto abre un ticket, o se abre uno con esa empresa. Cuenta también un seguimiento, una división, un ticket
    movido a otro producto y un ticket de triage cuando se clasifica en un producto;
  - un ticket existente pasa a esa empresa, lo vincule una persona o el sistema por el dominio del correo.

  Llega un aviso por ticket («Nuevo ticket de ACME» o «Ticket vinculado a ACME»), uno solo si se siguen el contacto y
  su empresa, nunca a quien causó el cambio y solo de tickets que la persona ve. Cualquier agente con un rol en algún
  producto, también un lector, sigue lo que puede leer, hasta 200 contactos y empresas. «Mis suscripciones», en el
  perfil, los lista y permite dejar de seguirlos. Cuando un producto borrado se lleva contactos, sus suscripciones se
  borran.
- **Avisos por mensaje directo de Slack** (ADR-0140). La tabla «Notificaciones» del perfil suma la columna «Slack» para
  cada tipo de aviso, apagada por defecto. Encendida, el aviso llega también por mensaje directo de Tasuke Desk con lo
  mismo que muestra el App Home: el tipo de aviso, el número y el asunto del ticket, el contacto, la empresa, el producto
  y el enlace «Abrir en el panel». Los avisos de SLA suman el reloj y su vencimiento, también los de una derivación.
  Nunca lleva el texto de los mensajes, notas internas, valores de campos personalizados ni el correo o el teléfono del
  cliente. Al tocar «Seguir», la casilla «Avisarme también por Slack» enciende la columna de «Tickets de lo que sigo».
  La organización los activa en «Instalación › Slack» (ver «Actualizar desde 0.21.0»).
- **Personas en copia en un ticket de correo**
  ([ADR-0141](adr/0141-agregar-y-quitar-personas-en-copia.md)). La mesa de ayuda dueña del producto agrega direcciones
  a la copia y quita cualquiera, la haya puesto el cliente o un agente:
  - en el compositor, la línea «Cc» es editable. Los cambios viajan con la respuesta y se aplican cuando se entrega:
    deshacer la respuesta dentro de su ventana los deshace;
  - en la fila «En copia» del encabezado, el cambio es inmediato y no envía nada. Quitar pide confirmación;
  - cuando la respuesta copia a alguien agregado que todavía no recibió nada del ticket, la casilla «Incluir la
    conversación» (desmarcada) agrega debajo la conversación pública del ticket: a lo sumo los últimos 20 mensajes, sin
    notas internas y con los adjuntos solo por nombre. La reciben todos los destinatarios;
  - quien sale de la copia deja de recibir las respuestas y, si escribe, abre un ticket nuevo. La copia admite hasta 50
    direcciones y nunca la del contacto ni un buzón de soporte de la organización;
  - la actividad del ticket dice cuántas personas entraron y salieron de la copia, nunca quiénes.
- **Fecha de creación del ticket.** El encabezado del detalle muestra «Creado el {fecha}» después del origen.

### Cambios que rompen

- **Avisos de lo que se sigue:** `GET /v1/me/notifications` y `GET /v1/me/account-notices` pueden devolver el tipo
  nuevo `SUBSCRIPTION_TICKET` en `items[].kind`, con `subscription` (`target`, `targetId`, `reason` y `name`). Una
  integración que valide `kind` contra la lista cerrada de 0.21.0 tiene que aceptarlo.
- **Actividad del ticket:** `GET /v1/tickets/:id/activity` puede devolver la entrada nueva `PARTICIPANTS_CHANGED`
  (`addedCount`, `removedCount`). Una integración que valide las entradas contra las de 0.21.0 tiene que aceptarla.

Lo nuevo es aditivo:

- `GET /v1/me/subscriptions`, y `PUT` y `DELETE` en `/v1/me/subscriptions/contacts/:id` y
  `/v1/me/subscriptions/companies/:id`. Errores: 403 `SUBSCRIPTION_NOT_ALLOWED`, 404 `SUBSCRIPTION_TARGET_NOT_FOUND` y
  422 `SUBSCRIPTION_LIMIT_REACHED`.
- `GET /v1/me/slack-direct-messages` (`AVAILABLE`, `ORGANIZATION_OFF` o `NO_SLACK_USER`) y, para el administrador de la
  organización, `GET` y `PUT /v1/installation/slack-direct-messages`. El canal `SLACK` en `PATCH /v1/me/preferences`.
- `PATCH /v1/tickets/:id/participants` (`add`, `remove`), y `cc` e `includeConversation` en la respuesta al cliente.
  Errores: 403 `PARTICIPANT_CHANGE_NOT_ALLOWED`, 409 `TICKET_HAS_NO_EMAIL_CONVERSATION` y 422
  `INVALID_PARTICIPANT_ADDRESS`, `PARTICIPANT_IS_CONTACT`, `PARTICIPANT_IS_SUPPORT_MAILBOX` y
  `PARTICIPANT_LIMIT_REACHED`. `awaitingFirstReply` en los participantes del ticket.
- Los eventos `notifications.subscription-added`, `notifications.subscription-removed`, `notifications.agent-notified`,
  `installation.slack-direct-messages-changed` y `ticketing.ticket-participants-changed`.

### Actualizar desde 0.21.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas ni cambios en el
chart. Respaldar antes.

- **Una migración,** hacia adelante e idempotente, que solo crea una colección vacía y no toca datos existentes:
  `2026-12-03-001-customer-subscriptions`, en cada base de organización, la colección `customer_subscriptions` con sus
  índices. Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API la aplica al arrancar; con `false`, correr
  `migrate` primero.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.21.0 no conoce las
  suscripciones, la copia editable ni los mensajes directos: seguir contactos, editar la copia y activar los mensajes
  directos recién cuando termine la actualización.
- **Mensajes directos de Slack,** después de actualizar y solo si se quieren:
  1. actualizar el manifiesto de la app de Slack, que trae la pestaña **Mensajes** encendida y de solo lectura, sin
     alcances nuevos ([Gmail y Slack, «Activar los mensajes directos»](13-instalacion/07-gmail-y-slack.md));
  2. marcar **Enviar avisos por mensaje directo** en **Organización › Instalación › Slack**.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.22.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.20.0 o antes:** vale además lo de [«Actualizar desde 0.20.0»](#actualizar-desde-0200).
- **Volver a 0.21.0:** por la migración, 0.21.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. Con `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual: no lee las suscripciones ni envía
  mensajes directos, y los avisos «Tickets de lo que sigo» y las entradas de la copia ya guardados pueden verse sin su
  texto.

### Limitaciones conocidas (0.22.0)

- Las suscripciones de un contacto o una empresa que ya no existen se borran solo después de borrar un producto, que
  hoy es la única forma en que desaparecen contactos (las empresas no se borran).
- Los mensajes directos llegan solo a usuarios del espacio de trabajo de la instalación (no por Slack Connect) y no se
  editan después: un ticket que cambia no actualiza el mensaje ya enviado.
- «Incluir la conversación» no reenvía los archivos adjuntos, solo sus nombres.
- Siguen las [limitaciones de 0.21.0](#limitaciones-conocidas-0210).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.22.0` (`sha256:6ea75e515271aa4944c0371b6b25dcb464827ac20008e8a1f85c58cde2fa6613`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.22.0` (`sha256:26b8f9609db51d580a99c8fcca745c8f5ff139c9df9561dbac7d388e29cd3a0f`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.22.0` (`sha256:d2b2fd277dfc936e0e06475a4f117a41b6c6fe3e0805e008ce218216eae8e983`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.22.0` |

## 0.21.0 — 2026-12-03

Publicada desde la etiqueta `v0.21.0` (commit `0678b4f1`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Las tablas de los correos entrantes se leen en columnas, el hilo de Slack de un ticket empieza con su descripción y
cada agente elige cómo ver el tiempo del SLA. Sin variables nuevas, sin cambios en el chart ni migraciones; la
actualización progresiva (`rolling`) sirve. No trae cambios que rompen.

### Qué trae

- **Tablas del correo entrante en columnas** ([ADR-0137](adr/0137-tablas-del-correo-entrante-en-columnas.md)). Una
  tabla de datos de un correo (al menos 2 filas y 2 columnas con solo texto, como lo que se pega desde Excel u Outlook)
  llegaba con una celda por línea:
  - cuando la parte HTML del correo trae una tabla de datos, el cuerpo se arma desde ella y la tabla queda en columnas
    alineadas con espacios. Las tablas de maquetación (firmas con logo, boletines, plantillas) se convierten como antes;
  - el panel dibuja cada tabla con letra de ancho fijo y, si es más ancha que la columna, con scroll horizontal dentro
    del mensaje («Tabla del correo» para un lector de pantalla). También en el panel de triage;
  - Slack, los comentarios de Linear, los clientes MCP, las notificaciones y la búsqueda reciben el mismo texto, con las
    columnas separadas por espacios;
  - aplica a los correos que lleguen después de actualizar: los mensajes ya guardados no cambian.
- **Descripción del ticket en el hilo de Slack** ([ADR-0138](adr/0138-descripcion-del-ticket-en-el-hilo-de-slack.md)).
  El hilo de un ticket en el canal del producto y en el de triage empieza ahora, justo después del mensaje padre, con
  el primer mensaje del cliente. Sigue las mismas reglas que los mensajes que el cliente escribe después: texto citado,
  sin la firma, con el correo y el teléfono reemplazados y los adjuntos por nombre (o su cantidad, si la organización no
  muestra el contenido de los mensajes). Nunca va al hilo del equipo especialista ni a un canal `external`. Se publica
  una vez por hilo y solo en los hilos que se abran después de actualizar.
- **Formato del tiempo del SLA como preferencia del agente**
  ([ADR-0139](adr/0139-formato-del-tiempo-del-sla-como-preferencia-del-agente.md)). En el perfil, la preferencia
  «Tiempo del SLA» elige qué muestran los badges del SLA del panel: «Tiempo restante» (el de siempre y el valor por
  defecto), «Fecha y hora» (`DD-MM-YYYY HH:mm`, en la zona del agente), «Automático» (el tiempo restante cuando faltan,
  o pasaron, menos de 24 h; la fecha y hora si no) o «Ambos». Cuando el badge muestra la fecha, su título muestra el
  tiempo restante. No cambian el App Home de Slack ni el detalle del SLA de un ticket.
- **La respuesta de una solicitud interna nombra a quien la pidió**
  ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md)). En un ticket abierto como solicitud interna, el botón
  y el compositor de la respuesta decían «Responder al cliente», aunque quien la lee es una persona del producto de
  origen. Ahora nombran el producto de origen, su interlocutor y el número del ticket de origen («Responder a
  Implementaciones · lo verá Olga Origen en IBU-77»), o dicen «Responder al solicitante» mientras el origen no se
  conoce. Los demás tickets siguen con «Responder al cliente».

### API y SDK

Todo es aditivo en `/v1`: la comparación con 0.20.0 no encuentra cambios que rompen.

- `slaTimeFormat` (`relative`, `dateTime`, `auto` o `both`) en `preferences` de `GET /v1/me` y `GET /v1/me/profile`, y
  en `PATCH /v1/me/preferences`. Un valor desconocido es un 422 `INVALID_AGENT_PREFERENCES`. Un agente guardado antes
  lee `relative`.
- `tables` (`[{ start, length }]`, desplazamientos UTF-16 como los de `links`) en los mensajes de `GET /v1/tickets/:id`
  y `GET /v1/triage/tickets/:id`. Es opcional: un mensaje sin tablas no lo trae.

### Actualizar desde 0.20.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin cambios en el
chart y sin migraciones.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.20.0 no conoce `slaTimeFormat`:
  elegir «Tiempo del SLA» recién cuando termine la actualización. Mientras conviven, un hilo de Slack que abra una
  réplica de 0.20.0 empieza sin la descripción y un correo que procese llega como antes.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.21.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.19.0 o antes:** vale además lo de [«Actualizar desde 0.19.0»](#actualizar-desde-0190).
- **Volver a 0.20.0:** sin migraciones, 0.20.0 arranca y lee todo. No conoce `tables`, así que las tablas se ven como
  texto con las columnas separadas por espacios, ni `slaTimeFormat`, así que los badges vuelven al tiempo restante. Cuando
  0.20.0 guarde un agente (por ejemplo, al cambiar otra preferencia), su elección de «Tiempo del SLA» se pierde.

### Limitaciones conocidas (0.21.0)

- Las tablas en columnas solo llegan con los correos nuevos; para los anteriores, el HTML original sigue en
  `correo-original.html.txt` mientras la retención no lo borre.
- La fecha y hora del SLA se escribe siempre `DD-MM-YYYY HH:mm`, también en inglés, y el corte de «Automático» es fijo
  (24 h).
- En un ticket de solicitud interna, las etiquetas de la conversación («Respuesta al cliente»), la casilla «Esperar
  respuesta del cliente» y el botón «Responder al cliente» del hilo de Slack siguen diciendo «cliente».
- Siguen las [limitaciones de 0.20.0](#limitaciones-conocidas-0200).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.21.0` (`sha256:5d609dcb6802d964035f8522985b59bbba60a2038606dcd37aa0624563779ed9`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.21.0` (`sha256:28d68e9301e5591b15689a8bc4412acba1a4295df95b07cedd2ae7e550fd795e`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.21.0` (`sha256:647708bf1b47ab13754f0e54107557774b4b4851a824792c80155f80040ddd21`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.21.0` |

## 0.20.0 — 2026-12-03

Publicada desde la etiqueta `v0.20.0` (commit `e7005484`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Un producto puede dejar de medir el tiempo para tomar en equipos derivados concretos. Sin variables nuevas, sin cambios
en el chart ni migraciones; la actualización progresiva (`rolling`) sirve. **Trae cambios que rompen** (ver más abajo).

### Qué trae

- **Tiempo para tomar opcional por equipo derivado** ([ADR-0136](adr/0136-tiempo-para-tomar-opcional-por-equipo-derivado.md)).
  Para los equipos que reparten las derivaciones con «Asignar» y no usan «Tomar», donde el reloj «Tomar» corría hasta
  vencer y avisaba sin servir:
  - en «Configuración → SLA → General», debajo de «Medir la primera respuesta», la sección «Tiempo para tomar por
    equipo» lista los equipos derivados del producto, cada uno con el interruptor «Medir el tiempo para tomar». Viene
    encendido. Lo cambia el administrador del producto; los demás roles lo ven en el resumen de solo lectura;
  - apagado en un equipo, las derivaciones que llegan a ese equipo (al abrirse o al redirigirse) solo tienen el reloj
    «Resolver». Las derivaciones pendientes de ese equipo suspenden su reloj «Tomar»: sigue contando, pero no se
    muestra, no avisa, no ordena la cola ni cuenta como vencido. Al encenderlo de nuevo vuelve con el tiempo acumulado
    (puede quedar en riesgo o vencido al instante). Un tramo que nació sin «Tomar» nunca lo tiene;
  - «Resolver» se sigue midiendo en todos los equipos, y las metas de «Tomar» de cada política se conservan, porque
    valen para los demás equipos del mismo nivel;
  - sin «Tomar», la insignia (cola, kanban, detalle, fila de derivación del ticket y Slack Home) muestra solo
    «Resolver», la cola se ordena por su vencimiento y no hay avisos de «Tomar» (tampoco los ya agendados). Tomar una
    derivación sigue funcionando igual.

### Cambios que rompen

- **SLA de la derivación:** `sla.take` puede ser `null` en `GET /v1/escalations`, `GET /v1/escalations/:id`,
  `GET /v1/me/escalations` y `GET /v1/tickets/:id/escalations`, y en `get_ticket` y `list_my_escalations` del servidor
  MCP, cuando el tramo actual no tiene ese reloj o lo tiene suspendido. El tipo `EscalationSla` del SDK cambia igual.
  Una integración que lea `take` sin comprobar `null` tiene que hacerlo; mientras ningún equipo apague el interruptor,
  sigue llegando como antes.

Lo nuevo es aditivo: `unmeasuredTakeTeamIds` en `GET` y `PUT /v1/products/:productId/sla`. En el `PUT` es opcional y,
si falta, vale vacía, así que un `PUT` sin ella vuelve a medir «Tomar» en todos los equipos. Solo admite equipos
derivados del producto: la mesa de ayuda o un equipo de otro producto son un 422 `INVALID_SLA_SETTINGS`.

### Actualizar desde 0.19.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin cambios en el
chart y sin migraciones.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.19.0 no conoce el interruptor
  y su panel guardaría el SLA sin la lista: apagar «Medir el tiempo para tomar» recién cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.20.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.18.0 o antes:** vale además lo de [«Actualizar desde 0.18.0»](#actualizar-desde-0180).
- **Volver a 0.19.0:** sin migraciones, 0.19.0 arranca, pero no sabe leer una derivación cuyo tramo no tiene reloj
  «Tomar». Solo es seguro si ningún equipo apagó el interruptor; si alguno lo hizo, lo indicado es restaurar el
  respaldo.

### Limitaciones conocidas (0.20.0)

- Solo se puede dejar de medir «Tomar» por equipo; «Resolver» se mide siempre que el SLA del producto esté encendido, y
  los equipos de un mismo nivel comparten las metas de su política.
- Al apagar o encender un equipo, la insignia y los avisos lo respetan de inmediato; el orden de la cola de sus
  derivaciones pendientes cambia cuando las recorre la tarea en segundo plano o cuando se toca cada derivación.
- Siguen las [limitaciones de 0.19.0](#limitaciones-conocidas-0190).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.20.0` (`sha256:d2203aa5aeeb88de565bf9301fede41f30607ab09f8bb32de97e0a805c55d523`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.20.0` (`sha256:e5c2e69d965f890744878dbc43483320393384c242bbeaab27ec29f9cc98d37e`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.20.0` (`sha256:0a62139175ffe4dbd99b075b7eb9137b0cb91f4880dc52e545c85c9d047fd460`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.20.0` |

## 0.19.0 — 2026-12-02

Publicada desde la etiqueta `v0.19.0` (commit `028984fc`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Un producto puede dejar de medir la primera respuesta de su SLA, y la cola de derivaciones se filtra por quién tiene
cada derivación. Sin variables nuevas, sin cambios en el chart ni migraciones; la actualización progresiva (`rolling`)
sirve. **Trae cambios que rompen** (ver más abajo).

### Qué trae

- **Medir la primera respuesta, por producto** ([ADR-0135](adr/0135-meta-de-primera-respuesta-opcional-por-producto.md)).
  Para los productos cuya mesa de ayuda no le responde al cliente por un canal público, donde la primera respuesta
  nunca se podría cumplir:
  - en «Configuración → SLA», el administrador del producto apaga «Medir la primera respuesta». Viene encendido, y un
    producto que nunca lo tocó lo sigue midiendo;
  - apagado, los tickets nuevos solo tienen el reloj de resolución. Los tickets en curso suspenden su reloj de primera
    respuesta: sigue contando, pero no se muestra, no avisa, no ordena la bandeja ni cuenta como vencido. Al encenderlo
    de nuevo vuelve con el tiempo acumulado (puede quedar en riesgo o vencido al instante). Los tickets creados mientras
    estuvo apagado nunca lo tienen;
  - las metas de primera respuesta de cada política se conservan y se siguen validando; el editor las muestra
    deshabilitadas con «Este producto no mide la primera respuesta.»;
  - sin ese reloj, la insignia, los filtros «En riesgo» y «Vencidos», el orden por vencimiento y los filtros del
    servidor MCP miran solo la resolución, y no hay avisos de primera respuesta (tampoco los ya agendados);
  - una condición de una regla de automatización sobre el SLA de primera respuesta no se cumple en un ticket sin ese
    reloj, ni con «es» ni con «no es». El editor de reglas lo advierte, sin impedir guardar.
- **Filtro «Asignada a» en la cola de derivaciones** ([ADR-0134](adr/0134-filtro-asignada-a-mi-en-la-cola-de-derivaciones.md)).
  La cola suma el selector «Asignada a» junto a «Equipo» y «Estado»; «Mí» lista solo las derivaciones cuyo tramo
  actual tiene al agente como responsable, en la tabla, el kanban y sus conteos, y queda en la dirección para
  compartir la vista. Quien tiene cola de derivaciones pero no es de una mesa de ayuda ve «Mis derivaciones» en el menú.
  En la API, `GET /v1/escalations` y `GET /v1/escalations/state-counts` aceptan `assignee=me`.
- **Las personas en los selectores** ([ADR-0134](adr/0134-filtro-asignada-a-mi-en-la-cola-de-derivaciones.md)). En
  los controles «Asignar» y en los filtros de personas del panel, el agente con sesión va primero y después el resto,
  por orden alfabético.

### Cambios que rompen

- **SLA del ticket:** `sla.firstResponse` puede ser `null` en `GET /v1/tickets/:id`, en las filas de las listas de
  tickets y en `get_ticket` y `search_tickets` del servidor MCP, cuando el ticket no tiene ese reloj o lo tiene
  suspendido. El tipo `TicketSla` del SDK cambia igual. Una integración que lea `firstResponse` sin comprobar `null`
  tiene que hacerlo; mientras ningún producto apague el interruptor, sigue llegando como antes.

Lo nuevo es aditivo: `measureFirstResponse` en `GET` y `PUT /v1/products/:productId/sla` (en el `PUT` es opcional y,
si falta, vale encendido) y el parámetro `assignee` de la cola de derivaciones.

### Actualizar desde 0.18.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin cambios en el
chart y sin migraciones.

- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.18.0 no conoce el interruptor:
  apagar «Medir la primera respuesta» recién cuando termine la actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.19.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.17.0 o antes:** vale además lo de [«Actualizar desde 0.17.0»](#actualizar-desde-0170).
- **Volver a 0.18.0:** sin migraciones, 0.18.0 arranca, pero no sabe leer un ticket sin reloj de primera respuesta.
  Solo es seguro si ningún producto apagó el interruptor; si alguno lo hizo, lo indicado es restaurar el respaldo.

### Limitaciones conocidas (0.19.0)

- Solo se puede dejar de medir la primera respuesta; la resolución y los relojes de las derivaciones se miden siempre
  que el SLA del producto esté encendido.
- Siguen las [limitaciones de 0.18.0](#limitaciones-conocidas-0180).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.19.0` (`sha256:a9844425bf01eb2907436807955f37e65eec6f1661b3b33b5c77c5e772e59f3e`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.19.0` (`sha256:2c68583064440380ea6dfd954466ce3bfbad9b154bd58eec6d59b27b4786bcaa`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.19.0` (`sha256:247cd69cd95a1b8f782de88f5ba3d49941fe8d28844754a3cfde46684c169658`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.19.0` |

## 0.18.0 — 2026-12-02

Publicada desde la etiqueta `v0.18.0` (commit `52e925ba`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Los agentes usan la API REST desde sus scripts con tokens de acceso personal, y «Asistentes de IA» suma ChatGPT, Cursor,
Gemini y mcp-remote. Sin variables nuevas ni cambios en el chart; dos migraciones crean las colecciones de los tokens y
la actualización progresiva (`rolling`) sirve. **Trae cambios que rompen** (ver más abajo).

### Qué trae

- **Tokens de acceso personal** ([ADR-0131](adr/0131-tokens-de-acceso-personal.md)). Un agente usa la API REST desde un
  script o una herramienta propia, en todos sus productos y con sus permisos:
  - el administrador de la organización los activa en «Organización → Acceso → Tokens de acceso personal». Están
    apagados por defecto y, apagados, ningún token autentica;
  - cada agente crea, lista y revoca los suyos en «Mi perfil», hasta 10 activos, con vencimiento de 30, 90 o 365 días o
    sin vencimiento (90 por defecto). El token (`tsp_…`) se muestra una sola vez y se guarda solo como hash;
  - se envía en `Authorization: Bearer`. Actúa como el agente, con los productos y roles que tenga en cada llamada, pero
    nunca con la administración de la organización. No sirve en el servidor MCP ni en la sesión del panel, y con él no
    se crean otros tokens, no se autorizan IAs ni se vinculan cuentas;
  - el administrador ve y revoca los tokens de todos los agentes, sin ver nunca un secreto. Desactivar a un agente
    revoca sus tokens;
  - rutas nuevas: `POST` y `GET /v1/me/personal-access-tokens`, `POST /v1/me/personal-access-tokens/:id/revocation`,
    `GET /v1/personal-access-tokens`, `POST /v1/personal-access-tokens/:id/revocation` y
    `GET` y `PUT /v1/personal-access-tokens-setting` ([Casos de uso](04-casos-de-uso.md),
    [Autenticación](09-autenticacion.md)).
- **ChatGPT, Cursor y Gemini como clientes MCP** ([ADR-0132](adr/0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md)).
  «Asistentes de IA» suma tres clientes, cada uno apagado por defecto, con sus permisos de contenido y el aviso de su
  proveedor (OpenAI, Cursor y Google). Deshabilitar uno revoca las autorizaciones de sus agentes. Cada agente se conecta
  con la misma dirección del servidor MCP que usa Claude:
  - **ChatGPT** y **Antigravity** entran por los metadatos de cliente que publican sus dueños, sin configuración extra;
  - **Cursor** entra por sus metadatos de cliente o, si no los usa, con el client id `tasuke-cursor` en `auth.CLIENT_ID`
    de su `mcp.json`;
  - **Gemini CLI** entra con el client id `tasuke-gemini-cli` en `oauth.clientId` de su configuración;
  - los dos client ids son públicos, sin secreto, y solo vuelven a la máquina del agente (`localhost`). La página de
    cada cliente los muestra para copiar;
  - quedan fuera la app de Gemini de consumo y los agentes remotos de Cursor y de Antigravity. Gemini Enterprise espera
    una prueba en staging.
- **mcp-remote para Claude Desktop** ([ADR-0133](adr/0133-mcp-remote-como-cliente-mcp-local.md)). Para cuando la
  organización de Claude no permite conectores personalizados, «Asistentes de IA» suma «mcp-remote (aplicación
  local)», apagado por defecto y con sus propios permisos:
  - la página muestra la configuración para copiar en `claude_desktop_config.json`, con `mcp-remote@0.17.2` fijado
    (provisorio hasta la prueba en staging) y el client id `tasuke-mcp-remote`, y los requisitos: Node.js 18 o
    posterior, servidores locales permitidos y reiniciar Claude Desktop;
  - su aviso dice que Tasuke Desk no sabe qué IA recibe el contenido, y la página remite a Cursor y Gemini, que tienen
    su propio cliente;
  - los tokens quedan en `~/.mcp-auth` de la máquina del agente; el agente los revoca en «IAs conectadas».

### Cambios que rompen

- **Clientes MCP:** `GET` y `PUT /v1/mcp-clients` (en `catalog[].client` y `clients[].client`) y
  `GET /v1/me/mcp-grants` (en `items[].client`) pueden devolver los valores nuevos `chatgpt`, `cursor`, `gemini` y
  `mcp-remote`. Una integración que valide `client` contra la lista cerrada de 0.17.0 tiene que aceptarlos.

Lo nuevo es aditivo: las rutas de los tokens de acceso personal, sus códigos de error y los eventos
`identity.personal-access-token-created`, `identity.personal-access-token-revoked` e
`installation.personal-access-tokens-configured`.

### Actualizar desde 0.17.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas ni cambios en el
chart. Respaldar antes.

- **Dos migraciones,** hacia adelante e idempotentes, que solo crean colecciones vacías y no tocan datos existentes:
  - `2026-12-02-001-personal-access-tokens`, en cada base de organización: la colección `personal_access_tokens` con
    sus índices;
  - `2026-12-02-002-directory-personal-access-tokens`, en el directorio: la colección `personal_access_tokens`, con la
    que la API resuelve la organización de un token.

  Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API las aplica al arrancar; con `false`, correr `migrate`
  primero.
- **Actualización progresiva:** sirve (`rolling`, sin detener la API). Una réplica de 0.17.0 no conoce los tokens de
  acceso personal ni los clientes MCP nuevos: activar los tokens y habilitar esos clientes recién cuando termine la
  actualización.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.18.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.16.2 o antes:** vale además lo de [«Actualizar desde 0.16.2»](#actualizar-desde-0162).
- **Volver a 0.17.0:** por las migraciones, 0.17.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. Con `MIGRATIONS_ALLOW_DOWNGRADE=true` arranca igual: no lee las colecciones nuevas, así que los
  tokens de acceso personal dejan de autenticar.

### Limitaciones conocidas (0.18.0)

- Un token de acceso personal tiene todos los permisos del agente salvo la administración de la organización: no hay
  tokens de solo lectura ni limitados a un producto.
- Siguen las [limitaciones de 0.17.0](#limitaciones-conocidas-0170).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.18.0` (`sha256:d31f39d9d0342f5198f45350b2d33bdc5bdd11631e786d354fa8f0a0375ac8ed`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.18.0` (`sha256:068c7a063ecb0aed9d89ea2142e34feed81fe73a81a3c9d85fa351455ebc06de`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.18.0` (`sha256:8c3b76cf08df1c05c196e1b9358b1210d30da51d4581c8efdfbd6216e1311342`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.18.0` |

## 0.17.0 — 2026-12-01

Publicada desde la etiqueta `v0.17.0` (commit `f7240111`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Las derivaciones se ven como tabla o como kanban y, por defecto, sin filtros; asignar una derivación ya no la toma; la
bandeja y el MCP filtran por fechas, y el MCP pagina y cuenta tickets. Sin migraciones de datos y sin variables nuevas;
la API crea al arrancar los índices nuevos, pero hay que detener la API para actualizar. **Trae cambios que rompen** (ver más abajo).

### Qué trae

- **Derivaciones en tabla o kanban** ([ADR-0129](adr/0129-tabla-y-kanban-de-las-derivaciones.md)):
  - «Derivaciones» y «Mis derivaciones» tienen el selector «Tabla / Kanban» de la bandeja. La elección se guarda en la
    dirección (`layout=kanban`) y en el navegador, compartida por las dos pantallas;
  - cada filtro tiene la opción «Todos», que es la opción por defecto: «Derivaciones» muestra todos los equipos que el
    agente puede leer y todos los estados (también «Abiertas» o un estado); «Mis derivaciones» tiene el filtro de estado
    («Todos», «Abiertas», «Cerradas») en sus tres vistas;
  - el kanban tiene una columna por estado. «Resuelta» y «Devuelta» empiezan colapsadas, salvo cuando el filtro deja solo
    columnas cerradas. Cada columna carga su página y muestra su total;
  - arrastrar una tarjeta toma, suelta, pide información, responde, resuelve o devuelve la derivación con los mismos
    permisos que el detalle. Cuando el paso pide un texto (la pregunta, la respuesta, la resolución o el motivo), se abre
    el mismo formulario del detalle. Sin arrastrar, se usa «Cambiar estado» en el menú de la tarjeta.
- **Asignar una derivación no la toma** ([ADR-0130](adr/0130-asignar-una-derivacion-no-la-toma.md)):
  - asignar una derivación pendiente la deja «Pendiente», también cuando alguien se la asigna a sí mismo. El panel muestra
    «Asignada a …». Solo «Tomar» la pasa a «En curso» y cumple el reloj de tomar, así que el tiempo de toma mide cuándo
    alguien se hizo cargo de verdad;
  - cualquier integrante del equipo puede tomar una derivación asignada a otra persona, y el historial dice a quién se la
    sacó;
  - «Soltar» le quita la asignación a una pendiente, y al desactivar un agente se sueltan también las pendientes asignadas
    a él. Los avisos de riesgo y vencimiento de una pendiente asignada llegan a su asignado.
- **Filtros por fecha en la lista de tickets** ([ADR-0128](adr/0128-paginacion-y-conteos-en-el-mcp.md) §4):
  `GET /v1/tickets`, la búsqueda de texto y los conteos del tablero aceptan `createdFrom`, `createdTo`, `solvedFrom` y
  `solvedTo`, y la bandeja del panel los ofrece.
- **MCP** ([ADR-0128](adr/0128-paginacion-y-conteos-en-el-mcp.md)):
  - `search_tickets` pagina con `limit` (10 por defecto, hasta 50) y `nextCursor`, y acepta los rangos de fechas;
  - la herramienta nueva `count_tickets` cuenta tickets agrupados por categoría, estado, prioridad, tema, producto,
    asignado o por semana o mes de creación o resolución, en la zona horaria del agente.
- **Solicitudes a otro producto:** la pestaña de la solicitud en el ticket de origen muestra los archivos de la
  conversación del ticket dependiente: las imágenes en su lugar y el resto como descargas
  (`GET /v1/tickets/:id/dependencies/:dependentTicketId/attachments/:attachmentId`).

### Cambios que rompen

- **`GET /v1/escalations`:**
  - `teamId` pasa a ser opcional; sin él hay que enviar `productId` (si faltan los dos, 422);
  - sin `state`, ahora devuelve **todos los estados**, no solo las abiertas. Para seguir recibiendo solo las abiertas, hay
    que enviar `state=open`;
  - `state` acepta además `open` y `closed`.
- **`GET /v1/me/escalations`:** sin `state`, ahora devuelve todos los estados (antes, las abiertas). `state` (`all`,
  `open`, `closed` o un estado) vale para las tres vistas, y ya no responde 422 cuando la vista no es `opened`.
- **`POST /v1/escalations/:id/assignee`:** asignar una derivación `PENDING` la deja en `PENDING` (antes pasaba a
  `IN_PROGRESS` y cumplía el reloj de tomar). Una integración que asignaba para tomar tiene que llamar a
  `POST /v1/escalations/:id/take`.

Lo nuevo es aditivo: `GET /v1/escalations/state-counts`, `GET /v1/me/escalations/state-counts`, los filtros por fecha de
`GET /v1/tickets` y el campo opcional `previousAgentId` en el evento `escalations.escalation-taken` y en la entrada
`ESCALATION_TAKEN` del historial.

### Actualizar desde 0.16.2

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart, pero **no alcanza una actualización progresiva (`rolling`)**: el evento `escalations.escalation-taken` lleva
el campo nuevo `previousAgentId`, y una réplica de 0.16.2 que conviva con 0.17.0 lo rechaza y deja el evento fallido, sin
reintento. Hay que detener la API antes de actualizar y desplegar con `Recreate`
([Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)): la API queda sin servicio
menos de un minuto. Volver a 0.16.2 es posible con `helm rollback`, también deteniendo la API antes.

- **Índices nuevos:** la API los crea al arrancar (cuatro en `escalations` y dos índices parciales de `solvedAt` en
  `tickets`). En una base grande, el primer arranque puede tardar un poco más.
- **Derivaciones existentes:** las que pasaron a «En curso» por una asignación anterior siguen así; no se modifican.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.17.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`).
- **Desde 0.16.1 o antes:** vale además lo de [«Actualizar desde 0.16.1»](#actualizar-desde-0161).

### Limitaciones conocidas (0.17.0)

- El arrastre en el kanban de derivaciones no ofrece redirigir ni asignar: siguen en el detalle y en el menú de la
  tarjeta.
- Siguen las [limitaciones de 0.16.0](#limitaciones-conocidas-0160).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.17.0` (`sha256:b047a7682d331f30a204ae044a91cdc29ebe703cb11c6552c1e328839591bd80`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.17.0` (`sha256:d8391b0c0411806e952d2d9307547917904148355718cbf3655d94eb7712f59f`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.17.0` (`sha256:9fadd566489ce1c282fb26bcb76369e0bd9dceceb70ee4022a932b9361324c13`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.17.0` |

## 0.16.2 — 2026-12-01

Publicada desde la etiqueta `v0.16.2` (commit `891fd864`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Corrige el widget insertado en la página de un producto: no mostraba ningún campo personalizado. Solo cambia la API: sin
migraciones, sin variables nuevas y sin cambios en el chart; en Kubernetes se actualiza con el despliegue habitual.

### Qué trae

- **Campos personalizados en el widget:** `GET /v1/me/form` ahora responde CORS como el resto de las rutas del cliente
  ([Autenticación](09-autenticacion.md)). Antes, el navegador bloqueaba esa petición desde la página de un producto o de un
  grupo, y el widget abría el ticket sin campos personalizados, incluidos los campos «Del sitio» con las opciones que firma
  el producto. Con un campo así obligatorio, el ticket no se podía crear desde el widget.

### Cambios que rompen

Ninguno. Sin cambios en `/v1`.

### Actualizar desde 0.16.1

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart; una actualización progresiva (`rolling`) basta, y volver a 0.16.1 es posible con `helm rollback`.

- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.16.2/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). La corrección está en la API: un widget fijado a 0.16.1 o anterior también muestra los campos.
- **Desde 0.16.0 o antes:** vale además lo de [«Actualizar desde 0.16.0»](#actualizar-desde-0160).

### Limitaciones conocidas (0.16.2)

- Siguen las [limitaciones de 0.16.0](#limitaciones-conocidas-0160).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.16.2` (`sha256:341a5465bec4910577c05cc5aa943782260fdda46294af2f59cf3e3be8ea9257`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.16.2` (`sha256:e24bd0b1270f36200a6a2115be10436144d1cb067f8ca423393e0904f38316dc`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.16.2` (`sha256:c0d60e00cdaa3ad05fbab89831a1b34fccfe300c2524b88f421c522f022cce94`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.16.2` |

## 0.16.1 — 2026-12-01

Publicada desde la etiqueta `v0.16.1` (commit `523664fd`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

Corrige la pantalla «Formulario» del panel (producto › formulario) cuando un producto tiene muchos temas. Solo cambia el
panel: sin migraciones, sin variables nuevas, sin cambios en la API ni en el chart; en Kubernetes se actualiza con el
despliegue habitual.

### Qué trae

- **Pantalla «Formulario» del panel:**
  - cada columna conserva su propia altura: una lista larga de temas ya no estira el panel de campos;
  - en una pantalla ancha, la lista de temas y la vista previa del widget se quedan a la vista al desplazar la página, y
    la lista se desplaza por su cuenta;
  - con más de diez temas aparece un cuadro «Buscar tema» que ignora acentos y mayúsculas y mantiene los temas
    superiores de cada coincidencia. Si nada coincide, muestra «Ningún tema coincide con «…».».

### Cambios que rompen

Ninguno. Sin cambios en `/v1`.

### Actualizar desde 0.16.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart; una actualización progresiva (`rolling`) basta, y volver a 0.16.0 es posible con `helm rollback`.

- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.16.1/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`).
- **Desde 0.15.0 o antes:** vale además lo de [«Actualizar desde 0.15.0»](#actualizar-desde-0150).

### Limitaciones conocidas (0.16.1)

- Siguen las [limitaciones de 0.16.0](#limitaciones-conocidas-0160).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.16.1` (`sha256:fba17dca2c553d77b7ddacf4d7ebcf2cc150e6f2db6700f6af3e7026611be1f3`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.16.1` (`sha256:67d3cf9a5bc3203b71ed3b03b88880e6781388442f7088fa3a42e1c6b6f90730`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.16.1` (`sha256:93acfd14e8855cae8feca5362465ddf578d4609c17dab8e04b2ac8050d1acd95`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.16.1` |

## 0.16.0 — 2026-12-01

Publicada desde la etiqueta `v0.16.0` (commit `b39c1e64`). Las referencias de las imágenes y del chart están en «Artefactos», al final de
esta sección.

El widget busca entre las opciones de un campo de selección largo: un campo personalizado de tipo selección con más de
10 opciones se muestra como un cuadro de búsqueda en lugar de una lista desplegable. Sin migraciones, sin variables
nuevas, sin cambios en la API ni en el chart; en Kubernetes se actualiza con el despliegue habitual.

### Qué trae

- **Búsqueda en los campos de selección largos del widget**
  ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md)):
  - un campo personalizado de tipo selección con más de 10 opciones se muestra como un cuadro combinado con búsqueda
    (`<tasuke-option-search>`): la persona escribe y la lista se filtra sin distinguir mayúsculas ni acentos. El texto de
    ayuda del cuadro es «Escribe para buscar» y, si nada coincide, se muestra un aviso de sin resultados. Hasta 10
    opciones, el campo sigue siendo una lista desplegable;
  - el control sigue el patrón ARIA de cuadro combinado (teclado y lectores de pantalla);
  - **Personalización:** el widget expone las partes `custom-field-options`, `custom-field-option` y
    `custom-field-no-results` para darles estilo desde la página que lo incrusta. Están en el
    [README del widget](../packages/widget/README.md).

### Cambios que rompen

Ninguno. Sin cambios en `/v1`.

### Actualizar desde 0.15.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas, sin migraciones y sin
cambios en el chart; una actualización progresiva (`rolling`) basta, y volver a 0.15.0 es posible con `helm rollback`.

- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.16.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`).
- **Desde 0.14.0 o antes:** vale además lo de [«Actualizar desde 0.14.0»](#actualizar-desde-0140).

### Limitaciones conocidas (0.16.0)

- El umbral de 10 opciones no es configurable.
- Siguen las [limitaciones de 0.15.0](#limitaciones-conocidas-0150).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.16.0` (`sha256:735d99aa983322905e18e6b3fe7b54a5a8b53a87feb23f95cd072ccbedc1ce27`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.16.0` (`sha256:c80479f16a5c3c7096af13805eb9cbe132605ab2d164d2c1b1d28d6da9276731`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.16.0` (`sha256:19d9218e48a46b7903618d11219b0b4ae0d78c6db64ebe75bd376ea6adb811ad`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.16.0` |

## 0.15.0 — 2026-12-01

Publicada desde la etiqueta `v0.15.0` (commit `7c8bd0b6`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Una solicitud interna a otro producto lleva el contexto del ticket de origen: la conversación pública, las notas
internas que el agente marca y sus adjuntos. El ticket de origen cambia de estado según de quién es el turno, con las
solicitudes internas y con las derivaciones, y suma el estado «Información solicitada» cuando el otro lado espera a la
mesa de ayuda. El detalle del ticket muestra las personas «En copia» de un ticket de correo, y el compositor dice a quién
le llega la respuesta. Una migración por organización, un cambio aceptado en `/v1`, sin variables nuevas ni cambios en el
chart; en Kubernetes se actualiza sin que convivan las dos versiones.

### Qué trae

- **Contexto copiado en las solicitudes internas**
  ([ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) §1):
  - al abrir una solicitud a otro producto se copian al ticket nuevo la conversación pública del origen (los mensajes
    del cliente y las respuestas que ya salieron), las notas internas que el agente marca (hasta 50; sin marcar, ninguna)
    y sus adjuntos. Los campos personalizados se heredan como al mover; las etiquetas no se copian;
  - cada copia se muestra como «copiado de» el ticket de origen. Una copia no es un mensaje nuevo: no envía nada, no
    fija la primera respuesta del SLA, no dispara automatizaciones ni avisos y no llega a Slack, al correo, a Linear ni a
    otra integración;
  - en el ticket nuevo, una copia escrita por el cliente muestra su nombre, nunca su correo ni su teléfono. El contacto
    del cliente no pasa a ser contacto del ticket nuevo;
  - el diálogo «Abrir solicitud a otro producto» dice qué se copia y ofrece la lista de notas para marcar, con la misma
    advertencia del diálogo de mover: revisar que no nombren derivaciones ni equipos de este producto;
  - **API:** `POST /v1/tickets/{id}/internal-requests` acepta `noteIds` opcional; un id que no es
    una nota interna de un agente del ticket de origen responde 422 `VALIDATION_FAILED`. Los mensajes de la vista del
    ticket suman `authorName` en una copia.
- **Estado por turnos con otros equipos y productos**
  ([ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) §2 a §5):
  - las solicitudes internas abiertas cuentan como derivaciones abiertas: al abrirse la primera, el ticket de origen
    pasa a «En revisión interna»; al cerrarse la última, a «Pendiente de comunicar» si alguna se resolvió, o a «En
    progreso» si todas se devolvieron o descartaron;
  - **«Información solicitada»:** cuando una derivación pide información a la mesa de ayuda, o el ticket del otro
    producto espera la respuesta del solicitante, el ticket de origen pasa de «En revisión interna» a «Información
    solicitada», y vuelve cuando la mesa de ayuda responde. Pedir información en una derivación ya no deja el ticket
    quieto;
  - son movimientos del sistema, solo desde el estado que puso el sistema: si un agente movió el ticket mientras tanto,
    no se mueve, y nunca va a una categoría `SOLVED`;
  - «Información solicitada» es un estado nuevo de cada producto, de categoría `OPEN` (el reloj del SLA corre y el
    cliente ve «En curso»), con el cuarto rol de sincronización `INFORMATION_REQUESTED`. No se archiva; la bandeja
    filtra por él;
  - **API:** el rol de sincronización suma `INFORMATION_REQUESTED` en el catálogo de estados, en los filtros de
    `GET /v1/tickets` y `GET /v1/tickets/status-counts` y en `POST /v1/tickets/search`.
- **Participantes «En copia» en el detalle del ticket**
  ([ADR-0127](adr/0127-participantes-en-copia-en-el-detalle-del-ticket.md)):
  - el encabezado de un ticket de correo muestra, debajo de «Contacto», la fila «En copia» con las personas que recibían
    el hilo en `To` y `Cc`, en orden de llegada: las 3 primeras y «Ver N más» para el resto. Un ticket sin participantes
    no muestra la fila;
  - el compositor de respuestas al cliente muestra «Para» con el contacto y «Cc» con los participantes, antes de
    escribir. Solo informa: el agente sigue sin agregar ni quitar destinatarios;
  - solo los miembros de la mesa de ayuda dueña del producto ven las direcciones y los nombres; los demás lectores ven
    la cantidad («3 personas») con la aclaración «Solo la mesa de ayuda del producto ve quiénes son.»;
  - **API:** la ruta nueva `GET /v1/tickets/{id}/participants` (`Cache-Control: no-store`) devuelve
    `{ count, participants }` a la mesa de ayuda y solo `{ count }` al resto. La vista del ticket no cambia.

### Cambios que rompen

- **Cambio aceptado en `/v1`**, listado en `.github/oasdiff/accepted-breaks-v0.14.0.txt` (ADR-0016). Un cliente tiene
  que tolerar valores que no conoce:
  - **El rol de sincronización `INFORMATION_REQUESTED`**
    ([ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md), aceptado el 2026-12-01) puede llegar en
    `syncRole` de los estados de `GET /v1/products/{productId}/statuses`.
- **Las derivaciones mueven el estado del ticket** al pedir información y al responderla (ver «Qué trae»). Una
  automatización o un filtro que dependía de que el ticket quedara quieto tiene que revisarse.
- **Despliegue sin convivencia de versiones:** ver «Actualizar desde 0.14.0».

### Actualizar desde 0.14.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas ni cambios en el
chart. Respaldar antes.

- **Una migración,** hacia adelante e idempotente, en cada base de organización:
  - `2026-11-30-001-information-requested-status` agrega a cada catálogo de estados el estado «Información solicitada»
    (categoría `OPEN`, rol `INFORMATION_REQUESTED`) al final de la lista. Si ya hay un estado activo con ese nombre, usa
    «Información solicitada (sistema)». No publica versiones nuevas del flujo ni reescribe tickets ni estados pasados.
    Deja en cada organización la tarea `products.finish-information-requested-rollout`, una hora después, que agrega el
    estado a un catálogo creado mientras tanto sin él.

  Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API la aplica al arrancar; con `false`, correr `migrate`
  primero.
- **Flujos:** un ticket con una versión del flujo anterior no tiene aristas desde «Información solicitada»; sale de él
  con los movimientos del sistema. Para sacarlo a mano, el administrador del producto publica una versión nueva del
  flujo con esas aristas (los productos nuevos las traen sembradas).
- **Lo que ya esperaba:** una derivación o solicitud que ya esperaba a la mesa de ayuda al actualizar no mueve el ticket
  hasta su próximo cambio.
- **Kubernetes: actualizar la API sin que convivan las dos versiones,** con los pasos de
  [«Actualizar desde 0.8.2»](#actualizar-desde-082): escalar la API a cero
  (`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0`) y luego `helm upgrade` con
  `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`. Una réplica de 0.14.0 no conoce el rol
  `INFORMATION_REQUESTED` de los catálogos migrados ni la tarea `products.finish-information-requested-rollout`. Después,
  comprobar que `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no subieron.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.15.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). El widget no cambia en esta versión.
- **Desde 0.13.0 o antes:** vale además lo de [«Actualizar desde 0.13.0»](#actualizar-desde-0130).
- **Volver a 0.14.0:** por la migración, 0.14.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. No usar `MIGRATIONS_ALLOW_DOWNGRADE=true`: 0.14.0 no conoce el rol `INFORMATION_REQUESTED`.

### Limitaciones conocidas (0.15.0)

- El agente no puede agregar ni quitar participantes «En copia» desde el panel, y los participantes no se envían a
  Slack, Linear ni a los asistentes de IA.
- Las etiquetas del ticket de origen no se copian a la solicitud interna.
- Siguen las [limitaciones de 0.14.0](#limitaciones-conocidas-0140), salvo la de ADR-0125, que ya está construido.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.15.0` (`sha256:25676f50c489b8cff4959bd5431283a2f55ea98b48d0c6a6bf83d70403cb760f`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.15.0` (`sha256:bd341d82a47967c8729b2ee5c561c5191f7f85d7bde4b3d3083b8084c7b18bca`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.15.0` (`sha256:e62084dcc7d9eade6c450e8b5fcbf778e3a7c2da68e6e0b20f763e34d3bc2588`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.15.0` |

## 0.14.0 — 2026-11-30

Publicada desde la etiqueta `v0.14.0` (commit `883c01fa`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

La organización define campos personalizados comunes que cada producto adopta, con el mismo id en todos, y puede pasar
o unificar los campos que ya existían. El rol de producto «Lector» da acceso de solo lectura a los tickets de un
producto. Los asistentes de IA pueden leer, con permiso de la organización y del producto, la conversación, las notas
internas, el diálogo de las derivaciones y los datos del ticket. Cada producto puede vincularse a un equipo de Linear,
con issues, comentarios y estados sincronizados. El widget suma «Capturar pantalla» y «Grabar pantalla», y webm y mp4
pasan a ser adjuntos permitidos. Tres migraciones por organización, variables nuevas solo para Linear y sin cambios en
el chart; en Kubernetes se actualiza sin que convivan las dos versiones.

### Qué trae

- **Campos de la organización** ([ADR-0120](adr/0120-catalogo-de-campos-de-la-organizacion.md)):
  - la página nueva «Campos de la organización», del administrador de la organización, define campos (clave, tipo,
    nombre, forma de llenarse y opciones fijas) una sola vez, con un tope de 30 activos, y muestra en qué productos se
    usa cada uno;
  - cada producto adopta los que necesita desde «Formulario» («Agregar un campo de la organización») y deja de usarlos
    cuando quiere. El campo adoptado tiene el mismo id en todos los productos, lleva la marca «De la organización» con
    lo compartido en solo lectura, y el producto sigue decidiendo el orden, las reglas por tema, las condiciones, si el
    cliente lo ve y si se comparte con integraciones. Cuenta en los 20 campos activos del producto;
  - **Promover:** un campo existente de un producto pasa a la organización con el mismo id, sin tocar sus tickets,
    reglas ni automatizaciones;
  - **Unificar:** el campo propio de otro producto con la misma clave se une a uno de la organización con una tarea de
    fondo que reescribe, por lotes, los valores de los tickets, las reglas por tema, las condiciones y las
    automatizaciones del producto. La página muestra el avance; una unificación que ya no se puede hacer termina como
    fallida, dice por qué y se puede volver a intentar. Mientras corre, el campo del producto queda de solo lectura;
  - la bandeja filtra y muestra columnas por un campo de la organización sin elegir producto, sobre los tickets que el
    agente ya ve;
  - **API:** las rutas `/v1/organization/custom-fields/**` (con la promoción y las unificaciones) y la adopción en el
    catálogo del producto, que suma `scope` (`PRODUCT` u `ORGANIZATION`) en cada campo. `GET /v1/me/form`, los claims
    `tasuke_fields` y `tasuke_context` y el widget no cambian. Eventos nuevos:
    `products.organization-custom-field-added`, `-changed`, `-archived`, `-restored` y `-promoted`, `products.custom-field-adopted` y
    `products.organization-custom-field-unification-started`, `-completed` y `-failed`.
- **Rol «Lector»** ([ADR-0121](adr/0121-rol-lector.md)):
  - un rol de producto nuevo, `VIEWER`, por debajo de `AGENT`, que da y quita el administrador de la organización. Lee
    todos los tickets del producto, su conversación con las notas internas, el historial, los campos, las etiquetas y
    los adjuntos, y nunca escribe: no responde, no toma ni asigna, no deriva, no cambia estado ni datos, no divide ni
    mueve, no trabaja el triaje y no usa respuestas rápidas;
  - nunca pertenece a un equipo, así que no lee las derivaciones ni ve el correo ni el teléfono del contacto. Bajar a
    alguien a Lector lo saca de los equipos del producto y libera sus tickets y derivaciones;
  - el panel muestra la bandeja y el ticket en solo lectura. El informe de satisfacción puede abrirse al Lector con
    `reportMinimumRole: VIEWER`; el valor por defecto sigue siendo `PRODUCT_ADMIN`;
  - en Slack, el Inicio del Lector lista los tickets abiertos de sus productos y los botones de trabajo responden un
    texto fijo de solo lectura. En los asistentes de IA es un agente más;
  - **API:** la vista del ticket suma la marca `readOnlyAccess` y el directorio de agentes del producto suma
    `assignable`, que usan los selectores de asignado del panel.
- **Búsqueda por empresa y correo en los asistentes de IA** ([ADR-0121](adr/0121-rol-lector.md) §6): `search_tickets`
  filtra por empresa (id o nombre exacto) y por el correo exacto del contacto, para todos los agentes. El correo nunca
  se devuelve ni se registra, y uno sin contacto responde igual que uno sin tickets visibles.
- **Contenido de los tickets en los asistentes de IA**
  ([ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md)):
  - cuatro tipos de contenido, cada uno con dos llaves apagadas por defecto: el permiso de cada asistente, en
    «Asistentes de IA» (del administrador de la organización), y el interruptor de cada producto. Los tipos son la
    conversación pública, las notas internas, el diálogo de las derivaciones y los datos del ticket (etiquetas y campos
    compartidos con integraciones). El administrador de la organización enciende los interruptores de cualquier producto
    y puede permitir que lo haga el administrador de cada producto. Cada permiso muestra su aviso de tercero;
  - herramientas nuevas: `get_ticket_conversation` (los 20 mensajes más recientes), `get_escalation_dialogue` y
    `list_ticket_fields`. `get_ticket` suma hasta 10 tickets relacionados y, con su permiso, los datos del ticket;
    `search_tickets` busca por texto (los mensajes públicos solo con la conversación permitida, nunca las notas ni el
    diálogo) y filtra por etiquetas y campos;
  - el correo exacto del cliente se reemplaza siempre y el contenido de los adjuntos nunca sale;
  - **API:** los alcances OAuth `mcp:conversation`, `mcp:internal-notes`, `mcp:escalation-dialogue` y `mcp:ticket-data`,
    que el desafío `401` y el `403 insufficient_scope` nombran. Eventos nuevos: `products.mcp-content-configured` e
    `installation.mcp-content-delegation-configured`;
  - para la versión alojada, [07](07-requisitos-no-funcionales.md) suma el registro de terceros que procesan datos.
- **Sincronización de tickets con Linear** ([ADR-0124](adr/0124-sincronizacion-de-tickets-con-linear.md),
  [ADR-0126](adr/0126-actor-de-integracion.md)):
  - el administrador de la organización conecta su workspace de Linear con OAuth en la página «Linear». Un workspace se
    conecta a una sola organización (`LINEAR_WORKSPACE_TAKEN`);
  - el administrador de cada producto elige un equipo y, opcionalmente, un proyecto en la página «Linear» del producto
    (pestañas «Sincronización» y «Estados»), qué es un comentario de Linear (nota interna, por defecto, o respuesta
    pública) y los interruptores de mensajes públicos y de notas internas, apagados por defecto;
  - cada ticket nuevo de un producto vinculado crea un issue con el número, el asunto, el nombre del solicitante (nunca
    su correo ni su teléfono) y el enlace al ticket. Para un ticket anterior, la acción «Crear issue en Linear» del
    panel; el ticket muestra su issue;
  - los comentarios de Linear entran al ticket con el agente mapeado por su correo; una respuesta pública pasa por
    `ReplyToCustomer` y, si el autor no es de la mesa de ayuda dueña, entra como nota interna. Un autor sin mapear se
    rechaza con un comentario en el issue. Los mensajes del ticket salen como comentarios según los interruptores, con
    los nombres de los adjuntos, nunca los archivos. Solo se sincroniza la creación de un comentario;
  - los estados se sincronizan en los dos sentidos con la tabla del producto. Si una regla de Tasuke impide el cambio,
    el ticket no cambia y queda una nota interna. Un cambio de una automatización de Linear lo aplica el actor nuevo
    `INTEGRATION`, que el historial, la conversación y Slack muestran como «Linear»;
  - al mover un ticket a otro producto, el issue deja de sincronizarse con un último comentario, y el ticket nuevo
    muestra el anterior como «Issue anterior»;
  - webhooks firmados (`Linear-Signature`), con inbox idempotente; los cambios propios de Tasuke se ignoran al volver;
  - **API:** las rutas `/v1/integrations/linear/**` (conexión, equipos, productos vinculados y
    `POST /v1/integrations/linear/webhooks`), `/v1/products/{productId}/linear` y
    `/v1/tickets/{ticketId}/linear-issue`. Eventos nuevos `linear.*`.
- **Captura y grabación de pantalla en el widget**
  ([ADR-0122](adr/0122-captura-de-pantalla-desde-el-widget.md),
  [ADR-0123](adr/0123-grabacion-de-pantalla-desde-el-widget.md)):
  - el selector de adjuntos pasa a ser una fila de botones de ícono con tooltip: «Adjuntar archivos», «Capturar
    pantalla» y «Grabar pantalla», con el micrófono «Incluir mi voz», apagado por defecto. Las capturas y grabaciones
    usan la API del navegador, que pide permiso; no aparecen en iOS ni Android;
  - la captura oculta el panel del launcher mientras toma la imagen y agrega un PNG al borrador. La grabación dura como
    máximo 60 segundos, a 720p, y agrega un clip webm o mp4 que el cliente puede reproducir y quitar antes de enviar;
  - **Adjuntos de video:** `webm` y `mp4` (también `m4v`) pasan a la lista de tipos permitidos en todos los canales,
    con los mismos límites. El panel y el widget los reproducen en la conversación.
- **Correcciones:** en el widget, los tooltips del selector de adjuntos quedan dentro de un panel angosto.

### Cambios que rompen

- **Cambios aceptados en `/v1`**, listados en `.github/oasdiff/accepted-breaks-v0.13.0.txt` (ADR-0016). Un cliente
  tiene que tolerar valores que no conoce:
  - **El rol `VIEWER`** ([ADR-0121](adr/0121-rol-lector.md), aceptado el 2026-11-25) puede llegar en el rol de las
    membresías de `GET /v1/agents`, `GET /v1/agents/{id}` y `GET /v1/me`, y en `reportMinimumRole` de
    `GET /v1/products/{productId}/satisfaction-survey`.
  - **Los alcances `mcp:conversation`, `mcp:internal-notes`, `mcp:escalation-dialogue` y `mcp:ticket-data`**
    ([ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md), aceptados el 2026-11-30) pueden llegar en
    `scopes` de `GET /v1/oauth/transactions/{transaction}`.
  - **El actor `INTEGRATION`** ([ADR-0124](adr/0124-sincronizacion-de-tickets-con-linear.md),
    [ADR-0126](adr/0126-actor-de-integracion.md), aceptado el 2026-11-30) puede ser el tipo del autor de un mensaje en
    `GET /v1/tickets/{id}`. En `GET /v1/tickets/{id}/activity` el actor de cada entrada suma esa variante, así que
    oasdiff informa cada entrada como un `oneOf` nuevo.
- **Despliegue sin convivencia de versiones:** ver «Actualizar desde 0.13.0».

### Actualizar desde 0.13.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin cambios en el chart. Respaldar antes.

- **Tres migraciones,** hacia adelante e idempotentes, en cada base de organización:
  - `2026-11-23-001-organization-custom-field-catalogs` crea la colección `organization_custom_field_catalogs`. No
    cambia datos;
  - `2026-11-24-001-custom-field-unifications` crea las colecciones `custom_field_unifications` (con los índices
    `custom_field_unifications_by_target` y `custom_field_unifications_running_by_field`, único entre las que corren) y
    `custom_field_merges`. No cambia datos;
  - `2026-11-26-001-message-product-id` copia en cada mensaje el producto de su ticket (`productId`), por páginas de
    500, y deja en cada organización la tarea `ticketing.restamp-message-products`, que corre cada hora durante un día
    para los mensajes que haya escrito una réplica de la versión anterior. Mientras corre, la búsqueda de los asistentes
    de IA no encuentra por el texto de esos mensajes; la del panel no cambia.

  Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API las aplica al arrancar; con `false`, correr `migrate`
  primero.
- **Atlas Search:** `messages_search` suma el producto y la visibilidad como filtros. Una organización con Atlas Search
  elegido ve «Hay una versión nueva del índice de búsqueda» y busca con los índices de texto hasta que alguien pulsa
  **Reintentar** ([Diagnóstico y límites](14-operacion/05-diagnostico-y-limites.md)).
- **Colecciones nuevas:** además de las de las migraciones, la integración con Linear guarda sus datos en colecciones
  propias (`linear_connections`, `linear_connection_attempts`, `linear_workspace_tenants`, `linear_product_links`,
  `linear_ticket_issues`, `linear_comment_links`, `linear_comment_refusals`, `linear_issue_state_changes` y
  `linear_webhook_deliveries`), sin cambiar la forma de los tickets. Los campos nuevos de los productos (`mcpContent`),
  de los permisos de los asistentes y de los catálogos (`scope`) son opcionales: un documento sin ellos se lee como
  hasta hoy, apagado.
- **Linear (opcional):** para usarla, registrar una aplicación OAuth en Linear y definir en la API
  `LINEAR_OAUTH_CLIENT_ID` y `LINEAR_OAUTH_CLIENT_SECRET` (los dos o ninguno), `LINEAR_OAUTH_REDIRECT_URI` (sin ella, en
  el modo de una organización se usa `<PUBLIC_URL>/integrations/linear/callback`; en la versión alojada es obligatoria)
  y `LINEAR_WEBHOOK_SECRET`, el secreto de firma del webhook de la aplicación, que apunta a
  `<api-url>/v1/integrations/linear/webhooks`. Sin la aplicación, las rutas de Linear responden `LINEAR_NOT_CONFIGURED`;
  sin el secreto, el webhook responde 404 y nada entra desde Linear. `doctor` informa `linearClient` y
  `linearWebhooks`. Las variables `LINEAR_OAUTH_*_URL` y `LINEAR_API_URL` son solo para pruebas. El chart no tiene
  valores propios para Linear: los secretos van en `api.existingSecret` y lo demás en `api.extraEnv`.
- **Kubernetes: actualizar la API sin que convivan las dos versiones,** con los pasos de
  [«Actualizar desde 0.8.2»](#actualizar-desde-082): escalar la API a cero
  (`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0`) y luego `helm upgrade` con
  `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`. Una réplica de 0.13.0 no conoce los eventos
  y las tareas nuevos (`products.organization-custom-field-*`, `products.custom-field-adopted`,
  `products.unify-custom-field`, `products.mcp-content-configured`, `installation.mcp-content-delegation-configured`,
  `linear.*` y `ticketing.restamp-message-products`) y los deja en `failed`. Después, comprobar que
  `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no subieron.
- **Asistentes de IA:** no sale contenido nuevo hasta que la organización da el permiso a un asistente y el producto
  enciende el tipo.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.14.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Los botones de captura y grabación llegan con ese archivo.
- **Desde 0.12.0 o antes:** vale además lo de [«Actualizar desde 0.12.0»](#actualizar-desde-0120).
- **Volver a 0.13.0:** por las migraciones, 0.13.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. No usar `MIGRATIONS_ALLOW_DOWNGRADE=true`: 0.13.0 no conoce el rol `VIEWER`, los campos de la
  organización, el actor `INTEGRATION` ni los adjuntos de video.

### Limitaciones conocidas (0.14.0)

- El panel no tiene una bandeja de todos los productos: el filtro sin producto por un campo de la organización está en
  la API. Sigue sin haber analítica por campo personalizado.
- Lector: el Inicio de Slack muestra a lo sumo 3 productos y solo las categorías abiertas; «Asignadas a mí» sigue
  visible en su bandeja, siempre vacía; una regla de automatización no lo acepta como agente avisado, y el rol mínimo
  del informe de tiempo en estado no admite `VIEWER`.
- Linear: solo se sincroniza la creación de los comentarios, no sus ediciones ni borrados. Un cambio hecho en Linear
  por una persona sin cuenta de agente no se aplica. Vincular una derivación con un issue queda para otro ADR.
- La captura y la grabación no están en iOS ni Android. Una grabación dura a lo sumo un minuto, y una instalación no
  puede quitar webm y mp4 de los tipos permitidos.
- La búsqueda de los asistentes de IA nunca busca en las notas internas ni en el diálogo de las derivaciones.
- [ADR-0125](adr/0125-contexto-y-estado-en-las-solicitudes-internas.md) (contexto copiado en las solicitudes internas
  y estado «Información solicitada») está aceptado, sin construir.
- Siguen las [limitaciones de 0.13.0](#limitaciones-conocidas-0130).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.14.0` (`sha256:dea630f98d2a4df9b948fb3d0fa81272b5da7e3697a32e12d25c14ecccc45142`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.14.0` (`sha256:aab840c85e5e11388b930ada46f9755b56fd9cd1f24f59c192583c8e2fd5af8f`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.14.0` (`sha256:8e59af717d06332ab2f84df2a314d0c10e18463e360f6ca727852e4b09a2660b`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.14.0` |

## 0.13.0 — 2026-11-21

Publicada desde la etiqueta `v0.13.0` (commit `433b8b1c`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Cada producto define los campos personalizados de sus tickets en la página nueva «Formulario»: el widget los pide según el
tema, el cliente los edita en su consulta y los agentes los ven y corrigen en «Campos». El producto puede sugerir valores,
firmar las opciones de una lista en el token del cliente y enviar contexto que el cliente no ve; el ticket guarda además
la página y el navegador desde los que se abrió («Contexto»). La bandeja filtra por campo, las reglas de automatización
deciden y escriben con ellos y Slack muestra los valores compartidos. El contraste de colores del widget pasa a ser una
recomendación. Dos migraciones por organización, sin variables nuevas y sin cambios en el chart; en Kubernetes se
actualiza sin que convivan las dos versiones.

### Qué trae

- **Contexto del sistema del ticket** ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md), fase 1):
  - al enviar una consulta, el widget manda la página (origen y ruta, sin la consulta ni el fragmento) con su título, un
    resumen del navegador y del sistema, el tamaño de la ventana, el idioma y la versión del widget. Nunca el agente de
    usuario completo (regla de oro 7);
  - la API guarda la página solo si su origen está entre los orígenes permitidos del widget (los del grupo para un
    cliente de grupo, los del producto en otro caso; [ADR-0044](adr/0044-origenes-permitidos-del-widget.md)), recorta
    los textos y descarta lo que no puede guardar, sin rechazar la consulta;
  - en el ticket, la sección «Contexto» (solo agentes, «Solo agentes · no se edita») muestra «Creado desde»,
    «Navegador», «Ventana», «Idioma» y «Versión del widget», cada fila solo si se conoce. Un ticket movido a otro
    producto lo conserva; uno dividido, no. Las vistas del cliente, los eventos y las integraciones nunca lo llevan;
  - **Widget:** el atributo nuevo `source-page` de `<tasuke-launcher>` y `<tasuke-new-ticket>` reemplaza la página por
    una dirección o una ruta (por ejemplo `/obras/:id/planos`), con la misma limpieza;
  - **API:** `POST /v1/tickets` acepta `systemContext`, y la vista del ticket para agentes lo devuelve. El SDK lo incluye.
- **Campos personalizados** ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md), fase 2):
  - cada producto tiene un catálogo de hasta 20 campos activos (texto, número, fecha, casilla y lista), en la página
    nueva «Formulario», junto a «Temas». El administrador del producto los agrega, edita, ordena, archiva y restaura; la
    clave y el tipo se eligen una sola vez;
  - cada tema fija para cada campo «Oculto», «Opcional» u «Obligatorio», o lo hereda del tema superior o del valor por
    defecto, con «Volver a heredar». «Temas» muestra esas reglas, sin editarlas, con un enlace a «Formulario»;
  - una condición sube la regla de un campo según el valor de una lista o una casilla, con hasta dos niveles y sin ciclos.
    Un cambio que rompería la condición de otro campo se rechaza y nombra ese campo;
  - «Formulario» tiene una vista previa en vivo del formulario del widget para el tema elegido, con el mismo resolvedor
    que el widget y la API;
  - en el widget, «Nueva consulta» pide los campos después del tema, con la marca «(obligatorio)», y los recalcula en
    cada cambio de tema o de valor. En la consulta, «Datos de tu consulta» lista los campos que el cliente ve («Sin
    completar» si están vacíos) y «Editar datos» los cambia mientras la consulta no esté resuelta, cerrada ni
    descartada. Los errores de la API se muestran junto a su campo;
  - en el ticket, la sección «Campos» muestra los valores con los nombres del catálogo, marca los obligatorios que faltan
    (un ticket de correo se abre sin valores) y agrupa aparte, en «No aplican a este tema», los que el tema ya no muestra:
    un cambio de tema no pierde nada. Lo editan los agentes que pueden cambiar el tema;
  - el historial nombra cada campo cambiado con su valor antes y después. Cuando el cliente cambia los campos, la persona
    asignada recibe el aviso «El cliente cambió los campos de {number}», que se silencia como los demás;
  - **API:** las rutas `/v1/products/{productId}/custom-fields/**`, `PUT`/`DELETE
    /v1/products/{productId}/topics/{topicId}/field-rules/{fieldId}`, `GET /v1/me/form` (con `aliasId` en el widget de
    un grupo), `PUT /v1/tickets/{id}/custom-fields` y `PUT /v1/me/tickets/{id}/custom-fields`, y `customFields` en
    `POST /v1/tickets`. Los errores por campo van en `customFieldErrors` (`CUSTOM_FIELD_NOT_AVAILABLE`,
    `CUSTOM_FIELD_INVALID`); la edición del cliente fuera de plazo responde 409 `CUSTOM_FIELDS_NOT_EDITABLE`. El SDK los
    incluye, con el resolvedor del formulario. Eventos nuevos: `products.custom-field-added`, `-changed`, `-archived` y
    `-restored`, `products.custom-fields-reordered`, `products.topic-field-rule-set`, `-cleared` y
    `products.topic-field-rules-dropped`, y `ticketing.ticket-custom-fields-changed`.
- **Opciones del sitio, valores sugeridos y contexto del producto**
  ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md) §7, §8, fase 3):
  - en el diálogo de un campo se elige quién lo llena («Manual», «Sugerido» o «Contexto»), de dónde salen las opciones de
    una lista («Estáticas» o «Del sitio») y, para un campo de contexto, de dónde sale su valor («Página» o «Token
    firmado»). Son fijos después de crearlo;
  - el producto firma en el token del cliente las opciones de los campos «Del sitio» (claim `tasuke_fields`) y el contexto
    de confianza (claim `tasuke_context`). Un claim que no cumple sus límites rechaza el token. Son datos, nunca permisos
    (regla de oro 9);
  - la página preselecciona valores con el atributo `field-values` o `setFieldValues(...)` (el cliente los ve y puede
    cambiarlos) y manda el contexto «Página» con el atributo `context` o `setContext(...)`, que el cliente no ve.
    `<tasuke-launcher>` los pasa a su formulario;
  - «Formulario» lista los campos de contexto aparte, en su bloque «Contexto», con el código de ejemplo para enviarlos
    con las claves del producto;
  - en el ticket, «Contexto» muestra los valores de contexto con «Firmado por el producto» o «Informado por la página»,
    sin edición. Un agente corrige un valor «Del sitio» escribiendo su nombre y su valor;
  - **API:** `context` en `POST /v1/tickets`; una API key y la edición del agente envían un valor «Del sitio» como
    `{ value, label }`. El SDK lo incluye.
- **Selección múltiple:** el tipo «Selección múltiple», con opciones fijas o «Del sitio», nunca como contexto. Una de
  opciones fijas puede decidir una condición («contiene»). El widget la dibuja como un grupo de casillas.
- **Filtro y columnas en la bandeja:** dentro de un producto, la barra de filtros ofrece sus campos (una opción de una
  lista, sí o no de una casilla, cualquiera de las opciones de una selección múltiple, desde y hasta de un número o una
  fecha). Cada filtro es una etiqueta y viaja en la dirección (`field`), igual que los demás, para la lista, los conteos
  del tablero y la búsqueda. «Columnas» suma una columna por campo (`column`), que «Limpiar filtros» conserva. Un texto
  nunca es filtro. **API:** los parámetros `customField` y `customFieldColumn` de la lista de tickets y `customField` de
  los conteos; sin producto, `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`.
- **Automatizaciones** ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md) §13):
  - la condición nueva de campo personalizado: es / no es para una lista y una casilla, contiene para una selección
    múltiple, es / mayor que / menor que para un número. Nunca un campo de contexto «Página»;
  - el disparador nuevo «Cuando se modifican los campos», que corre solo cuando un valor entra, cambia o sale;
  - los placeholders `{{ticket.fields.<clave>}}` en notas y avisos: un aviso al cliente solo nombra campos que el cliente
    ve, y lo vuelve a comprobar al enviarse (regla de oro 1). Las respuestas rápidas también los aceptan; en una
    respuesta al cliente solo se completan los que ve el cliente.
- **Mover y dividir a otro producto:** el ticket nuevo conserva cada valor cuyo campo existe, activo, en el producto de
  destino con la misma clave, tipo y forma de llenarse. Una opción fija pasa solo si el destino la ofrece, con su nombre
  en el destino. Los demás valores quedan en el ticket original.
- **Slack:** el mensaje que abre el hilo del ticket y el de la derivación en un canal de equipo listan los valores de
  los campos compartidos con integraciones, y se actualizan cuando los valores cambian. Nunca en un canal externo, un
  texto solo con el contenido de los mensajes encendido
  ([ADR-0070](adr/0070-contenido-de-los-mensajes-en-las-integraciones.md)), y nunca el contexto «Página» ni el contexto
  del sistema (regla de oro 7).
- **Contraste del widget como recomendación** ([ADR-0119](adr/0119-contraste-del-widget-como-recomendacion.md)):
  - guardar la apariencia del widget de un producto, un grupo o la organización ya no se rechaza por contraste. La API
    devuelve los pares por debajo de 4,5:1 o 3:1 como avisos, con el color sugerido;
  - el panel muestra el aviso junto al color, con la proporción, la recomendada y «Usar {value}»; al cambiar el color
    vuelve a decir «Se comprueba al guardar.». En la organización, un aviso lista con enlaces los productos y grupos que
    heredan la apariencia y quedan por debajo;
  - se comprueba un par nuevo: el texto sobre el tinte de las tarjetas del cliente.
- **Correcciones:**
  - en el widget, las tarjetas de los mensajes del cliente llevan el tinte del color de acento;
  - en el panel, la esquina del área de trabajo del ticket abierto vuelve a ser redondeada;
  - el editor de reglas del panel no podía guardar una condición de alias (ADR-0116): el BFF la rechazaba con 400 antes
    de llegar a la API.

### Cambios que rompen

- **Cambios aceptados en `/v1` por los campos personalizados**
  ([ADR-0118](adr/0118-campos-personalizados-del-ticket.md)). El dueño del producto los aceptó el 2026-11-21
  (ADR-0016); son los 19 hallazgos de `oasdiff` contra `v0.12.0`, listados en
  `.github/oasdiff/accepted-breaks-v0.12.0.txt`. Un cliente tiene que tolerar valores que no conoce:
  - **El aviso `CUSTOMER_FIELDS_CHANGED`** puede llegar en `kind` de `GET /v1/me/notifications` y de
    `GET /v1/me/account-notices`.
  - **Las reglas de automatización** pueden traer el disparador `CUSTOM_FIELDS_CHANGED` y la condición nueva de campo
    personalizado en `conditions.all` y `conditions.any`, en `GET /v1/products/{productId}/automation-rules` y
    `.../automation-rules/{ruleId}`, y el evento `CUSTOM_FIELDS_CHANGED` en `.../automation-rules/{ruleId}/runs`.
  - **`POST /v1/tickets`** puede responder 422 con `ValidationProblemDetails`, `ProblemDetails` o el esquema nuevo
    `CustomFieldsProblem` (con `customFieldErrors`). La respuesta 422 pasa a ser una de esas tres, así que oasdiff
    informa que deja de exigir `type`, `title`, `status`, `detail`, `instance`, `code` y `errors`; un cliente que lee
    `errors` tiene que leer también `customFieldErrors`.
  - **El historial** (`GET /v1/tickets/{id}/activity`) suma la entrada del cambio de campos personalizados.
- **El contraste del widget ya no responde 422**
  ([ADR-0119](adr/0119-contraste-del-widget-como-recomendacion.md)): guardar una apariencia por debajo del contraste
  responde 200 con `contrastWarnings` (y `productContrastWarnings` en la organización), en lugar de
  `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` y `WIDGET_APPEARANCE_BREAKS_PRODUCTS`. Esos dos problemas y sus lectores del
  SDK se quitan.
- **Despliegue sin convivencia de versiones:** ver «Actualizar desde 0.12.0».

### Actualizar desde 0.12.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas y sin cambios en el
chart. Respaldar antes.

- **Dos migraciones,** hacia adelante e idempotentes, en cada base de organización:
  - `2026-11-20-001-ticket-custom-field-values-index` construye en los tickets el índice `ticket_custom_field_values`
    (`{ tenantId, customFields.fieldId, customFields.value }`), que usa el filtro de la bandeja. No cambia datos. En una
    base con muchos tickets puede tardar unos minutos en construirse;
  - `2026-11-21-001-ticket-personal-context-under-pii` deja el contexto del sistema y los textos de los campos de tipo
    texto dentro de `pii` del ticket, junto al asunto, para que una sola actualización pueda borrarlos (ADR-0021). Recorre
    los tickets de a 500 sin cambiar su versión. Sobre datos de 0.12.0, que no tienen ninguno de los dos, no cambia nada.

  Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API las aplica al arrancar; con `false`, correr `migrate`
  primero.
- **Colección nueva:** `custom_field_catalogs` en cada base de organización, con un documento por producto que se crea
  con su primer campo. Los campos nuevos de los tickets (`customFields`, `pii.systemContext`,
  `pii.customFieldTexts`) y las reglas de campo de los temas son opcionales: un documento sin ellos se lee como hasta hoy.
- **Kubernetes: actualizar la API sin que convivan las dos versiones,** con los pasos de
  [«Actualizar desde 0.8.2»](#actualizar-desde-082): escalar la API a cero
  (`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0`) y luego `helm upgrade` con
  `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`. Una réplica de 0.12.0 no conoce los eventos
  nuevos (`products.custom-field-*`, `products.custom-fields-reordered`, `products.topic-field-rule*`,
  `ticketing.ticket-custom-fields-changed`) ni la actualización `FIELDS_CHANGED` de la tarea `slack.post-thread-update`,
  y los deja en `failed`. Después, comprobar que `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no
  subieron.
- **Productos sin campos personalizados:** no hay nada que configurar. Su widget no muestra campos nuevos y solo suma el
  contexto del sistema al abrir una consulta.
- **Productos que firman opciones o contexto:** el backend del producto suma al token del cliente los claims
  `tasuke_fields` (las opciones de cada campo «Del sitio») y `tasuke_context` (los valores «Token firmado»), con claves
  planas también en el token de un grupo, y la página usa los atributos `field-values`, `context` y `source-page` o
  `setFieldValues(...)` y `setContext(...)`. Los límites y ejemplos están en
  [Integraciones, «Widget para clientes»](06-integraciones.md#widget-para-clientes). Un token cuyo claim no cumple los
  límites se rechaza: probarlo antes en un entorno de prueba.
- **El archivo del widget** de esta versión es el de `<api-url>/v1/widget/0.13.0/tasuke-widget.js` (con SRI, cambiar la
  dirección y el `integrity`). Desde esta versión, el archivo publicado informa `0.13.0` en la «Versión del widget» del
  contexto del ticket; uno construido sin `TASUKE_VERSION` informa `dev`.
- **Desde 0.11.0 o antes:** vale además lo de [«Actualizar desde 0.11.0»](#actualizar-desde-0110).
- **Volver a 0.12.0:** por las migraciones, 0.12.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. No usar `MIGRATIONS_ALLOW_DOWNGRADE=true`: 0.12.0 no conoce los campos personalizados ni el
  contexto, y el widget vuelve a rechazar colores por contraste.

### Limitaciones conocidas (0.13.0)

- No hay analítica por campo personalizado: queda para un ADR futuro de informes personalizados de tickets.
- Un ticket abierto por correo, importado o de seguimiento empieza sin valores, aunque el tema tenga campos obligatorios;
  «Campos» los marca como faltantes.
- El filtro de la bandeja por campo funciona dentro de un producto; un campo de texto no se filtra.
- En Slack, el mensaje de un canal elegido para varios productos o equipos no se actualiza cuando cambian los valores.
- Una respuesta rápida acepta cualquier clave de campo bien escrita; una clave que el producto no tiene queda vacía.
- Siguen las [limitaciones de 0.12.0](#limitaciones-conocidas-0120).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.13.0` (`sha256:e08f24c2c88b8913236e6d13bc1f2eab05731183729e45246acf4d38708709fd`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.13.0` (`sha256:acb3f14fc5322a0eeabc123b0fe4ff127b3d1c09b4da1f77c35da6f38d958c34`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.13.0` (`sha256:8fddb4a2b057736395abbb7d945d0c1ef31bdd8d9d5717921d1d81e3d0e736dc`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.13.0` |

## 0.12.0 — 2026-11-20

Publicada desde la etiqueta `v0.12.0` (commit `0fa09ea5`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

El cliente cambia el tamaño del panel del widget arrastrándolo, y el navegador lo recuerda. La conversación abierta en el
widget y el ticket abierto en el panel se actualizan solos cada 10 s. En el panel, los enlaces con texto de los correos
entrantes y de los comentarios importados se muestran como enlaces, sin la dirección al lado. El widget carga su inicio y
sus temas sin saltos, y vuelve a subir los adjuntos del cliente desde otro origen. Sin migraciones, sin variables nuevas,
sin eventos nuevos y sin cambios en el chart; las dos versiones pueden convivir durante la actualización.

### Qué trae

- **Tamaño del panel del widget** ([ADR-0117](adr/0117-tamano-del-panel-del-widget.md)):
  - el cliente arrastra la manija de la esquina superior izquierda del panel («Cambiar el tamaño del panel») y cambia el
    ancho y el alto a la vez, con mouse, lápiz o pantalla táctil. El panel va de 20rem × 24rem al espacio de la ventana;
  - con el teclado, sobre la manija, las flechas cambian un eje de a 1rem (de a 4rem con Mayús). Inicio o un doble clic
    lo devuelven al tamaño inicial. Un gesto cancelado por el navegador deja el tamaño que tenía antes;
  - el navegador guarda el tamaño en `localStorage`, por producto (`tasuke.widget.panel-size:<product-key>`) o por grupo
    (`tasuke.widget.panel-size:group:<group-key>`), y lo recorta a la ventana al abrir y cuando la ventana cambia. No
    viaja a la API ni sigue al cliente entre dispositivos;
  - por debajo de 480 px no hay manija: el panel sigue a pantalla completa. El producto no puede ocultar la manija;
  - **Widget:** el producto fija el tamaño inicial con las variables nuevas `--tasuke-panel-width` (por defecto
    `23.75rem`) y `--tasuke-panel-height` (por defecto `40rem`), y estiliza la manija con el part `resize-handle`
    ([README del widget](../packages/widget/README.md)).
- **Conversaciones que se actualizan solas:**
  - en el widget, la consulta abierta se vuelve a leer cada 10 s mientras la página está visible, así una respuesta de
    Soporte aparece sin recargar. Se pausa con la pestaña oculta y se pone al día al volver. Conserva el borrador, la
    vista de respuesta y el desplazamiento; si una lectura falla, la consulta sigue en pantalla y la siguiente lo vuelve
    a intentar. Usa la misma lectura de siempre, que solo trae los mensajes públicos;
  - en el panel, el ticket abierto se vuelve a leer cada 10 s mientras la pestaña está visible, así un mensaje nuevo
    del cliente aparece sin recargar. Conserva los borradores, la ventana para deshacer y el desplazamiento, y nunca
    hace dos lecturas a la vez.
- **Enlaces con texto en el panel** ([ADR-0108](adr/0108-enlaces-del-panel-con-pagina-de-redireccion.md), ahora
  completa):
  - al recibir un correo, Tasuke Desk registra dónde está cada enlace del cuerpo, cruzando los `texto <url>` del texto
    con los `<a href>` de la parte HTML; un correo solo con HTML también los tiene. El importador de Zendesk hace lo
    mismo con los enlaces de `html_body` de los comentarios;
  - el panel muestra el texto del enlace como enlace, a través de `/redirect`, y esconde la dirección escrita al lado:
    en el texto, la firma y la cita de un correo, y en los mensajes públicos y las notas internas importados;
  - solo se marcan los enlaces `http` y `https` cuyo texto y dirección coinciden; si no, la URL sigue visible y
    clickeable, como hasta ahora. El texto guardado no cambia: la búsqueda, Slack, Linear y las notificaciones siguen
    viendo la URL;
  - **API:** la vista del ticket para agentes (`GET /v1/tickets/{ticketId}`) suma en cada mensaje el campo `links`
    (esquema nuevo `MessageLink`: `start`, `length`, `hiddenStart`, `hiddenLength` y `href`), vacío en los mensajes sin
    marcas. El SDK lo incluye.
- **Carga del widget:**
  - el inicio aparece enseguida al abrir el panel, con la primera página que el launcher ya leyó, y la vuelve a leer
    en silencio. El esqueleto de carga se ve y tiene la forma del inicio;
  - si esa lectura falla con consultas en pantalla, siguen en pantalla con el aviso «No pudimos actualizar tus
    consultas.» y la opción de reintentar. Los errores del inicio se muestran dentro de su tarjeta;
  - el formulario de «Nueva consulta» reserva el lugar de los temas mientras cargan, así no salta. Los temas (o los alias
    de un grupo) se leen una sola vez y se conservan; una lectura fallida se vuelve a intentar;
  - cargar consultas anteriores y recargar la lista ya no se pisan.
- **Corrección:** el widget embebido en el sitio de un producto no podía subir adjuntos: `POST /v1/me/attachments` no
  respondía CORS, el navegador bloqueaba la subida y el widget mostraba un error de red. Ahora responde CORS como las
  demás rutas del cliente ([Autenticación](09-autenticacion.md)).

### Cambios que rompen

Ninguno.

### Actualizar desde 0.11.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas y sin cambios en el
chart. Respaldar antes.

- **Sin migraciones ni colecciones o índices nuevos.** Los mensajes suman el campo opcional `pii.links` (las marcas de
  enlace); un mensaje sin él, como todos los anteriores, se lee como hasta hoy.
- **Sin eventos nuevos:** en Kubernetes, 0.11.0 y 0.12.0 pueden convivir durante una actualización continua. Un correo
  que recibe una réplica de 0.11.0 en ese lapso queda sin marcas de enlace y muestra su URL.
- **Más lecturas de tickets:** cada consulta abierta en un widget visible y cada ticket abierto en una pestaña visible
  del panel leen el ticket cada 10 s.
- **Desde 0.10.0 o antes:** vale además lo de [«Actualizar desde 0.10.0»](#actualizar-desde-0100).
- **Volver a 0.11.0:** sin migraciones, 0.11.0 arranca sobre los mismos datos. Las marcas de enlace guardadas quedan
  en la base y 0.11.0 no las muestra: las URLs vuelven a verse junto a su texto.

### Limitaciones conocidas (0.12.0)

- Las marcas de enlace no se calculan para los correos ya recibidos ni para los mensajes del widget: esos muestran la URL
  visible y clickeable. Los enlaces del widget no cambian. Con esto queda resuelta la limitación de enlaces de 0.9.0
  (faltaban las marcas del correo entrante y de los comentarios importados).
- «Tus consultas» no se actualiza sola: solo la consulta abierta se vuelve a leer cada 10 s. La lista se vuelve a leer
  al reabrir el panel.
- Siguen las [limitaciones de 0.11.0](#limitaciones-conocidas-0110).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.12.0` (`sha256:f252d7c73b855670f21ba5b8c07f90fa3e8d23e1fbffaf2c42e95a6b6bb29440`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.12.0` (`sha256:4bbe60f595ced06e95b3c7882277b8730efba554023ce7a024faf5e7824b7b07`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.12.0` (`sha256:6db9b2119c7b7730e6a0814fa675271d725aaf9bb6ccb4a48bac685380ef018a`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.12.0` |

## 0.11.0 — 2026-11-18

Publicada desde la etiqueta `v0.11.0` (commit `4e6adf87`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Cada ticket muestra cuánto tiempo pasó en cada estado, y cada producto tiene un informe de ese tiempo. El administrador
de la organización desactiva, reactiva y elimina productos sin tickets, y el de un producto elimina temas sin tickets.
Varios productos pueden mostrarse al cliente como un solo widget (grupos de productos). Una migración por organización,
sin variables nuevas y sin cambios en el chart; en Kubernetes se actualiza sin que convivan las dos versiones.

### Qué trae

- **Tiempo en cada estado** ([ADR-0114](adr/0114-tiempo-en-cada-estado.md)):
  - en el ticket, la sección «Tiempo en cada estado» muestra el recorrido de estados en orden y el total por estado, en
    tiempo real y en horas hábiles (con el calendario actual del producto). Un ticket movido muestra aparte el tiempo
    de su ticket de origen, sin sumarlo. La ve quien puede leer el ticket;
  - en la sección nueva «Informes» del producto, la página «Tiempo en estado»: para un periodo de 1 a 366 días, el
    tiempo total, los tickets y el promedio por ticket de cada categoría, con el detalle de sus estados. Un periodo con
    más de 4 000 tickets pide uno más corto (`TIME_IN_STATUS_PERIOD_TOO_LARGE`). Se filtra por grupo y por alias;
  - el administrador del producto elige en esa página quién ve el informe: todos los agentes del producto,
    supervisores y administradores, o solo administradores (lo predeterminado). Es un ajuste aparte del informe de
    satisfacción;
  - no se cuenta el tiempo en triage, en descartado ni en `CLOSED`, ni el de los tickets importados;
  - **API:** `GET /v1/tickets/{ticketId}/time-in-status`, `GET /v1/products/{productId}/time-in-status-metrics` y
    `GET`/`PUT /v1/products/{productId}/time-in-status-report`; el SDK los incluye. Evento nuevo:
    `products.time-in-status-report-configured`.
- **Desactivar, reactivar y eliminar productos; eliminar temas**
  ([ADR-0115](adr/0115-eliminar-productos-y-temas-sin-tickets.md)):
  - en «Organización › Productos», el administrador de la organización desactiva y reactiva un producto. Un producto
    inactivo no abre tickets por ningún canal, no autentica a sus clientes (su widget deja de funcionar) ni recibe
    solicitudes internas; sus tickets siguen y sus agentes los cierran. El panel lo marca «Inactivo» y lo quita de los
    selectores para crear, no de los filtros ni de los informes. Reactivarlo devuelve todo, con la misma configuración;
  - un producto inactivo sin tickets ni derivaciones se elimina para siempre, con lo que solo existe por él (equipos,
    estados, temas, etiquetas, flujos, SLA, reglas, respuestas rápidas, casillas, claves de servicio, logos y firmas).
    El diálogo dice qué se elimina y pide escribir el nombre del producto. La auditoría se conserva. Un contacto solo se
    elimina si nadie más lo conoce y no tiene tickets; si no, se conserva y se desvincula del producto;
  - el administrador de un producto elimina un tema, activo o archivado, sin tickets ni subtemas. Sale de las respuestas
    rápidas, de las reglas (que se pausan) y de los temas excluidos de la encuesta, y los alias de grupos que apuntan a
    él se borran. El diálogo lo lista antes;
  - el correo para un producto inactivo, nuevo o en respuesta a uno de sus tickets, va a triage como un ticket nuevo,
    sin acuse de recibo. Si era la respuesta a un ticket, el ticket de triage lo enlaza: «Respuesta a IBU-1042», con
    origen `INACTIVE_PRODUCT_REPLY`. El ticket original no recibe nada;
  - **API:** `POST /v1/products/{productId}/deactivate` y `.../reactivate`, `DELETE /v1/products/{productId}`,
    `GET /v1/products/{productId}/usages`, `DELETE /v1/topics/{topicId}` y `GET /v1/topics/{topicId}/usages`; el SDK
    los incluye. Eventos nuevos: `products.product-deactivated`, `products.product-reactivated`,
    `products.product-deleted` y `products.topic-deleted`.
- **Grupos de productos en el widget** ([ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md)). El administrador de
  la organización crea, en «Organización › Grupos», grupos de varios productos que el cliente ve como **un solo**
  widget:
  - la página de un grupo tiene su nombre, «Renombrar» y «Eliminar grupo», y tres pestañas: «Alias y productos» (los
    productos del grupo y sus alias), «Identidad de clientes» (la identidad del grupo y su clave de grupo, para copiar;
    la pestaña dice «Sin configurar» mientras el grupo no verifica clientes) y «Apariencia del widget»;
  - cada grupo tiene su propia identidad de clientes (emisor, claves y orígenes permitidos) y su propia apariencia del
    widget, con logos, que hereda la de la organización;
  - el cliente nunca ve los productos: elige un **alias** (una etiqueta que apunta a un producto del grupo y a un tema
    de nivel 1), luego los subtemas, y el ticket se abre en ese producto con su mesa de ayuda;
  - «Mis consultas» muestra los tickets del cliente de todos los productos del grupo, con la etiqueta del alias;
  - un ticket que entró por un grupo solo se mueve o se divide a productos de ese grupo (nota «Este ticket entró por un
    portal…»); el ticket nuevo y el de seguimiento conservan el alias;
  - el alias es una condición nueva de las reglas de automatización, y borrar un alias pausa las reglas que lo nombran;
  - el informe de satisfacción, su desglose y el tiempo en cada estado se filtran por grupo y por alias;
  - el ticket muestra a los agentes la fila «Alias»; el grupo no se muestra en ninguna parte, salvo en los filtros de
    los informes.
- **Widget:** el atributo `group-key` en lugar de `product-key` (los dos a la vez es un error de configuración y el
  widget no envía nada; [README del widget](../packages/widget/README.md#embedding)). El widget de un producto no cambia.
- **API:** las rutas `/v1/product-groups/**` (solo el administrador de la organización), `GET /v1/me/aliases`,
  `GET /v1/products/{id}/aliases`, la cabecera `group-key` en las rutas del cliente, el `aliasId` de `POST /v1/tickets`,
  `groupId` en `GET /v1/ticket-move-targets` y `groupId` y `aliasId` en los informes. El SDK los incluye (`groupKey` en
  `createClient`). Eventos nuevos: `products.product-group-*` y `contacts.contact-group-identity-linked`.

### Cambios que rompen

- **Cambios aceptados en `/v1` por los grupos de productos y los productos inactivos**
  ([ADR-0116](adr/0116-grupos-de-productos-en-el-widget.md), [ADR-0115](adr/0115-eliminar-productos-y-temas-sin-tickets.md)).
  El dueño del producto los aceptó el 2026-11-18 (ADR-0016); son los 6 hallazgos de `oasdiff` contra `v0.10.0`,
  listados en `.github/oasdiff/accepted-breaks-v0.10.0.txt`, más 1 aviso. Todos son valores nuevos en respuestas; no
  se quita nada. Un cliente tiene que tolerar valores que no conoce:
  - **`GET /v1/me`** puede responder el esquema nuevo `GroupContactMe` (un cliente que entró por un grupo).
  - **Las reglas de automatización** pueden traer la condición nueva de alias en `conditions.all` y `conditions.any`,
    en `GET /v1/products/{productId}/automation-rules` y `.../automation-rules/{ruleId}`.
  - **El origen `INACTIVE_PRODUCT_REPLY`** puede llegar en `originKind` de `GET /v1/tickets/{id}/activity` (error) y en
    `origin.kind` de `GET /v1/tickets/{id}` (aviso).
- **Despliegue sin convivencia de versiones:** ver «Actualizar desde 0.10.0».

### Actualizar desde 0.10.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Sin variables nuevas y sin cambios en el
chart. Respaldar antes.

- **Una migración,** hacia adelante e idempotente, en cada base de organización:
  `2026-11-16-001-ticket-status-facts-backfill` llena la colección nueva `ticket_status_facts` (el tiempo en cada
  estado) con los tickets que ya existían. Recorre los tickets de a 500 y, por cada tanda, lee del outbox sus eventos
  de estado (abierto, en triage, cambio de estado, reabierto, descartado, restaurado e importado); guarda solo
  identificadores, estados e instantes. Un ticket sin eventos de estado no recibe fila. Repetirla no cambia el
  resultado: cada marca se guarda una sola vez por versión del ticket, y los eventos que llegan después convergen en
  las mismas filas. No se midió cuánto tarda; crece con la cantidad de tickets y de sus eventos de estado, y no escribe
  progreso. En Kubernetes la corre el Job `pre-upgrade`: en una base grande, comprobar que cabe en
  `migrations.activeDeadlineSeconds` (15 minutos por defecto). Si el Job se corta, repetir el `helm upgrade` retoma sin
  duplicar. Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado en Compose) la API la aplica al arrancar; con `false`,
  correr `migrate` primero. Hasta que termina, un ticket dice que su tiempo en cada estado aún no está disponible.
- **Colecciones e índices nuevos, que la API crea al arrancar:** `ticket_status_facts` en cada base de organización
  (con un índice por `{ tenantId, productId, measuredFrom }`); `product_groups` en cada base de organización y en el
  directorio global; en las derivaciones, `{ tenantId, legs.teamId }`; en los tickets, `{ tenantId, contactId, createdAt: -1, _id: -1 }`
  («Mis consultas» de un grupo); en los contactos, uno único parcial por `{ tenantId, groupIdentities.groupId,
  groupIdentities.externalUserId }`. En una base con muchos tickets, el de los tickets puede tardar unos minutos en
  construirse. Los campos nuevos de ADR-0116 (`groupId`, `aliasId` y `aliasLabel` en los tickets, `groupId` en los
  adjuntos, `groupIdentities` en los contactos, `ownerKind`/`groupId` en `customer_issuers`) son opcionales: un
  documento sin ellos se lee como hasta hoy.
- **Kubernetes: actualizar la API sin que convivan las dos versiones,** con los pasos de
  [«Actualizar desde 0.8.2»](#actualizar-desde-082): escalar la API a cero
  (`kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0`) y luego `helm upgrade` con
  `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`. Una réplica de 0.10.0 no conoce los eventos
  nuevos (`products.time-in-status-report-configured`, `products.product-deactivated`, `products.product-reactivated`,
  `products.product-deleted`, `products.topic-deleted`, `products.product-group-*`,
  `contacts.contact-group-identity-linked`) y los deja en `failed`. Después, comprobar que `tasuke_outbox_failed_events`
  y `tasuke_scheduler_failed_tasks` no subieron.
- **Desde 0.9.1 o antes:** vale además lo de [«Actualizar desde 0.9.1»](#actualizar-desde-091).
- **Volver a 0.10.0:** por la migración, 0.10.0 se niega a arrancar (`MigrationDowngradeError`); lo indicado es
  restaurar el respaldo. Estas notas no afirman que 0.10.0 lea bien los datos nuevos, así que no usar
  `MIGRATIONS_ALLOW_DOWNGRADE=true`. Después de volver, el widget de un grupo deja de funcionar (0.10.0 no conoce
  `group-key`) y los productos eliminados no vuelven.

### Limitaciones conocidas (0.11.0)

- La página de un grupo muestra su clave de grupo, pero no el código para insertar su widget: el panel no conoce la
  dirección de la API. El código está en el [README del widget](../packages/widget/README.md#embedding).
- El tiempo en cada estado de los tickets anteriores depende de que el outbox conserve sus eventos (hoy no se purga;
  [ADR-0114](adr/0114-tiempo-en-cada-estado.md) §8). Un cambio del calendario del producto cambia las horas hábiles
  de periodos pasados.
- Un ticket que recibe un tema en el mismo instante en que ese tema se elimina puede quedarse con el tema eliminado.
- Las tareas programadas de un producto que no guardan el producto no se borran al eliminarlo; cuando llega su hora,
  no encuentran nada que hacer.
- Siguen las [limitaciones de 0.10.0](#limitaciones-conocidas-0100).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.11.0` (`sha256:d7c8ba09854f364ab8d14c11dfefbad1d95c14f2fef3da7822ff0d2c7c41d53d`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.11.0` (`sha256:586b860428a4cf1f2101dc419260d99e4e32760b8fe941b303651f062993d968`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.11.0` (`sha256:6fbfab4b97551b32b663401534aafd1492a756e8d06aa103e177609b976919fe`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.11.0` |

## 0.10.0 — 2026-11-15

La API sirve el archivo del widget: un producto lo carga desde el mismo origen que ya pone en `api-url`, siempre de la
versión que corre, en vez de construirlo y alojarlo por su cuenta. La mesa de ayuda mueve un ticket que llegó al
producto equivocado, o divide un mensaje hacia otro producto. Una migración por organización, sin variables obligatorias
nuevas y sin cambios en el chart.

### Qué trae

- **El widget desde la API** ([ADR-0113](adr/0113-distribuir-el-widget-desde-la-api.md)). Dos direcciones públicas,
  sin token ni `product-key`:
  - `<api-url>/v1/widget/tasuke-widget.js` sigue a la instalación: después de una actualización entrega el archivo
    nuevo. Se guarda en caché 5 minutos y se revalida con su `ETag`.
  - `<api-url>/v1/widget/0.10.0/tasuke-widget.js` queda fijada a la versión que corre y no cambia nunca: es la que se
    usa con integridad de subrecurso (`integrity="sha384-…"`, el valor del archivo `tasuke-widget.js.sha384` de la
    GitHub Release). Cualquier otra versión responde 404 `WIDGET_BUNDLE_NOT_FOUND`.
  - Las dos responden `Access-Control-Allow-Origin: *` (el archivo es el mismo para todos y no lleva datos de nadie;
    las llamadas del widget siguen limitadas a los orígenes de cada producto, ADR-0044) y entregan brotli o gzip si el
    navegador lo acepta. El archivo servido no trae mapa de fuentes: el mapa se adjunta a la Release.
- **`doctor` revisa el archivo del widget** (comprobación «Widget»): avisa con `WIDGET_BUNDLE_MISSING` si la API no lo
  tiene ([Diagnóstico](14-operacion/05-diagnostico-y-limites.md#los-archivos-del-widget-y-de-la-academia)).
- **Mover un ticket a otro producto** ([ADR-0095](adr/0095-mover-un-ticket-a-otro-producto.md)). En «Más acciones»,
  «Mover a otro producto»: la mesa de ayuda dueña del ticket elige el producto destino, un tema opcional, el motivo
  (una nota interna en los dos tickets) y las notas internas que se copian. El ticket de origen queda descartado con
  el motivo `MOVED`, que no se restaura, y se abre uno nuevo en el destino con la conversación pública. Los dos quedan
  enlazados («Movido a…», «Movido desde…»), y el panel sigue en el ticket de origen. Quien mueve no necesita un rol en
  el destino. Los adjuntos se copian en segundo plano («Copiando…»). Una respuesta del cliente por correo al ticket
  movido llega al ticket nuevo; desde el widget, el cliente ve un texto fijo y conserva lo que escribió.
- **Dividir hacia otro producto:** «Dividir en un ticket nuevo» ofrece a la mesa de ayuda elegir otro producto, con
  motivo obligatorio y tema opcional. El ticket original sigue abierto, con la marca «Dividido a…».
- **Dos reglas precreadas por producto,** «Aviso al mover» y «Aviso al dividir», encendidas, con la variable
  `{{ticket.previousNumber}}`. Avisan al cliente desde el producto destino, solo en tickets de correo
  ([Reglas de automatización](14-operacion/10-reglas-de-automatizacion.md)).
- **API:** `POST /v1/tickets/{id}/product-move`, `GET /v1/ticket-move-targets` y un cuerpo opcional
  (`productId`, `reason`, `topicId`) en la división de un mensaje; el SDK los incluye.

### Cambios que rompen

- **Cambios aceptados en `/v1` por mover un ticket a otro producto**
  ([ADR-0095](adr/0095-mover-un-ticket-a-otro-producto.md)). El dueño del producto los aceptó el 2026-11-15
  (ADR-0016); son los 17 hallazgos de `oasdiff` contra `v0.9.1`, listados en
  `.github/oasdiff/accepted-breaks-v0.9.1.txt`. Las rutas nuevas se suman a `/v1`. Un cliente tiene que tolerar
  valores de enumeración que no conoce:
  - **El motivo de descarte `MOVED`** puede llegar en `discard.reason` de `GET /v1/tickets`, `POST /v1/tickets/search`,
    `GET /v1/tickets/{id}` y `GET /v1/tickets/{id}/related-tickets`, y en `reason` de `POST /v1/tickets/{id}/discard`.
  - **El origen `MOVE`** puede llegar en `origin.kind` de `GET /v1/me/tickets`.
  - **Las reglas de automatización** pueden traer los disparadores `TICKET_CREATED_BY_MOVE` y
    `TICKET_CREATED_BY_SPLIT_TO_PRODUCT` y el valor `MOVED` de la condición de origen, en
    `GET /v1/products/{productId}/automation-rules`, `.../automation-rules/{ruleId}` y `.../automation-rules/{ruleId}/runs`.
  - **El historial** (`GET /v1/tickets/{id}/activity`) suma las entradas de mover y dividir a otro producto.
- **Una respuesta del cliente a un ticket movido** se rechaza con `CONVERSATION_CLOSED` y `reason: 'MOVED'`.

### Actualizar desde 0.9.1

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)).

- **Una migración,** hacia adelante e idempotente, en cada base de organización:
  `2026-11-14-001-automation-product-change-notice-rules` siembra «Aviso al mover» y «Aviso al dividir» en cada
  producto que ya existía, encendidas y con el texto sugerido en el idioma del cliente del producto. Un producto que ya
  las tiene no cambia. Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API la aplica al arrancar; con `false`,
  correr `migrate` primero.
- **Kubernetes: actualizar la API sin que convivan las dos versiones,** con los pasos de
  [«Actualizar desde 0.8.2»](#actualizar-desde-082) (escalar la API a cero y `Recreate`). Una réplica de 0.9.1 no
  conoce el evento nuevo `ticketing.ticket-moved-to-product` ni la tarea `ticketing.copy-moved-attachments` y los
  deja en `failed`. Después, comprobar que `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no subieron.
- **Variable nueva opcional:** `WIDGET_BUNDLE_DIR` (por defecto `/app/widget`, donde lo trae la imagen). No hace falta
  ponerla.
- **Páginas de los productos:** cambiar la etiqueta `<script>` del widget por la dirección de la API y sumar el origen de
  la API a `script-src` en su CSP ([README del widget](../packages/widget/README.md#embedding)). Un producto que fija la
  versión con SRI debe cambiar la dirección y el `integrity` en cada actualización.
- **Un proxy delante de la API** debe dejar pasar `/v1/widget/` sin autenticación.
- **Desde 0.9.0:** vale además lo de [«Actualizar desde 0.9.0»](#actualizar-desde-090).
- **Volver a 0.9.1:** por la migración, 0.9.1 se niega a arrancar (`MigrationDowngradeError`); lo indicado es restaurar
  el respaldo.

### Limitaciones conocidas (0.10.0)

- La dirección versionada solo existe para la versión que corre: durante un despliegue gradual, un pod viejo responde
  404 a la de la versión nueva.
- Siguen las [limitaciones de 0.9.1](#limitaciones-conocidas-091).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.10.0` (`sha256:cd7812311e4d335a8a3b99a2cd0abfad1e4966ee75269fd30ed274f92641f3fb`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.10.0` (`sha256:3143c0930fd2aab9fc69526d45167156fee7462a831a84c6a12476dfe12eb3f5`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.10.0` (`sha256:4df262c534d5370b1b9d1cfe06cb35ce1386fc88830dc989821da04b6a0d8329`) |
| Archivo del widget | `tasuke-widget.js`, `tasuke-widget.js.sha384` y `tasuke-widget.js.map`, adjuntos a la GitHub Release `v0.10.0` |

## 0.9.1 — 2026-11-14

Publicada desde la etiqueta `v0.9.1` (commit `2c9eeabb`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Corrige los archivos de Zendesk de los comentarios cuyo autor no es nadie en Tasuke: hacían fallar el ticket entero.
Solo cambia la API: sin migraciones, sin variables nuevas y sin cambios en el panel ni en el chart.

### Qué trae

- **Se guardan los archivos de un comentario de autor importado** ([ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md)
  §8, [ADR-0109](adr/0109-recuperacion-de-los-archivos-de-los-comentarios-importados-desde-zendesk.md)). Cuando el autor
  de un comentario de Zendesk no corresponde a ningún agente ni contacto (por ejemplo, un agente que ya no está), su
  archivo se guardaba con un identificador de quien lo subió que la base de datos rechaza. La transacción del ticket se
  deshacía entera y el ticket quedaba `failed`. Pasaba con `import zendesk --resync --files` y también con la
  importación (desde el panel o con `import zendesk`) de un ticket así. Ahora esos archivos se guardan con un
  identificador fijo que significa «importado». Las filas ya guardadas no cambian.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.9.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)).

- **Sin migraciones ni variables nuevas.** En Kubernetes se puede desplegar con `RollingUpdate`: la 0.9.1 no agrega
  tipos de evento.
- **Después de actualizar, volver a correr `import zendesk --resync --files`** con las mismas opciones
  ([Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md#recuperar-los-archivos-que-no-se-descargaron---files)).
  Es seguro repetirla: toma los tickets que antes fallaron y no descarga lo que ya está. Si una pasada de importación
  dejó tickets `failed` por esta causa, volver a correr la misma pasada los importa.
- **Desde 0.8.2:** vale además lo de [«Actualizar desde 0.8.2»](#actualizar-desde-082) y sus «Cambios que rompen».

### Limitaciones conocidas (0.9.1)

- Siguen las [limitaciones de 0.9.0](#limitaciones-conocidas-090).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.9.1` (`sha256:67c0988e35535d663eac090b0caa3eda438d1384f8636525f86545ff9ae2b3c9`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.9.1` (`sha256:ade32e8dde580842189bc35b734582c5685ec3d694276e5e1b9fc96864eae3d7`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.9.1` (`sha256:27360df25f2c4f7a7cef501ac95f26d3b0743736ebb764720ef4db0cfce58734`) |

## 0.9.0 — 2026-11-13

Publicada desde la etiqueta `v0.9.0` (commit `ea224d4f`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Trae las solicitudes internas a otro producto, con un bloqueo débil al resolver; el rediseño del widget («B′») con una
apariencia configurable por producto y por organización, logotipos y una variante de chat; los adjuntos del cliente
desde el widget; la fecha en que se resolvió una consulta; los enlaces de los mensajes del panel a través de una página
de redirección; el canal de cada ticket en la bandeja; la versión instalada al pie del riel; y la recuperación de los
archivos que las importaciones desde Zendesk no descargaron. Una migración por organización, tres variables opcionales
nuevas y cambios aceptados en `/v1` por las solicitudes internas. El widget cambia a la vista para las páginas que lo
alojan (ver «Cambios que rompen»). La API se actualiza sin que convivan las dos versiones (ver «Actualizar desde
0.8.2»).

### Qué trae

**Solicitudes internas a otro producto** ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md))

- **Un servicio transversal es un producto:** TI, por ejemplo, se crea como cualquier producto y trabaja las solicitudes
  con su equipo, sus estados, sus metas de SLA y su bandeja. Para recibirlas, quien administra el producto enciende
  «Recibe solicitudes internas» en «Equipos › General» (apagada por defecto). Es independiente de los tickets de
  clientes, y solo un producto activo es destino.
- **«Abrir solicitud a otro producto»** desde un ticket: cualquier agente que lo lee elige el producto, un tema opcional,
  el asunto y la descripción, salvo en un ticket cerrado, descartado o en triage. Se abre un ticket en ese producto con
  el origen nuevo `INTERNAL` («Solicitud interna»), cuyo solicitante es el ticket de origen. No se copian mensajes,
  notas, adjuntos ni datos del cliente (regla de oro 7): solo lo que escribe el agente y la referencia al ticket. Un
  ticket `INTERNAL` no aparece en el widget ni en la API de clientes.
- **La conversación, en pestañas:** la actividad del ticket de origen tiene la pestaña «Cliente» y una por solicitud,
  con su número y «Espera» cuando la solicitud espera a este lado. Cada pestaña abre con una banda que dice el producto,
  el asunto, quién la abrió y que el cliente no la ve, y trae los últimos 100 mensajes públicos; del otro producto, solo
  las respuestas enviadas, nunca sus notas internas. Responde solo el asignado del ticket de origen (si no tiene, quien
  abrió la solicitud), con «Mensaje a … · el cliente no lo ve»: el mensaje queda en el ticket dependiente y nunca le
  llega al cliente. Al costado, «Solicitudes a otros productos · n» lleva a cada pestaña, y el ticket dependiente
  muestra de qué ticket nació.
- **Bloqueo débil al resolver:** mover el ticket de origen a una categoría `SOLVED`, o a `CLOSED` desde una abierta, con
  solicitudes abiertas pide marcar «Resolver de todas formas»; el historial registra que se resolvió con solicitudes
  abiertas. De `SOLVED` a `CLOSED` nunca vuelve a preguntar, así que una automatización que cierra los resueltos sigue
  funcionando. La edición masiva y las automatizaciones no confirman por nadie: ese ticket queda sin cambiar, con el
  motivo `TICKET_HAS_OPEN_DEPENDENCIES`. Descartar el ticket de origen no está bloqueado.
- **Avisos:** «Respondieron una solicitud interna» cuando el otro producto responde, y «Se resolvió una solicitud
  interna» cuando la resuelve, al asignado del ticket de origen o, si no tiene, a quien la abrió. Llevan el ticket de
  origen, nunca el texto. El historial del ticket de origen registra cuándo se abrió, se resolvió o se reabrió cada
  solicitud.
- **Métricas:** la tarjeta «Solicitudes a otros productos» del «Informe de satisfacción» cuenta los tickets que
  dependieron de otro producto en el periodo y cuánto esperaron, en total y por producto destino.
- **En la API:** `GET` y `PUT` de `/v1/products/{productId}/internal-requests`, `GET /v1/internal-request-targets`,
  `POST /v1/tickets/{id}/internal-requests`, `GET /v1/tickets/{id}/dependencies`,
  `GET /v1/tickets/{id}/dependency-origin`, `POST /v1/tickets/{id}/dependencies/{dependentTicketId}/messages` y
  `GET /v1/products/{productId}/internal-request-metrics`. El cambio de estado acepta `confirmOpenDependencies`.

**Widget rediseñado, «B′»** ([ADR-0107](adr/0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md))

- **Cada consulta es un caso:** una tarjeta con número, fecha de apertura, asunto y un bloque de estado que dice qué se
  espera del cliente. Los mensajes son tarjetas a ancho completo, encabezadas por «Tú escribiste» o «Soporte
  respondió», y «Responder» abre una vista propia con la pregunta de Soporte citada, «Cancelar» y «Enviar respuesta».
- **Inicio y lista:** primero la consulta que espera respuesta, después «Nueva consulta» y las recientes. La lista
  completa agrupa en «Esperan tu respuesta», «En curso» y «Resueltas y cerradas».
- **Launcher:** una píldora «Ayuda» con el número de consultas que esperan respuesta del cliente.
- **Al enviar una consulta,** una confirmación con su número, «Ver la consulta» y «Volver al inicio».
- **Tipografía propia:** Plus Jakarta Sans (SIL OFL 1.1), dentro del paquete (unos 16 KB). No se pide nada a Google
  Fonts ni a otro CDN. `font="host"` o `--tasuke-font` usan la de la página.
- **Variante de chat** (`variant="chat"`): los mensajes son burbujas y el campo de respuesta queda siempre abierto al
  pie del hilo. El inicio, la lista, la tarjeta del caso y el formulario son los mismos. La marca va solo en el
  encabezado, nunca junto a las burbujas de Soporte.
- **Opciones nuevas para la página anfitriona:** `tasu`, `seal`, `variant`, `font` y `layout`, y las propiedades
  `--tasuke-header-bg` y `--tasuke-header-ink`
  ([README del widget](../packages/widget/README.md#changes-for-host-pages-adr-0107)).

**Apariencia del widget en el panel** (ADR-0107 §17 a §22)

- **Por producto,** en «Canales › Widget»: los colores de cada tema, el encabezado, el radio de las esquinas, la
  tipografía («Tasuke» o «La de tu sitio»), el modo («Caso» o «Chat»), «Mostrar a Tasu» y «Mostrar el sello 済», con
  una vista previa en vivo de los dos modos y los dos temas. La editan los mismos roles que configuran el producto.
- **Por organización,** en «Organización › Apariencia del widget», que edita el administrador de la organización. Cada
  producto la hereda opción por opción: una opción heredada dice «Heredado de la organización» y ofrece «Personalizar»;
  una personalizada, «Volver a heredar». Un producto nuevo hereda todo.
- **Contraste validado al guardar:** la API rechaza los pares que no llegan a 4.5:1 (3:1 el borde) en cada tema, sobre
  el resultado ya heredado, y el panel sugiere el color más cercano que cumple. Un cambio en la organización que deja
  sin contraste a un producto que hereda se rechaza y nombra esos productos.
- **Logotipo** por tema (sin el oscuro, se usa el claro): PNG, WebP o JPEG, hasta 256 KB y 1024 px en el lado mayor, sin
  SVG ni animación. La API lo vuelve a codificar sin metadatos y lo guarda en el almacén de adjuntos, aparte y sin su
  retención: el bucket `widget_logos` en GridFS, o `<prefijo>/<organización>/widget-logos/` en S3. Se sirve en una URL
  pública con el hash del contenido. Sin logotipo, el encabezado muestra el nombre del producto.
- **El widget lee la apariencia al arrancar** con `GET /v1/widget/appearance`, sin token del cliente y solo para los
  orígenes permitidos del producto, con `ETag`. Guarda la última en el navegador y, si la lectura falla, usa la paleta
  Tasuke. Lo que define la página anfitriona sigue ganando.
- **Por la API de administración:** `GET` y `PUT` de `/v1/products/{productId}/widget-appearance` y de
  `/v1/installation/widget-appearance`, y sus logotipos en `.../logos/{theme}` (`GET`, `PUT` y `DELETE`).

**Adjuntos del cliente desde el widget** ([ADR-0111](adr/0111-adjuntos-del-cliente-desde-el-widget.md))

- **«Adjuntar archivos»** en el formulario de nueva consulta y en la vista «Responder». Cada archivo muestra su nombre,
  su tamaño, el progreso de la subida y «Quitar». Una respuesta puede llevar solo archivos; abrir una consulta sigue
  pidiendo texto.
- **Los mismos límites, tipos, detección por contenido, antivirus y retención** que los adjuntos del correo: 10 MB por
  archivo, y 10 archivos y 25 MB por mensaje. Sin un escáner configurado quedan `NOT_SCANNED`, como los del correo.
- **Subir primero, vincular al enviar:** el widget sube cada archivo a `POST /v1/me/attachments`, con el token del
  cliente, y lo manda en `attachmentIds` al abrir la consulta (`POST /v1/tickets`) o al responder
  (`POST /v1/tickets/{id}/messages`). Solo se vinculan las subidas del mismo contacto y producto. Una subida que nadie
  envía se borra a las 24 horas.
- **Contra abusos,** por contacto: 30 subidas cada 10 minutos (429, contadas en MongoDB para todas las réplicas) y 20
  subidas pendientes a la vez (422). Se cambian con las variables de «Actualizar desde 0.8.2».
- **Nunca se suben a Slack ni a Linear** (regla de oro 7): el espejo del mensaje muestra lo mismo que para un correo con
  adjuntos.

**Fecha de resolución para el cliente** (ADR-0107, «Notas de implementación»)

- El ticket guarda `solvedAt`, el instante en que entró por última vez en un estado de categoría `SOLVED`. El bloque de
  estado y cada fila de «Tus consultas» muestran «Resuelta el …» junto a «Resuelto». La vista del cliente y su lista la
  traen como campo opcional, solo mientras la consulta se lee como resuelta.

**Enlaces de los mensajes** ([ADR-0108](adr/0108-enlaces-del-panel-con-pagina-de-redireccion.md))

- **Las URLs `http` y `https` sueltas son enlaces** en los mensajes, las notas internas, las firmas, el diálogo de las
  derivaciones y los mensajes en triage. Los enlaces con texto del markdown también pasan por la misma regla.
- **Todos se abren en una pestaña nueva a través de `/redirect`:** «Vas a salir de Tasuke Desk», con la dirección
  completa, el dominio resaltado y, si es un dominio internacionalizado, su forma ASCII. Nunca redirige sola: «Ir a la
  página» abre el destino sin enviar `Referer`, y «Cerrar» cierra la pestaña. Pide sesión de agente y solo ofrece `http`
  y `https`. Un enlace a otra página del panel no pasa por ella.
- El texto guardado, la búsqueda, Slack y las demás integraciones no cambian.

**Bandeja: el canal de cada ticket**

- **El encabezado del ticket** muestra el canal con un icono y una palabra («Widget», «Correo» o «API»), y **cada fila
  de la bandeja** con un icono, que dice el canal en su nombre accesible y en su ayuda emergente.
- **Filtro «Canal»,** de selección múltiple, que queda en la dirección como `source`. Vale para la lista, los contadores
  del tablero y la búsqueda de texto.
- **En la API,** `GET /v1/tickets` y `GET /v1/tickets/status-counts` aceptan `source` (`WEB`, `EMAIL` o `API`), uno o
  varios; un valor fuera de esos es un 422.

**Riel del panel: la versión instalada** ([ADR-0102](adr/0102-perfil-del-agente.md) §1.1, enmendado el 2026-11-13)

- **El pie del riel cierra con «Versión X»,** la del panel instalado. Solo la ven los agentes con sesión: el panel la
  sirve en `/api/version`, que sin sesión responde 401, y no viaja en ninguna página pública ni en la de ingreso. La
  imagen la recibe al construirse (`TASUKE_VERSION`, como la de la API); una construcción local sin ella dice «dev».
- **Sin selectores de idioma y tema en el riel:** repetían «Mi perfil › Preferencias», que es donde se eligen ahora. El
  pie del riel queda con el nombre del agente, «Cerrar sesión» y la versión. Las pantallas previas al ingreso conservan su
  selector de tema.

**Importación desde Zendesk: los archivos perdidos**
([ADR-0109](adr/0109-recuperacion-de-los-archivos-de-los-comentarios-importados-desde-zendesk.md))

- **`import zendesk --resync --files`** recupera los adjuntos y las imágenes en línea que las importaciones de antes de
  la 0.8.2 no descargaron
  ([guía](14-operacion/08-importar-tickets-desde-zendesk.md#recuperar-los-archivos-que-no-se-descargaron---files)).
  Toma los mismos tickets que `--resync` y deja fuera los mismos (`answered_in_tasuke`, `not_modifiable`), pide cada
  uno a Zendesk y solo descarga lo que le falta a cada mensaje. Es silenciosa, `--dry-run` no descarga ni escribe nada y
  se puede volver a correr. `--files` sin `--resync` termina con el código `64`.
- **Cada archivo importado recuerda su id de Zendesk** (`zendesk:<id>`), también después de vencer. La API no lo expone.

**Pruebas**

- **Una prueba con fecha fija** de la encuesta de satisfacción vencía el 2026-11-10 y fallaba desde entonces: ahora usa
  una fecha 30 días adelante. No cambia el producto.

### Cambios que rompen

- **El widget cambia a la vista** ([ADR-0107](adr/0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md)). Afecta a
  la página que vuelve a construir o copiar el paquete del widget
  ([README del widget](../packages/widget/README.md#changes-for-host-pages-adr-0107)):
  - **Tipografía:** el widget escribe en la suya, no en la de la página. Para conservar la de la página, `font="host"`
    o `--tasuke-font`.
  - **Launcher:** la píldora «Ayuda» reemplaza al botón redondo. Su nombre accesible es «Abrir ayuda» o «Cerrar ayuda»;
    el botón de atrás dice «Volver».
  - **Al crear una consulta,** el launcher ya no salta a ella con `tasuke:ticket-created`: muestra la confirmación.
  - **Los títulos de los mensajes** pasan de `h3` a `h4`.
  - **Se quitan** la parte `status` de `<tasuke-new-ticket>` y las claves de i18n `newTicket.created` y
    `myTickets.listLabel`. **Cambian** `reply` y `reply-input`, que ahora son de la vista que abre «Responder», y
    `header` del hilo, que es la tarjeta del caso (también `case-card`). Un estilo sobre esas partes hay que revisarlo.
  - **Apariencia del producto:** sin tocar la página, el widget toma los colores, el logotipo y las opciones que el
    producto define en el panel. Lo que define la página sigue ganando.
  - **Content Security Policy:** una página con CSP tiene que permitir `img-src` para el origen público de la API
    (`/v1/widget/logos/…`); si no, el logotipo no carga.
- **Cambios aceptados en `/v1` por las solicitudes internas**
  ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md)). El dueño del producto los aceptó el 2026-11-13
  (ADR-0016); son los 21 hallazgos de `oasdiff` contra `v0.8.2`, listados en
  `.github/oasdiff/accepted-breaks-v0.8.2.txt`. Un cliente tiene que tolerar valores de enumeración que no conoce:
  - **El origen `INTERNAL`** puede llegar en `source` de `GET /v1/tickets`, `POST /v1/tickets/search`,
    `GET /v1/tickets/{id}`, `GET /v1/triage/tickets` y `GET /v1/triage/tickets/{id}`, y como valor de la condición de
    origen en `GET /v1/products/{productId}/automation-rules` y `.../automation-rules/{ruleId}`.
  - **Dos tipos de aviso nuevos,** `INTERNAL_REQUEST_REPLIED` e `INTERNAL_REQUEST_RESOLVED`, en `kind` de
    `GET /v1/me/notifications` y `GET /v1/me/account-notices`.
  - **La actividad del ticket** (`GET /v1/tickets/{id}/activity`) suma `INTERNAL_REQUEST_OPENED`,
    `INTERNAL_REQUEST_RESOLVED` e `INTERNAL_REQUEST_REOPENED`, el origen `INTERNAL` en `TICKET_OPENED` y, en
    `STATUS_CHANGED`, `openDependencyTicketIds` cuando se resolvió con solicitudes abiertas.
  - **El 409 de `POST /v1/tickets/{id}/transitions`** puede ser `TICKET_HAS_OPEN_DEPENDENCIES`, un Problem Details que
    además trae `openDependencies` (`ticketId`, `number`, `productId` de cada solicitud abierta). Para resolver de todas
    formas, repetir el cambio con `confirmOpenDependencies: true`.
- **Un aviso más:** el `field` de un error de validación ahora puede ser una ruta con puntos (`colors.light.accent`). Un
  cliente que valida su forma de manera estricta debe aceptarla.

### Actualizar desde 0.8.2

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)) y respaldo previo. No hay pasos manuales
obligatorios.

- **Una migración,** hacia adelante e idempotente, en cada base de organización:
  `2026-11-12-001-ticket-solved-at` escribe `solvedAt` en los tickets que están en un estado de categoría `SOLVED` y no
  lo tienen: el inicio de la retención de sus adjuntos (`retentionStartsAt`), si no el último cambio de estado y si no
  la creación. No toca los demás tickets. Con `MIGRATIONS_AUTO_RUN=true` (lo predeterminado) la API la aplica al
  arrancar; con `false`, correr `migrate` primero. No se midió cuánto tarda.
- **Datos nuevos, sin migración:** las colecciones `widget_appearance_settings` (una apariencia por organización),
  `ticket_dependencies` (las solicitudes internas) y `ticket_dependency_facts` (sus métricas); en cada producto, la
  apariencia (`widgetAppearance`) y `receivesInternalRequests`; en los tickets, el origen `INTERNAL`; en los mensajes,
  `writtenByAgentId`; y, en `attachments`, `uploaderType`, `productId` y `externalId`. La subida pendiente de un cliente
  no tiene ticket (`ticketId` vacío) hasta que un mensaje la vincula. Las solicitudes internas son nuevas, así que sus
  métricas no tienen datos anteriores que recalcular.
- **Variables de la API,** todas opcionales ([Configuración](13-instalacion/03-configuracion.md)):
  - `CUSTOMER_UPLOAD_RATE_LIMIT` (30) y `CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS` (600): cuántas subidas puede hacer
    un contacto desde el widget en cada ventana.
  - `CUSTOMER_MAX_PENDING_UPLOADS` (20): cuántas subidas puede tener un contacto sin enviar con un mensaje.
- **Sin cambios** en `panel.env` ni en los valores del chart, salvo su versión. La versión del pie del riel viene en la
  imagen publicada; quien construye el panel desde el código y no pasa `TASUKE_VERSION` ve «dev».
- **Kubernetes: actualizar la API sin que convivan las dos versiones.** Antes de `helm upgrade`, detener la API con
  `kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0` y pasar
  `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`, con los pasos de «Cambios que rompen» de
  0.6.0 ([Actualizar](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). Recreate solo no alcanza: el Job de
  migraciones corre en `pre-upgrade`, con los pods anteriores todavía atendiendo. Lo que puede pasar si conviven:
  - una réplica de 0.8.2 que toma del outbox un evento nuevo (`ticketing.internal-request-opened`,
    `ticketing.ticket-dependency-resolved`, `ticketing.ticket-dependency-reopened`,
    `products.internal-requests-configured`, `products.widget-appearance-configured` o
    `installation.widget-appearance-configured`) no conoce su tipo y lo deja en `failed`, sin reintento. Se pierden su
    aviso, su entrada de auditoría y, en los de las solicitudes, su fila de métricas;
  - un evento que ya existía (el cambio de estado, la reapertura, el descarte o la restauración de un ticket) que
    despacha una réplica de 0.8.2 no llega a los consumidores nuevos: la solicitud interna que se resolvió así sigue
    abierta, y bloqueando la resolución de su ticket de origen, hasta el siguiente de esos eventos de su ticket;
  - un ticket que una réplica de 0.8.2 resuelve queda sin fecha (`solvedAt`), o con la de una resolución anterior: el
    widget muestra solo «Resuelto» o esa fecha;
  - un widget nuevo que llega a una réplica de 0.8.2 recibe un 404 al subir un archivo y un 400 al enviar
    `attachmentIds`.

  Después, comprobar que `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no subieron. No se probó una
  convivencia real de las dos versiones.
- **Docker Compose:** [Actualizar](14-operacion/01-actualizar.md) detiene `api` y `panel` en el paso 6, así que las dos
  versiones no conviven.
- **Volver a 0.8.2:** por la migración, 0.8.2 se niega a arrancar (`MigrationDowngradeError`); lo indicado es restaurar
  el respaldo. `MIGRATIONS_ALLOW_DOWNGRADE=true` la arranca igual y 0.8.2 ignora `solvedAt` y las apariencias, con una
  excepción: una subida pendiente de un cliente, sin ticket, hace fallar la limpieza de subidas pendientes de 0.8.2
  (`ticketing.purge-pending-attachments`) cuando le llega el turno, un día después de subida, y esa organización deja de
  borrar sus subidas pendientes. Usarla solo si no queda ninguna en `attachments` con `uploaderType: 'CONTACT'` y
  `state: 'PENDING'`. Los tickets `INTERNAL` y las solicitudes quedan en la base sin que 0.8.2 los entienda: ni el
  bloqueo ni las pestañas existen en 0.8.2. Nada de esto se probó.
- **Archivos de Zendesk:** si se importó o resincronizó con una versión anterior a la 0.8.2, correr
  `import zendesk --resync --files` en cada organización, primero con `--dry-run`. Un mensaje con algún archivo que
  guardó la 0.8.2 queda fuera, porque ese archivo no tiene id de Zendesk: el informe lo lista en
  `commentsWithUntrackedFiles`.
- **El widget no tiene artefacto en esta versión:** una integración recibe el rediseño y los adjuntos cuando vuelve a
  construir o copiar su paquete. Conviene actualizar antes el servidor, porque el widget nuevo usa rutas que 0.8.2 no
  tiene. Un widget anterior sigue sirviendo: la API solo suma.
- **Cambios en `/v1` y en `@tasuke/sdk`:** fuera de los aceptados en «Cambios que rompen», solo suman. Rutas nuevas:
  las de las solicitudes internas, la apariencia y los logotipos (pública y de administración, ver «Qué trae») y
  `POST /v1/me/attachments`. Suman campos opcionales `attachmentIds` en la apertura y en la respuesta, `solvedAt` en la
  vista del cliente y su lista, `confirmOpenDependencies` en el cambio de estado y el filtro `source`. En el SDK,
  `productName` es obligatorio en la apariencia pública; como la ruta es nueva, no rompe a nadie que venga de 0.8.2.
- **Desde 0.8.1, 0.8.0 o 0.7.0:** vale además lo de [«Actualizar desde 0.8.1»](#actualizar-desde-081), desde 0.8.0
  lo de [«Actualizar desde 0.8.0»](#actualizar-desde-080) y, desde 0.7.0, lo de
  [«Actualizar desde 0.7.0»](#actualizar-desde-070) y sus «Cambios que rompen».

### Limitaciones conocidas (0.9.0)

- Siguen las [limitaciones de 0.8.2](#limitaciones-conocidas-082), salvo la de los adjuntos `unavailable` de Zendesk,
  que ahora recupera `--files` (menos los de un mensaje con archivos sin id de Zendesk).
- **Solicitudes internas** ([ADR-0110](adr/0110-solicitudes-internas-a-otro-producto.md)):
  - no se abren desde Slack, y un cambio de estado desde Slack con solicitudes abiertas se rechaza y remite al panel;
  - no hay una vista «Mis solicitudes»: cada una se sigue desde su ticket de origen;
  - la firma de un mensaje que escribió un interlocutor anterior cae al nombre del contacto del solicitante, no al del
    agente;
  - las imágenes intercaladas de la conversación del ticket dependiente se ven como texto en su pestaña;
  - un correo entrante que apunta por número a un ticket `INTERNAL` se rechaza y no se guarda;
  - el aviso «Se resolvió una solicitud interna» puede llegarle a quien la resolvió, cuando también es el interlocutor;
  - las métricas están en el «Informe de satisfacción» porque los reportes por nivel todavía no existen;
  - no hay una prueba de Playwright del flujo completo; lo cubren las pruebas de extremo a extremo de la API y las de
    componentes del panel.
- **Los servicios con clave de API no suben adjuntos:** un `POST /v1/tickets` de un servicio con `attachmentIds`
  responde 403 `ATTACHMENT_UPLOAD_NOT_ALLOWED`. Abrirlo lo plantea
  [ADR-0112](adr/0112-adjuntos-subidos-por-una-clave-de-servicio.md), todavía en estado Propuesta.
- **La variante de chat no adjunta:** su campo de respuesta, siempre abierto, no tiene «Adjuntar archivos».
- **El widget revisa los tipos con la lista predeterminada:** un tipo agregado con `ATTACHMENT_EXTRA_TYPES=zip` lo
  acepta la API, pero el widget lo sigue rechazando antes de subir.
- **El cupo de 20 subidas pendientes es un freno aproximado:** varias subidas a la vez pueden pasarlo por poco.
- **Sin un escáner real,** los archivos del cliente quedan `NOT_SCANNED`, igual que los del correo: es otro canal con el
  mismo riesgo.
- **Fecha de los tickets ya resueltos:** la migración pone la mejor que conoce (el inicio de la retención, el último
  cambio de estado o la creación), que puede no ser la de la resolución.
- **Enlaces** ([ADR-0108](adr/0108-enlaces-del-panel-con-pagina-de-redireccion.md), implementación parcial): faltan las
  marcas de enlace del correo entrante (§4) y de los comentarios importados (§5), así que la URL de un enlace con texto
  se sigue viendo junto a él. Los enlaces del widget no cambian.
- **Fuera del rediseño** (ADR-0107): el aviso de respuesta nueva en el launcher y la marca Tasuke definitiva, que
  reemplace a la provisoria cuando el producto no subió un logotipo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.9.0` (`sha256:2bf204321752858ab7a436f5cf45dd5e78da790638e938d902a07c3a411c3bba`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.9.0` (`sha256:5479afe59a0b1912362140f9b1810f7948d254fe123a453ea8ba1d766b9cd947`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.9.0` (`sha256:47870958185340328ebaca6cfdfd9b178b213441bc3484d8f962fc1321c550bd`) |

## 0.8.2 — 2026-11-10

Publicada desde la etiqueta `v0.8.2` (commit `42665fa2`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Corrige la descarga de los adjuntos del importador de Zendesk: ninguna funcionaba. Solo cambia la API: sin migraciones,
sin variables nuevas y sin cambios en el panel ni en el chart.

### Qué trae

- **Los adjuntos de Zendesk se descargan** ([ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md) §8). El
  importador pedía cada archivo con `Accept: application/json`. Zendesk redirige la descarga a su red de contenidos
  (`*.zdusercontent.com`), que responde `406` a ese encabezado, así que todos los archivos quedaban en el informe como
  `unavailable`. Ahora las descargas piden `Accept: */*` en cada salto, y las llamadas a la API de Zendesk siguen
  pidiendo JSON. Vale para la importación desde el panel, para `import zendesk` y para `import zendesk --resync`.
- **Una prueba con fecha fija** vencía el 2026-11-10 a las 12:00 UTC y desde entonces fallaba siempre: ahora usa un
  vencimiento lejano. No cambia el producto.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.8.1

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)).

- **Sin migraciones ni variables nuevas.** En Kubernetes se puede desplegar con `RollingUpdate`: la 0.8.2 no agrega
  tipos de evento.
- **Los archivos que no se importaron antes siguen sin estar.** Una nueva pasada de importación no vuelve a pedir los
  comentarios ya importados, y `import zendesk --resync` toma cada mensaje una sola vez
  ([ADR-0106](adr/0106-resincronizacion-de-comentarios-ya-importados-desde-zendesk.md) §4). El informe de cada corrida
  lista esos archivos en `attachmentsSkipped`, con su comentario.
- **Desde 0.8.0 o 0.7.0:** vale lo de [«Actualizar desde 0.8.0»](#actualizar-desde-080) y, desde 0.7.0, lo de
  [«Actualizar desde 0.7.0»](#actualizar-desde-070) y sus «Cambios que rompen».

### Limitaciones conocidas (0.8.2)

- Siguen las [limitaciones de 0.8.1](#limitaciones-conocidas-081).
- Los adjuntos que una importación o una resincronización anterior dejó como `unavailable` no se recuperan solos.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.8.2` (`sha256:2c5a4659ccfe02c647271b5cfff3e9ee09c9954d986c32b9b47f49d059e94ec3`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.8.2` (`sha256:5d760d44575bb56605ac405c1b71ea39b151283264def58f4d298b33527ab6a5`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.8.2` (`sha256:ed20939ecfdd62f04e11e5d4e08658724cea9c2f00b6f048797b69f1ade01d99`) |

## 0.8.1 — 2026-11-09

Publicada desde la etiqueta `v0.8.1` (commit `edb19552`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Corrige la conexión de Claude: en 0.8.0, los dos documentos con los que Claude descubre el servidor de autorización
llegaban al panel, que respondía 404. Solo cambia el panel: sin migraciones, sin variables nuevas y sin cambios en la
API ni en el chart.

### Qué trae

- **Claude se conecta sin tocar el proxy** ([ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md) §8). El panel
  reenvía a la API `/.well-known/oauth-authorization-server` y `/.well-known/oauth-protected-resource/v1/mcp`, que el
  `Caddyfile` del kit de Compose, el Ingress del chart y cualquier proxy que solo envía `/v1` a la API mandan al panel.
  - Solo esas dos rutas, solo `GET` y `HEAD`, y nunca cookies ni tokens. No piden sesión: son metadatos públicos.
  - La respuesta es la de la API, con su `ETag`; si el cliente revalida, un `304` sin cuerpo.
  - Si la API no responde, el panel contesta `503` (`API_UNREACHABLE`) sin nombrar la dirección de la API.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.8.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)).

- **Sin migraciones, sin variables nuevas** y sin cambios en los valores del chart, salvo su versión.
- **Kubernetes:** se puede desplegar con `RollingUpdate`. La API de 0.8.1 es la misma que la de 0.8.0, así que no
  aplica el aviso del outbox de 0.8.0.
- **Las dos rutas a mano** que pedía «Actualizar desde 0.7.0» para Claude ya no hacen falta: se pueden quitar del proxy
  o dejar, porque llegan a la misma API.
- **Para Claude** sigue haciendo falta una sola dirección: `PUBLIC_URL` (en el chart, `publicUrl`).
- **Volver a 0.8.0** es volver a sus imágenes. Claude deja de encontrar el servidor de autorización, salvo que el proxy
  tenga las dos rutas.
- **Desde 0.7.0:** vale lo de [«Actualizar desde 0.7.0»](#actualizar-desde-070) y sus «Cambios que rompen», sin las dos
  rutas a mano.

### Limitaciones conocidas (0.8.1)

- Siguen las [limitaciones de 0.8.0](#limitaciones-conocidas-080), salvo la de Claude en el kit y en el chart.
- **Claude, probado con el cliente real** (2026-11-10, después de publicar): en staging, Claude Desktop se conectó sin
  `MCP_CLAUDE_CLIENT_ID`, así que la dirección de los metadatos de cliente de claude.ai, que comparten claude.ai web y
  Desktop, sirve. Claude Code no se probó. Siguen
  pendientes la prueba con Slack de [ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md) y los demás
  puntos del «Rollout» de [ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md).

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.8.1` (`sha256:4a6eee70a1611858e7f2ea952df611d3ab09abc33670104038ed60f325b1ac12`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.8.1` (`sha256:af227a2ee0a6d34d45626db1bf1a93bc2124d271bfcf7950fab9cc8fba0cf880`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.8.1` (`sha256:bef573c4af8ffc54988f7e26a83d15b7872b0d3fd69c98b4abbab03de4bc9aaa`) |

## 0.8.0 — 2026-11-09

Publicada desde la etiqueta `v0.8.0` (commit `65cc3a82`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Trae el perfil del agente, la consulta de la mesa desde asistentes de IA (Slackbot y Claude), el cuerpo y las imágenes
en línea de los comentarios importados desde Zendesk, un marco común para las pantallas previas al ingreso y una paleta
oscura nueva. Sin migraciones; dos cambios aceptados en `/v1` (ver «Cambios que rompen»), una variable opcional nueva y
un campo opcional en `AGENT_IDENTITY_PROVIDERS`.

### Qué trae

**Perfil del agente** ([ADR-0102](adr/0102-perfil-del-agente.md))

- **«Mi perfil»** se abre desde el nombre del agente, al pie del riel, con cuatro secciones: «Identidad», «Acceso»,
  «Preferencias» y «Notificaciones». Solo el propio agente lo edita; roles, equipos y la marca de administrador siguen
  en la administración de agentes.
- **Imagen:** el agente sube una PNG, JPEG o WebP (hasta 5 MB y 4096 px por lado, al menos 128 px) y la recorta en
  cuadrado, también solo con el teclado, o usa una vez la foto de su cuenta si ingresó con Google Workspace o con un
  OIDC que la envía. La API la vuelve a codificar como WebP sin metadatos y nunca guarda el original. La imagen es solo
  para agentes: no llega a Slack, a los correos, al widget ni a la encuesta. Sin imagen se ven las iniciales, con un
  color que sale del agente y es el mismo en todas las listas y en los dos temas.
- **Nombre visible:** lo manda el proveedor. Se actualiza en cada ingreso por Google Workspace, OIDC o el puente de
  usuarios del producto, y el agente recibe en la campana «Tu nombre visible cambió». Los correos ya enviados conservan
  el nombre anterior. Con Google personal no se sincroniza: queda el nombre del alta o de la invitación.
- **Quitar la imagen de otro agente:** un `TENANT_ADMIN` puede «Quitar imagen» en «Agentes», con un motivo
  («Contenido inapropiado», «Suplantación de identidad» u «Otro motivo») que queda en la auditoría. El agente recibe
  «Un administrador quitó tu imagen de perfil» con el motivo, sin saber quién fue. Nadie sube ni cambia la imagen de
  otro.
- **Acceso:** las cuentas vinculadas, cada una con su «Último ingreso»; «Vincular otra cuenta» de otro proveedor activo
  de la organización; «Desvincular…», nunca la última ni la de la sesión en curso; y el enlace para gestionar la cuenta
  en el proveedor (`accountManagementUrl`, ver «Actualizar desde 0.7.0»; el de Google viene incluido). Tasuke Desk sigue
  sin guardar contraseñas.
- **Preferencias que siguen al agente** en cualquier navegador: «Tema», «Idioma», «Zona horaria», «Vista inicial»,
  «Densidad de la bandeja» («Cómoda», o «Compacta», con filas de 36 px y solo número y asunto) y «Vista de la bandeja»
  («Tabla» o «Tablero por estado»). Resuelve la limitación de 0.7.0 del tema que no acompañaba al agente. El idioma y el
  tema del pie del riel escriben la misma preferencia; las pantallas previas al ingreso siguen con la copia del
  navegador.
- **Fechas en la zona del agente:** todas las fechas y horas del panel siguen su zona horaria. Los SLA se siguen
  calculando con el calendario del producto: cuando las dos zonas difieren, el encabezado del ticket agrega, junto a la
  insignia, la hora en la zona del producto.
- **Notificaciones:** todo sigue quedando en la campana; el agente elige qué tipos además suenan y aparecen como aviso.
  «Te asignaron un ticket» y «Un SLA venció» suenan siempre. El correo y Slack como canales de aviso llegarán más
  adelante.
- **Al desactivar un agente** se borran su imagen y sus preferencias; si se reactiva, vuelve con sus iniciales y los
  valores por defecto. El nombre y las cuentas vinculadas se conservan.

**Asistentes de IA: Slackbot y Claude** ([ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md);
[ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md))

- **Un servidor MCP de solo lectura** con tres herramientas, que responden con los permisos del agente que pregunta:
  `search_tickets` (por producto, con su prefijo de tickets; categoría de estado; asignados a él; número; prioridad; SLA
  vencido o en riesgo), `get_ticket` (un ticket y sus derivaciones) y `list_my_escalations` (las derivaciones de su mesa
  de ayuda o de sus equipos). Devuelven hasta 10 filas como hechos y un enlace para ver todo en el panel. Nunca el texto
  que escriben las personas, el contenido interno ni el correo o el teléfono de un cliente.
- **«Asistentes de IA»**, en «Organización», es donde un `TENANT_ADMIN` habilita cada cliente por separado; todos
  empiezan deshabilitados. Habilitar uno muestra el aviso de tercero («Claude es una IA de Anthropic, un tercero») y
  pide «Aceptar y habilitar». Deshabilitarlo corta la siguiente llamada y, en Claude, revoca las autorizaciones de los
  agentes («Deshabilitar y revocar»).
- **Slackbot** consulta la mesa desde Slack con la identidad de Slack de cada agente, en `/v1/mcp/slack`. Necesita Slack
  conectado y el signing secret de la app, que se pega en el campo nuevo «Signing secret de la app» de
  «Instalación › Slack» y no se vuelve a mostrar. Mientras Slackbot está habilitado, el manifiesto de esa página suma
  `mcp:connect` y el bloque `mcp_servers`.
- **Claude** (claude.ai, Claude Desktop y Claude Code) no necesita Slack. Cada agente agrega en su Claude la «Dirección
  del servidor MCP» (la de la organización más `/v1/mcp`, para copiar en «Asistentes de IA» y en «Mi perfil») y lo
  autoriza en una pantalla del panel («Claude quiere consultar Tasuke Desk como tú»), después de entrar con un
  proveedor de la organización, con «Permitir» o «Cancelar». Tasuke Desk emite su propio token, de 15 minutos, que se
  renueva solo hasta 30 días sin uso o 90 en total.
- **«IAs conectadas»**, en «Mi perfil», lista las IAs que el agente conectó (cuándo, y su última actividad, que es la
  última renovación del acceso) y las revoca al instante con «Revocar…». Slackbot no aparece: lo deshabilita la
  organización.
- **La clave que firma los tokens del MCP** se rota a mano: un `TENANT_ADMIN` llama a
  `POST /v1/mcp-signing-keys/rotation`. El panel todavía no tiene un botón.
- Los límites de ritmo de estas rutas se cuentan en MongoDB, compartidos entre réplicas.

**Importación desde Zendesk** ([ADR-0105](adr/0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md);
[ADR-0106](adr/0106-resincronizacion-de-comentarios-ya-importados-desde-zendesk.md))

Vale para el comando `import zendesk` y para la importación desde el panel.

- **Sin espacios de más:** el cuerpo de cada comentario unifica los finales de línea, pierde los espacios al final de
  cada línea y deja una sola línea vacía donde había varias. La sangría y lo que escribió el cliente no cambian.
- **El texto sale de `plain_body`**, si falta de `html_body` y por último de `body`.
- **Las imágenes pegadas en un comentario se importan** como adjuntos del mensaje, con los límites de siempre. Si un
  comentario los supera, se pierden primero las imágenes en línea (suelen ser logos de firma) y no lo que el cliente
  adjuntó.
- **Y se ven en su lugar dentro del texto:** ese mensaje se guarda como markdown, con el texto del cliente escapado y
  cada imagen donde estaba. Del HTML solo se toman el texto y la posición de las imágenes: ni negritas, ni listas, ni
  tablas. Una imagen que no se puede ubicar se ve debajo del mensaje, como cualquier adjunto. Al dividir el ticket, la
  copia de ese mensaje va como texto plano, sin las imágenes.
- **Para los tickets ya importados**, quien opera corre
  `import zendesk --resync --organization <id|slug> --mapping <archivo> [--dry-run] [--report <archivo>]`
  ([guía](14-operacion/08-importar-tickets-desde-zendesk.md#resincronizar-los-comentarios-ya-importados)). Solo toma los
  tickets que nadie respondió en Tasuke y que no están cerrados, en triage ni descartados, y solo reescribe el texto, el
  formato y las imágenes en línea de sus mensajes importados: nada más del ticket. Es silencioso (sin eventos,
  notificaciones ni automatizaciones), `--dry-run` dice qué cambiaría sin descargar ni escribir nada, y se puede volver
  a correr sin duplicar adjuntos.

**Pantallas antes de entrar** ([ADR-0101](adr/0101-selector-de-tema-en-todas-las-pantallas-previas-al-ingreso.md))

- **Un mismo marco, «Agenda abierta»,** para el inicio de sesión, la invitación, la configuración inicial y las
  pantallas de la organización, con el selector de tema en todas. Tasu dice el saludo de la hora en un globo.
- **El inicio de sesión dice cómo está:** «Cargando las formas de entrar…», un error con su reintento si Tasuke Desk no
  responde y un aviso si todavía no hay una forma de entrar.
- **Un ingreso rechazado ayuda sin revelar la cuenta:** «No pudimos iniciar tu sesión», a quién pedir ayuda, una
  referencia para soporte y, con un proveedor del flujo de código, «Probar con otra cuenta», que le pide al proveedor
  elegir la cuenta. Una invitación cuya cuenta ya es de otro agente explica cómo usarla con otra.
- **Página de error propia:** «No encontramos esta página» o «Algo falló al mostrar esta página», en el idioma y el tema
  del agente, con «Ir a la bandeja» o «Ir a iniciar sesión». No muestra detalles técnicos.
- **Al cerrar sesión,** la pantalla de inicio dice «Cerraste sesión».
- **La configuración inicial** dice si no pudo leer la instalación (con «Reintentar»), si falta un proveedor del flujo
  de código para terminar o si la instalación ya tiene administrador.

**Paleta oscura «Sumi y añil»** ([ADR-0100](adr/0100-paleta-oscura-sumi-y-anil-del-panel.md))

- El tema oscuro del panel deja el azul marino y el lavanda: fondos de tinta cálida, texto en un blanco cálido y el
  índigo solo para el riel, la fila elegida y lo que se puede presionar. El botón de acción es un índigo lleno con texto
  blanco. El tema claro y el widget no cambian.

**Redactor de respuestas y notas**

- **Las herramientas van en una sola barra bajo el texto,** con botones de tamaño fijo; lo que no cabe pasa a «Más
  herramientas». Presionar una ya no mueve el texto ni desplaza la página.
- **Los paneles de enlace, texto alternativo y emojis se abren sobre el texto,** sin empujarlo.
- **Enviar queda al final de la barra,** el atajo Ctrl+Enter debajo del redactor y «Respuestas rápidas · /» junto a su
  título.
- **Los archivos del borrador son fichas dentro del redactor** y se pueden soltar en cualquier parte de su marco. Al
  llegar al máximo, adjuntar se desactiva y dice por qué.

**Slack**

- **Un nombre que es un correo ya no sale:** si el nombre de un contacto o de una empresa es la dirección de correo del
  cliente, los mensajes de Slack muestran «[correo del cliente]» en su lugar (regla de oro 7). Las herramientas del MCP
  también la reemplazan.

### Cambios que rompen

- **Cambios en las respuestas de `/v1`** (aceptados para 0.x según [ADR-0016](adr/0016-api-first-y-consumidores.md) por
  el dueño del producto el 2026-11-09, listados en `.github/oasdiff/accepted-breaks-v0.7.0.txt`). Un cliente que valida
  las respuestas de forma estricta, o que genera sus tipos desde `openapi.json`, debe aceptarlos:
  - `GET /v1/me/notifications`: el tipo `AGENT_RENAMED`, el nombre visible del agente cambió
    ([ADR-0102](adr/0102-perfil-del-agente.md) §3.6).
  - `GET /v1/me/notifications`: el tipo `AGENT_AVATAR_REMOVED`, un administrador quitó la imagen del agente
    (ADR-0102 §2.10).

  **Qué hacer:** aceptar cualquier valor de `kind`, también uno que el cliente no conozca, sin que falle la lista:
  ignorar ese aviso o mostrarlo como uno genérico. En esta versión la API no pone esos dos en esa lista, porque son
  avisos sobre el propio agente y no traen ticket: llegan por `GET /v1/me/account-notices` (con `.../unread-count` y
  `POST .../{id}/read`), que la campana del panel junta con los avisos de tickets. Un cliente que muestra los avisos de
  un agente lee las dos listas.

### Actualizar desde 0.7.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)) y respaldo previo. No hay pasos manuales
obligatorios; los de Slackbot y Claude hacen falta solo para usarlos.

- **Sin migraciones nuevas.** La API crea al arrancar las colecciones y los índices nuevos. No se midió cuánto tardan;
  todas las colecciones empiezan vacías, salvo `agent_notifications`:

  | Colección | Índice |
  |---|---|
  | `agent_notifications` | `{ tenantId, recipientId, ticketId, _id: -1 }` |
  | `agent_sign_ins` | `{ tenantId, agentId, provider, subject }` único |
  | `agent_avatar_cleanups` | `{ tenantId, agentId, version, storageId }` único, `{ tenantId, notedAt }` |
  | `mcp_grants` | `{ tenantId, tokenHash }` único, `{ tenantId, retiredHashes }`, uno sin revocar por agente y cliente, `{ tenantId, mcpClient, revokedAt }`, `{ tenantId, provider, revokedAt }` |
  | `mcp_signing_key_rings` | uno por organización |
  | `mcp_authorization_transactions`, `mcp_authorization_codes` | con vencimiento |
  | `rate_limit_windows` | `{ endsAt }`, con vencimiento |
- **Datos nuevos:** el agente guarda `avatar` y `preferences`; el mensaje importado, la versión del importador que lo
  escribió (`importVersion`); `integration_settings`, los clientes MCP habilitados (`mcpClients`). Las imágenes de los
  agentes van al almacén de adjuntos vigente, en un espacio propio (el bucket `agent_avatars` en GridFS, o
  `<prefijo>/<organización>/avatars/` en S3), y la retención de adjuntos no las alcanza.
- **Variables de la API**, ninguna obligatoria nueva:
  - `MCP_CLAUDE_CLIENT_ID` (opcional, sin valor por defecto): el plan B de
    [ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md) §5, un client id público que cada agente escribe en la
    configuración avanzada de Claude si los metadatos de cliente de claude.ai no sirven. Sin ella, solo entran los
    clientes de la lista cerrada. Un valor inválido impide arrancar y el error nombra solo la variable.
  - `accountManagementUrl` (opcional) en cada entrada de `AGENT_IDENTITY_PROVIDERS`: dónde gestiona el agente su cuenta
    en el proveedor; su perfil lo enlaza. `https`, sin usuario ni contraseña y de 2048 caracteres como máximo; vacío
    equivale a no tenerlo. Sin él, ninguno en `OIDC` y `https://myaccount.google.com` en `GOOGLE_WORKSPACE` y `GOOGLE`
    ([Configuración](13-instalacion/03-configuracion.md)). Un valor inválido impide arrancar. Conviene agregarlo con el
    despliegue ya terminado (ver más abajo).
  - `AGENT_SESSION_TOKEN_SECRET` pasa a ser obligatoria también donde hay `SECRET_SEALING_KEYS`, porque de ella salen
    los refresh tokens del MCP: sin ella la API no arranca y el error la nombra. El kit de Compose y el chart generan
    las dos, así que solo afecta a un archivo armado a mano.
- **Sin cambios** en `panel.env`, en `.env` ni en los valores del chart, salvo su versión.
- **Para Claude:**
  - Hace falta una sola dirección: `PUBLIC_URL` (en el chart, `publicUrl`). Con dos nombres (`hosts.*`) no hay servidor
    de autorización y Claude no se puede conectar.
  - **Dos rutas de la raíz tienen que llegar a la API:** `/.well-known/oauth-authorization-server` y
    `/.well-known/oauth-protected-resource/v1/mcp`. Ni el `Caddyfile` del kit de Compose ni el Ingress del chart las
    llevan en esta versión (solo `/v1`), así que hay que agregarlas a mano en el proxy; sin ellas, Claude no encuentra
    el servidor de autorización. `/v1/mcp` y `/v1/oauth/*` ya van a la API con el resto de `/v1`.
- **Para Slackbot:** guardar el signing secret en «Instalación › Slack», habilitar Slackbot en «Asistentes de IA» y
  después editar el manifiesto de la app de Slack existente con el que muestra esa página, y reinstalarla. Nunca crear
  una app nueva.
- **Docker Compose:** [Actualizar](14-operacion/01-actualizar.md) ya detiene `api` y `panel` en el paso 6, así que las
  dos versiones no conviven.
- **Kubernetes: se puede desplegar con `RollingUpdate`.** Una réplica de 0.7.0 no borra los datos nuevos del agente:
  lo guarda campo por campo, sin tocar su imagen ni sus preferencias. Lo que sí puede pasar mientras conviven: una
  réplica de 0.7.0 que toma del outbox un evento nuevo (`identity.agent-renamed`, que sale de un ingreso con un nombre
  distinto; los demás `identity.*` del perfil; `installation.mcp-clients-configured`; los `mcp.*`; o un
  `identity.identity-provider-updated` que nombra `accountManagementUrl`) no conoce su forma y lo deja en `failed`, sin
  reintento. Se pierden ese aviso y su entrada de auditoría. Para evitarlo, detener la API antes de `helm upgrade`, con
  los pasos de «Cambios que rompen» de 0.6.0. En los dos casos, comprobar después que `tasuke_outbox_failed_events` no
  subió. No se probó una convivencia real de las dos versiones.
- **Volver a 0.7.0** es volver a sus imágenes, sin restaurar: no hay migraciones. Quedan sin usar las imágenes y las
  preferencias de los agentes, las IAs conectadas y los asistentes habilitados; los eventos nuevos que el outbox no
  alcanzó a despachar quedan en `failed`. Una excepción: en una organización que habilitó un asistente de IA sin haber
  guardado nunca «Mostrar el contenido de los mensajes en las integraciones», 0.7.0 no puede leer ese ajuste y falla al
  leerlo, también al armar los mensajes de Slack. Antes de volver, guardarlo una vez en 0.8.0; si no, restaurar el
  respaldo. Nada de esto se probó.
- **Cambios en `/v1` y en `@tasuke/sdk`:** fuera de los dos de «Cambios que rompen», solo suman. Rutas nuevas: el perfil
  (`GET /v1/me/profile`; imagen, preferencias y cuentas vinculadas bajo `/v1/me`), `GET /v1/agents/{id}/avatar` y su
  `DELETE` para el administrador, los avisos de cuenta (`/v1/me/account-notices`), las IAs conectadas
  (`/v1/me/mcp-grants`), `GET` y `PUT /v1/mcp-clients`, `POST /v1/mcp-signing-keys/rotation`,
  `PUT /v1/installation/slack/signing-secret` y el consentimiento bajo `/v1/oauth/transactions`. `GET /v1/me` suma
  `avatar` y `preferences`, y las listas de agentes, `avatar`.
- **El widget no cambia** en esta versión.
- **Saltar versiones:** 0.7.0 no tiene pasos manuales, así que desde 0.6.0 se puede pasar directo a 0.8.0 con lo de esta
  sección y lo de [«Actualizar desde 0.6.0»](#actualizar-desde-060). Desde 0.5.0 vale además lo de
  [«Actualizar desde 0.5.0»](#actualizar-desde-050) y sus «Cambios que rompen».

### Limitaciones conocidas (0.8.0)

- Siguen las [limitaciones de 0.7.0](#limitaciones-conocidas-070), salvo la del tema del panel, que ahora acompaña al
  agente.
- **Imágenes en línea de Zendesk** ([ADR-0105](adr/0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md)
  §4): falta confirmar con un comentario real de Zendesk cómo corresponde cada `<img>` con su adjunto, porque Zendesk no
  documenta la forma de su `src`. Una imagen que no se puede ubicar no se pierde: queda en la lista de archivos, debajo
  del mensaje. Conviene revisar un ticket importado con una imagen pegada antes de la próxima importación en producción.
- **Asistentes de IA sin probar con los clientes reales:** faltan las pruebas con Slack y con Claude de
  [ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md) y
  [ADR-0103](adr/0103-servidor-mcp-para-varios-clientes.md) («Rollout»). La dirección de los metadatos de cliente de
  claude.ai no está verificada; si no sirve, queda `MCP_CLAUDE_CLIENT_ID`. Actualización del 2026-11-10: con 0.8.1,
  Claude se probó en staging (ver [«Limitaciones conocidas (0.8.1)»](#limitaciones-conocidas-081)).
- **Claude en el kit y en el chart** no se conecta sin las dos rutas de «Actualizar desde 0.7.0».
- **Solo lectura y solo hechos:** las herramientas no escriben, no leen la conversación y no buscan por texto libre. La
  conversación pública en los clientes MCP es una propuesta
  ([ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md)), sin implementar. El enlace para ver todo en el
  panel no lleva los filtros de número ni de SLA en riesgo.
- **Versión alojada:** todavía no conecta Slack, así que no tiene Slackbot.
- **Sin logos oficiales:** Slackbot y Claude se muestran con iconos genéricos del panel, hasta tener el permiso de Slack
  y de Anthropic. La rotación de la clave del MCP solo se hace por la API.
- **Perfil:** las cuentas vinculadas antes de esta versión dicen «Sin ingresos registrados» hasta su próximo ingreso. El
  correo y Slack como canales de aviso todavía no existen.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.8.0` (`sha256:61f65501bda0c034700d764f2cedbea6818137dc0753f3c760234b0de8625afd`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.8.0` (`sha256:6d47e35849d4906a61e08eb3cb2a29078358679091f6df2220f7ea366eb091b5`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.8.0` (`sha256:c6e3375e5ecc36784ff8e342eace307126cd6f2a7d56b48bed863284c598e0ab`) |

## 0.7.0 — 2026-11-05

Publicada desde la etiqueta `v0.7.0` (commit `070e657f`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

Esta versión solo cambia el panel y el widget: sin migraciones, sin variables nuevas, sin cambios en la API ni en el
chart.

### Qué trae

**Tema oscuro** ([ADR-0097](adr/0097-tema-oscuro-del-panel-y-del-widget.md))

- **Panel:** cada agente elige **Sistema**, **Claro** u **Oscuro** en «Tema», en el pie del riel y en la pantalla de
  inicio de sesión. Lo predeterminado es Sistema, que sigue al sistema operativo también con el panel abierto: **quien
  tenga el sistema en oscuro verá el panel en oscuro al actualizar, sin elegir nada.** La elección se guarda en ese
  navegador; en otro vuelve a Sistema.
- **Widget:** todos los elementos `<tasuke-*>` aceptan `theme="light|dark|auto"`, como atributo o como propiedad, y
  `<tasuke-launcher>` lo pasa a sus vistas. Lo decide la web que lo aloja: sin el atributo, o con un valor desconocido,
  sigue en claro, así que una integración existente se ve igual. Las propiedades `--tasuke-*` ganan en cualquier tema, y
  la nueva `--tasuke-accent-ink` es la tinta sobre el acento: quien defina su acento en oscuro la define también
  ([README del widget](../packages/widget/README.md#theme)).
- No cambian los correos, la página de la encuesta ni los mensajes de Slack.
- **Un navegador que rechaza el almacenamiento** ya no deja el panel en la página de error: usa Sistema, y lo elegido
  dura la visita.

**Bandeja y navegación**

- **La pestaña del navegador nombra la cola** (Bandeja, Sin asignar...), en lugar de mostrar la dirección.
- **La bandeja conserva su forma al cargar:** la cabecera se queda, unas filas de relleno ocupan el lugar de las reales
  y el botón de actualizar sigue en su sitio, desactivado hasta que hay algo que leer.
- **La casilla de una fila tiene su propia columna** y ya no tapa la cinta de prioridad. Junto a un ticket abierto, la
  fila queda en una línea (la empresa termina en puntos suspensivos, con su nombre entero al dejar el puntero encima) y
  los filtros se pliegan tras «Filtros», con sus valores a la vista.
- **El pie del riel queda siempre a la vista**, con la salida incluida; solo la navegación se desplaza. A unos 600 px de
  alto o menos, o con 200 % de zoom, se desplaza el riel entero. Triage y «Mis derivaciones» tienen ícono propio.
- **Las páginas de una sección van en una fila sobre el título**, con el nombre de la sección primero y el del producto
  al final, y quedan fijas al desplazarse. El título empieza en el mismo lugar en todas las páginas, que terminan en un
  mismo borde derecho. En un teléfono, la fila es un selector («Tickets: Estados»).

**Ticket y derivaciones** ([ADR-0098](adr/0098-derivaciones-en-el-ticket-como-filas-y-selector-sobre-la-actividad.md))

- **Las acciones de responder y de nota quedan al pie del panel del ticket**, y los datos del ticket van en dos
  columnas. Así el primer mensaje se ve antes. Los textos del redactor y la ventana para deshacer no cambian.
- **Las derivaciones son filas que se abren**, antes del selector de actividad, con un recuento («1 abierta de 2») y las
  abiertas primero. Cada fila muestra equipo, estado, SLA y quién la tomó. Empieza abierta solo si quien mira debe
  actuar, y un clic se mantiene durante la sesión de esa pestaña. El resumen, la línea de tiempo completa y la política
  de SLA quedan en la página de la derivación.
- **Como máximo un botón principal** en el panel del ticket.
- **El selector «Conversación / Historial / Todo»** va justo encima de la actividad que controla.
- **Colas de derivaciones:** «Derivaciones» y «Mis derivaciones» usan la misma cabecera de una fila que la bandeja y
  toda el área de trabajo. El estado y la insignia de SLA van en una sola celda, y todos los asuntos empiezan a la misma
  altura.
- **La insignia de SLA tiene colores propios y un reloj**, en riesgo o vencida, para no confundirse con la cinta de
  prioridad. Sus palabras no cambian.

**Avisos que se distinguen**

- **Cada aviso lleva su marca:** advertencias, errores y avisos informativos ya no dependen solo del color. Su texto y
  sus condiciones no cambian. Los errores de los diálogos de etiquetas y de temas, que se veían como texto suelto, ahora
  se ven como aviso.
- **Un hecho es una línea gris:** una frase que no pide nada y no advierte de ningún riesgo deja de ser una caja
  amarilla (por ejemplo, en la encuesta, el acceso a una derivación, la búsqueda, Zendesk y los canales compartidos de
  Slack).
- **La pregunta que espera a la mesa de ayuda** va en la fila de la derivación y en su página, con el material de la
  nota interna y las palabras «interna, no sale al cliente». Quién puede responderla no cambia.
- **El diálogo de una clave de API** da su advertencia una sola vez, desde el principio. Al intentar salir sin copiarla,
  un título dice por qué sigue abierto.

**Selectores con marcas**

- **La lista abierta de un selector es del panel, y lleva marcas:** el sello junto a un estado, la cinta junto a una
  prioridad y las iniciales junto a una persona, con un anillo vacío para nadie, también en el selector cerrado. Están
  en el ticket, los selectores de la bandeja, las reglas de automatización, las acciones en lote, los miembros al
  derivar y el mapeo de Zendesk. El teclado y los lectores de pantalla siguen como en un selector normal, y estos leen
  solo la palabra.
- **Dónde se ve:** con mouse, en los navegadores con `appearance: base-select`: Chrome y Edge desde la versión 135,
  Safari desde la 27.
- **Dónde no:** **una pantalla táctil y Firefox** conservan la lista del sistema, solo con palabras. En un teléfono
  sigue su selector propio.

**Configuración y automatizaciones**

- **Un mismo borde derecho:** los bloques de una página de configuración, las respuestas rápidas incluidas, terminan en
  el mismo lugar.
- **La página de SLA abre con su interruptor,** en una tarjeta con una etiqueta del estado guardado. Cada sección es una
  superficie propia, y el aviso queda junto a «Guardar», donde se sigue leyendo antes de guardar.
- **Automatizaciones:** cada regla muestra su estado con una etiqueta (marca y palabra) y un solo botón para encenderla
  o apagarla. El historial, «Editar» y «Eliminar» pasan a un menú de la fila, y eliminar sigue pidiendo confirmación. Al
  reordenar con el teclado, el foco se queda en la flecha.

**Pizarra del flujo** ([ADR-0099](adr/0099-borrador-sellos-y-etiquetas-de-la-pizarra.md); [guía](05-flujos.md))

- **El borrador se ve:** la barra superior dice en qué versión se basa y cuántos cambios faltan publicar. «Revisar y
  publicar» cierra la pizarra y lleva a los cambios pendientes de la lista: **la pizarra no publica.** Mover un estado
  no cuenta como cambio, y la barra dice «Lugar guardado».
- **Los estados muestran su sello y su nombre entero**, que se parte en líneas sin cortarse.
- **Las flechas solo nombran condiciones,** o dicen «Sin publicar». Una flecha sin condición ya no nombra su destino:
  hay que seguirla con la vista. Ninguna etiqueta cae sobre un estado ni sobre otra etiqueta.
- **Controles que no se encogen:** el + y los extremos de una flecha miden lo mismo a cualquier zoom. «Ajustar a la
  vista» reemplaza a «Tamaño original» y no mueve ni guarda nada, y los botones de zoom vuelven siempre a pasos de 25 %.
- **Ninguna posición guardada cambia.** Bajo los 64rem, el formulario sube como una hoja desde abajo; bajo los 48rem,
  «Añadir» agrupa «Nuevo estado» y «Nuevo paso».

**Importación desde Zendesk** ([guía](14-operacion/09-importar-desde-zendesk-en-el-panel.md))

- **Cada paso dice cómo está,** en palabras y con una marca: «Hecho», «Disponible», «En curso», «Falló» o lo que le
  falta («Falta conectar», «Falta el mapeo»). Un paso desactivado se sigue leyendo y dice por qué. Un teléfono muestra
  un resumen y un selector con los mismos pasos. Los seis pasos no cambian.
- **Los estados se leen de lo que ya guarda la API:** con la cuenta desconectada, una corrida en curso sigue diciendo
  que está en curso y los demás pasos piden la conexión. Una vista previa deja de contar como hecha si el mapeo se
  guardó después.
- **Las marcas de Zendesk van en una tabla,** y grupos, estados y prioridades se pliegan antes de «Guardar mapeo». La
  sección se abre sola cuando el mapeo guardado tiene una elección en ella.

### Cambios que rompen

Ninguno.

### Actualizar desde 0.6.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md);
[Kubernetes](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)). No hay pasos manuales propios de esta
versión.

- **Sin migraciones ni índices nuevos.** No cambia nada en `apps/api`, así que tampoco los eventos ni las tareas
  programadas.
- **Sin variables de entorno nuevas** y **sin cambios en el chart de Helm**, salvo su versión.
- **Sin cambios en `/v1` ni en el SDK:** `openapi.json` y `@tasuke/sdk` son los de 0.6.0.
- **No hace falta detener la API.** El aviso de `RollingUpdate` de 0.6.0 era por 0.5.0; esta vez nada lo pide, aunque no
  se probó una convivencia real de las dos versiones.
- **Volver a 0.6.0** es volver a sus imágenes, sin restaurar: no hay datos nuevos. La preferencia de tema queda sin usar
  en cada navegador. Tampoco se probó.
- **Una Content Security Policy propia** delante del panel tiene que permitir el script en línea del `head` que aplica
  el tema. Ni el panel ni el chart definen una.
- **El widget no tiene artefacto en esta versión:** una integración recibe `theme` cuando vuelve a construir o copiar su
  paquete. No tiene que hacerlo para actualizar el servidor.
- **Desde 0.5.0:** vale lo de [«Actualizar desde 0.5.0»](#actualizar-desde-050) y sus «Cambios que rompen».

### Limitaciones conocidas (0.7.0)

- Siguen las [limitaciones de 0.6.0](#limitaciones-conocidas-060): esta versión no toca la API.
- **Navegadores:** las pruebas de navegador del panel corren solo en Chromium. En Firefox se probaron a mano las
  pruebas de los selectores y de la pizarra; en Safari no se probó nada, tampoco el sello de los estados en la pizarra.
- **Automatizaciones de un producto recién creado:** sus reglas precreadas llegan un instante después del alta. Si la
  pantalla se abre antes, en un momento de mucha actividad, dice «Aún no hay reglas» hasta que se recarga.
- **El tema del panel no acompaña al agente** entre navegadores o dispositivos.
- **El tema del widget no detecta el de la web que lo aloja:** una web con su propio selector cambia el atributo; `auto`
  solo sirve a la que sigue al sistema operativo. Quien cambia los colores en oscuro responde por su contraste.
- **Derivaciones:** quien sigue una derivación sin tener que actuar suma un clic para leer el motivo y el diálogo. Lo
  abierto o cerrado no se comparte entre pestañas ni navegadores.
- **Pizarra:** con mucho zoom afuera el texto deja de leerse. Con estados muy juntos en posiciones guardadas, los
  recuadros, ahora más grandes, pueden tocarse hasta que alguien los mueva, y una etiqueta puede quedar un poco separada
  de su línea.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.7.0` (`sha256:81e95e362b86ab5fe48c5d1dd95b6ae30c56fb888ae908f450a475230c7bf2ee`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.7.0` (`sha256:eaa794e0d8eb412095dd1bfbe9efa8350c9553176347f17c399d3d309325c57e`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.7.0` (`sha256:94fc1766a8cbf6da79e72f6ed9d33e5da4d47b5f9f1623b34a062311409e8f0f`) |

## 0.6.0 — 2026-11-02

Publicada desde la etiqueta `v0.6.0` (commit `955c3047`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Importación desde Zendesk desde una fecha de creación**
([ADR-0079, actualización del 2026-10-25](adr/0079-importacion-desde-zendesk-en-el-panel.md#actualización-2026-10-25-importar-desde-una-fecha-de-creación))

- **Importar solo los tickets recientes.** En el panel, la vista previa y la primera importación tienen el campo
  opcional «Importar tickets creados desde»; el comando `import zendesk`, la opción `--created-since`. La corrida lee la
  exportación desde esa fecha y deja fuera los tickets creados antes (`created_before_start`), también los abiertos, que
  quedan en Zendesk. El corte usa la misma fecha sin pedirla. Una fecha futura, u otra fecha para el corte, se rechaza.
- **Menos filas por ticket que no se importa.** Los tickets de una marca sin mapear y los creados antes de la fecha solo
  se cuentan: no tienen fila en el informe por ticket, y los totales los incluyen.
- **El progreso nombra los motivos** de los tickets fuera de la importación, junto a su código.
- API (altas, no rupturas): `POST /v1/imports/zendesk/runs` acepta `createdSince` (fecha y hora ISO 8601) y cada corrida
  devuelve `createdSince` (o `null`). El rechazo es `422 INVALID_ZENDESK_IMPORT_RUN` con `field: createdSince`. El SDK se
  regeneró.

**Automatizaciones de tickets en el panel** ([ADR-0085](adr/0085-automatizaciones-de-tickets.md), Chunk D)

- **Pantalla por producto** en «Automatizaciones»: lista ordenable, encender o apagar reglas, editor de disparador,
  condiciones y acciones, e historial de ejecuciones por regla.
- **Reglas por tiempo** en producción: revisión horaria con el programador en MongoDB (además de las reglas por evento
  que ya traía 0.5.0).
- **Acuse de recibo y aviso al derivar** pasan a ser **reglas precreadas** por producto (migración hacia adelante del
  texto y el interruptor que ya tenía cada uno). En «Respuestas» del producto, la tarjeta de avisos al cliente enlaza a
  Automatizaciones en lugar de los paneles antiguos.
- **Tope de 100 cambios automáticos:** cuando un ticket lo alcanza, el detalle muestra un aviso con enlace a
  Automatizaciones; los avisos al cliente de reglas no cuentan para el tope.
- Guía nueva: [Reglas de automatización de tickets](14-operacion/10-reglas-de-automatizacion.md).

**Pizarra del flujo** ([ADR-0088](adr/0088-editor-visual-del-flujo-estilo-pizarra.md))

- En «Flujo» del producto, la pestaña «Editar» suma la vista **Pizarra** junto a la «Lista» (con la que sigue abriendo):
  estados en columnas por categoría, pasos como flechas, crear un paso arrastrando de un estado a otro y editarlo o
  quitarlo en un panel lateral con el mismo formulario. Sin cambios en la API ni en el SDK. Cuándo usar cada vista: [05](05-flujos.md).
- **Pizarra en un modal, con estados que se mueven** ([ADR-0093](adr/0093-pizarra-del-flujo-en-modal-con-posiciones-guardadas.md)):
  la lista vuelve a ser la página del flujo y el botón «Abrir pizarra» la abre a pantalla completa (desaparece el selector
  «Lista / Pizarra»). Sin columnas por categoría: cada estado se arrastra y su posición se guarda al soltarlo, compartida
  por los administradores y sin crear versión. El panel lateral renombra, archiva y crea estados al momento (la categoría
  solo se elige al crear) y elige el origen y el destino de un paso. API (altas, no rupturas):
  `GET /v1/products/{productId}/workflow-canvas` y `PUT /v1/products/{productId}/workflow-canvas/nodes/{statusId}`;
  colección nueva `workflow_canvas_layouts`, sin migración. El SDK se regeneró.
- **Flechas de la pizarra con anclaje y forma** ([ADR-0094](adr/0094-anclajes-y-forma-de-las-flechas-de-la-pizarra.md)):
  al elegir una flecha se ven los 12 puntos de anclaje de sus dos estados y sus extremos se arrastran a otro punto del
  mismo estado; el panel del paso elige la forma (curva, o recta con ángulos de 90°: solo tramos horizontales y verticales) y devuelve un extremo al anclaje automático. Se guarda
  por flecha en el layout del producto, sin publicar. Mientras el panel crea un paso, su flecha se dibuja punteada. API
  (alta, no ruptura): `PUT /v1/products/{productId}/workflow-canvas/edges/{fromStatusId}/{toStatusId}` y el `GET` de la
  pizarra suma `edges`; sin migración. El SDK se regeneró.

**Formato en la conversación, la firma y las respuestas rápidas**
([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md))

- **Editor visual** en lugar del cuadro de texto en la respuesta al cliente, la nota interna y la respuesta común: títulos, negrita,
  cursiva, subrayado, tachado, listas, cita, código, enlaces, emojis e imágenes y archivos intercalados, con sus atajos
  de teclado. Lo escrito se guarda como markdown de un subconjunto cerrado y el hilo lo muestra con formato. Al pegar
  desde Gmail, Outlook o Docs se conserva lo que el subconjunto admite; una imagen pegada o arrastrada se sube como
  adjunto y se intercala donde cayó, y una imagen remota se descarta con un aviso. Los mensajes guardados antes, lo que
  escribe el cliente, las notas que llegan de Slack y lo que llega del correo o de una importación siguen en texto plano,
  como hasta ahora.
- **Correo con formato:** una respuesta escrita en el panel sale como `multipart/alternative`, con una parte
  `text/plain` derivada del markdown y una `text/html` con estilos en línea; las imágenes intercaladas viajan como
  partes `cid:` y la firma y la cita van en las dos partes. Una respuesta agendada antes de actualizar sale como antes,
  solo `text/plain`.
- **Widget con formato:** el widget muestra la respuesta con formato de un agente con sus títulos, listas, citas,
  código, enlaces e imágenes intercaladas, y lista los archivos de cada mensaje para descargarlos. La vista del cliente
  (`GET /v1/tickets/{id}`) suma en cada mensaje `bodyFormat` y, para una respuesta `MARKDOWN`, `markdown`; `body` sigue
  siendo el texto plano. La descarga de un archivo (`GET /v1/tickets/{id}/attachments/{attachmentId}`) responde CORS a
  los orígenes permitidos del producto, como las demás rutas del cliente.
- **Deshacer conserva los archivos:** al deshacer una respuesta, sus archivos vuelven al borrador como adjuntos
  pendientes y sus imágenes intercaladas siguen en su lugar; `POST /v1/tickets/{id}/replies/{messageId}/cancel` suma
  `attachments`. El texto alternativo de una imagen intercalada se edita desde la barra del editor, y los compositores
  de respuesta y de nota dicen por qué se rechazó un texto (`INVALID_MESSAGE_MARKDOWN`).
- **Firma con imágenes:** la firma del producto se escribe con el mismo formato y admite hasta 3 imágenes propias (un
  logo) de hasta 1 MiB cada una; los campos inteligentes se insertan como texto literal, nunca como formato.
- **Retención y copia de las imágenes de la firma:** una imagen que la firma usa se conserva; una que se quitó de la
  firma se borra cuando pasa el plazo «Conservar los adjuntos» de la organización, contado desde que se quitó (tarea
  diaria `products.expire-signature-attachments`; hasta que la organización guarda su retención solo informa). El
  conteo que se confirma en «Retención de datos» las incluye y dice cuántas son. Pedir una imagen ya borrada responde
  410 `ATTACHMENT_EXPIRED`, como un adjunto expirado de un ticket. Las
  respuestas viejas del panel muestran entonces el texto alternativo de la imagen; los correos ya enviados no cambian.
  `attachments copy-store` y `--verify` copian, verifican y cuentan también estas imágenes al cambiar de almacén
  ([Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md)).
- **Respuestas rápidas con formato:** se guardan en markdown con imágenes y archivos intercalados; al insertarlas en un
  borrador, sus archivos se copian al ticket y el texto apunta a las copias.
- **Búsqueda y Slack** leen el texto sin marcas: buscar «factura» encuentra un mensaje con **factura** en negrita, y
  Slack recibe el texto plano derivado, con las imágenes como `[imagen: alt]` y los archivos por su nombre.
- API (altas): las vistas de mensajes suman `bodyFormat` (`PLAIN` o `MARKDOWN`); límites sobre el markdown guardado de
  25.000 caracteres por mensaje, 2.000 por firma y 10.000 por respuesta rápida; los archivos de la firma en
  `/v1/products/{productId}/reply-settings/signature-attachments`. El SDK se regeneró.

**Etiquetas de tickets y de empresas** ([ADR-0091](adr/0091-etiquetas-de-tickets-y-empresas.md))

- **Catálogo por producto:** el `PRODUCT_ADMIN` crea, renombra, colorea, archiva y restaura etiquetas en «Etiquetas» del
  producto, con nombre único. Una etiqueta se archiva, no se borra, y una archivada también se puede renombrar y cambiar
  de color.
- **En el ticket y en la empresa:** cualquier agente del producto etiqueta un ticket, también uno cerrado o descartado, sin
  cambiar su estado ni su SLA. El `PRODUCT_ADMIN` etiqueta una empresa por producto, desde la vista de la empresa.
- **Bandeja y reglas:** la bandeja muestra y filtra por las dos clases de etiqueta, y las reglas las usan como condición y
  agregan o quitan las del ticket.
- **Solo internas:** nunca llegan al widget, a los correos ni a las vistas del cliente, a Slack ni a Linear.
- API (altas, no rupturas): el catálogo en `/v1/products/{productId}/tags` y `/v1/tags/{tagId}`, `POST /v1/tickets/{id}/tags`,
  las de la empresa en `/v1/products/{productId}/company-tags` y `GET /v1/companies/{companyId}/tags`, y los filtros `tagId` y
  `companyTagId` de `GET /v1/tickets`. El SDK se regeneró.

**Correcciones de la revisión del 2026-11-01** ([ADR-0096](adr/0096-enmiendas-tras-la-revision-del-2026-11-01.md))

- **Las respuestas escritas en Slack salen como las del panel:** con HTML y la firma completa. El texto se lee literal, y la
  sintaxis de Slack no se interpreta. Las notas de Slack siguen en texto plano.
- **El nombre de un archivo expirado sale de lo guardado:** de los cuerpos y su forma de búsqueda, de los extractos, de las
  copias de un ticket dividido y de los registros de una respuesta común
  ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md) §8). El hilo muestra «Adjunto expirado» bajo el
  mensaje. Los correos ya enviados no cambian.
- **El widget muestra el tipo y el tamaño** de un adjunto expirado.
- **Las imágenes de la firma cuentan para el límite de tamaño** de una respuesta con archivos y de una respuesta común: un
  envío que lo supera se rechaza con `ATTACHMENT_TOO_LARGE`. Una respuesta sin archivos nunca se rechaza por su firma.
- **La purga espera:** una imagen de la firma que usa una respuesta sin enviar se salta y se reintenta después.
- **La auditoría guarda los ids de las etiquetas de una empresa** (`tagIds`) en cada cambio.
- **Una respuesta rápida con un campo vacío siempre se lee:** un enlace sin texto muestra su dirección y una imagen copiada
  toma el nombre de su archivo.

### Cambios que rompen

- **No se despliega con `RollingUpdate`: la versión 0.5.0 tiene que estar detenida antes de migrar.** 0.5.0 no puede
  convivir con estos datos.

  | Causa | Qué hace un proceso 0.5.0 |
  |---|---|
  | Mensajes con `pii.markdown` | Lee `pii.body`, que ahora es la forma de búsqueda. Al guardar el mensaje reescribe `pii` entero sin `pii.markdown`, así que se pierde el markdown |
  | Migraciones `2026-10-30-001` y `2026-10-30-002` | Toma la firma y las respuestas rápidas escapadas como texto plano, con sus barras invertidas |
  | Eventos nuevos, entre ellos `satisfaction.*` con `schemaVersion` 2 y `products.company-tags-changed` | No conoce el tipo: deja la fila en `failed`, sin reintento y para todos los consumidores |
  | Tareas nuevas: `ticketing.refresh-company-tags`, `ticketing.refresh-company-tags-follow-up`, `automations.run-time-rules`, `automations.finish-notice-rule-rollout`, `satisfaction.send-survey`, `products.expire-signature-attachments` | No conoce el tipo: deja la tarea en `FAILED` (`UnknownTaskType`) |

  **Qué hacer:**
  - **Kubernetes:** antes de `helm upgrade`, detener la API con
    `kubectl scale deployment -n tasuke -l app.kubernetes.io/component=api --replicas=0`
    ([Actualizar](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md)), y pasar
    `--set api.strategy.type=Recreate --set api.strategy.rollingUpdate=null`. Recreate solo no alcanza: el Job de migraciones
    corre en `pre-upgrade`, con los pods anteriores todavía atendiendo.
  - **Docker Compose:** seguir [Actualizar](14-operacion/01-actualizar.md), que detiene `api` y `panel` en el paso 6.
  - **Después:** comprobar que `tasuke_outbox_failed_events` y `tasuke_scheduler_failed_tasks` no subieron.

  **Qué se comprobó:** cada fila se leyó en el código de la etiqueta `v0.5.0`, y los valores de Recreate se probaron con
  `helm template`. No se reprodujo una convivencia real de las dos versiones ni un despliegue completo. 0.5.0 no tiene
  ningún evento `satisfaction.*`: `schemaVersion` 2 solo importa frente a un build intermedio de `main`.
- **`attachments copy-store` y `--verify` terminan con código 1 mientras haya un archivo reclamado por la retención**
  (`EXPIRING`), aunque `missing=0 mismatched=0`. Las líneas finales suman `claimed=`. Se repite hasta `claimed=0`; un
  script que solo mire los dos primeros contadores debe mirar el código de salida
  ([Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md)).
- **`alreadyPresent` ahora significa medido.** Cuenta una copia del almacén vigente con el SHA-256 de su fila, y no la
  reescribe. Una copia sin ese SHA-256 se escribe otra vez desde el anterior; si el anterior no tiene contenido, cuenta como
  `mismatched` (antes contaba como `alreadyPresent`). Volver a correr la copia lee una vez cada copia presente.
- **Una imagen intercalada sin texto alternativo se rechaza al guardar**, con el motivo `IMAGE_ALT_REQUIRED`:
  `INVALID_MESSAGE_MARKDOWN` en un mensaje, `INVALID_REPLY_SETTINGS` en la firma y `INVALID_CANNED_RESPONSE` en una
  respuesta rápida. Lo guardado se sigue leyendo. Una firma o una respuesta rápida guardada con `alt` vacío necesita ese texto
  en su siguiente guardado, y el panel reenvía la firma cada vez que se guardan los ajustes de respuesta. Al insertar una
  respuesta rápida así, la imagen copiada toma el nombre de su archivo y la respuesta sale. Datos de 0.5.0 no tienen este caso,
  porque no tenían imágenes intercaladas: solo afecta a lo escrito con un build intermedio de `main`.
- **`TAG_ARCHIVED` no es una ruptura:** ese error ya no existe, pero ninguna versión publicada lo tuvo. `products.tag-archived`,
  el evento, sigue igual.

- **`INVALID_ZENDESK_IMPORT_RUN` responde 422 en vez de 400.** El error de `POST /v1/imports/zendesk/runs` usa ahora el
  mismo estado que los demás errores de validación de la importación desde Zendesk, para cualquier campo. Un cliente
  debe tratar cualquier Problem 4xx por su `code`, no por el estado.
- **El cuerpo de una respuesta o una nota de la API de agentes es markdown**
  ([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §1-§3). `POST /v1/tickets/{id}/replies` y
  `POST /v1/tickets/{id}/notes` guardan el `body` como `MARKDOWN`: `*`, `#` o `[texto](url)` se leen como formato, y lo
  que está fuera del subconjunto (HTML, entidades HTML, tablas, enlaces que no son `https` o `mailto`, un
  `attachment:<id>` que no está en `attachmentIds`) responde `422 INVALID_MESSAGE_MARKDOWN` con `field: body` y
  `reason`. La firma, el texto de las respuestas rápidas y el cuerpo de `POST /v1/common-replies` (que se comprueba al
  crearla; una respuesta común creada antes de actualizar sale en texto plano) también se leen y se escriben como
  markdown del subconjunto.
  Un cliente que envía texto plano con esos caracteres debe escaparlos.
- **Cambios en las respuestas de `/v1`** (aceptados para 0.x según [ADR-0016](adr/0016-api-first-y-consumidores.md), listados en
  `.github/oasdiff/accepted-breaks-v0.5.0.txt`). Un cliente que valida las respuestas de forma estricta debe aceptarlos:
  - `GET /v1/products/{productId}/automation-rules` y `.../automation-rules/{ruleId}`: condiciones y acciones nuevas en la
    regla (etiquetas de ticket y de empresa, [ADR-0091](adr/0091-etiquetas-de-tickets-y-empresas.md); origen del ticket,
    [ADR-0085](adr/0085-automatizaciones-de-tickets.md) §9).
  - `GET /v1/products/{productId}/automation-rules/{ruleId}/runs`: los tipos de acción `ADD_TICKET_TAG` y
    `REMOVE_TICKET_TAG`, y `event` puede ser `null` en la corrida de una regla de tiempo.
  - `GET /v1/me/notifications`: el tipo `SATISFACTION_LOW_RATING`.
  - `GET /v1/tickets/{id}/activity`: las entradas `TAGS_CHANGED`, `SATISFACTION_SURVEY_SENT`, `SATISFACTION_SURVEY_SKIPPED`
    y `SATISFACTION_RATED`.
  - `PUT /v1/products/{productId}/acknowledgement` y `PUT /v1/products/{productId}/escalation-notice` ya no responden
    `204`: responden `410`, porque el acuse y el aviso de derivación ahora son reglas precreadas (ADR-0085 §9).

### Actualizar desde 0.5.0

Con el procedimiento habitual ([Operación, «Actualizar»](14-operacion/01-actualizar.md)) y respaldo previo:

- **Primero el respaldo, después detener la versión anterior:** ver «Cambios que rompen». Volver a 0.5.0 es restaurar ese
  respaldo; sin restaurar, 0.5.0 se niega a arrancar (`MigrationDowngradeError`). **0.5.0 no lee bien los datos migrados:**
  no usar `MIGRATIONS_ALLOW_DOWNGRADE=true`.
- **Migración de avisos al cliente** (`2026-10-25-004-automation-notice-rules`): al arrancar, la API crea o actualiza las
  reglas precreadas de acuse y aviso al derivar por producto, con el estado y la plantilla que ya tenía cada uno. Los campos
  antiguos de configuración del producto dejan de usarse para esos avisos; no hace falta reconfigurarlos a mano si ya
  estaban bien. Las reglas encendidas esperan a que las active `automations.finish-notice-rule-rollout`, **una hora
  después**: hasta entonces no sale su aviso.
- **Sin variables nuevas obligatorias** para el panel de automatizaciones.
- **Migraciones del formato del cuerpo** ([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §1,
  §9), hacia adelante, idempotentes y en cada base de organización:
  - `2026-10-30-001-signature-markdown`: escapa a markdown la firma guardada de cada producto y la marca con
    `replySettings.signatureFormat: 'MARKDOWN'`.
  - `2026-10-30-002-quick-replies-markdown`: escapa a markdown el texto de cada respuesta rápida y la marca con
    `textFormat: 'MARKDOWN'`.
  - `2026-10-30-003-message-search-text`: en un mensaje `MARKDOWN` sin `pii.markdown`, pasa el markdown a
    `pii.markdown` y escribe en `pii.body` su forma de búsqueda. Los mensajes `PLAIN`, que son todos los guardados antes
    de esta versión, no se tocan; los índices de texto no cambian y la búsqueda sigue funcionando mientras corre.

  Tienen que correr **antes de que la versión nueva acepte escrituras**: con `MIGRATIONS_AUTO_RUN=true` (lo
  predeterminado) la API las aplica al arrancar, antes de atender; con `MIGRATIONS_AUTO_RUN=false`, correr `migrate`
  primero, como indica [Actualizar](14-operacion/01-actualizar.md). El escape conserva el texto visible, salvo dos
  detalles: varias líneas en blanco seguidas quedan en una sola y un tabulador pasa a cuatro espacios de no separación.
  Volver a 0.5.0 después de aplicarlas es restaurar el respaldo.
- **Las otras migraciones de la versión**, hacia adelante e idempotentes, en cada base de organización:

  | Id | Qué hace |
  |---|---|
  | `2026-10-25-001-ticket-status-changed-at` | Escribe `statusChangedAt` en los tickets que no lo tienen, desde su último evento de estado o su creación |
  | `2026-10-25-002-automation-auto-close-example` | Suma a cada producto la regla de ejemplo «Cerrar los resueltos tras 4 días», apagada |
  | `2026-10-25-003-automation-time-rules-schedule` | Programa `automations.run-time-rules` en cada producto con una regla por tiempo encendida |
  | `2026-10-28-001-satisfaction-survey-tenant-id` | Completa `tenantId` en las encuestas. Datos de 0.5.0 no tienen encuestas |
  | `2026-10-28-002-csat-survey-facts-backfill` | Llena `csat_survey_facts` desde las encuestas enviadas. Igual, nada en datos de 0.5.0 |
  | `2026-10-28-003-satisfaction-historical-reasons` | Devuelve como archivados los motivos que las encuestas guardan. Igual, nada en datos de 0.5.0 |
  | `2026-10-29-001-contact-email-domain` | Escribe `pii.emailDomain` en cada contacto |
  | `2026-10-29-002-company-suggestions` | Llena `company_suggestions` desde los contactos sin empresa |
  | `2026-11-01-001-expired-attachment-references` | Saca de lo guardado el nombre de los archivos ya expirados |

  La última **reescribe, sin cambiar `version`**: `pii.markdown` y `pii.body` de los mensajes, las marcas `[image: X]`
  registradas de un cuerpo `PLAIN` y las que repiten su etiqueta, `pii.excerpt` del ticket, la primera copia de un ticket
  dividido y el cuerpo de un registro de respuesta común. Un nombre borrado solo vuelve con el respaldo.
- **Cuánto tardan: no se midió.** Ninguna se cronometró en una base grande. Recorren tickets, contactos y, por cada archivo
  expirado, todos los mensajes de su ticket; sin archivos expirados, la última casi no escribe. En Kubernetes el Job se corta
  a los 900 segundos (`migrations.activeDeadlineSeconds`): subirlo en una base grande, con un `--timeout` de `helm` mayor.
- **Índices nuevos**, que la API crea al arrancar (tampoco se midió cuánto tardan):

  | Colección | Índice |
  |---|---|
  | `tickets` | `{ tenantId, productId, statusChangedAt, _id }`, `{ tenantId, tagIds }`, `{ tenantId, companyTagIds }` |
  | `messages` | `{ tenantId, reply.status }`, parcial: `SCHEDULED` y `SENDING` |
  | `common_replies` | `{ tenantId, attachmentIds }`, `{ tenantId, tickets.attachmentIds }` |
  | `contacts` | `{ tenantId, pii.emailDomain, companyId, _id }` |
  | `automation_rule_runs` | `{ ranAt }`, con vencimiento |
  | `automation_rule_tombstones` | `{ tenantId, productId, _id }` |
  | `automation_time_rule_applications` | `{ tenantId, ruleId, ticketId }` único, `{ tenantId, ticketId }` |
  | `company_suggestions` | `{ tenantId, domain }` único, `{ tenantId, dismissed, contactCount, _id }` |
  | `company_tags` | `{ tenantId, productId, companyId }` único, `{ tenantId, companyId, productId }` |
  | `tag_catalogs` | `{ tenantId, tags.id }` |
  | `product_signature_attachments` | `{ tenantId, productId, _id }`, `{ tenantId, detachedAt, _id }` |
  | `satisfaction_surveys` | `{ tenantId, ticketId, resolutionCycle }` único, `{ tenantId, productId, sentAt }` |
  | `csat_survey_facts` | `{ tenantId, ticketId, resolutionCycle }` único, `{ tenantId, productId, sentAt }` |
- **Datos nuevos:** colección `product_signature_attachments` (los archivos de la firma; su contenido va al almacén de
  adjuntos vigente). Un mensaje `MARKDOWN` guarda en `pii.body` su forma de búsqueda (el texto sin marcas, con el `alt`
  de las imágenes y el nombre de los archivos) y en `pii.markdown` su markdown; un mensaje `PLAIN` sigue con su texto en
  `pii.body`. Una anonimización que borra `pii` alcanza los dos campos.

### Limitaciones conocidas (0.6.0)

- Los avisos al cliente de una regla siguen saliendo solo en tickets que llegaron por **correo**; el widget y la API no
  los reciben.
- Regla configurable «un gracias no reabre» y aviso previo al cierre automático siguen **fuera de alcance** (conflicto
  C13 en [11 §5](11-oportunidades-y-paridad.md)).
- Las automatizaciones de Zendesk no se importan con el importador ([08](14-operacion/08-importar-tickets-desde-zendesk.md)).
- **Formato del cuerpo** ([ADR-0087](adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md)): el correo generado
  todavía no se verificó en Gmail, Outlook y Apple Mail. Lo que escribe el cliente desde el widget sigue en texto plano.
  Una respuesta rápida insertada en una nota de la derivación entra como texto plano. Una respuesta escrita en Slack
  convierte la sangría en espacios de no separación y pierde los espacios al final de una línea.
- **Verificación pendiente:** el contrato de Atlas Search pasa en CI contra `mongodb-atlas-local`, pero falta comprobarlo en
  un Atlas en la nube; también falta la encuesta a los agentes del piloto. Las suites de Playwright del panel y del widget pasan, pero no ejercitan en un navegador el texto alternativo
  editable, los archivos que devuelve el deshacer ni el motivo de rechazo en los compositores; eso lo cubren los tests de
  componentes.
- **Nombres de archivos expirados** ([ADR-0096](adr/0096-enmiendas-tras-la-revision-del-2026-11-01.md) §2). El nombre puede quedar en estos casos:
  - una marca `[image: X]` no registrada cuyo texto no es una etiqueta registrada ni el nombre exacto del archivo;
  - un mensaje posterior de un ticket dividido que cita una marca;
  - un registro de respuesta común o una respuesta deshecha cuyos archivos se purgaron como `PENDING`;
  - una marca registrada con una longitud guardada incorrecta que termina en un `]` dentro de la etiqueta: queda el resto
    del nombre. Con esa misma longitud incorrecta y una etiqueta con corchetes sin cerrar, el corte puede llevarse texto
    hasta el siguiente `]` de la línea. El correo entrante siempre guarda la longitud medida, así que no se espera en
    datos normales.

  Al revés, una marca no registrada de un archivo vivo con el mismo nombre que uno expirado pierde su texto.
- **Filtro por etiqueta de empresa:** se actualiza poco después del cambio, no al instante
  ([ADR-0091](adr/0091-etiquetas-de-tickets-y-empresas.md) §4).
- **Costo de lectura:** solo se memoriza la forma de búsqueda de un mensaje; quien lee su cuerpo lo analiza una vez por
  llamada.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.6.0` (`sha256:6128d0533a0dd768fba257bbfa80e1d2b4fecfc6e8246a368eebd4df13a2cab9`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.6.0` (`sha256:11f4c182ee9bc2d76c38f26063950e10396ce59b45b3d730a8395b363ae87d31`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.6.0` (`sha256:220c1e18d56752ee3b25e3a34b312f7a43295726bb4a58158228a5613c15e988`) |

## 0.5.0 — 2026-10-25

Publicada desde la etiqueta `v0.5.0` (commit `63347eb4`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Importador desde Zendesk** ([ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md))

- **Cambiarse desde Zendesk sin empezar de cero.** El comando `import zendesk` de la API trae los tickets abiertos de
  una cuenta de Zendesk (con `--include-closed`, también los resueltos y cerrados) con su historial, sus fechas y sus
  adjuntos, sin enviar nada a los clientes ni disparar acuses, SLA, Slack o avisos. Los tickets abiertos se siguen
  respondiendo en Tasuke, y una respuesta del cliente a un correo viejo de Zendesk se hila en el ticket importado. Tiene
  modo de prueba (`--dry-run`), informe y corte en dos pasadas. Paso a paso en
  [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md).
- **El número de Zendesk, visible y buscable.** El ticket muestra «Zendesk #12345» y la búsqueda del panel lo encuentra
  con `zendesk 12345` (en la API, `GET /v1/tickets?zendeskNumber=12345`).

**Importación desde Zendesk en el panel** ([ADR-0079](adr/0079-importacion-desde-zendesk-en-el-panel.md))

- **Una organización se muda sola, también en el servicio gestionado.** El administrador de la organización
  (`TENANT_ADMIN`) tiene en el panel «Importar desde Zendesk»: conecta la cuenta con un token de API (guardado sellado,
  nunca vuelve al panel), mapea marcas, grupos, estados personalizados y prioridades en pantalla (o con el JSON del
  comando), prueba con una vista previa, importa (con «incluir cerrados» como opción avanzada), hace la pasada de corte y
  termina la migración, que borra el token. Paso a paso en
  [Importar desde Zendesk en el panel](14-operacion/09-importar-desde-zendesk-en-el-panel.md).
- **Corridas en segundo plano.** Cada vista previa o importación es una corrida que avanza por lotes en el planificador,
  sigue aunque se recargue la página o se reinicie la API, y muestra su progreso, su informe por ticket (descarga en
  JSON o CSV) y el historial de corridas. Una sola corrida activa por organización, compartida con el comando. Una
  corrida que pasa 3 horas sin avanzar se cierra como `ABANDONED`; el detalle por ticket se borra a los 90 días.
- **El comando `import zendesk` usa el mismo motor:** ya no lee la exportación entera en memoria, guarda cada ejecución
  (visible en el panel) y su informe suma `runId`, `state` y `failureReason`. `SIGINT` o `SIGTERM` cancelan la ejecución
  después del lote en curso. Detalle en [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md).
- **Requisitos de la instalación** para la importación desde el panel: clave maestra de secretos
  (`SECRET_SEALING_KEYS`), el planificador encendido en algún proceso de la API y salida HTTPS a `*.zendesk.com`.
- **Los tokens de API de Zendesk vencen:** Zendesk borra los que no se usan en 30 días y todos dejan de funcionar el
  2027-04-30. La migración tiene que terminar antes; la conexión por OAuth está pendiente.
- API (altas, no rupturas), bajo `/v1/imports/zendesk`: `GET`/`PUT`/`DELETE /connection`, `POST /connection/test`,
  `GET /catalog`, `GET /targets`, `GET`/`PUT /setup`, `POST /setup/import`, `GET /setup/export`, `POST`/`GET /runs`,
  `GET /runs/current`, `GET /runs/{id}`, `POST /runs/{id}/cancel`, `GET /runs/{id}/items`, `GET /runs/{id}/report`
  (`?format=json|csv`) y `POST /finish`. Todas exigen `TENANT_ADMIN`. El SDK suma sus métodos, entre ellos
  `zendeskImportReportOpen`, que abre el informe como flujo.

**Búsqueda de texto en la bandeja** ([ADR-0082](adr/0082-busqueda-de-texto-en-tickets.md))

- **Encontrar un ticket por lo que dice.** El buscador de la bandeja busca en el asunto, el extracto y el número del
  ticket, en el nombre de su contacto (nunca su correo ni su teléfono) y en lo escrito en la conversación: mensajes del
  cliente, notas internas y respuestas que salieron. Una respuesta que todavía se puede deshacer, o que se deshizo, no
  cuenta. Primero aparecen los tickets que coinciden por sus datos y después los que coinciden solo por un mensaje; el
  resultado es siempre la fila del ticket, nunca el texto de un mensaje o de una nota.
- Lo que tiene forma de número (`IBU-1042`, `zendesk 12345`) se sigue buscando como número exacto; todo lo demás es
  búsqueda de texto, con los filtros de la bandeja. Hasta 200 resultados por búsqueda: si hay más, el panel pide
  afinar. El texto buscado no viaja en la URL, no se guarda ni aparece en los logs.
- **Dos motores, a elección de cada organización.** Por defecto, los índices de texto de MongoDB, que funcionan en
  cualquier instalación y encuentran palabras completas. Con un servidor que tiene Atlas Search (un cluster de MongoDB
  Atlas), el administrador de la organización puede elegir «Atlas Search» en **Plataforma › Búsqueda de tickets**:
  encuentra también el comienzo de una palabra y tolera un error de tipeo. Mientras Atlas prepara sus índices, o si no
  responde, la búsqueda sigue con los índices de texto y la bandeja avisa que los resultados vienen del modo reducido
  ([Búsqueda de texto y Atlas Search](14-operacion/05-diagnostico-y-limites.md#búsqueda-de-texto-y-atlas-search)).
- Operación: logs `ticket_search*` y métricas `tasuke_ticket_search*`, nunca con el texto buscado
  ([logs](14-operacion/03-logs.md#búsqueda-de-texto), [métricas](14-operacion/04-salud-y-metricas.md#catálogo)).
- API (aditivo): `POST /v1/tickets/search` (el texto `q` va en el cuerpo, con los mismos filtros que `GET /v1/tickets`)
  y `GET`/`PUT /v1/ticket-search/engine` (solo `TENANT_ADMIN`; 409 `SEARCH_ENGINE_UNAVAILABLE` si el servidor no tiene
  Atlas Search).

**Edición masiva de tickets** ([ADR-0084](adr/0084-edicion-masiva-de-tickets.md))

- **Una acción para muchos tickets.** La tabla y el kanban de la bandeja tienen una casilla por ticket (también `x` y
  Shift + clic) y una barra con «N seleccionados». Sobre hasta 100 tickets de un mismo producto se aplica una acción:
  asignar, prioridad, tema, estado por categoría, relacionar con un ticket principal, descartar con un motivo o, en la
  lista de descartados, restaurar.
- Antes de aplicar, un resumen y la palabra «confirmar»; no hay deshacer. Cada ticket se cambia con su caso de uso de
  siempre, con los mismos permisos, avisos y actualizaciones de Slack que de a uno. El resultado dice qué cambió, qué
  quedó igual y qué se rechazó, con su motivo, y quedan seleccionados solo los rechazados.
- API (aditivo): `POST /v1/ticket-bulk-actions`, que responde el resultado de cada ticket.

**Menú del ticket y cambios desde la lista** ([ADR-0081](adr/0081-menu-contextual-del-ticket-en-la-bandeja.md),
[ADR-0083](adr/0083-asignado-y-estado-desde-la-lista.md))

- **Un menú en cada ticket de la bandeja**, en la tabla y en el kanban: «Abrir», «Abrir en otra pestaña», «Copiar URL»,
  «Copiar número», «Cambiar estado ›» y «Asignar a ›». Se abre con clic derecho (Shift + clic derecho deja el menú del
  navegador), con el botón «⋯», con Shift+F10 o la tecla de menú, y con un toque largo en pantallas táctiles.
- **Estado y asignado desde la celda.** En la tabla, el sello de estado y el asignado abren su selector ahí mismo; en el
  kanban, el asignado. Ofrecen los mismos destinos y las mismas personas que el detalle, y lo decide la API: nada cambia
  hasta que responde.
- **Cambio de comportamiento:** el botón «Mover a…» de las tarjetas del kanban deja de existir; mover sin arrastrar se
  hace con «Cambiar estado» del menú.

**Respuestas rápidas** ([ADR-0080](adr/0080-respuestas-rapidas-por-producto.md))

- **Textos guardados para no escribir lo mismo.** Una respuesta rápida es de un producto y tiene alcance de producto
  (la administra el `PRODUCT_ADMIN` en Producto › Respuestas rápidas), de equipo (cualquier miembro activo, en la página
  del equipo) o personal («Mis respuestas rápidas», solo para su dueño). Tiene título, atajo y temas opcionales,
  historial de cambios (las de producto y de equipo) y se archiva, se restaura o se borra.
- **Se insertan, nunca se envían solas.** En el compositor de respuesta, de notas internas y de notas de la derivación,
  un selector (o `/` y el atajo) inserta el texto con sus campos ya resueltos (`{{contact.firstName}}`,
  `{{ticket.number}}`, `{{product.name}}`, `{{agent.displayName}}`), y el agente lo edita antes de enviar. La respuesta
  sigue su camino de siempre, con su ventana para deshacer.
- **Adjuntos incluidos:** hasta 10 archivos y 18 MB por respuesta rápida, guardados en el almacén de adjuntos de la
  instalación (`attachments copy-store` también los copia) y copiados al borrador al insertar. Una respuesta rápida
  «solo para notas», y las de un equipo especialista, nunca se insertan en una respuesta al cliente.
- **Slack:** el modal «Responder al cliente» no tiene selector; enlaza al ticket en el panel para usarlas allí.
- API (aditivo): `/v1/canned-responses` (listar, crear, editar, archivar, restaurar, borrar, sus archivos, `render` e
  `history`), solo para agentes.

**Automatizaciones de tickets, primera entrega** ([ADR-0085](adr/0085-automatizaciones-de-tickets.md))

- **Reglas por evento en cada producto.** El `PRODUCT_ADMIN` crea, edita, ordena, enciende y apaga reglas que se
  evalúan cuando el ticket se crea, el cliente responde, cambia el estado, el asignado, la prioridad o el tema, se vence
  el SLA o se abre una derivación. Las condiciones leen canal, tema, prioridad, asignado, equipo dueño, empresa, SLA y
  estado (por categoría o por un estado concreto), combinadas con «todas» o «alguna».
- **Acciones:** cambiar asignado, prioridad, tema o estado por categoría (con las mismas reglas que el cambio a mano),
  dejar una nota interna (escrita en la regla o tomada de una respuesta rápida del producto), avisar a agentes en la
  campana y enviar al cliente un aviso del sistema con una plantilla limitada a las variables permitidas, sin
  contenido de mensajes ni datos internos.
- Las reglas se aplican en el orden del producto, con «no seguir con las demás»; lo que hace una regla no dispara otras,
  y después de 100 cambios automáticos en un ticket las reglas dejan de cambiarlo (los avisos al cliente siguen).
- **Lo que hace una regla se ve:** el historial del ticket dice «Automatización: <regla>», una nota de una regla figura
  como «Una automatización» (en Slack, como de la mesa de ayuda, sin nombre de persona) y la campana muestra el aviso de
  la regla con su nombre y su texto. Cada regla guarda el historial de sus ejecuciones.
- **Sin cambios para los productos que ya existen:** ningún producto tiene reglas hasta que su administrador las crea, y
  el acuse de recibo y el aviso al derivar siguen funcionando como en 0.4.0.
- API (aditivo): `/v1/products/{productId}/automation-rules` (listar, leer, crear, editar, borrar, `reorder`, `enable`,
  `disable` y `{ruleId}/runs`), solo `PRODUCT_ADMIN`. En esta entrega las reglas se administran solo por la API (ver
  «Limitaciones conocidas»).

**Derivaciones en el panel**

- **La tarjeta de la derivación, ordenada por quién la tiene:** equipo, nivel, quién la tomó y redirecciones arriba, las
  acciones por importancia y la pregunta pendiente como llamado a responder.
- **La actividad, como una conversación.** Solicitudes de información, notas y redirecciones van en un solo hilo
  cronológico que se desplaza como un chat y abre en el último mensaje. Al pie, un compositor envía una nota, deja que
  el equipo destino pregunte a la mesa de ayuda y que la mesa de ayuda responda la pregunta pendiente. Si se elige una
  nota mientras hay una pregunta esperando, el compositor advierte que la nota no la responde.

**Panel**

- «Instalación» se divide en tres páginas, **General**, **Slack** y **Gmail**, cada una con su dirección
  ([Página Instalación](13-instalacion/06-pagina-instalacion-y-primeros-pasos.md)); la dirección anterior abre la
  página general.
- Textos más grandes (las letras chicas pasan a 13 y 14 px), estados vacíos como tarjetas con Tasu, y las filas con
  tres o más acciones (equipos, temas, proveedores de ingreso, agentes) dejan a la vista la principal y el resto en un
  menú «⋯».
- Correcciones: un ajuste guardado se anuncia recién cuando la pantalla muestra lo guardado (antes, una edición
  inmediata podía perderse, por ejemplo la cita en los ajustes de respuesta); columnas de las tablas de derivaciones
  alineadas y asuntos cortos que se ven enteros.

**Documentación**

- Tutorial nuevo: [pasar los adjuntos de GridFS a S3](14-operacion/07-tutorial-migrar-adjuntos-a-s3.md), de crear el
  bucket y sus permisos a borrar los adjuntos de GridFS.

### Actualizar desde 0.4.0

Con el procedimiento de siempre ([Operación, «Actualizar»](14-operacion/01-actualizar.md) o
[Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#actualizar)), con su respaldo
previo. Además:

- **Comprobar que los nodos son `linux/amd64`:** las imágenes de 0.5.0 ya no se publican para `linux/arm64` (ver
  «Cambios que rompen»).
- **Sin variables nuevas obligatorias**, y sin cambios en los valores del chart ni en el Compose. Opcionales, solo para
  el comando `import zendesk`: `ZENDESK_SUBDOMAIN`, `ZENDESK_EMAIL`, `ZENDESK_API_TOKEN` y
  `ZENDESK_REQUESTS_PER_MINUTE` (200 por defecto); la API no las lee. La importación desde el panel usa variables que ya
  existían (`SECRET_SEALING_KEYS` y el planificador) y necesita salida HTTPS a `*.zendesk.com`.
- **Índices de texto nuevos:** al arrancar, la API crea `ticket_text` en `tickets` y `message_text` en `messages` sobre
  los datos que ya existen. En una base grande la primera construcción tarda, sobre todo la de `messages`: conviene
  desplegar fuera de las horas de más uso. Una base de desarrollo que corrió una versión intermedia de `main` puede
  necesitar `db.tickets.dropIndex('ticket_text')` antes de arrancar
  ([detalle](14-operacion/05-diagnostico-y-limites.md#búsqueda-de-texto-y-atlas-search)); una instalación que viene de
  0.4.0 no.
- **Atlas Search es opcional:** toda organización empieza con los índices de texto. Para usarlo, el administrador de la
  organización lo elige en el panel y la API crea sus índices; no hay variables que configurar.
- **Colecciones e índices nuevos** de MongoDB (respuestas rápidas y sus archivos, importación desde Zendesk, reglas de
  automatización con sus ejecuciones y conteos, y el motor de búsqueda de cada organización): la API los crea sola al
  arrancar.
- **Slack:** sin cambios en el manifiesto ni en los alcances.

### Migraciones de datos

Ninguna. Las colecciones nuevas empiezan vacías, los campos nuevos de tickets y mensajes son opcionales y los índices
los crea la API al arrancar. Sin una migración nueva, 0.4.0 no se niega a arrancar sobre estos datos, pero volver atrás
sigue siendo restaurar el respaldo tomado antes de actualizar: 0.4.0 no conoce los tickets importados, las notas de una
automatización ni las entradas nuevas del historial.

### Cambios que rompen

- **Imágenes solo para `linux/amd64`.** Las imágenes de la API y del panel de 0.5.0 no tienen variante `linux/arm64`:
  un nodo arm64 (Graviton, por ejemplo) no puede extraerlas. Antes de actualizar, mover la carga a nodos amd64
  ([Versiones y publicación](16-versiones-y-publicacion.md#qué-publica-una-versión)).
- **Autores nuevos en los mensajes** (`GET /v1/tickets/{id}`): un mensaje importado de otra mesa de ayuda cuyo autor no
  se emparejó con un agente tiene `author: { type: "IMPORTED", displayName }`, sin `id`, y una nota que dejó una regla
  de automatización tiene `author: { type: "AUTOMATION", id }`, con el id de la regla. Un cliente que asuma que el autor
  es siempre `CONTACT` o `AGENT` debe tratar esos casos.
- **Valores nuevos en listas cerradas:** el historial de `GET /v1/tickets/{id}/activity` trae las entradas
  `TICKET_IMPORTED` (con `importedFrom` y `externalNumber`, «Importado desde Zendesk #12345») y `AUTOMATION_NOTICE_SENT`
  (con `ruleId`), y el `actor` de cualquier entrada puede ser de tipo `AUTOMATION`; los avisos de
  `GET /v1/me/notifications` pueden ser `AUTOMATION_NOTICE`. Un cliente debe ignorar los valores que no conoce.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.4.0`.

### Limitaciones conocidas

- Las automatizaciones no tienen pantalla en el panel todavía: las reglas se crean y se ordenan por la API, y el panel
  solo muestra lo que hicieron. Tampoco señala un ticket que llegó al tope de 100 cambios automáticos.
- Las reglas por tiempo y el cierre automático no corren todavía: la API acepta una regla por tiempo, pero no se
  evalúa. El acuse de recibo (ADR-0050) y el aviso al derivar (ADR-0053) siguen fijos; todavía no son reglas precreadas.
- Los avisos al cliente de una regla solo salen en tickets que llegaron por correo; el widget y la API no los reciben.
- Las respuestas rápidas se usan solo desde el panel: el modal de Slack no tiene selector.
- La búsqueda de texto no tiene recuento total y llega hasta 200 resultados; con los índices de texto, solo encuentra
  palabras completas. El texto buscado se pierde al recargar la página.
- La importación desde Zendesk se conecta solo con un token de API, que Zendesk retira el 2027-04-30; la conexión por
  OAuth está pendiente. Freshdesk, Help Scout y Jira siguen sin importador.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.5.0` (`sha256:659fc6264f90d939ca74f3289e3bbd527b06d30e4c0cdb2f2a4763a87ddb3c8e`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.5.0` (`sha256:6e302306ca5bc66491e294c5c8e9b3bf5e5274d004f16778f8a1b5bd93187628`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.5.0` (`sha256:1465f5b9debe335e8f41baa3c2529102a941f48d155dfb78370351f76f420618`) |

## 0.4.0 — 2026-10-21

Publicada desde la etiqueta `v0.4.0` (commit `a3e14f70`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Adjuntos** ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md))

- **Cambiar de almacén sin perder adjuntos.** Una instalación puede mover el contenido de sus adjuntos de un almacén a
  otro (GridFS → S3, S3 → GridFS, un bucket a otro) con la API en marcha: se declara el almacén anterior, el comando
  `attachments copy-store` copia y verifica el SHA-256 de cada archivo, se puede repetir y retoma donde quedó. Paso a
  paso en [Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md).
- **Retención de los adjuntos.** El administrador de la organización elige cuántos días se conservan los adjuntos (90
  por defecto, de 7 a 3.650), contados desde que el ticket se resuelve, se cierra o se descarta (por defecto) o desde la
  subida de cada archivo ([detalle](04-casos-de-uso.md#retención-de-los-adjuntos-adr-0072)). **Nada se borra hasta que
  un administrador de la organización guarda la configuración** y confirma cuántos archivos se borrarán; hasta
  entonces la tarea diaria solo cuenta.
- **Cambio visible para los agentes**, una vez guardada la retención: un adjunto vencido pierde su contenido y su nombre,
  y la conversación muestra «Adjunto expirado» con el tipo y el tamaño, sin descarga; el historial del ticket registra
  cuántos expiraron. Alargar el plazo no recupera lo borrado. Con S3 y versionado, el contenido borrado se conserva
  hasta 35 días más como versión anterior ([Respaldo y restauración](14-operacion/02-respaldo-y-restauracion.md#retención-de-los-adjuntos)).
- API: `GET`/`PUT /v1/installation/attachment-retention` y `GET /v1/installation/attachment-retention/preview`;
  descargar un adjunto expirado responde 410 `ATTACHMENT_EXPIRED`; una respuesta programada cuyo adjunto expira antes de
  salir queda «Fallida» con `ATTACHMENTS_EXPIRED`.

**Correo del cliente y respuestas** ([ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md))

- **Cambio de comportamiento: las respuestas dejan de citar.** Por defecto, una respuesta por correo ya no cita el
  último mensaje del cliente, **también en los productos que ya existen**, hasta que un `PRODUCT_ADMIN` elija la cita
  en los ajustes de respuesta del producto («Cita en la respuesta»: «Último mensaje del cliente, sin firma») o por la
  API (`PUT /v1/products/:productId/reply-settings` con `quoteMode: "LAST_CUSTOMER_MESSAGE"`). Con la cita elegida, la
  firma del cliente nunca se cita. **Avisar al piloto antes de desplegar.**
- **Cuerpo limpio.** Del correo que llega se quitan los enlaces y teléfonos repetidos de Gmail (`texto <url>`) y las
  marcas de imágenes remotas dentro de la firma; las imágenes remotas nunca se descargan. El HTML original sigue
  guardado como adjunto derivado ([detalle](05-flujos.md#cuerpo-limpio-firma-plegada-e-imágenes-en-línea-adr-0073)).
- **Firma plegada e imágenes en línea.** El panel pliega la firma del cliente tras «Firma» (el texto completo sigue
  guardado) y muestra las imágenes en línea en su lugar. El reflejo en los hilos internos de Slack omite la firma. Un
  último párrafo con números que no son teléfonos (un pedido, una factura, un monto) no se pliega como firma.
- **Solo correo nuevo.** No hay backfill: los mensajes anteriores se ven como antes.
- Operación: el log `signature_detected` y los contadores `tasuke_email_signatures_detected_total{source}` y
  `tasuke_email_body_cleaned_total{kind}`, sin texto ([logs](14-operacion/03-logs.md#casillas-de-correo)).
- API (aditivo): `email.signatureStart` y `email.inlineImages` en los mensajes de correo, y `quoteMode` en los ajustes
  de respuesta del producto (`NONE` por defecto o `LAST_CUSTOMER_MESSAGE`; opcional en el `PUT`).

**Tickets relacionados y respuesta común** ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md))

- **Tickets relacionados.** La mesa de ayuda relaciona tickets del mismo producto desde «Más acciones» › «Relacionar con
  otro ticket», sin derivarlos: solo los agrupa. El ticket muestra sus relacionados. Solo cuentan las relaciones
  directas, así que en una caída conviene relacionar todos los tickets afectados con un ticket principal.
- **Respuesta común con un solo «Deshacer».** «Responder a los relacionados» (desde el ticket) y «Responder a todos los
  tickets» (desde la página de una derivación) envían un mismo texto a cada ticket del grupo. Antes de enviar, el
  diálogo lista exactamente quién la recibe (un ticket resuelto aparece desmarcado). Cada cliente recibe su propia
  respuesta en su ticket, con la firma y la cita de su producto, sin ver a los demás. Las respuestas se preparan
  primero y salen **todas juntas** al terminar la ventana del producto; un solo «Deshacer» las cancela a todas mientras
  tanto. En cada ticket, la respuesta dice «Parte de una respuesta común» y no tiene «Deshacer» propio.
- **Derivar vincula los relacionados.** Al derivar un ticket que tiene relacionados, cada relacionado que lo admite se
  vincula a la derivación (y su cliente puede recibir el aviso de derivación). El diálogo de derivar dice cuántos son,
  y la derivación muestra los que no se vincularon y por qué.
- Operación: logs `common_reply_*` con ids solamente ([logs](14-operacion/03-logs.md#respuesta-común)).
- API (aditivo): `GET`/`POST /v1/tickets/:id/related-tickets`, `DELETE /v1/tickets/:id/related-tickets/:relatedTicketId`,
  `POST /v1/common-replies`, `GET /v1/common-replies/:id` y `POST /v1/common-replies/:id/cancel`; `relatedLinkSkips` y,
  en cada ticket, `statusCategory` y `discarded` en la derivación; `commonReplyId` en la entrega de una respuesta.
  Deshacer desde su ticket una respuesta de una respuesta común responde 409 `REPLY_IN_COMMON_REPLY`.

**Asignar y soltar una derivación** ([ADR-0071](adr/0071-asignar-una-derivacion.md))

- La página de una derivación ofrece «Asignar», con los miembros activos del equipo donde está, y «Soltar», con
  confirmación. Pueden hacerlo los miembros de ese equipo y los supervisores del producto; la mesa de ayuda no, por
  serlo. Asignar una derivación pendiente equivale a que la persona la tome; en una que ya se trabaja cambia quién la
  tiene, sin cambiar de tramo.
- La campana avisa a quien recibe la derivación, a quien se la quitaron y, cuando una persona la suelta, a los miembros
  activos del equipo; nadie recibe aviso de lo que hizo. El historial del ticket dice quién asignó y quién soltó.
- En Slack, el hilo del producto dice que la derivación se asignó a un miembro del equipo, sin nombres, y una
  derivación soltada por una persona se avisa en el hilo del producto y en el del equipo, nunca en un canal externo.
- API: `PUT /v1/escalations/:id/assignee` con `{ agentId }` y `POST /v1/escalations/:id/release`; 422
  `ASSIGNEE_NOT_IN_TEAM` si la persona no es miembro activo del equipo. Avisos nuevos `ESCALATION_ASSIGNED`,
  `ESCALATION_UNASSIGNED` y `ESCALATION_RELEASED`; en el historial, `ESCALATION_ASSIGNED` y `releasedBy` en
  `ESCALATION_RELEASED`.

**Slack: la pestaña Inicio** ([ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md))

- La pestaña **Inicio** de la app de Tasuke Desk es la bandeja personal de cada agente, leída como ese agente con sus
  permisos: «SLA en riesgo o vencido», «Mis tickets», «Pendientes de comunicar» (solo la mesa de ayuda, con cuántos
  tickets de sus equipos están ahí sin responsable), «Mis derivaciones» y «Derivaciones de mi equipo». Cada sección
  muestra hasta cinco filas y enlaza la lista completa en el panel, en el producto al que pertenece. Las filas llevan
  solo hechos (número, producto, asunto, nombre del contacto y empresa, SLA, estado): nunca el correo, el teléfono ni el
  texto de un mensaje o de una derivación.
- Desde el Inicio se **toma** una derivación pendiente del equipo y la mesa de ayuda **vincula** un ticket suyo a una
  derivación abierta o lo **desvincula**. Deciden los mismos casos de uso del panel; el resultado o el motivo del
  rechazo se dice arriba del Inicio.
- El Inicio se actualiza solo cuando algo lo cambia (asignaciones, estados, pasos de una derivación, SLA), unos 15
  segundos después y solo para quien lo abrió en los últimos 14 días, además del botón «Actualizar». Un usuario de
  Slack sin agente activo ve un aviso sin datos.
- Requiere actualizar el manifiesto de la app ya creada (ver «Actualizar desde 0.3.0»). Sin `PUBLIC_URL`, el Inicio no
  enlaza al panel.
- API (aditivo): en `GET /v1/tickets`, los filtros `slaAtRisk=true` y `syncRole` y el orden `sort=due`.

**Slack: contenido de los mensajes y avisos** ([ADR-0070](adr/0070-contenido-de-los-mensajes-en-las-integraciones.md))

- Configuración nueva de la organización, **«Mostrar el contenido de los mensajes en las integraciones»**, apagada por
  defecto, en la sección Slack de la página **Instalación**; solo un administrador de la organización la cambia.
  Encendida, el hilo de un canal interno muestra el motivo y el resumen de una derivación, el texto al resolverla o
  devolverla, la pregunta y la respuesta de una solicitud de información y el motivo de una redirección; el hilo del
  equipo recibe también ese diálogo. Un mensaje reflejado nombra sus archivos (hasta diez, enlazados al ticket en el
  panel) en vez de contarlos; los archivos nunca se suben a Slack. Los canales externos siguen sin recibir nada de una
  derivación. Al apagarla, el panel advierte que lo ya publicado queda en Slack.
- Siempre, con la configuración encendida o apagada: el correo del contacto del ticket se reemplaza en todo texto que
  Tasuke publica en Slack, y un `@channel` o `@here` escrito como texto nunca notifica.
- Un botón de derivación rechazado en Slack dice por qué (no es miembro del equipo, hay que tomarla primero, ya está
  cerrada). «Solicitar información» solo abre su modal en una derivación en curso, y si el envío se rechaza devuelve la
  pregunta escrita para no perderla.
- API (aditivo): `GET`/`PUT /v1/installation/integration-content`.

**Panel**

- Nuevo aspecto por capas: la barra lateral corre como franja sobre el área de trabajo, y la lista y el ticket abierto
  se ven como hojas elevadas. La configuración del producto en la barra se agrupa en Personas, Tickets y Canales; cada
  pantalla de configuración lleva su acción principal en el encabezado y dice siempre para qué sirve.
- La pantalla de respuestas muestra tarjetas con su estado («Configurado», «Encendido», «Apagado»); un aviso apagado
  ofrece empezar con el texto predeterminado. Tasu aparece en la campana cuando hay avisos sin leer.
- **Volver a la página pedida al ingresar.** Un enlace al panel abierto sin sesión (por ejemplo, desde el Inicio de
  Slack) lleva al ingreso y, después, a esa misma página, con su producto y su sección; también cuando la sesión vence a
  mitad de una página.
- Correcciones del piloto: la página de invitación se puede leer antes de llevar al proveedor de ingreso; «Primeros
  pasos» actualiza su cuenta sin recargar y cada paso es un enlace; el selector de producto muestra su prefijo; los
  errores y advertencias se leen en rojo y amarillo; una descarga cortada a mitad avisa del error.

**Instalación**

- `scripts/install.sh --force` y el chart rechazan un almacén anterior igual al nuevo con la misma regla que la API (el
  chart compara el endpoint sin distinguir mayúsculas ni barras finales), en vez de dejar una configuración con la que
  la API no arranca.

### Actualizar desde 0.3.0

Con el procedimiento de siempre ([Operación, «Actualizar»](14-operacion/01-actualizar.md) o
[Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#actualizar)). Además:

- **Antes de desplegar, avisar al piloto** de que las respuestas dejan de citar el último mensaje del cliente hasta que
  un `PRODUCT_ADMIN` elija la cita (ver arriba).
- **Sin variables nuevas obligatorias.** Opcionales, solo mientras se cambia de almacén de adjuntos:
  `ATTACHMENT_STORE_PREVIOUS` y `ATTACHMENT_PREVIOUS_S3_*` (en Kubernetes, los valores `api.attachments.previous.*` del
  chart). Cambiar de almacén (por ejemplo, a S3) es opcional
  ([Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md)).
- **La retención de los adjuntos no borra nada** hasta que un administrador de la organización la guarda en el panel.
- **Slack:** para tener la pestaña **Inicio**, actualizar el manifiesto de la app ya creada; no se crea una app nueva y
  los alcances no cambian
  ([Actualizar el manifiesto](13-instalacion/07-gmail-y-slack.md#actualizar-el-manifiesto-de-una-app-ya-creada)). Sin
  ese paso, todo lo demás funciona igual.
- **El contenido de los mensajes en las integraciones** empieza apagado: Slack recibe lo mismo que en 0.3.0, salvo el
  correo del contacto, que ahora se reemplaza.
- **Colecciones e índices nuevos** de MongoDB (relaciones entre tickets, respuestas comunes, retención, copias entre
  almacenes, configuración de las integraciones, el Inicio de Slack y la clave de deduplicación del outbox): la API los
  crea sola al arrancar.
- **Volver a 0.3.0** después de actualizar exige restaurar el respaldo: la migración de esta versión hace que 0.3.0 se
  niegue a arrancar sobre esos datos (`MigrationDowngradeError`).

### Migraciones de datos

- `2026-10-21-001-ticket-retention-starts-at`, por organización: fija desde cuándo cuenta la retención en los tickets
  ya resueltos, cerrados o descartados (con la fecha del último cambio de estado o del descarte). Es idempotente y no
  cambia ningún adjunto.

ADR-0073 no trae migración: un producto sin `quoteMode` se lee como `NONE` y los mensajes guardados no se recalculan.
ADR-0076 tampoco: `ticket_relations` y `common_replies` son colecciones nuevas, y los campos nuevos de mensajes y
derivaciones son opcionales.

### Cambios que rompen

- **El `filename` de un adjunto puede ser `null`** cuando el adjunto expiró (`expiredAt` con valor), en
  `GET /v1/tickets/{id}` y `POST /v1/tickets/{id}/attachments`. Un cliente que asuma que siempre hay nombre debe tratar
  ese caso.
- **Valores nuevos en listas cerradas:** los avisos de `GET /v1/me/notifications` pueden ser `ESCALATION_ASSIGNED`,
  `ESCALATION_UNASSIGNED` o `ESCALATION_RELEASED`, y el historial de `GET /v1/tickets/{id}/activity` trae las entradas
  `ESCALATION_ASSIGNED`, `ATTACHMENTS_EXPIRED`, `TICKET_RELATED` y `TICKET_UNRELATED`. Un cliente debe ignorar los
  valores que no conoce.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.3.0`.

### Limitaciones conocidas

- Asignar y soltar una derivación solo se hace desde el panel; Slack solo lo cuenta.
- En el Inicio de Slack, el enlace a la lista completa de «SLA en riesgo o vencido» y de «Pendientes de comunicar» abre
  los tickets abiertos del agente: el panel todavía no tiene esos filtros.
- La pestaña de mensajes de la app de Slack sigue apagada. El servidor MCP de solo lectura para Slackbot
  ([ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md)) está decidido, pero no construido.
- Alargar la retención no recupera los adjuntos ya borrados, y la limpieza del correo de ADR-0073 solo se aplica al
  correo nuevo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.4.0` (`sha256:a7099afb8226aa2c4eec3d79e481ce7457a9346c5ce8b4dab2d9269060bcf59a`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.4.0` (`sha256:90299c85dad97739ca932d9e372498c00c1f63764ae6cae73abe19b820ded7f0`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.4.0` (`sha256:48202c59c2cec7d7051bd1a78e5790cdf404ae24d5f99aef7da1585fc8be5152`) |

## 0.3.0 — 2026-10-19

Publicada desde la etiqueta `v0.3.0` (commit `6bff178a`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Agentes**

- **Enlace de invitación para vincular la cuenta de un agente** ([ADR-0069](adr/0069-enlace-de-invitacion-para-agentes.md)).
  En Plataforma → Agentes, un administrador de la organización elige «Invitar a vincular su cuenta» en la fila de un
  agente activo, elige el proveedor de ingreso (Google, Google Workspace u OIDC) y copia un enlace que se muestra una
  sola vez. La persona lo abre, entra con ese proveedor y su cuenta queda vinculada al agente: ya no hace falta copiar
  a mano el identificador de la cuenta. Es la forma de dar de alta a agentes con cuentas personales de Google, que no
  tienen alta automática (ADR-0047).
- El enlace vale 72 horas y un solo uso. Cada agente tiene como mucho una invitación vigente: emitir otra reemplaza a la
  anterior, y vincular una identidad a mano o desactivar al agente la anula. La fila del agente muestra la invitación
  pendiente y su vencimiento, y permite revocarla.
- Si la persona entra con una cuenta que ya es de otro agente, el panel se lo dice y la invitación sigue valiendo para
  que pruebe con otra cuenta.
- API: `POST` y `DELETE /v1/agents/{id}/invitations`; la lectura de un agente incluye `invitation` (`expiresAt` o
  `null`, nunca el valor del enlace); `POST /v1/auth/oidc/authorizations` acepta `invitation`, y
  `POST /v1/auth/oidc/sessions` puede responder 409 `IDENTITY_LINKED_TO_ANOTHER_AGENT`.

**Correo**

- Una persona que también es agente y abre un ticket escribiendo a la casilla de soporte ya puede seguir su propia
  conversación: sus respuestas en ese hilo entran como mensajes suyos en el ticket, y no como notas internas ni quedan
  retenidas cuando no puede ver el ticket desde el panel. Un agente que solo está en copia del hilo sigue dejando una
  nota interna, como antes.

### Actualizar desde 0.2.0

No hay variables nuevas ni pasos manuales: basta con desplegar las imágenes y el chart `0.3.0`.

### Migraciones de datos

Ninguna. La colección nueva `agent_invitations` y sus índices los crea la API al arrancar, y el campo opcional
`invitationHash` de los intentos de ingreso no cambia ningún documento existente.

### Cambios que rompen

Ninguno. Los cambios en `/v1` son aditivos.

### Limitaciones conocidas

- Solo un administrador de la organización invita; un administrador de producto todavía no.
- El enlace se entrega copiándolo desde el panel; Tasuke no lo envía por correo.
- No hay forma de desvincular una identidad de un agente.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.3.0` (`sha256:3816e3732816a0e68698140a9d422b1c58bacd20a68ad370b461aa069a4f7d9b`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.3.0` (`sha256:38ef7ab9e3942fbd4c3ca10ec30ddefe4b9671b6441e22e2080e5a18736dcd8c`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.3.0` (`sha256:6a155038c86464630fbd6470784ac2275ce5cf79ebbb2216a95a122f655e386d`) |

## 0.2.0 — 2026-10-19

Publicada desde la etiqueta `v0.2.0` (commit `ac81d89e`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Derivaciones**

- La mesa de ayuda **deriva** un ticket a un equipo especialista del mismo producto, con motivo y resumen, desde las
  acciones del ticket en el panel o desde Slack. Mientras haya derivaciones abiertas, el ticket queda «En revisión
  interna»; el cliente sigue viendo «En curso».
- El equipo destino **toma**, **solicita información**, **resuelve**, **devuelve** (con motivo) o **redirige** (con
  motivo, a otro equipo especialista del producto; hasta 2 redirecciones por derivación). Resolver lo puede hacer quien
  la tomó o un supervisor del equipo destino. La mesa de ayuda **responde a la derivación** cuando se le pide
  información. Al cerrarse la última derivación, el ticket pasa a «Pendiente de comunicar» si alguna se resolvió, o a
  «En progreso» si todas se devolvieron.
- **Notas de la derivación desde los dos lados**: las escriben la mesa de ayuda dueña del ticket y el equipo destino
  mientras está abierta. Son internas y nunca llegan al cliente.
- El especialista ve el ticket derivado y su conversación **en solo lectura** y sin el correo ni el teléfono del
  cliente; nunca responde al cliente.
- **Cola de cada equipo** (Derivaciones) y **«Mis derivaciones»** para la mesa de ayuda: las derivaciones abiertas de
  los tickets asignados al agente o, con un filtro, de todos los tickets de sus equipos de mesa de ayuda.
- Avisos en la campana para el agente asignado al ticket cuando se pide información, se resuelve o se devuelve una
  derivación.
- **Varios tickets en una derivación**: la mesa de ayuda vincula un ticket a una derivación abierta del mismo producto
  desde «Más acciones» del ticket («Vincular a una derivación abierta»), hasta 50 tickets por derivación, y desvincula
  cualquiera salvo el de origen desde la página de la derivación. Cada ticket vinculado se comporta como derivado: pasa
  a «En revisión interna», no se resuelve mientras la derivación siga abierta y recibe el aviso al cliente de su
  ventana. El equipo destino trabaja una sola derivación. En Slack todavía no se vincula.
- **Aviso al cliente al derivar** (opcional, apagado por defecto): una plantilla por producto en **Producto ›
  Respuestas**, con solo tres campos permitidos (número del ticket, nombre del producto y nombre de pila del contacto) y
  nunca datos de la derivación. Sale solo para tickets de correo, como mucho uno por ventana de derivación y nunca dos
  en 24 horas para el mismo ticket, 5 minutos después de derivar.

**Slack**

- Integración opcional: el panel sigue siendo el espacio de trabajo completo. La instalación se conecta con una app
  propia creada desde un manifiesto y una conexión saliente (Socket Mode): no hace falta exponer ninguna URL pública
  ([Instalación, «Conectar Slack»](13-instalacion/07-gmail-y-slack.md#conectar-slack)).
- Un hilo por ticket en el canal del producto y un hilo por derivación en el canal del equipo destino, con canal de
  triage aparte. Las actualizaciones de un hilo se publican en el orden en que ocurrieron.
- **Trabajo desde Slack**: lo escrito en el hilo de un ticket es una nota interna (en el canal de un equipo, una nota de
  la derivación); los botones toman, derivan, cambian el estado y responden al cliente con vista previa, **Deshacer** y
  **Enviar ahora**. En el canal del equipo: tomar, solicitar información, devolver y redirigir la derivación; la mesa de
  ayuda agrega notas y responde a la derivación desde el hilo del ticket. Resolver una derivación se hace en el panel.
- Cada usuario de Slack actúa como el agente activo con su mismo correo; sin agente, no se ejecuta nada. Un canal
  compartido con otra organización (Slack Connect) solo recibe datos mínimos y nada de lo que se escribe en él se
  ejecuta.

**Contactos**

- Directorio de **Contactos** y página de cada contacto en el panel (**Directorio › Contactos**), con su historial de
  tickets; la página de una empresa muestra sus tickets. El ticket enlaza a su contacto y a su empresa.
- Lo ve quien es miembro de un producto que conoce al contacto. La mesa de ayuda ve y busca por correo; un especialista
  ve nombre, empresa y los tickets que pasaron por una derivación a su equipo, **sin el correo**, y no puede buscar por
  correo.
- La búsqueda es un `POST /v1/contacts/search` con el texto en el cuerpo, para que nunca quede en una dirección ni en el
  historial del navegador.

**SLA y políticas**

- **Calendario laboral por producto** (zona horaria IANA, horario semanal y feriados) y relojes de **primera respuesta**
  y **resolución** por prioridad, que cuentan solo tiempo hábil.
- **Pausas**: `Esperando cliente` siempre pausa el reloj del cliente; la pausa en revisión interna es un ajuste del
  producto, apagado por defecto. Mientras el ticket está derivado, una respuesta marcada con **«Esperar respuesta del
  cliente»** pausa el reloj desde su entrega hasta que el cliente vuelve a escribir. Un ticket descartado pausa sus
  relojes.
- **Metas por nivel** para las derivaciones (tiempo para tomar y para resolver), con pausa mientras esperan
  información.
- **Políticas de SLA por empresa**: varias políticas con nombre por producto, una por defecto, y una política asignada
  por empresa y producto (**Producto › SLA**, pestañas **General**, **Políticas** y **Empresas**). El agente ve el nombre
  de la política aplicada en el ticket y en la derivación; el cliente nunca.
- Insignias de SLA (vence en, en riesgo, vencido, en pausa) en la bandeja, el ticket y las derivaciones; filtro
  **«Vencidos»**; el triage se ordena por prioridad y vencimiento más cercano, y las colas de derivaciones por el
  vencimiento de su meta por nivel.
- Avisos en la campana cuando una meta entra en riesgo y cuando vence (en el piloto, no por Slack ni por correo).
- Las metas quedan fijas en cada reloj: un cambio de metas o de política vale para los relojes que empiezan después;
  un cambio de prioridad o de empresa del ticket los recalcula, y un cambio de calendario vale para el tiempo que falta.

**Actividad del ticket**

- El detalle del ticket tiene un área **«Actividad»** con tres vistas: **«Conversación»** (mensajes y notas, como
  antes; es la vista por omisión), **«Historial»** (solo los hechos) y **«Todo»** (las dos mezcladas por fecha). El
  panel recuerda la vista elegida por cada agente en ese navegador.
- Cada hecho es una línea (quién, qué y cuándo) que se despliega para ver el detalle: cambios del ticket, pasos de sus
  derivaciones (vincular y desvincular incluidos), avisos automáticos al cliente, SLA en riesgo o vencido y rebotes.
  Ningún hecho muestra el correo o el teléfono del cliente ni el texto de un mensaje.
- Un especialista solo ve los hechos de las derivaciones que puede leer. El historial empieza con esta versión: los
  hechos anteriores no se reconstruyen.

**Panel**

- **«Ampliar»** el ticket abierto en una pantalla ancha: ocupa todo el espacio de trabajo en dos columnas, la actividad
  y los redactores a la izquierda y la cabecera, sus datos y las derivaciones a la derecha. «Reducir» lo devuelve al
  panel lateral. La dirección lleva `full=1`, ▲ ▼, `j` y `k` pasan al ticket vecino sin salir de la vista ampliada, y el
  panel recuerda la elección de cada agente en ese navegador. En el teléfono no cambia nada.
- **Campana de avisos** personales (ticket asignado, mensaje del cliente, derivaciones y SLA), con el conteo de no
  leídos.
- Estado automático de la conversación: una respuesta entregada lleva un ticket nuevo o abierto a «Esperando cliente»,
  y un mensaje del cliente devuelve a «En progreso» un ticket que esperaba al cliente.
- **Renombrar** productos y equipos (sin cambiar su id ni su prefijo) y **reactivar** un agente desactivado, que vuelve
  con sus identidades y sus roles.
- Al crear un producto se elige su **zona horaria**.

**Operación**

- **Métricas operativas** en formato Prometheus, en un puerto propio y apagadas por defecto
  ([Operación, «Métricas»](14-operacion/04-salud-y-metricas.md#métricas)): scheduler, outbox, correo, respuestas, avisos del sistema,
  adjuntos y migraciones pendientes, con alertas sugeridas.
- La CI ya no corre en cada push a `main`: corre en las pull requests, en cada versión y a mano
  ([Versiones y publicación](16-versiones-y-publicacion.md#integración-continua)).

**API y compatibilidad**

- Rutas nuevas (todas en `/v1`): derivaciones (`/v1/tickets/:id/escalations`, `/v1/escalations` y sus acciones
  `take`, `request-information`, `provide-information`, `resolve`, `return`, `redirect` y `notes`, y
  `/v1/me/escalations`); avisos (`/v1/me/notifications`); contactos (`GET /v1/contacts`, `GET /v1/contacts/:contactId`,
  `POST /v1/contacts/search`); SLA (`/v1/products/:productId/sla` con sus políticas y empresas, y
  `/v1/companies/:companyId/sla-policies`); aviso de derivación (`/v1/products/:productId/escalation-notice`); Slack
  (`/v1/installation/slack`, canales de producto, equipo y triage); `PUT /v1/products/:productId/name`,
  `PUT /v1/teams/:teamId/name`, `POST /v1/agents/:id/reactivation` y `GET /v1/tickets/:id/activity`. Ninguna ruta de 0.1.0 se retiró.
- Los errores Problem Details (RFC 9457) de tipo 4xx que se refieren a un dato de la petición llevan los miembros
  `field` (el campo rechazado) y `reason` (un código fijo), nunca el valor. `TasukeApiError` del SDK los expone: un
  cliente ya no necesita interpretar `detail`.

**Rebotes de correo**

- Tasuke lee los avisos de entrega de Gmail que llegan a la casilla de soporte. Solo tiene en cuenta los avisos
  autenticados sobre el destinatario principal de una respuesta. Un aviso de otro destinatario o de un envío anterior
  no cambia nada.
- Una respuesta **rebotada** se ve en el ticket como «No entregado», con el motivo: la dirección no existe, la casilla
  está llena o no está disponible, el servidor del cliente la rechazó, u otro motivo. Se puede **reenviar** como
  cualquier respuesta fallida. El rebote no deshace la primera respuesta del SLA ni cambia el estado del ticket.
- Una respuesta con la **entrega demorada** sigue como «Enviada» y muestra «Entrega demorada» con la hora del último
  aviso.
- El autor de la respuesta y el agente asignado reciben un aviso en la campana con el motivo. Si el ticket no tiene
  asignado, el aviso va a los supervisores de la mesa de ayuda.
- El contacto queda con la **marca de dirección rebotada**: el ticket y el editor de la respuesta advierten que un
  correo anterior rebotó, con el motivo y la fecha y sin mostrar la dirección. La advertencia nunca impide enviar. La
  marca se borra cuando el contacto escribe desde esa dirección con un correo autenticado o cuando cambia su correo.
- Ni los avisos, ni los registros, ni las métricas guardan la dirección del cliente ni el texto del aviso de Gmail.

### Actualizar desde 0.1.0

Con el procedimiento de siempre ([Operación, «Actualizar»](14-operacion/01-actualizar.md) o
[Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#actualizar)). Además:

- **Sin variables nuevas obligatorias.** Opcionales: `METRICS_ENABLED`, `METRICS_PORT` y `METRICS_HOST` (en Kubernetes,
  los valores `api.metrics.*` del chart) y `SLACK_LOCALE` y `SLACK_SOCKET_MODE_ENABLED`. Slack se conecta desde el panel,
  no con variables.
- **Colecciones e índices nuevos** de MongoDB (derivaciones, avisos de los agentes, políticas de SLA por empresa, Slack,
  el orden de los hilos y el historial de los tickets): la API los crea sola al arrancar.
- **El SLA empieza desactivado en los productos existentes.** Se activa en **Producto › SLA** (su `PRODUCT_ADMIN`);
  solo reciben reloj los tickets creados después de activarlo. Los productos nuevos nacen con el SLA activado y valores
  por defecto (lunes a viernes de 09:00 a 18:00 en la zona elegida al crearlos).
- **El aviso al cliente al derivar** empieza apagado en todos los productos.
- **Slack** es opcional; si se conecta, la API debe poder salir por HTTPS a `slack.com` y `*.slack.com`.
- **Volver a 0.1.0** después de actualizar exige restaurar el respaldo: la migración de esta versión hace que 0.1.0 se
  niegue a arrancar sobre esos datos (`MigrationDowngradeError`).

### Migraciones de datos

- `2026-10-13-001-system-notices-window-key`: quita el índice único por ticket y tipo de `system_notices`, que impediría
  un aviso de derivación por cada ventana; el índice nuevo (por ticket, tipo y ventana) lo crea la API al arrancar. No
  cambia registros.

### Cambios que rompen

- **Crear un producto exige `timeZone`** (`POST /v1/products`): una zona IANA con nombre, como `America/Santiago`. Un
  desfase fijo (`+03:00`) o una zona desconocida se rechazan con 422 `INVALID_PRODUCT_DATA` y `field: "timeZone"`. El
  panel ya la pide.
- **Los filtros de la lista de tickets aceptan uno o varios valores** (`GET /v1/tickets`): `assignee`, `ownerTeamId`,
  `priority`, `statusCategory` y `topicId` se pueden repetir (`?priority=HIGH&priority=URGENT`), hasta 20 valores
  distintos por filtro; más de 20 se rechazan. Un solo valor sigue funcionando igual, pero un cliente generado desde el
  documento OpenAPI ahora los ve como listas.
- **Quitar el responsable de un ticket responde `assigneeId: null`** (`PUT /v1/tickets/{id}/assignee`): un cliente que
  lea esa respuesta debe aceptar `null`.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.1.0`.

### Limitaciones conocidas

- Resolver una derivación y vincular o desvincular sus tickets solo se hace desde el panel.
- Vincular y desvincular se ven en el historial del ticket en el panel, pero no en el hilo de Slack.
- Los avisos de SLA solo llegan a la campana del panel.
- Gmail sigue siendo el único proveedor de correo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.2.0` (`sha256:3d05b7f145710c44214b6de50eb0110d481ec7879d0243146c4577990d35a8e7`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.2.0` (`sha256:499464d3f0892824e35dc7080d7db325b94ff9485300c2ce2fd8a34a1e69ca78`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.2.0` (`sha256:2d9165c43ff51af24e0e095279670ec19b506d9231e3c85764380b384e6c8db5`) |

## 0.1.0 — 2026-10-13

Primera versión instalable, pensada para el **piloto en instalación propia**: una organización, correo como primer
canal y el panel como espacio de trabajo completo.

### Qué trae

**Canal de correo (Gmail / Google Workspace)**

- Conexión de la casilla de soporte existente desde el panel (Organización › Casillas de correo), con el
  consentimiento OAuth de la propia casilla. Tasuke solo accede a esa casilla.
- Lectura cada 15 segundos, sin exponer nada a internet. Se ignoran el spam (según Gmail), los correos automáticos y
  los que envía la propia casilla. Un correo dirigido a dos casillas crea un solo ticket.
- Hilos por `Message-ID`, `In-Reply-To` y `References`; un remitente solo se suma a un ticket existente si está
  verificado (SPF o DKIM alineado) y ya participa. El asunto nunca se usa para unir correos.
- Modo **solo lectura** por casilla, para probar Tasuke junto a otro sistema de soporte sin enviar nada a los clientes.
- Los correos que no se pueden procesar se apartan con la etiqueta `Tasuke/Error`; una caída momentánea nunca manda
  correos a cuarentena.

**Respuestas al cliente**

- Respuesta con ventana para deshacer (configurable por producto), reintentos y reenvío si falla.
- Nombre del remitente configurable (agente + producto, o solo producto) y firma con campos del agente y del producto.
- Acuse de recibo configurable por producto (apagado por defecto) y aviso fijo para correos a tickets descartados como
  «no es soporte».

**Adjuntos**

- Entrada y salida de adjuntos en GridFS (instalación en un servidor) o S3 (con IRSA en EKS), con límites, validación
  del tipo por contenido y descarga solo con permisos.

**Triage**

- Bandeja de triage para todo agente con al menos un equipo: notas, descarte y asignación de producto.

**Instalación y operación**

- Imágenes de la API y del panel (amd64 y arm64), chart de Helm para Kubernetes y kit de Docker Compose con instalador
  interactivo.
- Una sola dirección pública (`PUBLIC_URL`), secretos generados automáticamente y primer administrador con un código de
  un solo uso que aparece en el log.
- Diagnóstico (`doctor`, también como `helm test`), página «Instalación» en el panel y guía «Primeros pasos».
- Migraciones de datos al arrancar o como paso aparte (`migrate`), y backups verificables con manifiesto.
- Módulos de Terraform opcionales: bucket de S3 con IRSA, DNS y certificado automáticos, y MongoDB Atlas.

### Cómo instalar

- Kubernetes (EKS): [Despliegue en Kubernetes](15-despliegue-en-kubernetes.md).
- Un servidor con Docker Compose: [Instalación](13-instalacion.md).

Las imágenes y el chart son **privados** mientras no se decida la licencia: descargarlos necesita acceso al repositorio
(ver [Versiones y publicación](16-versiones-y-publicacion.md)).

### Migraciones de datos

- `2026-10-11-001-directory-baseline` y `2026-10-11-002-organization-baseline`: marcan el esquema inicial; no cambian
  datos. A partir de esta versión, la API se niega a arrancar si encuentra migraciones de una versión más nueva.

### Cambios que rompen

Ninguno: es la primera versión.

### Limitaciones conocidas

- Gmail es el único proveedor de correo (IMAP/SMTP queda para más adelante); el manejo de rebotes no está.
- El widget todavía no muestra adjuntos.
- Hay comportamientos de Gmail real que se validan en el piloto: que conserve el `Message-ID` de las respuestas y el
  formato de `Authentication-Results`.
- Sin métricas todavía: la observación es por logs y por el diagnóstico.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.1.0` (`sha256:6d8e065985105d712613be35593d8b4317fac2d46295b297320ca4e1a54e840c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.1.0` (`sha256:37a8c5567605f5bb76b5907d509e2f5a8ed50987f4f740b7e37adcd8afc7db8b`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.1.0` (`sha256:71b222b1365a2a25ed8cba3e11bb22436272c751098d847fddd096f82a3d0641`) |
