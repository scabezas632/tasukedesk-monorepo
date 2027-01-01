# ADR-0170: Academia para clientes: artículos, rutas, examen y certificado

- Estado: Aceptada (2026-12-24)
- Implementación: Parcial (las etapas 1, 2 y 3 están completas. De la 1: Tasuke Dojo en el panel, con el selector de
  aplicación, la configuración que comparte con Desk y los roles Autor y Editor; los artículos con sus estados, versiones,
  temas, tablas, avisos, imágenes y vigencia; las sugerencias del widget; lo que el agente ve de cada lectura, junto al
  ticket y en la ficha del contacto, y su borrado, y los indicadores, con qué escribir y qué mejorar. De la 2:
  `<tasuke-academy>` con los artículos por tema, el buscador, «¿Te sirvió?» y el nombre de la academia; «Insertar artículo»
  en la respuesta, con la dirección de la página; las rutas con el avance de cada cliente; los videos con su almacén; el
  examen; el certificado en «Mis certificados», con el diseño que elige el producto, su enlace público y su código QR, y la
  dirección para clientes, que de la academia sirve por ahora solo las páginas de los certificados. De la 3: «Avance de tu
  empresa», por persona y por ruta y artículo. Faltan las etapas 4 y 5)
- Modificada por: [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§8: el selector suma Tasuke Shirase, y la dirección
  para clientes sirve también las páginas de estado; §9: un rol más, Publicador, que es de la organización),
  [ADR-0176](0176-portal-de-la-academia.md) (§8: la academia puede tener un portal propio donde el cliente entra con su cuenta; §10, en su
  etapa 2: la marca de quien sigue a su empresa puede valer para más de una),
  [ADR-0179](0179-un-video-por-articulo.md) (§1: un solo video por artículo, fuera del texto, con subtítulos y audio por idioma),
  [ADR-0182](0182-color-de-destacado-e-imagen-de-los-cursos.md) (§5: un curso tiene además una imagen),
  [ADR-0187](0187-cursos-y-videos-en-el-buscador-de-la-academia.md) (§8: el buscador encuentra también cursos y lo que dice un video),
  [ADR-0186](0186-portal-sin-columna-lateral.md) (§8: en el portal, los certificados están en «Mi avance»),
  [ADR-0188](0188-direccion-propia-de-cada-pagina-de-la-academia.md) (§8: cada página de la academia tiene su dirección) y
  [ADR-0189](0189-de-un-articulo-a-la-pantalla-que-explica.md) (§1: un artículo puede llevar la pantalla que explica)
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24:
  - Tasuke Desk tendrá una academia para clientes, hecha desde cero. La documentación interna sigue en Notion.
  - El examen y el certificado son opcionales: no todos los artículos los tienen.
  - Las rutas de aprendizaje se arman con artículos, y un artículo puede estar en varias.
  - Cada producto configura si muestra algo en público.
  - Todo lo publicado lo ven todos los clientes del producto. No hay artículos para algunos en la primera versión (§2).
  - Desk y Dojo son dos aplicaciones de un mismo sistema, con un selector para el equipo. La dirección `academy.…` es
    para los clientes (§8).
  - La aplicación del equipo se llama **Tasuke Dojo**. El cliente ve «la academia» (§8).
  - Cada persona tiene un rol por aplicación en cada producto: uno en Desk y otro en Dojo (§9).
  - Los videos se guardan en el almacén de la instalación, y no en YouTube ni Vimeo. S3 es el primer adaptador, para
    poder sumar después otras nubes o el almacenamiento propio (§1).
  - Cada video tiene varias calidades, y el reproductor elige según la conexión (§1).
  - Solo los videos de la academia usan direcciones temporales, como excepción a ADR-0049 (§1).
  - La empresa de un cliente podrá ver el avance de su gente, y el aviso lo dice desde el primer día (§10).
  - Se empieza por la mesa de ayuda, el producto al que llega todo lo que piden los clientes. Una persona de ese equipo
    revisa los artículos, los publica y los mantiene al día (§13).
  - Al aceptarlo confirmó también el resto, con los valores marcados *(propuesto)*.
- Modifica a:
  - [ADR-0015](0015-panel-exclusivo-de-tasuke.md): el panel suma una segunda aplicación (§8 y §11)
  - [ADR-0017](0017-roles-y-permisos.md): un rol por aplicación en cada producto (§9)
  - [ADR-0023](0023-identidad-del-cliente-en-el-widget.md): `companyScope` también deja ver el avance de la empresa, si
    el producto lo enciende (§10)
  - [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md): qué lee de un producto quien
    solo tiene un rol en Dojo (§9)
  - [ADR-0049](0049-adjuntos.md) (§4) y [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (§3): direcciones
    temporales, solo para los videos de la academia (§1)
  - [ADR-0052](0052-instalacion-sin-friccion.md) (§1): una segunda dirección, opcional y solo para páginas públicas (§8)
  - [ADR-0032](0032-contactos-resolucion-y-administracion.md) (actualización del 2026-10-08) y
    [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (§2): un producto también conoce a quien abrió uno de sus
    artículos (§10)
  - [ADR-0113](0113-distribuir-el-widget-desde-la-api.md): un segundo archivo servido por la API (§8)
  - [ADR-0115](0115-eliminar-productos-y-temas-sin-tickets.md): qué pasa con la academia al eliminar un tema o un
    producto (§1 y §7)
  - [ADR-0163](0163-marca-y-paginas-publicas.md) (§2): dos páginas públicas más, que no recogen nada (§2 y §7)
  - [ADR-0169](0169-asistente-con-ia-en-el-widget.md) (Propuesta; §1, §2 y §10): de dónde sale el conocimiento (§12)
- Modificada por: [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (2026-12-28; §5 a §8 y §10: la ruta de este ADR se
  llama curso y admite secciones, y «ruta» pasa a ser un grupo de cursos)
- Modificada por: [ADR-0172](0172-articulos-en-varios-idiomas.md) (2026-12-26; §1, §4 a §7 y «Fuera de alcance»: un
  artículo tiene una versión por idioma, con un solo avance y un solo examen)
- Al implementar cada etapa se actualizan: [03](../03-modelo-de-dominio.md) (glosario),
  [07](../07-requisitos-no-funcionales.md) (datos personales y direcciones temporales),
  [13](../13-instalacion.md) (la segunda dirección y el almacén de videos), [18](../18-roles-y-permisos.md) (roles) y el
  módulo de Terraform del bucket (la regla CORS)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (API primero),
  [ADR-0030](0030-workspace-multi-tenant.md) (varias organizaciones),
  [ADR-0042](0042-temas-jerarquicos.md) (temas), [ADR-0044](0044-origenes-permitidos-del-widget.md) (orígenes),
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (búsqueda),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (formato del texto),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos)

**En resumen:** el equipo suma una segunda aplicación, Tasuke Dojo, donde cada artículo se escribe una sola vez. El
widget lo sugiere antes de abrir un ticket, la academia lo ordena en rutas dentro del propio producto y el agente lo
enlaza en su respuesta. Un artículo o una ruta puede pedir un examen y entregar un certificado.

| Tema | Decisión |
|---|---|
| Artículo | Texto siempre; video propio opcional, en varias calidades y con transcripción (§1) |
| Quién lo ve | Los clientes del producto; cualquiera, solo si el producto y el artículo lo permiten (§2) |
| Vigencia | Responsable y fecha de revisión; vencido, deja de sugerirse (§3) |
| Antes del ticket | Hasta tres sugerencias en el formulario, que nunca lo bloquean (§4) |
| Rutas | Una lista ordenada de artículos; lo completado cuenta en todas (§5) |
| Examen y certificado | Opcionales, por artículo o por ruta (§6 y §7) |
| Dónde se escribe | En Tasuke Dojo, junto a Desk en el mismo panel, con un selector (§8) |
| Quién escribe | Autor o Editor, roles propios de Dojo que no dan acceso a los tickets (§9) |
| Dónde se lee | Dentro del producto y en el widget; lo público, en una dirección propia (§8) |
| Sistema | Uno solo: mismas cuentas, datos, instalación y repositorio (§11) |

## Contexto

El widget solo permite abrir una consulta y seguirla. Quien tiene una duda que ya se respondió abre un ticket igual,
porque Tasuke Desk no tiene dónde escribir esa respuesta ni cómo mostrarla.

Lo que más se repite como falla en otros productos, y cómo se evita aquí. Las fuentes están en
[10](../10-analisis-competitivo.md), «Centros de ayuda y academias».

| Falla | Dónde se ve | Cómo se evita |
|---|---|---|
| Se copia el mismo artículo, porque solo admite una colección o un portal | Intercom, Chatwoot | Varios temas y rutas, sin copias (§1 y §5) |
| Contenido que se publica sin querer, por un permiso heredado o por defecto | ServiceNow, Document360, Notion | No hay artículos internos; lo público se marca uno por uno (§2) |
| Artículos viejos que nadie revisa | Zendesk, fuera del plan Enterprise | Responsable y fecha de revisión (§3) |
| Los artículos no aparecen al crear el ticket | Zammad | El formulario los sugiere (§4) |
| El buscador no encuentra lo que hay dentro de un curso | Docebo (2025) | Busca en el texto y en la transcripción (§1) |
| Se cuenta como resuelta la consulta de quien se fue | Intercom | Un abandono nunca cuenta como resuelto (§4) |

La evidencia tiene dos límites que condicionan las etapas (§13):

- **No se encontró un experimento publicado que mida cuántos tickets evita sugerir artículos.** Las bajas que se
  anuncian, del 15% al 18%, las publican empresas que venden academias.
- **El autoservicio también puede aumentar el contacto.** En una aseguradora de Estados Unidos las llamadas subieron
  14%, y solo bajaron, 29%, donde la información era clara y fácil de encontrar. Pesa más el contenido que la función.

## Decisión

Lo marcado *(propuesto)* no existe en el código. Los nombres pueden cambiar al implementarse.

### 1. El artículo

Tiene título, resumen, texto, uno o varios temas del producto, idioma, responsable y fecha de revisión.

- **El texto es obligatorio, también cuando hay video.** Es lo que se busca, lo que lee un lector de pantalla y lo que
  cabe en el widget.
- **Editor:** el de las respuestas (ADR-0087), con tres agregados solo para artículos: tablas, avisos destacados y
  video. Se guarda como Markdown, así que se puede exportar y leer fuera de Tasuke Desk.
- **Imágenes:** pasan por la API y se guardan en GridFS o en S3, como los adjuntos (ADR-0049), así que funcionan en toda
  instalación.
- **Video:** se sube al artículo, con la transcripción pegada en el texto, y dura hasta 30 minutos *(propuesto)*. El
  reproductor se carga solo cuando la persona lo pide. Si pasa de 6 minutos, el editor lo avisa y deja publicar: en un
  estudio de cursos en línea, la mediana de lo que se mira de un video no supera ese tiempo.
- **Estados:** `DRAFT`, `PUBLISHED` y `ARCHIVED` *(propuestos)*. Editar un artículo publicado crea un borrador, y los
  clientes siguen viendo la versión publicada hasta que se publica la nueva. Toda versión publicada queda guardada.
- **Dos personas a la vez:** el panel avisa «Ana está editando este artículo». Si las dos guardan, la segunda recibe el
  aviso y conserva su texto. No hay edición simultánea.
- **Temas:** al eliminar un tema (ADR-0115), el diálogo dice cuántos artículos lo usan, y el tema sale de ellos.

**Las calidades de un video**
- **El navegador de quien lo sube arma tres versiones:** 1080p (5 Mbps), 720p (2,5 Mbps) y 480p (1,2 Mbps)
  *(propuesto)*, sin agrandar el original. Son MP4 con H.264, que reproducen los navegadores principales. No hace falta
  un servidor que convierta.
- **Solo se suben esas versiones.** El original no sale del equipo de quien lo tiene, así que no importa cuánto pese.
  Conviene guardarlo: para sumar una calidad habría que convertirlo de nuevo.
- **«Automática» elige según la velocidad de la conexión.** Si el video se corta, pasa a una versión más liviana y sigue
  en el mismo segundo. La persona también puede elegir la calidad.
- **La pestaña tiene que seguir abierta mientras convierte.** El editor muestra el avance. Si el navegador no puede
  convertir, lo dice y no sube nada.
- **Se probó el 2026-12-24** en Chrome 157, con clips cortos y sin audio. Pasar a las tres versiones llevó 18 segundos
  para 30 de video en 1080p, y 28 para 10 en 4K. Con la conexión frenada, el cambio de versión hizo una pausa de 0,6 a
  1,1 segundos.

**Dónde se guardan: un puerto y sus adaptadores**
- **El puerto es `ArticleVideoStore`** *(propuesto)*, del contexto `knowledge` (§11), con un adaptador por servicio,
  como `AttachmentStore` (ADR-0049, §1). El primero es el de **S3 y los servicios compatibles**.
- **Entrega direcciones, no archivos:** una para subir y otra para ver, cada una con su método, sus encabezados y su
  vencimiento. También comprueba el tipo y el tamaño de lo que llegó, y lo borra cuando ya no se usa. El editor y el
  reproductor siguen la dirección sin saber de qué servicio es.
- **Sumar otra nube es escribir otro adaptador**, que pasa la misma prueba de contrato.
  [Google Cloud](https://cloud.google.com/storage/docs/access-control/signed-urls) y
  [Azure](https://learn.microsoft.com/en-us/azure/storage/common/storage-sas-overview) también dan direcciones
  temporales.
- **Una instalación propia puede empezar con el primer adaptador** y un servicio compatible con S3, como MinIO
  (ADR-0072). Para guardarlos sin uno, en el disco del servidor, haría falta otro, con direcciones de la propia API.
- **El artículo guarda el id del video**, nunca una dirección ni el nombre del servicio. Cambiar de almacén copia los
  archivos y no toca los artículos.
- **Se configura aparte del almacén de los adjuntos**, y puede usar el mismo bucket en una carpeta propia. La retención
  de adjuntos no alcanza a los videos: se conservan mientras una versión guardada los use.
- **Sin un adaptador configurado no se suben videos.** Una instalación que solo usa GridFS puede poner un enlace común
  en el texto, que abre en otra pestaña.

**Cómo se suben y se ven**
- **Van directo entre el navegador y el almacén.** La API comprueba el permiso y da una dirección temporal, de una hora
  como máximo *(propuesto)*. Si vence, el reproductor pide otra y sigue donde estaba. El almacén sigue privado.
- **Es una excepción a ADR-0049 (§4) y ADR-0072 (§3).** Descartan esas direcciones porque un enlace reenviado abre el
  archivo sin autorización, y porque los 10 MB de un adjunto no cargan a la API. Un video de 6 minutos pesa unos 220 MB
  en 1080p, y lo que se podría reenviar es una capacitación que ya ven todos los clientes del producto. Los adjuntos de
  los tickets siguen pasando por la API.
- **Lo propio de S3 queda en su adaptador:** la firma, el cifrado y la regla
  [CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/cors.html) del bucket, que permite subir desde la
  dirección del panel. Un servicio propio necesita una dirección a la que llegue el navegador.

**Al implementarlos se fijó que:**
- **El editor escribe sobre la hoja que lee el cliente**, puede mostrarla como él la ve y dice dónde encuentra lo publicado: en
  el widget, en la academia y en qué rutas.
- **Un video va en una línea propia del texto**, con un título obligatorio que lee el buscador, y un artículo lleva hasta 10.
  El texto de un artículo pasó de 25.000 a 50.000 caracteres, porque la transcripción de 30 minutos no entraba.
- **Cada versión pesa hasta 2 GB** y se llama por lo que mide: de un original de 900 líneas, la mejor se llama 900p. Dos
  versiones que medirían lo mismo son una sola.
- **El sonido que ya es AAC se copia;** el resto lo convierte el navegador. Uno que no sabe convertir la imagen o el sonido lo
  dice y no sube nada: no se agregó un conversor propio para suplirlo.
- **Se puede seguir escribiendo mientras tanto.** El video aparece donde se lo pidió, y publicar espera a que llegue.
- **Quien abre un artículo no pide nada del video** hasta que lo pulsa. «Automática» toma la mejor versión que la conexión
  soporta con margen, y la más liviana si la persona pidió ahorrar datos. Tras tres segundos cortado, baja una.
- **Una dirección dura una hora, o menos** si vencen antes las credenciales con las que la API la firma.
- **Un video que nadie usa se borra a los siete días**, como una imagen, haya terminado de subirse o no.
- **Se configura con `ARTICLE_VIDEO_STORE`** ([13](../13-instalacion/03-configuracion.md#videos-de-los-artículos)). No es parte
  de la preparación de la API: si falla, los tickets siguen. `doctor` lo prueba con direcciones reales y pregunta por la regla
  CORS.

### 2. Quién lo ve

| Alcance | Quién lee | Condición |
|---|---|---|
| Clientes del producto (por defecto) | Quien entra con el token del producto, o con el de un grupo que lo incluye (ADR-0116) | El artículo está publicado |
| Cualquiera | Quien tenga la dirección, sin cuenta | Además, el producto encendió «Academia pública» y el artículo está marcado como público |

- **No hay artículos internos.** Lo interno sigue en Notion, así que un error de permisos no puede mostrar algo que
  nunca fue para clientes.
- **No hay artículos para algunos clientes del producto.** Lo que no puedan ver todos queda fuera de la academia.
- **Lo público nunca se hereda** de una ruta, de un tema ni del producto. Un artículo nuevo no es público.
- «Academia pública» está apagada por defecto. Apagarla retira todas las páginas al instante y conserva las marcas.
- **Una página pública no recoge nada:** ni votos, ni avance, ni examen. Por eso no toca la regla de oro 1.
- Un artículo que no es público responde igual que uno que no existe.

### 3. Vigencia

- La fecha de revisión se propone a los **6 meses** *(propuesto)*, y «Sigue vigente» la renueva sin volver a publicar.
- **Vencido, deja de sugerirse** antes de un ticket y baja en el buscador. Sigue legible en la academia y en sus rutas,
  para no cortar el avance de nadie.
- El panel muestra al responsable lo que tiene por revisar. Si esa persona se desactiva o pierde su rol en Dojo, el
  artículo queda «Sin responsable» y a la vista de los editores.
- «¿Te sirvió?» se responde con sí o no, solo con cuenta. El editor ve la proporción de cada artículo. *(Decidido por el
  dueño del producto, 2026-12-24)* En la etapa 1 hay una sola pregunta, «¿Resolvió tu consulta?» (§4), y la proporción sale
  de ella. «¿Te sirvió?» llega con `<tasuke-academy>`, en la etapa 2. Al implementarla se fijó que el editor ve las dos por
  separado: quien entra a la academia a aprender no estaba por abrir un ticket.

### 4. Sugerencias antes del ticket

Se encienden por producto, «Sugerir artículos en el widget», y están apagadas por defecto. No usan IA.

```
elige el tema → hasta 3 artículos, sobre «Enviar» → escribe → se afinan con el texto → «Enviar», siempre visible
```

- **El tema ordena:** el formulario ya lo pide primero (ADR-0042), así que hay sugerencias antes de que el cliente
  escriba. Van delante los artículos de ese tema y de los que lo contienen. Un producto sin temas sugiere solo con el
  texto.
- En el widget de un grupo (ADR-0116) son los artículos del producto al que apunta el alias elegido.
- **Los artículos esperan sobre «Enviar»**, en una sola fila cerrada («2 artículos que quizás te sirvan») que abre
  sus títulos. El formulario no se corta ni se mueve cuando llegan o cambian.
- **El artículo se abre dentro del widget** y lo escrito no se pierde: una línea dice «Tu consulta sigue aquí». Al
  final pregunta «¿Resolvió tu consulta?»: «Sí» cierra el formulario y ofrece los otros, y «No, continuar» vuelve a
  donde estaba.
- **Nunca bloquean:** no hay un paso obligatorio ni una condición para ver «Enviar».
- **Lo que el cliente todavía no envió** viaja a la API solo para buscar. No se guarda, ni aparece en registros o
  trazas.
- **El agente ve qué leyó el cliente** antes de escribir, junto al ticket, para no recomendarle lo mismo. Al implementarlo
  se fijó que cuenta lo que abrió en las 24 horas anteriores.
- **El agente también las usa:** «Insertar artículo» en el editor de la respuesta pone un enlace con su título. Al
  implementarlo se fijó que:
  - Ofrece hasta 20 artículos publicados. Van primero los del tema del ticket y los de los temas que lo contienen, y al
    final los que tienen la revisión vencida (§3). El agente también puede buscarlos, con el buscador de la academia.
  - Lo que busca viaja en el cuerpo de la petición y no se guarda, porque puede nombrar a un cliente.
  - No aparece en un ticket que abrió otro producto (ADR-0110): quien lee esa respuesta es un agente, no un cliente.
- **Indicadores:** sugerencias mostradas, abiertas, con «Sí», y tickets abiertos después de leer. Quien cierra sin
  responder cuenta como abandono, **nunca como resuelto**. El panel muestra también los temas con más tickets que no
  tienen un artículo. Al implementarlos se fijó que:
  - Los ve quien publica, desde Editor. Los temas sin artículo piden además un rol en Desk, porque cuentan tickets.
  - Un artículo está «por mejorar» con cualquiera de tres señales (decidido por el dueño del producto, 2026-12-25): un
    tercio o más de sus respuestas del periodo fueron «No», sumando las de las solicitudes y las de la academia; al menos 1
    de cada 10 lecturas en una solicitud terminó en un ticket en las 24 horas siguientes; o su día de revisión venció o
    está a 14 días o menos, sin importar el periodo. No hay un mínimo de lecturas: las dos primeras son proporciones.
  - De lo que se mostró se guarda solo cuántas veces, por artículo y por hora, sin decir a quién.
  - Un artículo cuenta como mostrado cuando su título estuvo en pantalla: con la fila cerrada no cuenta.

### 5. Rutas y avance

- Una ruta *(propuesto: `LearningPath`)* tiene título, descripción y una lista ordenada de artículos.
- **Un artículo puede estar en varias rutas**, sin copiarse. Completarlo una vez cuenta en todas.
- El orden guía, no bloquea.
- Un artículo sin examen se completa con «Marcar como leído»; con examen, al aprobarlo.
- **Editar no borra el avance.** Si el cambio importa, quien publica lo marca, y quien ya lo había completado ve
  «Actualizado desde que lo leíste».
- Un artículo que se suma a una ruta lo ve quien todavía no la terminó. Quien la terminó la conserva terminada.
- Al implementarlas se fijó que:
  - **Una ruta es de un producto**, con hasta 50 de sus artículos, y un producto guarda hasta 100. Se crea como borrador, se
    publica, se archiva y se restaura como borrador, igual que un artículo. No se elimina: solo se va con su producto.
  - **Sus cambios se ven enseguida.** Una ruta publicada no lleva un borrador al lado ni versiones, porque solo dice qué
    artículos y en qué orden. Conserva siempre una descripción y al menos un artículo publicado.
  - **El cliente ve solo los artículos publicados.** Uno en borrador puede estar en la ruta y aparece al publicarse. Uno que
    se archiva deja de verse y de contar: quien ya completó los demás la termina.
  - **Se termina al completar todos los que se pueden leer.** Desde entonces la persona ve en ella lo que completó, y nada
    de lo que se sume después. Si todo lo que completó se archivó, ve la ruta como está hoy.
  - **La marca «El cambio importa»** se pide al publicar, y solo si alguien ya completó el artículo. Viene apagada. Quien lo
    vuelve a marcar como leído deja de ver «Actualizado desde que lo leíste», y la fecha pasa a ser la nueva.
  - **Dónde están:** en «Rutas», del menú de la academia (§8), primero las empezadas y al final las terminadas. El inicio
    lleva, con su nombre, al paso que sigue de la primera sin terminar. En un grupo son las de todos sus productos activos.
  - **La página de una ruta** muestra sus pasos en orden y deja abierto el que sigue. Cuando da certificado, muestra al
    lado uno pequeño, que al terminar es el de la persona.
  - **Leer en una ruta:** junto al artículo va la ruta con sus pasos, y al pie queda una barra con «¿Te sirvió?» y un solo
    botón, que completa el artículo y abre el paso que sigue.

### 6. Examen

- Opcional, en un artículo o al final de una ruta. Siempre pide una cuenta.
- Preguntas de una o varias respuestas correctas, o de verdadero y falso. Nada que deba corregir una persona.
- Configurable: nota mínima (80%), intentos por día (3) y orden al azar *(valores propuestos)*.
- **Se corrige en la API.** Las respuestas correctas nunca llegan al navegador. Quien no aprueba ve qué preguntas falló
  y el artículo donde repasarlas.
- Cada intento guarda la versión del examen. Cambiar el examen no le quita la aprobación a nadie.
- Al implementarlo se fijó que:
  - **Lo escribe un editor y viene apagado.** Apagado puede quedar a medias; encendido tiene que estar completo, y lo que se
    guarda se ve enseguida. Hasta 40 preguntas, de 2 a 6 opciones cada una, y hasta 10 intentos por día.
  - **«Por día» son 24 horas** desde cada intento, para que ninguna zona horaria decida cuándo empieza el día.
  - **Una pregunta está bien si se marcan exactamente las correctas.** Quien no aprueba ve cuáles falló, no cuál era la
    correcta. En el examen de una ruta, cada pregunta dice en cuál de sus artículos se repasa.
  - **Se responde de a una pregunta.** Nadie tiene que responder para seguir, y antes de enviar se ven todas las respuestas
    y se vuelve a cualquiera. No se envía con una sin responder. Lo que falló quien no aprueba queda como pasos: un
    artículo para repasar en cada uno y, al final, hacer el examen otra vez, que ningún paso bloquea.
  - **Quien ya había completado el artículo lo conserva** cuando se le pone un examen, y puede hacerlo. El de una ruta se
    puede hacer en cualquier momento: la ruta se termina con sus artículos completados y el examen aprobado.
  - **La versión cambia** cuando cambia lo que pregunta o la nota mínima. Quien estaba respondiendo la anterior no gasta un
    intento, y la academia le muestra la nueva con lo que ya había marcado en las preguntas que siguen igual.
  - **Lo que se aprueba no se vuelve a hacer.** Apagar el examen no se lo quita a nadie.

### 7. Certificado

Opcional, en un artículo con examen o en una ruta. Dice «Aprobó» si hubo examen y «Completó» si no lo hubo.

- **Contiene** el nombre de la persona, lo que aprobó, el nombre de la academia (§8) con la marca del producto, la fecha
  y la versión. Nunca el correo ni la nota. El nombre de la persona es el que envía el producto; si está mal, se corrige
  ahí y se vuelve a emitir.
- **Prueba que esa cuenta aprobó**, no quién estaba frente a la pantalla. No hay supervisión, y el panel lo dice.
- **Tiene dos llaves para ser público:**

  | Llave | Quién la tiene | Por defecto |
  |---|---|---|
  | «Certificados con enlace público» | El producto | Apagada |
  | «Es público», en el paso «Hazlo público» | La persona, para cada uno | Apagada: lleva su nombre |

- **La página pública** permite comprobar que es verdadero. Dice primero si es auténtico y sigue vigente, con quién lo
  emitió, o que fue anulado, con el día. Después muestra el certificado como una hoja: el encabezado, el marco, el título,
  el nombre, lo que aprobó, la fecha, el emisor o quien firma y la medalla, según el diseño del producto. La hoja es papel
  blanco también con la página en oscuro. Su dirección lleva un código al azar, pide no aparecer en buscadores y deja de
  responder si cualquiera de las dos llaves se apaga.
- **Un código QR** al pie de la hoja abre esa misma página, con «Comprueba que es auténtico en {dirección}». El código y el
  texto son un enlace. Solo lo lleva un certificado público y vigente, y no se puede apagar.
- **Al imprimir** sale solo la hoja, apaisada, con sus colores y en una página. La página no usa scripts ni descarga fuentes.
- **LinkedIn:** la persona comparte ese enlace como publicación, y LinkedIn arma la vista previa con las etiquetas `og:`
  de la página. Para agregarlo a su perfil escribe los datos a mano, porque
  [LinkedIn no los completa](https://www.linkedin.com/help/linkedin/answer/a523318); la academia se los muestra listos
  para copiar. Tasuke Desk no se conecta con LinkedIn ni le envía nada.
- Un editor puede anularlo con un motivo. La página dice entonces que fue anulado, sin el nombre.
- **El administrador del producto decide cómo se ven** sus certificados. El logotipo y los colores son los de «Marca».

  | Parte | Opciones | Mientras no lo cambie |
  |---|---|---|
  | Encabezado | «Franja de color», «Logotipo centrado» (sin logotipo, el nombre de la academia) o «Solo el nombre» | El de «Páginas públicas» |
  | Marco | «Clásico», «Sobrio» o «Sin marco» | «Clásico» |
  | Medalla | Sí o no; sin ella quedan la fecha, el código y el emisor | Sí |
  | Título, en español e inglés | Hasta 40 caracteres; en blanco, «Certificado» y «Certificate» | «Certificado» y «Certificate» |
  | Firma | Nombre y cargo, hasta 80 caracteres cada uno; el cargo pide un nombre. Toma el lugar del emisor | Sin firma |

  - Los certificados que ya se emitieron toman el diseño nuevo.
  - Cada certificado conserva la firma con la que se emitió.
  - Anulado, conserva el encabezado, el marco y el título, en gris, y dice como emisor la academia, sin la firma.
- Eliminar un producto (ADR-0115) elimina su academia. Antes, el diálogo dice cuántos certificados dejarán de poder
  comprobarse.
- Al implementarlo se fijó que:
  - **Lo pide un editor y viene apagado:** en el examen de un artículo o en una ruta. Sirve también para quien ya había
    aprobado o terminado.
  - **Se emite cuando la persona lo abre,** no antes. Mientras tanto figura en «Mis certificados», y si se apaga deja de
    ofrecerse. Si falta el nombre de la academia, el panel lo advierte junto a la opción.
  - **La versión es la del examen que aprobó.** Una ruta sin examen no lleva ninguna y dice «Completó». La fecha es el día en
    que aprobó o terminó, en la zona horaria del producto.
  - **Queda como se emitió,** aunque después cambie el título, se apague la opción o se archive el artículo o la ruta.
  - **Volver a emitirlo cambia solo el nombre.** Lo decide la persona, con un botón que aparece cuando su producto manda
    otro. Si el producto no manda un nombre, o manda un correo en su lugar, no se emite.
  - **Anularlo es para siempre.** El motivo lo lee solo el equipo. La persona ve que se anuló y cuándo, y no puede obtener
    otro por lo mismo.
  - **Lleva el logotipo del producto, no su nombre,** para no mostrárselo a quien entra por un grupo (ADR-0116 §6).
- Al implementar su enlace público se fijó que:
  - **Se crea la primera vez que la persona lo hace público, y es siempre el mismo.** Deja de responder si ella lo vuelve
    privado o si el producto apaga su llave, y funciona otra vez cuando las dos están encendidas. Apagar la del producto no
    cambia lo que decidió cada persona.
  - **Tampoco responde mientras el producto está desactivado:** su cliente no puede entrar a volverlo privado. Reactivar el
    producto lo recupera.
  - **Si no responde, no dice por qué.** La página es la misma para un enlace mal copiado, para un certificado privado y para
    uno que ya no existe. Solo da dos pasos: revisar el enlace y preguntar a quien lo compartió. No lleva marca.
  - **Anulado, sigue respondiendo** mientras sea público: dice que se anuló y qué día, sin el nombre. La hoja queda en gris,
    con el sello «Anulado», sin medalla ni código y sin decir que alguien aprobó. Su persona todavía puede volverlo privado.
  - **La academia dibuja la misma hoja,** así que la API entrega para cada certificado el nombre, el diseño, el logotipo, los
    colores y el enlace público (`GET /v1/me/certificates`), y al abrirlo también el código QR de su enlace. El papel es
    siempre blanco, así que los colores ya vienen ajustados para leerse sobre él. Quien administra la academia los recibe con
    sus ajustes, aunque no tenga un rol en Desk.
  - **En la academia** («Mis certificados», al abrir uno y al final de una ruta) cada certificado se ve con ese diseño.
    «Mis certificados» los muestra como hojas pequeñas, con «Ver» y «Compartir». Al abrir uno, «Compártelo» guía en tres
    pasos: hacerlo público, copiar el enlace y mostrarlo en LinkedIn. La hoja de la academia no tiene versión para imprimir.
    El dibujo de la API y el de la academia se cambian juntos.
  - **La página usa la marca de «Páginas públicas»** del producto (ADR-0163), con el nombre de la academia y nunca el del
    producto. No pide una cuenta ni usa scripts.
  - **La vista previa tampoco lleva el nombre de la persona:** dice qué aprobó, el nombre de la academia y el día. El servicio
    donde se comparte guarda su propia copia, que no cambia si después el certificado se anula o se vuelve privado.
  - **Para el perfil de LinkedIn** la academia muestra el nombre, la empresa emisora, la fecha de expedición y la dirección de
    la credencial. Cada dato tiene su botón para copiarlo, salvo la fecha, que allí se elige de una lista.
  - **En la auditoría** queda cada vez que se hace público o privado, solo con ids: ni el nombre ni la dirección del enlace.

### 8. Dos aplicaciones, un solo sistema

Desk y Dojo se ven como dos aplicaciones, cada una con su nombre y su menú. Por debajo comparten cuentas, base de datos
e instalación. «Tasuke Dojo» nombra la aplicación del equipo; «la academia» es lo que ve el cliente.

| Dirección (ejemplo) | Quién entra | Qué ve |
|---|---|---|
| `desk.tuempresa.com` | El equipo | Desk, y Dojo en `/dojo` *(propuesto)*, con el selector |
| El producto, con la academia incrustada | El cliente, con su cuenta | Buscador, artículos por tema, rutas con su avance, exámenes y «Mis certificados» |
| `academy.tuempresa.com` | Cualquiera | Artículos públicos y páginas de certificados |

**El nombre**
- *Tasuke* es «ayuda» y *dojo*, literalmente, [«lugar del camino»](https://en.wikipedia.org/wiki/Dojo), que va con las
  rutas de aprendizaje.
- El selector dice «Desk» y «Dojo». En público se escribe completo, «Tasuke Dojo», porque la palabra sola ya la usan
  otros: [Planhat](https://help.planhat.com/en/articles/12708387-the-planhat-dojo) para su centro de cursos, rutas y
  certificaciones, y [ClassDojo](https://www.classdojo.com/) en varios productos para escuelas.
- **Vive solo en el panel.** El contexto es `knowledge`, la etiqueta `<tasuke-academy>` y la dirección `academy.…`, que
  describen lo que son. Si el nombre cambia, cambian los textos y la ruta del panel; lo que usan los productos, no.
- **Falta revisar los registros de marcas** antes de usarlo en público.

**El selector de aplicación**
- Es la marca, en las dos aplicaciones: el botón con el logotipo y el nombre de la aplicación abre una lista que dice
  para qué es cada una. En un teléfono está en la barra de arriba.
- Al cambiar de una a otra se conserva el producto elegido, si la persona también lo ve en la otra; la lista lo avisa.
- Muestra solo las aplicaciones a las que la persona tiene acceso (§9). Con una sola, la marca lleva al inicio.
- No se llama «selector de producto» porque ese ya existe: elige entre los productos de la empresa.

**Lo que comparten los dos menús** *(decidido por el dueño del producto, 2026-12-26)*

Debajo de sus propias páginas, el menú de Dojo tiene la configuración que usan las dos aplicaciones:

| En el menú de Dojo | Para qué la usa |
|---|---|
| Producto: «Temas» | Ordenan los artículos |
| Producto: «Marca» | Da el logotipo y los colores a la academia y a los certificados |
| Producto: «Identidad de clientes» | Sin ella, ningún cliente entra a la academia |
| Organización: «Productos» y «Grupos» | Una academia puede reunir varios productos |
| Organización: «Marca» | Es la que heredan los productos |
| Organización: «Personas» y «Acceso» | Ahí se dan los roles de Dojo y se define cómo entra el equipo |

- **Son las mismas páginas de Desk, con los mismos permisos.** Las ve quien ya las veía allí: el administrador del
  producto o el de la organización. Quien solo escribe artículos no ve nada nuevo.
- **Se leen en la aplicación de donde se viene,** como «Mi perfil»: el menú no cambia al abrirlas ni al recargar la página.
- **Lo que solo sirve a los tickets queda en Desk,** también «Claves de API», dentro de «Acceso»: una clave no alcanza a
  los artículos. «Tokens de acceso personal» está en los dos menús, porque un token actúa como su agente en toda la API.
- El menú de Shirase comparte lo suyo ([ADR-0173](0173-comunicados-y-estado-del-servicio.md) §9).

**La academia dentro del producto**
- El producto agrega una página con una etiqueta, `<tasuke-academy>` *(propuesto)*, que usa el mismo token y los mismos
  orígenes permitidos que el widget.
- **Se monta con `product-key` o con `group-key`**, como el widget. Con un grupo (ADR-0116) reúne los artículos y las
  rutas de sus productos, igual que «Mis consultas» reúne sus tickets. Se recorre por los alias del grupo; un artículo
  sin un alias que lleve a su tema aparece solo en el buscador y en sus rutas.
- **El nombre que ve el cliente se configura.** El del producto puede ser el de un equipo, y «Mesa de Ayuda» no dice
  mucho en un certificado. Cada producto define el «Nombre de la academia» *(propuesto)*, que va en el certificado y en
  la dirección para clientes. Sin él no se emite el primero ni se enciende la segunda.
- Va en un archivo aparte, servido por la API como el del widget (ADR-0113), para que el botón de ayuda no pese más en
  cada página.
- El panel guarda la dirección de esa página. Con ella, el enlace de una respuesta abre el artículo ahí. Sin ella, el
  agente solo puede enlazar artículos públicos.
- Al implementarla se fijó que:
  - **Se ve también con las sugerencias apagadas.** Ese ajuste es del formulario (§4); lo publicado lo lee cualquier
    cliente del producto (§2).
  - **Las secciones son los temas de primer nivel**, por nombre, o los alias del grupo, en el orden que les dio su
    administrador. De cada una se ve cuántos artículos tiene y, al abrirla, todos, separados por subtema. Una sin artículos
    no aparece.
  - **Tiene un menú propio** *(diseño elegido por el dueño del producto, 2026-12-25)*. Queda fijo junto a la página, para
    pasar de un tema a otro sin volver atrás: «Inicio», «Rutas», los temas, «Mis certificados» y «Avance de tu empresa», cada
    uno solo si hay algo que mostrar. En un teléfono se pliega arriba. El inicio empieza por el buscador y el paso que sigue;
    después van los temas y las rutas que la persona completó. En una pantalla ancha, «Avance de tu empresa» muestra la lista
    y el detalle en el lugar del menú y del buscador, y una ruta de navegación lleva de vuelta.
  - **El buscador muestra por qué está cada artículo:** bajo su título va un fragmento con las palabras buscadas en negrita.
    Es el resumen o, si alguna solo está en el texto, la línea que la dice.
  - **Un tema archivado no se muestra.** Sus artículos suben al tema activo que lo contiene. Si no queda ninguno, van en
    «Otros artículos»; en un grupo, solo los encuentra el buscador.
  - **Sin «Nombre de la academia» dice «Academia»**, y también para un grupo, que reúne varios productos.
  - **Dice siempre dónde está el cliente** («Academia › {ruta} › Paso 2», o «Academia › {tema} › {título}») y por ahí se
    vuelve. Fuera de una ruta, un artículo no tiene barra al pie: termina en una tarjeta con «¿Te sirvió?» y «Marcar como
    leído», y al lado ofrece otros del mismo tema.
  - **El botón de ayuda no tapa la barra de una ruta:** mientras la barra se ve, el botón sube sobre ella.
  - **El enlace a un artículo** es la dirección de la página con `?tasuke-article=<id>`. La etiqueta lo lee y avisa con un
    evento cuando el cliente abre otro; quien cambia la dirección es la página, no la etiqueta.
  - **La dirección de la página** la guarda el administrador del producto en Tasuke Dojo. Es `https`, sin usuario ni clave,
    y si se copió con un artículo abierto se guarda sin él. Mientras falta, la respuesta no tiene «Insertar artículo».
  - **Cada producto guarda la suya.** Una página que reúne varios, con `group-key`, se anota en cada uno de ellos.

**La dirección para clientes**
- Es opcional y sirve solo páginas públicas. Sin ella, esas páginas responden en la dirección de la instalación, que
  sigue siendo una sola (ADR-0052).
- Es una por organización. La portada lista las academias de los productos que encendieron «Academia pública», cada una
  con su nombre y su marca (ADR-0163).
- **Se define antes de emitir el primer certificado con enlace público:** un enlace ya compartido no se puede corregir.
  Si la dirección cambia, la anterior tiene que redirigir.
- Deja el contenido público en otro origen que la sesión del equipo.
- En el servicio alojado espera a que una organización pueda usar dominios propios (ADR-0030, §7).
- Al implementarla se fijó que:
  - **La define quien opera la instalación,** en `CUSTOMER_PUBLIC_URL`
    ([13](../13-instalacion/03-configuracion.md#dirección-para-clientes)): una dirección `https` con un nombre distinto del
    de la instalación. El panel no la edita. Muestra cómo empiezan los enlaces y, si falta, aconseja definirla antes de
    encender «Certificados con enlace público».
  - **Por ahora sirve las páginas de los certificados** y el logotipo que muestran. Cualquier otra ruta, también las del panel
    y el resto de `/v1`, responde ahí «Esta página no existe». La portada llega con la academia pública (§13).
  - **Un enlace compartido antes de tenerla sigue sirviendo:** empieza con la dirección de la instalación, y la API lo lleva a
    la nueva.
  - **Si cambia, la anterior redirige desde el proxy,** con su nombre DNS y su certificado TLS vigentes mientras haya enlaces
    que la usen. Las guías de instalación traen el ejemplo para Compose y para Kubernetes.

La academia pública es lo único que aparece en buscadores. Todo pasa por `/v1` y `@tasuke/sdk` (ADR-0016), así que un
producto puede construir su propia pantalla.

### 9. Un rol por aplicación

Cada persona tiene una sola cuenta y, en cada producto, **un rol en Desk y otro en Dojo**, que se otorgan por separado:

| Ejemplo | Rol en Desk | Rol en Dojo |
|---|---|---|
| Mesa de ayuda que escribe artículos | Agente | Editor |
| Otro producto, que conoce la respuesta | Ninguno aquí: atiende el suyo | Autor |
| Marketing | Ninguno: no ve tickets | Autor |
| Supervisión | Supervisor | Ninguno: solo lee lo publicado |

Los roles de Desk no cambian. Dojo tiene dos, y «Administrador del producto» vale para las dos aplicaciones:

| Acción | Autor *(propuesto)* | Editor *(propuesto)* | Admin. producto |
|---|---|---|---|
| Escribir y editar borradores | ✅ | ✅ | ✅ |
| Publicar, archivar y marcar como público | ❌ | ✅ | ✅ |
| Armar rutas, exámenes y certificados; anular un certificado | ❌ | ✅ | ✅ |
| Ver quién completó y quién aprobó | ❌ | ✅ | ✅ |
| Definir el nombre de la academia; encender sugerencias, academia pública, certificados públicos y avance por empresa | ❌ | ❌ | ✅ |
| Personalizar cómo se ven los certificados y quién los firma, en «Configuración» → «Certificado» de Dojo | ❌ | ❌ | ✅ |

- **Uno por aplicación y producto.** Dos en la misma no suman nada: Editor incluye lo que puede Autor, igual que cada
  rol de Desk incluye al anterior. Los otorga el administrador de la organización, como hoy.
- **Qué aplicación ve cada uno:** con un rol en Desk, las dos, porque todo miembro lee lo publicado y puede enlazarlo.
  Con un rol solo en Dojo, nunca Desk.
- **Quien solo usa Dojo lee del producto el nombre, los temas y la marca.** Los tickets y el resto de la configuración
  (estados, equipos, flujo) siguen pidiendo un rol en Desk.
- **Los roles de Dojo van en una lista aparte**, `knowledgeMemberships` *(propuesto)*. Hoy cualquier rol en un producto,
  incluso «Lector», alcanza para ver todos sus tickets, así que una lista única se los mostraría a quien solo escribe
  artículos. Con dos listas, ninguna regla de los tickets cambia y no hay datos que migrar.
- **«Personas»** *(propuesto)* **reemplaza a la pantalla «Agentes».** No pide elegir Desk o Dojo: muestra una línea por
  cada aplicación que la persona usa, busca por nombre y filtra por aplicación y por producto *(cambiado por el dueño del
  producto, 2026-12-25)*. Cambia de nombre porque quien solo escribe artículos no es un agente.
- **En la auditoría** (ADR-0021) quedan otorgar y quitar un rol, publicar, archivar, cambiar un alcance, y emitir o
  anular un certificado.

### 10. Datos personales

La academia suma datos nuevos de cada persona: avance, intentos, votos y certificados.

- **Ella ve todo lo suyo, y sabe quién más.** Antes de guardar su primer avance, la academia le avisa que el equipo del
  producto y su empresa pueden ver qué completó y qué aprobó.
- **Su empresa ve qué completó o aprobó, y cuándo.** Nunca sus respuestas, su nota ni los intentos que no aprobó, y solo
  de quienes hoy pertenecen a esa empresa (etapa 3):
  - Lo ve, dentro de la academia, quien el producto marca en su token con `companyScope` (ADR-0023). Es lo único que esa
    marca abre hoy en Tasuke Desk: no muestra los tickets de nadie más.
  - Cada producto lo enciende con «Las empresas ven el avance de su gente» *(propuesto)*, apagado por defecto. Así nadie
    gana ese acceso por una marca que su producto ya enviaba.
  - Al implementarlo se fijó que:
    - **Aparece quien completó o aprobó algo** de lo que hoy está publicado, también quien sigue la capacitación. A quien no
      hizo nada no se lo nombra, así que la lista no dice quién falta.
    - **Se ve por persona, o por ruta y artículo.** Son los mismos hechos: de cada ruta y de cada artículo, cuántas personas
      lo completaron, cuántas aprobaron su examen, quiénes son y cuándo. El que nadie hizo no aparece.
    - **Cuenta todo lo que hizo esa persona,** también antes de encenderlo o de llegar a esa empresa. Si cambia de empresa,
      deja de verlo la anterior desde que Tasuke Desk tiene la nueva: un token que nombra una que no está registrada no la
      cambia ([ADR-0032](0032-contactos-resolucion-y-administracion.md)).
    - **La marca vale para la empresa que nombra el token.** Si no está registrada en Tasuke Desk, no abre nada, aunque la
      persona ya tenga otra. Si el token no nombra ninguna, vale la que esa persona tiene.
    - **Nunca lleva el correo.** Si el producto no manda un nombre, o manda un correo en su lugar, la persona aparece sin él.
    - Con el token de un grupo se ve lo de cada producto activo que lo encendió.
    - Encenderlo o apagarlo queda en la auditoría; leerlo, no.
- **El panel no muestra lo que respondió cada persona en un examen.** De cada pregunta dice cuánta gente la falla, sin
  nombres.
- **Lo que leyó una persona se ve en su ficha en Contactos** *(decidido por el dueño del producto, 2026-12-25)*: lo ve
  cualquiera con un rol en Desk en ese producto, también de solo lectura, como junto a un ticket. Son los últimos diez
  artículos que abrió, cada uno con su respuesta y si lo completó. Un rol solo en Dojo, nunca. Cuánto se guarda y el borrado
  siguen siendo del administrador del producto.
- **Borrado desde la primera versión:** el administrador del producto puede eliminar todo lo que la academia guarda de
  una persona. Hace falta por la Ley 21.719 y porque Tasuke Desk todavía no sabe borrar un contacto.
- **Quien abre un artículo aparece en los Contactos de ese producto** *(decidido por el dueño del producto,
  2026-12-24)*, aunque haya entrado por el widget de un grupo y nunca abra un ticket. Así el administrador lo encuentra y
  puede borrar lo que leyó. Lo ven los agentes del producto, y su correo, solo la mesa de ayuda (ADR-0057). Borrar lo que
  leyó no lo quita de Contactos. Desde entonces es un contacto del producto como cualquier otro:
  - Si está en copia en un ticket, la mesa de ayuda ve su nombre (ADR-0127), y la respuesta que incluye la conversación
    lo nombra en lo que escribió, en vez de decir «Cliente» (ADR-0141 §5).
  - Un agente que lo ve lo puede seguir (ADR-0140).
  - Para vincularlo a una empresa sigue haciendo falta un token del producto o un ticket en él (ADR-0032).
  - Al eliminar ese producto, su ficha se elimina con él si ningún otro producto lo conoce y no tiene tickets (ADR-0115
    §3). Si vuelve a entrar por el grupo, se crea otra.
- **Lo que completó lo ven los editores del producto**, con su nombre, su empresa, el día y el certificado que abrió. El
  aviso está junto a «Marcar como leído», antes de pulsarlo, y en cada examen. Borrar lo que se guarda de una persona borra
  también su avance y sus certificados. Completar algo o hacer un examen no es un evento, porque ni el outbox ni la
  auditoría se borran con los datos de una persona.
- **Lo que leyó antes de un ticket se borra a los 12 meses** *(decidido por el dueño del producto, 2026-12-24)*. En la
  etapa 1 el aviso va bajo las sugerencias, antes de abrir un artículo: dice que el equipo de soporte puede verlo. Lo que
  abre en la academia se guarda por el mismo tiempo, y el aviso está al pie de su menú y arriba de cada artículo. En un
  teléfono, donde el menú está plegado, también está en el inicio.
- **Los intentos se borran a los 12 meses** *(propuesto)*. El avance y los certificados quedan hasta que se pida
  borrarlos. Al implementarlos se fijó que de cada uno queda el día, cuántas acertó y cuáles falló, nunca qué respondió.
- **Eventos, registros y auditoría** llevan ids y hechos; nunca nombres, respuestas ni texto buscado.
- **Los videos no suman terceros:** salen del almacén de la instalación.
- **Sin correos al cliente** en la primera versión: un aviso nuevo exigiría ampliar la regla de oro 1.

Ninguna regla de oro cambia.

### 11. Un contexto aparte, en el mismo repositorio

- **En el panel, Dojo es una sección con su propio menú** (§8), no otro despliegue. ADR-0015 dejó fuera el backoffice porque
  opera sobre datos y sistemas de cada producto. La academia usa los de Tasuke Desk: clientes, temas, marca y widget.
- El contexto `knowledge` *(propuesto)* tiene artículos, rutas, exámenes, avance y certificados. **Ni importa
  `ticketing` ni `ticketing` lo importa.** El panel junta las dos cosas en la pantalla del ticket.
- Pide por puertos los temas, la marca y los grupos a `products`, y la persona a `contacts`.
- **Una regla de lint comprueba ese límite.** Hoy está escrita en la guía del monorepo, pero `eslint.config.mjs` solo
  separa capas, no contextos. Este contexto sería el primero con la regla aplicada.
- **La búsqueda tiene su propio puerto**, `ArticleSearch`. `TicketSearch` conoce los filtros y permisos de los tickets, así
  que no se reutiliza. *(Aprobado por el dueño del producto, 2026-12-24)* Las sugerencias y el buscador de la academia se
  resuelven en la memoria de la API, sin índice. Este punto preveía uno, con el motor que eligió la organización
  (ADR-0082), y cambió por tres razones:
  - Alcanza: son hasta 1000 artículos por producto y, con todos en su largo máximo, una búsqueda tarda entre 1 y 20 ms. La
    primera después de arrancar la API tarda más, porque lee los textos. Un grupo cuyos productos sumen bastante más que
    eso los volvería a leer en cada búsqueda.
  - Lo que un cliente busca nunca llega a la base de datos, que puede dejar en su registro una consulta lenta con sus
    palabras.
  - No hay nada que crear ni reparar en cada instalación. Si una crece más que eso, un motor entra detrás del mismo puerto.
- **Una plataforma aparte no trae independencia todavía:** la academia necesita la identidad del cliente, los productos,
  los temas, la marca, el SDK y las versiones de Tasuke Desk. Convendría separarla si se ofrece sin Desk, o si tiene un
  equipo con su propio ritmo de versiones. Con el límite comprobado, se puede extraer.
- **El CI puede separarse por ese límite:** una pull request que solo toca la academia corre sus pruebas y un arranque
  de la API. En `main` corre todo.

### 12. Qué cambia de ADR-0169

| ADR-0169 (Propuesta) | Con este ADR |
|---|---|
| El conocimiento llega de Notion y de los productos (§2) | Se escribe en Tasuke Desk: sin conexión a Notion, sin envíos de productos ni `knowledge:write` en la primera versión |
| Alguien aprueba cada elemento (§2) | Publicar es aprobar: el asistente usa solo artículos publicados y vigentes |
| Modo «Sugerencias» (§1) | Es el §4 de este ADR |
| Etapas 0 y 1 (§10) | Las reemplaza la etapa 1 de este ADR |

El resto de ADR-0169 (citas, datos, límites, paso a una persona y reglas de oro) queda igual.

### 13. Etapas

| Etapa | Entrega | Condición para seguir |
|---|---|---|
| 1. Artículos y sugerencias | Tasuke Dojo en el panel, con el selector y sus roles; editor con texto e imágenes, vigencia, búsqueda y sugerencias en el formulario | Un producto con 20 artículos vigentes *(propuesto)*, y clientes que los abren y responden «Sí» |
| 2. Academia | `<tasuke-academy>`, «Insertar artículo», videos, rutas, avance, examen, dirección para clientes, certificado y su enlace público | Un producto con una ruta en uso |
| 3. Avance por empresa | Lo que ve quien sigue la capacitación de su empresa (§10) | Una empresa que lo use |
| 4. Academia pública | Lectura sin cuenta y presencia en buscadores | Un producto que la pida |
| 5. Asistente con IA | ADR-0169, si se acepta | La evaluación de su §8 |

Cada etapa sirve sola. Si la 1 muestra que las sugerencias no ayudan, la 2 sigue teniendo sentido como academia.

**Se empieza por la mesa de ayuda**
- **Es el producto al que llega todo lo que piden los clientes.** Lo demás sigue por dentro, en derivaciones y
  solicitudes internas (ADR-0110) en las que el cliente no participa. Los otros productos no necesitan una academia para
  empezar.
- **Los primeros artículos se eligen por tema:** los que más se repiten y se contestan con una explicación. Si la
  respuesta necesita que otro equipo haga algo, un artículo no evita el ticket.
- **Escribe quien conoce la respuesta, aunque sea de otro equipo.** Como todo le llega, la mesa de ayuda puede no tener
  tiempo para escribir. Con el rol de Autor, alguien de otro producto deja el borrador sin tener acceso a los tickets.
- **Una persona de la mesa de ayuda, como Editor,** lo revisa, lo publica y renueva su vigencia.

## Consecuencias

**A favor**
- Una respuesta se escribe una vez y sirve en el widget, en la academia y en la respuesta del agente.
- El cliente aprende dentro del producto, con la cuenta que ya tiene.
- El asistente de ADR-0169 parte de contenido propio y revisado, sin dos integraciones que mantener.
- La mesa ve qué temas generan tickets y no tienen un artículo (§4).
- Cambiar de nube, o pasar al almacenamiento propio, no toca los artículos (§1).

**En contra**
- A quien usa las dos aplicaciones hay que darle dos roles.
- Mantener artículos es trabajo continuo. Sin alguien a cargo vencen, y las sugerencias se apagan solas.
- Tasuke Desk deja de ser solo una mesa de ayuda: suma un contexto, un segundo archivo para los productos y pantallas.
- Desk y Dojo se publican juntas, y una caída puede afectar a las dos.
- Quien quiera la dirección para clientes suma un nombre DNS y su certificado TLS a la instalación.
- Guarda datos personales nuevos, que hay que poder entregar y borrar.
- Quien no tiene cuenta en el producto no puede hacer un examen.
- En un grupo, dos productos pueden explicar lo mismo de forma distinta, y el cliente ve las dos explicaciones.
- Saber que su empresa lo ve puede frenar a alguien de dar un examen. Por eso ve lo aprobado, no los intentos.

**En contra, por los videos**
- La dirección temporal de un video se puede reenviar mientras dura (§1).
- Quien sube un video espera con la pestaña abierta: al ritmo de la prueba, unos 4 minutos para uno de 6 en 1080p y unos
  17 si está en 4K (§1).
- El cliente ve hasta 1080p, y el cambio de calidad hace una pausa. Un cambio sin pausa pide partir el video en
  segmentos y firmar cada uno; se puede sumar después.
- Los videos se pagan por lo que se miran. Con los [precios de AWS](https://aws.amazon.com/s3/pricing/) en `us-east-1`
  (2026-12-24), guardar 100 videos de 6 minutos en sus tres versiones cuesta unos USD 0,90 al mes, y mirar uno completo
  1.000 veces, unos USD 20 en 1080p y USD 10 en 720p.
- Un producto con una política de seguridad de contenido estricta tiene que permitir la dirección del almacén; si no lo
  hace, el video abre en otra pestaña.

**Lo que quedaba por comprobar en la etapa 2**
- **Pendiente, la vista previa de LinkedIn:** que la arma con una página que pide no aparecer en buscadores. Solo se puede
  probar con la dirección pública funcionando.
- **En parte, la conversión en otros navegadores.** Chrome en Linux convirtió un video de 30 minutos, a un cuadro por segundo.
  No puede crear audio AAC, el más común en un MP4; el que ya viene en AAC se copia sin convertir. Firefox en Linux no
  puede escribir H.264, y el editor lo dice. Faltan Safari, Firefox en Windows y en macOS, y un video de 30 minutos a 30
  cuadros por segundo.
- **Comprobado en las pruebas, que un video sigue cuando vence su dirección:** el reproductor pide otra y continúa. En S3 la
  firma el rol temporal del pod, así que
  [vence con él](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) aunque se pida más, y la API
  informa el vencimiento que llega antes.

## Alternativas consideradas

- **Una plataforma aparte, con sus cuentas, su base de datos y su repositorio.** Descartada por ahora (§11): habría que
  duplicar identidad, marca, permisos y versiones antes de tener un solo artículo. Chatwoot y Zammad tienen sus
  artículos en el repositorio de la mesa.
- **Que el equipo entre a Dojo por una dirección propia, `academy.…` o `dojo.…`.** Descartada: la sesión del panel vale
  solo en su dirección, así que habría dos inicios de sesión, y toda instalación necesitaría un segundo nombre, que
  ADR-0052 quitó a propósito. Atlassian también usa una dirección con una ruta por aplicación.
- **Otros nombres para la aplicación.** «Academy» se entiende sin explicación, pero es genérico y se confunde con la
  academia del cliente. Los demás ya se usan en el mismo rubro: «Sensei» es la
  [plataforma de cursos](https://wordpress.org/plugins/sensei-lms/) de Automattic, «Tebiki» es un producto japonés de
  [manuales en video](https://tebiki.jp/) y «Manabi» se confunde con
  [Manabie](https://apps.apple.com/vn/app/manabie-learner/id1584861765).
- **Traer los artículos de Notion.** Descartada: compartir una página comparte sus subpáginas, así que un descuido
  expone documentación interna. Copiar y pegar desde Notion alcanza para empezar.
- **Una academia por grupo de productos.** Descartada: los temas, los roles y el responsable son de un producto, y un
  producto puede estar en varios grupos, así que habría que copiar cada artículo. El grupo solo reúne lo que ya tienen
  sus productos.
- **Artículos solo para algunos clientes, por plan o por empresa.** Descartada en la primera versión: hoy no hay un
  caso, y el filtro tendría que respetarse en el buscador, las sugerencias, las rutas, los exámenes y los enlaces. Puede
  hacer falta más adelante (en Jira Service Management ese pedido lleva 229 votos desde 2019). Las etiquetas de empresa
  por producto (ADR-0091) servirían para eso sin tocar los artículos ya escritos.
- **Bases de datos y edición simultánea, como Notion.** Descartadas: son lo más caro de construir, y lo que se necesita
  (ordenar por tema, ruta, estado y vencimiento) se resuelve con campos fijos.
- **Que el cliente entre con su cuenta en `academy.…`, en lugar de la etiqueta.** Descartada para empezar: Tasuke Desk
  no tiene ingreso para clientes. Más adelante el producto podría abrirla con un pase firmado, con su propio ADR.
- **Reutilizar los roles de la mesa.** Descartada: quien solo escribe artículos vería todos los tickets del producto
  (§9).
- **Roles combinados, como «Agente y editor».** Descartada: para cubrir las mezclas harían falta 12 roles en lugar de 6,
  y cada rol nuevo en una aplicación multiplicaría los de la otra.
  [Zendesk](https://support.zendesk.com/hc/en-us/articles/4408832171034) y
  [Atlassian](https://support.atlassian.com/user-management/docs/give-users-access-to-products/) también dan el rol por
  aplicación.
- **Enlazar los videos desde YouTube o Vimeo.** Descartada: el dueño del producto prefiere guardarlos en el almacén de
  la instalación. Además, un video «no listado» lo ve cualquiera que tenga el enlace, y el reproductor le da la
  dirección IP del cliente a un tercero.
- **Subir el video como está, con un límite de peso.** Descartada: sin conversión, el cliente baja el mismo archivo que
  se subió. Con la calidad que [recomienda YouTube](https://support.google.com/youtube/answer/1722171) para subir, 6
  minutos pesan unos 380 MB en 1080p y de 1,6 a 2 GB en 4K, que se corta con menos de 35 Mbps.
- **Convertir los videos en un servidor.** Descartada para empezar: uno propio suma un servicio a cada instalación o les
  quita procesador a los tickets. [El de AWS](https://aws.amazon.com/mediaconvert/pricing/) cuesta centavos por video,
  pero deja fuera a las demás instalaciones.
- **Pasar los videos por la API, como los adjuntos.** Descartada como único camino: cada subida ocupa su memoria entera
  (ADR-0162, §4), y la descarga no admite pedidos parciales, así que no se podría adelantar un video (ADR-0123). Un
  adaptador que guarde en el disco del servidor tendría que resolver las dos cosas.
- **Contratar una academia (Docebo, LearnUpon).** Descartada: el widget no podría sugerir sus artículos de forma nativa,
  y sumaría otro tercero con datos de los clientes.

## Fuera de alcance

- Artículos internos, comentarios y traducciones.
- Artículos solo para algunas empresas o planes.
- Adaptadores de video para otras nubes o para el disco del servidor, y videos en 4K.
- Vencimiento del certificado, clases en vivo, tareas que corrige una persona y contenido SCORM.
- Avisos por correo, e ingreso con cuenta en la dirección para clientes.

## Preguntas abiertas

Ninguna. El dueño del producto las resolvió el 2026-12-24; sus respuestas están en el encabezado.
