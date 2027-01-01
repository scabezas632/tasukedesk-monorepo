---
# Published on the documentation site by apps/site (Starlight).
title: "Diagnóstico y límites del piloto"
description: "El diagnóstico de solo lectura (`doctor`) y la escala y los límites del piloto."
slug: guias/operacion/diagnostico-y-limites
sidebar:
  order: 2.05
---

# Diagnóstico y límites del piloto

El diagnóstico de la instalación y los límites del piloto. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

## Diagnóstico

La imagen de la API trae el rol `doctor`: revisa la instalación con la misma configuración que la API y escribe un
informe. No cambia nada: lo único que escribe son pruebas que borra enseguida (documentos en la colección `doctor_probes` y un
archivo mínimo en cada almacén). Nunca muestra el valor de un secreto.

```bash
# Compose (en la carpeta del kit; arranca MongoDB si no está arriba)
docker compose run --rm api doctor
# Kubernetes (docs/15): un pod de prueba con el entorno, los Secrets y la ServiceAccount de la API
helm test tasuke-desk -n tasuke --logs
```

| Comprobación | Qué revisa |
|---|---|
| Configuración | Las mismas reglas del arranque sobre las variables de entorno (nombra las variables inválidas, nunca sus valores) y qué funciones opcionales están activas |
| Claves generadas | Que las cinco claves de [ADR-0052](../adr/0052-instalacion-sin-friccion.md) existan y tengan el formato correcto |
| MongoDB | Que responda, sea un replica set y acepte una transacción de prueba (que se aborta); versión, latencia y si es Atlas |
| Bases de datos | Escribir, leer y borrar una prueba en el directorio, en la base compartida y en cada base propia de una organización |
| Migraciones | Pendientes o de una versión más nueva (no aplica ninguna) |
| Reloj | Diferencia con el reloj de MongoDB: aviso desde 2 segundos, falla desde 30 |
| Adjuntos | La prueba del almacén (GridFS o S3) con su límite de tiempo; nombra el permiso que falta |
| Antivirus | Con `MALWARE_SCANNER` ([13](../13-instalacion/03-configuracion.md#antivirus)): que responda (`ANTIVIRUS_UNAVAILABLE`), que detecte EICAR, el archivo de prueba inofensivo que todo antivirus detecta (`ANTIVIRUS_DETECTS_NOTHING`), que no dé por limpio un archivo con contraseña (`ANTIVIRUS_HIDES_LOCKED_FILES`) y que sus firmas no tengan más de 7 días (`ANTIVIRUS_SIGNATURES_OLD`; `ANTIVIRUS_SIGNATURES_UNKNOWN` si no dice de cuándo son). Sin antivirus se omite (`ANTIVIRUS_OFF`) |
| Personas eliminadas | Que el registro de las personas eliminadas ([ADR-0191](../adr/0191-derechos-sobre-los-datos-personales.md) §8) tenga su copia al día fuera de la base (`ERASURES_NOT_COPIED`, `ERASURE_REGISTER_IN_DATABASE`) y que un respaldo restaurado no haya traído a nadie de vuelta (`ERASURES_TO_REAPPLY`). Solo cuenta |
| Videos de artículos | Con `ARTICLE_VIDEO_STORE` ([13](../13-instalacion/03-configuracion.md#videos-de-los-artículos)): subir, leer y borrar un archivo mínimo con direcciones temporales, como lo hace un navegador, y que la regla CORS del bucket deje subir y leer desde `PUBLIC_URL`; si solo deja subir, avisa, porque falta para agregar audios en otros idiomas. Nombra el permiso o los encabezados que faltan. Sin almacén se omite (`ARTICLE_VIDEOS_OFF`) |
| Subtítulos de los videos | Con `ARTICLE_CAPTIONS_GENERATOR` ([13](../13-instalacion/03-configuracion.md#subtítulos-de-los-videos)): que el servicio acepte los tres pedidos que le hace la API, sobre un video y un trabajo que no existen. Nombra el permiso que falta. No puede comprobar la política que le impide a AWS usar los audios. Sin servicio se omite (`CAPTION_GENERATOR_OFF`) |
| Ingreso de agentes | El documento de descubrimiento de cada proveedor OIDC o Google, y las direcciones de retorno que hay que autorizar en su cliente OAuth |
| Casillas de correo | Con el cliente OAuth de Gmail: su ID y la dirección de retorno que hay que autorizar en Google (`<PUBLIC_URL>/mailboxes/callback`), la clave maestra que sella el acceso, las casillas conectadas, sin conectar y desconectadas, y los correos que fallaron 5 veces o más al entrar en la última semana (en cuarentena, `Tasuke/Error`). Solo cuenta: nunca muestra una dirección |
| Dirección pública | Que el nombre de `PUBLIC_URL` resuelva y que su certificado sea válido para ese nombre y no venza en menos de 14 días (se omite con `http://localhost`) |
| Dirección para clientes | Lo mismo con el nombre de `CUSTOMER_PUBLIC_URL` ([13](../13-instalacion/03-configuracion.md#dirección-para-clientes)). Sin esa dirección se omite (`CUSTOMER_PUBLIC_URL_UNSET`) |
| Dominios de las páginas de estado | Lo mismo con cada nombre de `STATUS_PUBLIC_URLS` ([13](../13-instalacion/03-configuracion.md#dominios-para-las-páginas-de-estado)). Sin dominios se omite (`STATUS_PUBLIC_URLS_UNSET`) |
| Dominios de los portales de la academia | Lo mismo con cada nombre de `ACADEMY_PUBLIC_URLS` ([13](../13-instalacion/03-configuracion.md#dominios-para-los-portales-de-la-academia)). Sin dominios se omite (`ACADEMY_PUBLIC_URLS_UNSET`) |
| Widget | Que la API tenga los dos archivos que sirve, el del widget (`/v1/widget/tasuke-widget.js`, [ADR-0113](../adr/0113-distribuir-el-widget-desde-la-api.md)) y el de la academia (`/v1/widget/tasuke-academy.js`, [ADR-0170](../adr/0170-academia-para-clientes.md)), en `WIDGET_BUNDLE_DIR` (por defecto `/app/widget`, donde los trae la imagen): sus formas precomprimidas y la versión de la dirección versionada. Cada archivo que falte es un aviso (`WIDGET_BUNDLE_MISSING`) que lo nombra: la API funciona igual y las rutas de ese archivo responden 404 |

Cada problema trae un código estable (por ejemplo `MONGO_NOT_REPLICA_SET` o `PUBLIC_URL_CERT_INVALID`), su causa en una
línea y qué hacer en otra. Una comprobación que depende de otra que falló se omite. La última línea es un resumen para
scripts: `DOCTOR_SUMMARY {"status":…,"exitCode":…,"counts":…,"problems":[…]}`.

Código de salida: `0` todo bien, `1` alguna falla, `2` solo avisos. Con `--allow-warnings` los avisos terminan en `0`
(`helm test` lo usa por defecto, `doctor.allowWarnings`). Desde adentro de una red que no deja volver a su propia
dirección pública, la conexión TLS a `PUBLIC_URL` solo da un aviso (`PUBLIC_URL_UNREACHABLE`): conviene probarla desde
afuera con `curl -I <PUBLIC_URL>/v1/health`. Vale lo mismo para la dirección para clientes y los dominios de las páginas de
estado, que a esa ruta responden 404.

## Los archivos del widget y de la academia

La imagen de la API trae en `/app/widget` el archivo del widget (`tasuke-widget.js`) y el de la academia
(`tasuke-academy.js`), y la API sirve cada uno en `/v1/widget/<archivo>` y en `/v1/widget/<versión>/<archivo>`
([ADR-0113](../adr/0113-distribuir-el-widget-desde-la-api.md), [ADR-0170](../adr/0170-academia-para-clientes.md)). El
Compose y el chart no cambian. La API los lee una vez al arrancar: si falta uno, arranca igual, las dos rutas de ese
archivo responden 404 `WIDGET_BUNDLE_NOT_FOUND` y `doctor` lo avisa.

La misma carpeta trae en `tasu/<categoría>/` las imágenes de Tasu de cada categoría
([ADR-0185](../adr/0185-tasu-por-categoria-de-empresa.md)), que la API sirve en `/v1/widget/tasu/`. Si falta una, la API lo dice en su
registro al arrancar (`widget_tasu_image_missing`) y el widget muestra al Tasu de siempre.

- **`WIDGET_BUNDLE_DIR`** cambia la carpeta (por defecto `/app/widget`). Solo hace falta fuera de la imagen: al correr
  la API con `pnpm --filter api dev`, construya el widget (`pnpm turbo run build --filter @tasuke/widget`) y ponga
  `WIDGET_BUNDLE_DIR=../../packages/widget/dist/served` en `apps/api/.env`; sin eso las rutas responden 404.
- **La dirección versionada** existe solo para `TASUKE_VERSION` cuando es una versión publicada (`0.10.0`). Durante un
  despliegue gradual, un pod viejo responde 404 a la dirección de la versión nueva y la estable puede entregar
  cualquiera de las dos durante unos minutos.
- **Un proxy delante de la API** debe dejar pasar `/v1/widget/` sin autenticación. La API ya entrega cada archivo con
  brotli o gzip (`Vary: Accept-Encoding`): el proxy no necesita comprimirlo y no debe quitar `Content-Encoding` ni
  `Vary`.

## Escala y límites del piloto

- **Una sola réplica de la API.** Los límites de uso (el freno del ingreso, las rutas públicas) se cuentan por proceso:
  dos réplicas duplicarían cada límite.
- **Un miembro de MongoDB.** El replica set ya usa autenticación con archivo de clave y nombre de host estable
  (`mongo:27017`), así que admite sumar miembros (`rs.add`) con la misma clave; un replica set de tres miembros en
  servidores separados queda fuera del piloto.
- Los límites de memoria del Compose (`deploy.resources.limits`) se ajustan en `compose.yaml`; la caché de MongoDB
  (`--wiredTigerCacheSizeGB`) se sube junto con su límite.

## Orden y filtros de SLA de las derivaciones

La versión que trae [ADR-0161](../adr/0161-derivaciones-con-el-diseno-de-la-bandeja-y-orden-por-columna.md) guarda en cada
derivación cuándo vence, cuándo entra en riesgo y una copia de la prioridad y el asunto de su primer ticket. La migración
`2026-12-21-001-escalation-queue-order` completa esos datos en las derivaciones existentes, por lotes de 200.

Durante una actualización gradual, una derivación que guarde una réplica de la versión anterior puede aparecer de más en
«Vencidas» o ir al final al ordenar por prioridad o asunto. Lo corrige la tarea `escalations.repair-queue-order`, que la
migración deja en cada organización: corre cada hora durante un día y luego termina. Cuando corrige algo, escribe
`escalation_queue_order_repaired` con la cantidad. Si no puede leer una derivación, la saltea, escribe
`escalation_queue_order_repair_skipped` con la cantidad y vuelve a intentarlo en la corrida siguiente. No hay que hacer
nada a mano. Si la migración no obtiene respuesta de la base, falla y vuelve a correr en el siguiente arranque.

## Búsqueda de texto y Atlas Search

La bandeja busca tickets por su asunto, su extracto, su número, el nombre de su contacto (nunca su correo) y lo escrito
en su conversación (mensajes y notas internas; [ADR-0082](../adr/0082-busqueda-de-texto-en-tickets.md)). Los resultados muestran el ticket, nunca el texto de
un mensaje. Un mensaje escrito con formato se busca por su texto sin marcas, que guarda en `pii.body` (su markdown va
en `pii.markdown`; [ADR-0087](../adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §9): los índices no cambian.
Hay dos motores, y cada organización elige el suyo:

- **Índices de texto de MongoDB** (por defecto): funcionan en cualquier MongoDB, también en el replica set del kit. La
  API crea los índices de texto de los tickets (`ticket_text`) y de los mensajes (`message_text`) al arrancar, como el
  resto de sus índices, también sobre los datos que ya existen. En una base con muchos tickets o mensajes, la primera vez
  tarda un rato en construirse: al actualizar a la versión que busca en los mensajes, `message_text` se construye sobre
  toda la colección `messages`, que suele ser bastante más grande que `tickets`, así que conviene desplegar fuera de las
  horas de más uso. Encuentran palabras completas y sus variantes, no el
  comienzo de una palabra ni una palabra mal escrita.
- **Al actualizar a la versión que busca por el nombre del contacto**, `ticket_text` cambia de definición. Las versiones
  publicadas hasta la 0.4.0 no lo tenían, así que una instalación que actualiza desde ellas lo crea sin más. Una base de
  desarrollo que corrió una versión intermedia sí lo tiene con la definición anterior, y la API no arranca
  (`IndexOptionsConflict`, código 85, en la línea `mongo_connect_failed`): se borra el índice con
  `db.tickets.dropIndex('ticket_text')` en cada base que lo tenga (la compartida y la de cada organización con base
  propia) y la API lo vuelve a crear al arrancar.
- **Atlas Search:** encuentra también el comienzo de una palabra del asunto, del extracto o del nombre del contacto y tolera un error de tipeo
  por palabra, también en los mensajes. Necesita un
  servidor con Atlas Search: un cluster de MongoDB Atlas, como el de una instalación en Kubernetes
  ([15](../15-despliegue-en-kubernetes.md)), o la imagen `mongodb/mongodb-atlas-local` en desarrollo
  ([09](../09-autenticacion.md#búsqueda-con-atlas-search-en-local-opcional)). No hay variables de entorno que configurar.

Para usar Atlas Search, el administrador de la organización (`platformAdmin`) abre **Plataforma › Búsqueda de tickets**
en el panel (en los dos modos de instalación) y elige «Atlas Search»:

- Si el servidor no tiene Atlas Search, la opción aparece deshabilitada con el motivo («Este servidor de MongoDB no
  tiene Atlas Search»), y la API responde 409 `SEARCH_ENGINE_UNAVAILABLE` si se pide igual.
- Al guardar, la API crea (o actualiza) los dos índices de búsqueda donde están los datos de la organización:
  `tickets_search` en `tickets` y `messages_search` en `messages`. Atlas se usa solo cuando los dos están listos, y el
  panel muestra el peor de los dos estados. Mientras Atlas los prepara, el panel dice «Preparando el índice de Atlas
  Search» y las búsquedas siguen con los índices de texto. La API vuelve a mirar el estado de los índices como mucho
  cada 60 segundos, así que la primera búsqueda con Atlas puede llegar hasta un minuto después de que Atlas los informe
  listos.
- Si Atlas no pudo preparar un índice, el panel lo dice y ofrece **Reintentar**, que vuelve a enviar su definición.
- **Al actualizar a la versión que busca en los mensajes**, una organización que ya tenía Atlas Search elegido no tiene
  `messages_search`: el panel dice que falta crear parte del índice y ofrece **Reintentar**, que lo crea. Hasta
  entonces, las búsquedas de esa organización siguen con los índices de texto (en modo reducido). Conviene avisar a sus
  administradores en las notas de la versión.
- **Al actualizar a la versión que busca por el nombre del contacto**, una organización que ya tenía Atlas Search elegido
  conserva la definición anterior de `tickets_search`: Atlas no encuentra por el nombre hasta que se envía la nueva. El
  panel dice «Hay una versión nueva del índice de búsqueda» y ofrece **Reintentar**, que la envía. Hasta entonces las
  búsquedas usan los índices de texto (en modo reducido, motivo `outdated`): la definición anterior puede no tener lo que
  la consulta pide. Mientras Atlas reconstruye el índice, el panel dice «Preparando el índice de Atlas Search» y las
  búsquedas siguen con los índices de texto hasta que esté listo. Conviene decirlo en las
  notas de la versión.
- **Al actualizar a la versión que busca texto desde los asistentes de IA** ([ADR-0104](../adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md)
  §6), `messages_search` gana el producto y la visibilidad de cada mensaje como filtros. Igual que en el caso anterior, una
  organización que ya tenía Atlas Search elegido ve «Hay una versión nueva del índice de búsqueda» y sus búsquedas usan
  los índices de texto (motivo `outdated`) hasta que alguien pulsa **Reintentar**. La misma versión trae la migración
  `2026-11-26-001-message-product-id`, que copia en cada mensaje el producto de su ticket, por páginas de 500 y sin
  reescribir la colección de una vez; se puede repetir sin efecto. Mientras corre, la búsqueda de los asistentes no
  encuentra por el texto de esos mensajes (la del panel no cambia). Los mensajes que escriba una réplica de la versión
  anterior durante una actualización gradual los completa después la tarea programada
  `ticketing.restamp-message-products`, que la migración deja en cada organización: corre cada hora durante un día y
  luego termina. Conviene decirlo en las notas de la versión.
- Si el panel dice que no pudo saber cómo va el índice (o si el servidor tiene Atlas Search), el cambio ya quedó
  guardado: basta con volver a abrir la página en unos minutos.
- Volver a «Índices de texto de MongoDB» es inmediato y no borra el índice de Atlas. Un cambio de motor queda en el
  historial de auditoría con quién lo hizo y el motor anterior y el nuevo.

Para ver cómo están los índices sin el panel, con `mongosh` sobre la base de la organización:
`db.messages.getIndexes()` debe incluir `message_text` (y `db.tickets.getIndexes()`, `ticket_text`), y
`db.tickets.getSearchIndexes()` y `db.messages.getSearchIndexes()` muestran `tickets_search` y `messages_search` con su
`status` (`READY` cuando están listos, `FAILED` si fallaron). Un índice que no aparece es el que falta.

Si con Atlas Search elegido Atlas no responde a tiempo o falla, cada búsqueda sigue con los índices de texto y la
bandeja avisa que los resultados vienen del modo reducido. Las líneas de log y las métricas para seguirlo están en
[Logs](03-logs.md#búsqueda-de-texto) y en [Salud y métricas](04-salud-y-metricas.md#catálogo). El texto buscado nunca
aparece en ellas.
