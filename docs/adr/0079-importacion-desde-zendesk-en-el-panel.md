# ADR-0079: Importación desde Zendesk en el panel

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión del 2026-10-23: las cuatro preguntas abiertas y la aceptación del
  ADR; ver «Preguntas abiertas»)
- Fecha: 2026-10-23
- Modifica a: [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) («Fuera de alcance»: la pantalla de importación en el
  panel deja de estar fuera; el comando `import zendesk` se mantiene y pasa a usar el mismo motor)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (scheduler), [ADR-0017](0017-roles-y-permisos.md) (roles),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría), [ADR-0030](0030-workspace-multi-tenant.md)
  (organizaciones y panel gestionado), [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§4 secretos
  sellados), [ADR-0048](0048-canal-de-correo.md) (casillas), [ADR-0052](0052-instalacion-sin-friccion.md) (instalación),
  [12](../12-modelo-de-producto.md) (los importadores son núcleo libre)

## Contexto
ADR-0078 dejó la importación desde Zendesk como un comando que corre quien opera la instalación. Sirve para una migración
única en una instalación propia, pero no para que una organización se mude sola, y no existe en el panel gestionado, donde
la organización no tiene acceso a la línea de comandos. Lo que hay hoy (2026-10-23):

- **Secretos:** `SecretSealer` sella con un sobre AES-256-GCM por secreto, con contexto como dato adicional y llaves
  rotables por `SECRET_SEALING_KEYS` / `SECRET_SEALING_ACTIVE_KEY_ID`
  (`apps/api/src/shared/infrastructure/secrets/envelope-secret-sealer.ts:36-56`, ADR-0046 §4). Ya lo usan el refresh token
  de Gmail, los secretos de los proveedores de identidad y los tokens de Slack. El token de Zendesk, en cambio, vive solo en
  el entorno del comando (`zendesk-import.command.ts:32-39`).
- **Tareas largas:** el scheduler de Mongo toma tareas con un lease de 60 s y latido de 20 s, entrega al menos una vez y
  corre en cada proceso con `SCHEDULER_ENABLED` (`scheduled-task-runner.ts:70,118-136`). No guarda progreso
  (`scheduled-task.schema.ts:40-60`). Las tareas largas actuales se parten en lotes que se reprograman, como
  `ticketing.expire-attachments` (`attachment-expiry.ts:71-84`).
- **El comando lee toda la exportación a memoria** antes de importar, para numerar por fecha de creación
  (`zendesk-import.run.ts:113-126`). Con los abiertos alcanza; con `--include-closed` en una cuenta grande, no.
- **Permisos:** quien administra la organización es `TENANT_ADMIN` (ADR-0030, antes `PLATFORM_ADMIN` de ADR-0017), y el
  caso de uso lo verifica con `isTenantAdmin` (`apps/api/src/shared/kernel/actor-ref.ts:76`).
- **Panel gestionado:** las rutas de instalación responden 404 en modo `HOSTED` (`refuseOnHostedPanel`,
  `apps/admin/server/utils/installation-setup.ts:16-19`), pero las de cada organización, como casillas y proveedores de
  identidad, no. El panel solo importa `@tasuke/sdk` y el BFF ya sabe recibir un archivo
  (`apps/admin/server/api/tickets/[id]/attachments.post.ts`) y transmitir una descarga
  (`.../attachments/[attachmentId].get.ts`).
- **Campana de avisos:** cada aviso exige `ticketId`, `ticketNumber` y `productId`
  (`apps/api/src/notifications/domain/agent-notification.ts:55-68`). Un aviso de «importación terminada» no entra sin
  cambiar el modelo.
- **Salida a internet:** la NetworkPolicy del chart no restringe la salida
  (`deploy/helm/tasuke-desk/templates/networkpolicy.yaml:6`). El cliente de Zendesk solo habla con
  `https://<subdominio>.zendesk.com` (`zendesk.client.ts`).

## Decisión

### 1. Quién y dónde
- La importación es una función de la **organización**, no de la instalación: la administra `TENANT_ADMIN`, existe en los
  modos `SINGLE` y `HOSTED`, y sus rutas del BFF no usan `refuseOnHostedPanel`.
- Vive en la sección de plataforma del panel, en «Importar desde Zendesk», como un asistente de pasos: conectar, mapear,
  vista previa, primera pasada, corte y terminar.
- Cada caso de uso verifica `isTenantAdmin` y devuelve `InsufficientRoleError` si no corresponde (regla de oro 9). La
  importación sigue corriendo como actor `SYSTEM` con motivo `import`, y la corrida guarda qué administrador la inició.

### 2. Conexión con Zendesk
- El administrador ingresa subdominio, correo y token de API de un administrador de Zendesk. La API los prueba con una
  llamada barata de solo lectura (ver «Verificación pendiente») y guarda el token **sellado** con `SecretSealer`, con
  contexto `zendesk-import:<organización>`. Sin llave de sellado configurada, la conexión se rechaza con
  `SECRET_SEALING_NOT_CONFIGURED`, como las casillas.
- El token nunca vuelve al panel: la pantalla muestra solo el subdominio, el correo, cuándo se conectó y si la última
  prueba anduvo.
- Se puede desconectar en cualquier momento, y **terminar la migración borra el token** (punto 7).

### 3. Mapeo en pantalla
- El mapeo de ADR-0078 deja de ser solo un archivo y pasa a ser un agregado `ZendeskImportSetup` por organización:
  - marca → producto y casilla conectada de ese producto;
  - grupo → equipo (opcional; sin grupo o sin mapear va a la mesa de ayuda del producto, como en el comando);
  - estado personalizado → estado del producto;
  - prioridades.
- La pantalla trae de Zendesk, a través de la API, las marcas, los grupos y los estados personalizados, y ofrece selectores
  con los productos, equipos, casillas y estados de Tasuke. Una marca sin producto queda marcada y sus tickets se informan
  como fuera de la importación.
- El mapeo se puede **exportar e importar como el JSON del comando**, así una prueba con el comando y una corrida desde el
  panel usan exactamente lo mismo.

### 4. Corridas en segundo plano con un motor compartido
- «Vista previa» y «Importar» crean una corrida, el agregado `ZendeskImportRun`, con estado `QUEUED`, `RUNNING`,
  `COMPLETED`, `FAILED` o `CANCELLED`, la opción de incluir cerrados y los contadores. Solo puede haber **una corrida
  activa por organización**, garantizado por un índice único parcial.
- La corrida avanza en lotes con una tarea del scheduler, `ticketing.zendesk-import-run`, que se reprograma, igual que
  `ticketing.expire-attachments`:
  1. **Recolección:** cada lote lee una página de la exportación incremental y guarda por ticket solo lo mínimo en
     `zendesk_import_items`: el id de Zendesk, la fecha de creación y el estado de Zendesk. Al final queda guardado el
     cursor.
  2. **Importación:** cada lote toma los siguientes N ítems pendientes **por fecha de creación**, vuelve a pedir cada
     ticket a Zendesk por su id y llama a `ImportHistoricalTicket` (o a `preview` en la vista previa). Guarda el resultado
     de cada ítem y actualiza los contadores.
- Así la numeración sigue en orden de creación **sin cargar la exportación a memoria**: se resuelve el límite que el
  comando tiene con `--include-closed`.
- Cada lote es idempotente, porque la importación ya lo es (ADR-0078 §2). Un lote repetido después de un lease vencido no
  duplica nada.
- **Cancelar** marca la corrida, y el próximo lote la cierra como `CANCELLED` sin deshacer lo ya importado.
- **Pausa por límites:** una respuesta 429 de Zendesk reprograma el lote para cuando indique `Retry-After`, sin gastar un
  intento (`DEFERRED`).
- **El comando `import zendesk` pasa a usar el mismo motor:** crea una corrida y la avanza en primer plano. Mantiene sus
  opciones y su informe, y deja de leer todo a memoria.

### 5. Informe en el panel
- La pantalla de la corrida muestra el progreso (recolectados, importados, actualizados, salteados, rechazados) y una tabla
  por ticket con filtros por resultado: número de Zendesk, número de Tasuke, resultado y motivo. Los adjuntos que no
  entraron aparecen con su nombre de archivo.
- La pantalla consulta el estado cada pocos segundos mientras la corrida está activa. No hay aviso en la campana en esta
  versión (ver «Preguntas abiertas»).
- **El progreso no vive en la página.** La corrida corre en el servidor, y sus contadores y el resultado de cada ítem están
  en la base. Recargar, cerrar la pestaña o entrar desde otro equipo no la afecta: al abrir el asistente, el panel pide la
  corrida activa de la organización y muestra el paso y el progreso donde van. Lo mismo vale para otro administrador de la
  organización que entre mientras tanto: ve la misma corrida, y puede cancelarla.
- Un reinicio de la API tampoco la pierde: el lote en curso vuelve a quedar disponible cuando vence su lease, lo toma otro
  proceso y lo repite sin duplicar (punto 4).
- El informe se puede descargar como JSON (la misma forma que `--report`) o como CSV, transmitido por el BFF.
- Regla de oro 7: ni la tabla ni la descarga muestran correos, teléfonos, asuntos ni textos. Solo ids, números, motivos y
  nombres de archivo.

### 6. Corte desde el panel
- El paso de corte explica el cambio de casilla (ADR-0078 §7), con los textos de la guía del operador, y lanza la pasada
  incremental desde el cursor guardado de la última corrida completa.
- Un ticket ya importado que se resolvió en Zendesk entre pasadas se actualiza (ADR-0078, T9 del importador). Uno cerrado
  que nunca se importó queda afuera, salvo que la corrida incluya cerrados.

### 7. Terminar la migración
- «Terminar migración» borra el token sellado, cierra el asistente y deja el mapeo y las corridas como historia de solo
  lectura. Una organización que necesite volver a importar tiene que conectarse de nuevo.
- Los ítems de las corridas se borran después de un plazo (ver «Preguntas abiertas»); los contadores de cada corrida
  quedan.

### 8. Auditoría
Cada paso registra un evento sin secretos ni datos personales, que alimenta `audit_entries` (ADR-0021):
`ticketing.zendesk-import-connected`, `-disconnected`, `-setup-changed`, `-run-started`, `-run-finished` (con resultado y
contadores) y `-finished`.

### 9. Panel gestionado
- En el modo `HOSTED` la API de cada organización sale a `https://<subdominio>.zendesk.com`. La guía de operación del
  servicio lo documenta como salida necesaria, y no se agrega una lista de destinos permitidos en esta versión.
- Para que una organización grande no se lleve todo el scheduler, las tareas de importación tienen un **tope de
  concurrencia propio por proceso** (por defecto 1). El presupuesto de pedidos por minuto es de cada conexión de Zendesk,
  configurable al conectar y con 200 por defecto, como `ZENDESK_REQUESTS_PER_MINUTE`.

## Preguntas abiertas
Ninguna. El dueño del producto decidió las cuatro el **2026-10-23**:

1. Los ítems de una corrida terminada se borran a los **90 días**, como la retención de adjuntos por defecto; los
   contadores de la corrida quedan (punto 7).
2. En esta versión el aviso es solo la pantalla de la corrida; la campana queda para después, porque su modelo exige un
   ticket.
3. Solo `TENANT_ADMIN` conecta, mapea y lanza corridas (punto 1).
4. El panel ofrece «incluir cerrados» como opción avanzada, apagada por defecto (punto 4).

## Verificación pendiente
- La llamada de prueba de la conexión (por ejemplo `GET /api/v2/users/me`) y qué devuelve para un token que no es de
  administrador.
- Los endpoints de marcas, grupos y estados personalizados (`/api/v2/brands`, `/api/v2/groups`,
  `/api/v2/custom_statuses`) y su paginación.
- Pedir un ticket por id con sus comentarios en la fase de importación: confirmar que un ticket archivado se lee igual.
- Si el scheduler admite un tope de concurrencia por tipo de tarea; si no, este ADR lo suma.

## Actualización (2026-10-23): modificada durante la implementación
Detalles de la implementación que precisan lo decidido arriba sin cambiar sus decisiones.

- **Lectura de los destinos del mapeo** (§3): `GET /v1/imports/zendesk/targets` entrega a `TENANT_ADMIN` los productos
  que reciben tickets, con sus equipos, estados y casillas conectadas, aunque no tenga rol en ningún producto. Las
  lecturas de productos son de sus miembros (ADR-0038), y quien administra la organización no siempre lo es; el caso de
  uso lee con el lector de equipos del contexto de productos, no con sus casos de uso de lectura.
- **Corridas abandonadas** (§4): cada corrida activa tiene su propia tarea de control
  (`ticketing.zendesk-import-sweep`, cada 10 minutos). Una corrida cuyo lote está pendiente o tomado nunca se abandona;
  una del panel sin lote vuelve a recibir uno mientras avanzó en las últimas 3 horas; pasado ese plazo sin avance (o una
  del comando, que nunca tiene lote, tras 3 horas sin avance) falla con `ABANDONED` y libera a la organización. Las 3
  horas superan la pausa más larga de un lote por Zendesk (2 horas, que hace fallar la corrida con
  `RETRIES_EXHAUSTED`). Los ítems se borran a los 90 días en lotes de 500 (§7).
- **Mapeo que una corrida no puede leer** (§3, §4): el mapeo guardado se valida con el mismo esquema que lee la corrida,
  y una corrida que aun así no lo puede leer falla con `MAPPING_INVALID`; una sin conexión (desconectada o migración
  terminada) falla con `CONNECTION_UNAVAILABLE`. Otros motivos: `WRITE_REFUSED` (la base rechaza guardar la corrida) y
  `ABANDONED`.
- **Informe transmitido** (§5): la API y el BFF transmiten el informe en JSON o CSV a medida que leen los ítems, sin
  cargarlo entero en memoria; el SDK lo abre como flujo (`zendeskImportReportOpen`).
- **Mapeo de una migración terminada** (§7): queda de solo lectura hasta que la organización se conecta de nuevo
  (`ZENDESK_IMPORT_FINISHED`); terminar e iniciar una corrida escriben los dos el mapeo, así una carrera entre ellos
  termina en conflicto y no en una corrida sin token.
- **Desde dónde lee una corrida** (§4, §6): una vista previa y una primera importación leen la exportación desde el
  principio. Solo una importación real sigue desde el cursor de la última importación completa, y solo si tiene la
  misma opción de incluir cerrados: la otra salteó (o tomó) los cerrados antes de su cursor.
- **Seguimiento: OAuth antes del 2027-04-30.** Zendesk retira los tokens de API: desde el 2026-07-28 borra los que no se
  usaron en 30 días, y el 2027-04-30 todos dejan de funcionar y exige tokens de acceso OAuth
  ([Zendesk](https://support.zendesk.com/hc/en-us/articles/8843683464346-Important-update-Password-access-for-APIs-will-soon-be-removed)).
  La conexión de §2 (y el comando de ADR-0078) tienen que pasar a OAuth antes de esa fecha, con su propio ADR. Hasta
  entonces, las guías piden no dejar pasar 30 días entre corridas.

## Actualización (2026-10-25): importar desde una fecha de creación
Una cuenta real con unos 1,84 millones de tickets y más de 20 marcas, de la que se importa una sola marca, mostró dos
costos de §4: la recolección recorre la exportación desde 1970 (unas 3 horas a 10 pedidos por minuto de la exportación
incremental) y guarda un ítem por ticket, también por cada ticket de una marca que no se importa. La exportación
incremental no filtra por marca ni por estado; solo acepta un instante de inicio (`start_time`), y devuelve los tickets
**modificados** desde ese instante, no los creados.

Decisión:

- **Fecha de creación opcional en la primera corrida** («Importar tickets creados desde» en el panel,
  `createdSince` en `POST /v1/imports/zendesk/runs`, `--created-since` en el comando). La corrida la guarda y la
  exportación empieza en esa fecha en vez de en 0. Como `start_time` trae los tickets modificados desde ahí, también
  llegan tickets más viejos que alguien tocó después: la recolección deja fuera todo ticket creado antes de la fecha con
  el motivo `created_before_start`. Ese control va después de `deleted` y `unknown_status` y antes de la revisión de
  abiertos e importados, así un ticket creado antes de la fecha nunca se importa ni se actualiza.
- **El corte hereda la fecha.** La pasada que sigue desde el cursor de una importación completa (§6) usa la fecha de esa
  importación sin pedirla de nuevo; pedirle otra (o una cuando aquella no tenía) se rechaza, porque los tickets antes de
  su cursor siguieron la otra regla. Una fecha futura también se rechaza. Los rechazos son `422
  INVALID_ZENDESK_IMPORT_RUN` con `field: createdSince` y un `reason` (`IN_THE_FUTURE`, `DIFFERS_FROM_RESUMED_RUN`,
  `NOT_A_DATE`); el comando guarda la fecha en su archivo de estado con el mismo efecto.
- **Tickets que solo se cuentan.** Los tickets de una marca sin mapear (`unmapped_brand`) y los creados antes de la
  fecha (`created_before_start`) ya no guardan un ítem: suman a los contadores `collected` y `leftOut` de la corrida,
  pero no tienen fila en el listado ni en el informe, cuyos totales sí los incluyen. Sin ítem no hay cómo reconocer un
  ticket ya visto, así que un ticket modificado durante la recolección puede contarse más de una vez.
- **«Solo abiertos» sigue siendo el valor por defecto**, sin selector de estados.
- **La API de búsqueda por marca no se eligió.** Filtraría por marca en Zendesk, pero su índice se actualiza con minutos
  de demora (un ticket recién creado o modificado puede faltar), no está documentado si devuelve los tickets archivados,
  y su cursor de paginación vence en una hora, menos de lo que tarda una cuenta grande. La exportación incremental con
  fecha de inicio es completa y reanudable; si hiciera falta filtrar más, se evaluará en otro ADR.

## Consecuencias
- Una organización se puede mudar desde Zendesk sola, también en el servicio gestionado, sin pedirle nada a quien opera la
  instalación.
- El motor por lotes con recolección e importación ordenada reemplaza la lectura a memoria del comando, que deja de tener
  ese límite.
- Tasuke guarda una credencial de terceros más, sellada como las demás y borrada al terminar la migración.
- Se suman dos colecciones (`zendesk_import_runs`, `zendesk_import_items`) y una tarea del scheduler. Sus índices los crea
  el esquema al arrancar, como en ADR-0078.
- El contrato público suma rutas de administración de la importación. Son altas, no rupturas.

## Rollout
1. Spike de la verificación pendiente contra una cuenta de prueba de Zendesk.
2. Motor por lotes (`ZendeskImportRun`, ítems, tarea del scheduler) y el comando migrado a ese motor, con las pruebas del
   comando sin cambios.
3. Conexión sellada y `ZendeskImportSetup` con exportar e importar JSON, en la API y el SDK.
4. Asistente del panel: conectar, mapear, vista previa, importar, informe y descarga.
5. Corte y terminar migración; guía del operador y guía para administradores de la organización.

## Alternativas consideradas
- **Solo el comando:** es lo que hay. No sirve en el servicio gestionado ni para que una organización se mude sola.
- **Subir el JSON de mapeo sin editor:** es más barato, pero obliga al administrador a conocer los ids de Zendesk y de
  Tasuke. Queda como opción dentro del editor (punto 3), no como la única forma.
- **Correr la importación dentro del pedido HTTP:** una corrida dura minutos u horas y no puede depender de una pestaña
  abierta ni de un timeout del BFF.
- **Guardar la exportación completa y ordenar en memoria, como el comando:** no escala con `--include-closed` y se pierde
  si el proceso se reinicia. La recolección en `zendesk_import_items` resuelve las dos cosas.
