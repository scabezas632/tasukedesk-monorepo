# ADR-0116: Grupos de productos en el widget

- Estado: Aceptada (2026-11-17)
- Implementación: Parcial (la API ya tiene los grupos, su identidad de cliente, sus miembros, sus alias y su apariencia,
  la apariencia pública del widget del grupo con sus logos, la autenticación del cliente con `group-key`, abrir un
  ticket eligiendo un alias, «Mis consultas» del grupo, los campos del grupo y del alias en el ticket, su herencia al
  mover, al dividir y en el ticket de seguimiento, mover y dividir dentro del grupo, el borrado de los alias al eliminar
  un tema o un producto y los filtros de los informes; faltan la condición de alias en las automatizaciones, las
  pantallas del panel de administración, el widget con `group-key` y la documentación funcional)
- Decisiones del dueño del producto: 2026-11-17. Decidió que el administrador de la organización cree **grupos de
  productos** con su propia identidad de cliente y su propia apariencia; que la pertenencia al grupo sea lo único que
  decide qué productos ofrece; que un producto pueda estar en varios grupos; que «Mis consultas» muestre los tickets
  de todos los productos del grupo, y que el cliente nunca vea nombres de productos, sino **alias** que apuntan a un
  producto y a un tema de nivel 1. El mismo día resolvió las preguntas abiertas: el número del ticket se muestra tal
  cual, con el prefijo del producto (§12); el ticket guarda el grupo por el que entró (`groupId`) y el alias, y los
  hereda el ticket nuevo de un movimiento o de una división (§8, §13); mover y dividir un ticket de un grupo solo puede
  llevarlo a productos de ese grupo (§13); el alias es una condición más de las automatizaciones (§14); los informes
  del producto se filtran por grupo y por alias (§15), y la forma de la API: el mismo `<tasuke-widget>` con un
  atributo `group-key`, las rutas del cliente de siempre y una ruta nueva para los alias (§2, §9).
- Fecha: 2026-11-17
- Modifica: [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (el widget también se monta con
  la clave de un grupo, cuyo emisor verifica el token),
  [ADR-0030](0030-workspace-multi-tenant.md) (§3 y §6: el directorio global guarda también el emisor de cada grupo, y
  la organización se deduce también de la clave del grupo),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) («Clave del widget y emisor por producto»: un emisor
  pertenece a un producto **o** a un grupo; el contacto se resuelve también por `(groupId, sub)`),
  [ADR-0044](0044-origenes-permitidos-del-widget.md) (orígenes permitidos también por grupo),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (§2: el alias como condición de las reglas),
  [ADR-0089](0089-metricas-csat-en-analytics-y-visibilidad-del-informe.md) (§1: los eventos de la encuesta y la
  proyección de CSAT llevan el grupo y el alias del ticket, y el informe y su desglose se filtran por ellos),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (§2, §4 y §10: el ticket nuevo hereda el grupo y el alias, y el
  destino de un ticket de un grupo debe ser un producto de ese grupo),
  [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (punto 22: un grupo hereda la apariencia de
  la organización como un producto),
  [ADR-0114](0114-tiempo-en-cada-estado.md) (el informe de tiempo en cada estado se filtra por grupo y por alias) y
  [ADR-0115](0115-eliminar-productos-y-temas-sin-tickets.md) (§2 y §3: los alias cuentan como uso de un tema y se
  borran con el tema o el producto)
- Relacionada con: [ADR-0018](0018-triage-y-numeracion.md) (número humano con el prefijo del producto),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (un equipo de nivel 1 por producto),
  [ADR-0042](0042-temas-jerarquicos.md) (árbol de temas de hasta tres niveles),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (el acuse de recibo lleva el número del ticket),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas a otro producto, sin cambios), las
  reglas de oro 1, 2, 7, 9 y 10

## Contexto

Hoy un widget sirve a **un** producto:

- **Identidad.** El atributo y la cabecera `product-key` nombran el producto (ADR-0023, ADR-0032). El token del
  cliente no lleva el producto: se verifica solo con las claves y el emisor configurados en ese producto
  (`CustomerIdentity`: `issuer`, `jwksUri` o `publicKeys`, `algorithms`, `allowedOrigins`;
  `apps/api/src/products/domain/customer-identity.ts`). Un emisor pertenece a un solo producto (índice único parcial,
  ADR-0032) y es único en toda la instalación (ADR-0030 §6). Los orígenes permitidos son del producto (ADR-0044).
- **Contactos.** Son de la organización y se comparten entre sus productos (ADR-0030 §6). El `ContactResolver` busca
  por identidad externa `(productId, sub)`, luego por correo y luego por el dominio de la empresa (ADR-0032).
- **Temas.** Cada producto tiene un `TopicTree` de hasta tres niveles (`MAX_TOPIC_DEPTH = 3`, ADR-0042); cualquier
  nodo es un tema válido y los nombres son únicos entre hermanos. El widget ya muestra selectores encadenados («Tema»,
  «Subtema de «X»») con `GET /v1/me/topics`. Un tema nunca enruta a un equipo: `OpenTicket` asigna siempre el equipo
  de nivel 1 del producto (`ownerTeamId`, ADR-0025).
- **Apariencia.** La organización tiene su apariencia del widget y cada producto la hereda opción por opción
  (ADR-0107, punto 22).
- **Productos inactivos.** No abren tickets ni autentican clientes (ADR-0115 §4).
- **Canal.** El ticket guarda su fuente (`TicketSource`: `WEB`, `EMAIL`, `API` o `INTERNAL`;
  `apps/api/src/ticketing/domain/ticket-vocabulary.ts:30`), que distingue el widget del correo, pero no por qué widget
  ni con qué alias entró.

Una organización con varios productos de cara al mismo cliente (iBuilder: Mesa de Ayuda, Implementación,
Facturaciones) necesita **un solo** widget en su aplicación. El cliente no sabe qué producto atiende cada tipo de
solicitud y no debería tener que saberlo: elige qué necesita, y Tasuke Desk abre el ticket en el producto que
corresponde.

## Decisión

1. **Grupo de productos.** El administrador de la organización (`TENANT_ADMIN`, el mismo rol que crea, desactiva y
   elimina productos, ADR-0115) crea **grupos de productos** a nivel de organización. Cada grupo tiene su propia
   identidad de cliente, con la misma forma que la de un producto: emisor, URL de JWKS o claves públicas, algoritmos
   permitidos y orígenes permitidos. El emisor de un grupo es único en toda la instalación y nunca coincide con el de
   un producto ni con el de otro grupo; `tasuke` sigue reservado (`RESERVED_CUSTOMER_ISSUER`).
2. **Montaje y verificación.** El widget de un grupo es el mismo elemento `<tasuke-widget>`, montado con un atributo
   nuevo, `group-key`, en lugar de `product-key`. Las peticiones llevan la cabecera `group-key`, con el mismo nombre que
   el atributo, como hoy `product-key` (`apps/api/src/contacts/infrastructure/http/widget-key.headers.ts`). Los dos
   atributos son excluyentes: un widget con los dos es un error de configuración y no envía ninguna petición; una
   petición con las dos cabeceras recibe el mismo 401 genérico que cualquier fallo de autenticación del cliente. El
   token se verifica solo con las claves y el emisor del grupo, con las mismas reglas que hoy (audiencia
   `tasuke-contact`, algoritmos asimétricos, vigencia máxima de 15 minutos), y el actor del cliente queda acotado al
   grupo. El widget de un producto con `product-key` sigue funcionando sin cambios.
3. **Contacto del grupo.** El contacto sigue siendo de la organización. Su identidad externa en un grupo es
   `(groupId, sub)`, al lado de las `(productId, sub)` actuales; el resto de la cadena (correo, dominio de la empresa)
   no cambia, así que la misma persona que entra por el widget de un producto y por el de un grupo es un solo
   contacto si comparte el correo.
4. **La pertenencia decide qué se ofrece.** Un grupo ofrece exactamente los productos que tiene como miembros; no hay
   una casilla «disponible en el widget» por producto. Un producto puede pertenecer a varios grupos.
5. **Apariencia del grupo.** Un grupo tiene su propia apariencia del widget y la hereda de la organización opción por
   opción, con la misma mecánica que un producto (ADR-0107, punto 22): lo que define el anfitrión, luego el valor del
   grupo, luego el de la organización. El endpoint público (`GET /v1/widget/appearance`) devuelve la apariencia ya
   resuelta del grupo cuando la petición trae `group-key`.
6. **Alias.** El cliente nunca ve nombres de productos. El primer selector del widget de un grupo muestra **alias**:
   - cada alias apunta a **un** producto del grupo y a **un** tema de nivel 1 de ese producto;
   - su etiqueta es por defecto el nombre del tema y se puede cambiar; es única dentro del grupo;
   - el administrador ordena los alias del grupo, y el widget los muestra en ese orden.
7. **Elegir el resto del tema.** Tras elegir un alias, el cliente elige los niveles 2 y 3 con los selectores
   encadenados actuales, limitados a los temas activos bajo el tema de nivel 1 del alias. Si ese tema no tiene hijos,
   el ticket queda en él.
8. **Dónde se abre el ticket y qué guarda.** El ticket se abre en el producto del alias, con su equipo de nivel 1 como
   dueño (ADR-0025), y guarda, además del producto y el tema:
   - el **grupo** por el que entró (`groupId`), solo en su documento de la base de datos: ninguna interfaz lo muestra,
     ni el widget, ni el panel, ni las integraciones. Sirve para acotar los movimientos (§13), las reglas (§14) y los
     informes (§15);
   - el **alias** (`aliasId` y la etiqueta al crearlo). La etiqueta guardada es la que el cliente ve en «Mis
     consultas» y en la confirmación; el panel también la muestra a los agentes.

   Los tickets que no entran por un grupo (correo, widget de un producto, API, solicitudes internas) tienen `groupId`,
   `aliasId` y la etiqueta en `null`. Los tickets existentes también: los campos son opcionales y la lectura trata su
   ausencia como `null`, así que no hace falta una migración (staging y producción ya tienen datos).
9. **Rutas del cliente.** El widget de un grupo usa las mismas rutas del cliente que el de un producto
   (docs/04-casos-de-uso.md, docs/09-autenticacion.md), con la cabecera `group-key` en lugar de `product-key`, más una
   ruta nueva:
   - **`GET /v1/me/aliases`** (nueva): los alias que el grupo ofrece, en el orden del administrador, y bajo cada uno el
     subárbol de temas activos de su tema de nivel 1, con la misma forma que `GET /v1/me/topics` (`id`, `name`,
     `parentTopicId`, `depth`; nunca el producto). Cada alias dice solo su `id` y su etiqueta. Responde CORS como las
     demás rutas del cliente (ADR-0044). Con `product-key`, o sin credenciales de cliente, 401.
   - **`POST /v1/tickets`**: con `group-key`, el cuerpo trae un `aliasId` obligatorio; el producto y el tema de nivel 1
     salen del alias, nunca de la clave. El `topicId` opcional debe ser un tema activo del subárbol de ese tema de nivel
     1; si no, 422 `TOPIC_NOT_AVAILABLE`, como al abrir un ticket hoy. Sin `topicId`, el ticket queda en el tema de
     nivel 1 del alias. Un `aliasId` que el grupo no ofrece (de otro grupo, desconocido o no disponible, §10) es 422
     (nombre indicativo: `ALIAS_NOT_AVAILABLE`). Con `product-key`, la ruta no cambia y un `aliasId` es 422.
   - **«Mis consultas»** (`GET /v1/me/tickets`, `GET /v1/tickets/{id}` y `POST /v1/tickets/{id}/messages`): con
     `group-key` muestran y aceptan los tickets del contacto de todos los productos que son miembros del grupo, más los
     que tienen el `groupId` del grupo aunque su producto haya salido de él después (decidido por el dueño del producto,
     2026-11-17: un cambio de miembros no esconde los tickets que el cliente abrió por el grupo).
   - **`GET /v1/me/topics`** sigue siendo del widget de un producto; el widget de un grupo no la usa y, con `group-key`,
     responde 422 con un código propio (nombre indicativo: `TOPICS_REQUIRE_PRODUCT_KEY`) cuyo detalle indica usar
     `GET /v1/me/aliases`, así no hay dos formas de leer los temas de un grupo (decidido por el dueño del producto,
     2026-11-17).
10. **Alias no disponibles y cambios del grupo (decidido por el dueño del producto, 2026-11-17).**
    - Un alias cuyo producto está inactivo (ADR-0115 §4) o cuyo tema de nivel 1 está archivado (ADR-0042) **no se
      ofrece**, pero se conserva y vuelve a ofrecerse al reactivar el producto o restaurar el tema. El panel lo marca
      como no disponible.
    - Quitar un producto del grupo borra sus alias en ese grupo; el diálogo lo avisa. Los tickets que ya entraron por
      el grupo conservan su `groupId`, su `aliasId` y la etiqueta guardada.
    - Eliminar un tema (ADR-0115 §2) borra los alias que apuntan a él en la misma transacción, y
      `GET /v1/topics/:topicId/usages` los lista. Eliminar un producto (ADR-0115 §3) lo quita de sus grupos y borra sus
      alias.
11. **Reglas de oro intactas.** El grupo es solo una forma de entrar: el ticket es de un producto y todo lo demás
    (responder solo con `ReplyToCustomer`, visibilidad `PUBLIC`/`INTERNAL`, datos personales mínimos en las
    integraciones) se aplica como hoy. La autorización sigue en los casos de uso: el guard solo autentica y produce el
    `ActorRef` del contacto con el grupo, y la política de acceso permite al contacto ver un ticket propio solo si es
    del grupo de la petición, según §9.
12. **Número del ticket.** El widget del grupo muestra el número del ticket tal cual, con el prefijo del producto
    (ADR-0018). Es la referencia que comparten el cliente y el agente, y ya llega al cliente por correo en el acuse de
    recibo (`{{ticket.number}}`, ADR-0050).
13. **Mover y dividir un ticket de un grupo (ADR-0095).**
    - **Herencia.** El ticket nuevo de un movimiento (ADR-0095 §4) o de una división, en el mismo producto o en otro
      (ADR-0035 §5, ADR-0095 §10), hereda el `groupId`, el `aliasId` y la etiqueta guardada del ticket de origen. El
      alias queda como registro de por dónde entró el caso, aunque apunte a otro producto, y el cliente sigue viendo esa
      etiqueta en «Mis consultas».
      El ticket de seguimiento que abre un mensaje del cliente en un ticket cerrado (ADR-0035 §2) también hereda el
      grupo, el alias y la etiqueta del ticket original, así que el cliente del grupo lo sigue viendo aunque el producto
      salga del grupo (decidido por el dueño del producto, 2026-11-18).
    - **Destino acotado.** Un ticket con `groupId` solo se mueve, o se divide hacia otro producto, a un producto que es
      miembro de **ese** grupo en ese momento: el del `groupId` del ticket, no cualquier grupo del producto de origen,
      porque un producto puede estar en varios. Si no, 409 (nombre indicativo: `PRODUCT_NOT_IN_TICKET_GROUP`), sin
      escribir nada y sin repetir valores de la entrada, después del 404 y el 403 de ADR-0095 §2. El panel ofrece en
      «Mover a otro producto» y en «Dividir» solo los destinos permitidos, sin nombrar el grupo, con una nota breve
      (clave de i18n) que explica que el ticket entró por un portal, que solo puede ir a los productos de ese portal y
      que para otro producto se usa una solicitud interna (decidido por el dueño del producto, 2026-11-17). La división en el mismo
      producto no cambia.
    - **Sin grupo, como hoy.** Un ticket con `groupId` nulo (correo, widget de un producto, API) se mueve y se divide
      como hoy.
    - **Fuera del alcance.** Las derivaciones (`Escalation`) y las solicitudes internas a otro producto (ADR-0110; por
      ejemplo, Implementación le pide a Tecnología que corrija una carga de Excel) no cambian: no miran el grupo. Si el
      producto correcto está fuera del grupo, el agente abre una solicitud interna.
    - **Un producto que sale del grupo** (decidido por el dueño del producto, 2026-11-17): sus tickets
      conservan el `groupId`. Desde entonces ya no es un destino de los tickets de ese grupo, y sus propios tickets del
      grupo solo pueden moverse a los miembros actuales.
14. **Automatizaciones (ADR-0085).** El alias es una condición más de las reglas, al lado del tema (ADR-0085 §2): «el
    ticket entró con el alias X», por su id y nunca por su etiqueta. Como cada alias es de un solo grupo, la condición
    también distingue el grupo. Las reglas son de cada producto (ADR-0085), así que la condición ofrece solo los alias que
    apuntan al producto de la regla, en todos sus grupos (decidido por el dueño del producto, 2026-11-17): el
    `PRODUCT_ADMIN` depende solo de lo suyo, y un ticket movido desde otro producto se reconoce por su tema nuevo.
    - ADR-0085 no define qué pasa con una condición por un tema archivado o eliminado; lo define ADR-0115 §2 para la
      eliminación: la regla pierde la condición y se pausa (`enabled: false`), y el diálogo lo avisa. El alias se
      comporta igual: borrarlo (a mano, al quitar su producto del grupo o al eliminar su tema o su producto, §10) quita
      la condición de las reglas en la misma transacción y las pausa; el diálogo las lista.
    - Un alias **no disponible** (§10) se conserva, y la condición sigue valiendo para los tickets que lo tienen, como
      la de un tema archivado, que los tickets siguen nombrando.
15. **Informes.** Los informes del producto se filtran también por grupo y por alias, en este mismo ADR: el
    informe de satisfacción y su desglose (ADR-0086 §7, ADR-0089 §1, que ya desglosa por tema y por canal) y el de tiempo
    en cada estado (ADR-0114). El filtro por grupo deja los tickets con ese `groupId`; el filtro por alias, los que
    tienen ese `aliasId`. El canal (`TicketSource`) sigue diciendo si el ticket vino del widget o del correo; el grupo y
    el alias dicen por qué widget y con qué elección. Los eventos que alimentan las proyecciones de `analytics` llevan
    el `groupId` y el `aliasId` del ticket (ids, nunca etiquetas), y las filas anteriores quedan sin grupo ni alias,
    como pasó con el tema en ADR-0089. El panel nombra el grupo solo en el filtro de los informes, que es de los
    agentes.

**Ejemplo (iBuilder).** Un grupo con Mesa de Ayuda, Implementación y Facturaciones ofrece los alias «Anomalía en el
sistema», «Apoyo en la configuración del proyecto» y «Asesoría o Capacitación» (Mesa de Ayuda); «Nueva Obra»
(Implementación); «Baja de Proyecto», «Solicitud de Gabinete» y «Cotización de Producto» (Facturaciones). Un cliente
elige «Anomalía en el sistema» › «Academia» › «No se ven los videos/preguntas», y el ticket se abre en Mesa de Ayuda con
ese tema de nivel 3, el alias «Anomalía en el sistema» y el `groupId` del grupo. Si la mesa de ayuda lo mueve a
Implementación, el ticket nuevo conserva el alias y el grupo; no puede moverlo a un producto fuera del grupo, y para
pedirle algo a Tecnología abre una solicitud interna.

## Alternativas consideradas

- **Una casilla «disponible en el widget» por producto:** descartada por el dueño del producto; la pertenencia al
  grupo ya expresa lo mismo y una segunda fuente de verdad se desalinea.
- **Mostrar los productos como primer selector:** expone la organización interna, que el cliente no conoce; los alias
  permiten nombrar lo que el cliente necesita y repartir los temas de nivel 1 de un producto entre varios alias.
- **Compartir el emisor de un producto con el grupo:** rompe la regla de un emisor por dueño (ADR-0032): un token del
  widget del producto abriría tickets en los otros productos del grupo.
- **Enrutar por tema dentro de un solo producto:** contradice ADR-0025 (los temas nunca enrutan) y obliga a fusionar
  catálogos de estados, flujos y SLA de productos distintos.
- **Ocultar el prefijo del producto en el número que ve el cliente:** descartada por el dueño del producto; el número
  es la referencia común con el agente y ya llega por correo con el prefijo (ADR-0050).
- **Rutas propias para el widget de un grupo:** duplican el contrato del cliente; basta con la cabecera `group-key` en
  las rutas actuales y una sola ruta nueva para los alias.
- **Deducir el grupo del producto del ticket en lugar de guardarlo:** un producto puede estar en varios grupos, así que
  no diría por cuál entró el cliente ni a qué productos se puede mover el ticket.

## Consecuencias

- Una colección nueva para los grupos (miembros, identidad de cliente, apariencia y alias). El ticket gana campos
  opcionales (`groupId`, `aliasId` y la etiqueta del alias); los tickets existentes quedan con `null` y no hace falta
  migrar datos.
- El `ActorRef` de tipo `CONTACT` hoy lleva `productId`; el de un grupo necesita `groupId`, y crear un ticket elige el
  producto desde el alias, no desde el token.
- El índice de «Mis consultas» `{ contactId, productId, createdAt, _id }` sirve con varios productos solo con una
  consulta por producto o un índice nuevo por contacto; se decide al implementar.
- El número humano lleva el prefijo del producto (ADR-0018, ADR-0030 §5), así que el cliente puede inferir que hay
  productos distintos aunque no vea sus nombres; se acepta (§12).
- Cambiar la etiqueta de un alias no cambia la que guardaron los tickets ya creados.
- `MoveTicketToProduct` y `SplitTicket` (ADR-0095) suman una comprobación del destino contra los miembros del grupo del
  ticket; las derivaciones y las solicitudes internas no cambian.
- Un ticket movido o dividido hacia otro producto conserva un alias que apunta al producto de origen. Las reglas del
  destino, que solo ofrecen los alias de su producto (§14), no lo reconocen por alias; pueden condicionarse por tema.
- Las reglas de automatización y el uso de un tema (`GET /v1/topics/:topicId/usages`) cuentan también los alias; borrar
  un alias pausa las reglas que lo nombran, como borrar un tema (ADR-0115 §2).
- Los eventos que alimentan `analytics` ganan dos campos opcionales; los informes ya calculados antes no tienen grupo ni
  alias.
- El SDK y el widget suman `group-key`, `GET /v1/me/aliases` y el `aliasId` de `POST /v1/tickets`; el contrato OpenAPI
  se regenera.

## Preguntas abiertas

Ninguna del dueño del producto: el 2026-11-17 decidió también los puntos que el borrador proponía como valores por
defecto (§9, §10, §13, §14). Solo los nombres de error indicativos se confirman al implementar.
