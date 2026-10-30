# ADR-0092: Vínculo de contactos por dominio al agregar un dominio y sugerencia de empresas

- Estado: Aceptada (2026-10-29)
- Implementación: Completa
- Fecha: 2026-10-29
- Modifica a: [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§4: un cambio de empresa por dominio sí
  toca los tickets abiertos sin empresa; §5: suma ese cambio a los que recalculan los relojes) y
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (cadena de resolución, paso 4: el contacto sin empresa
  también se vincula cuando su dominio se agrega a una empresa, no solo cuando vuelve a resolverse); y la frase de
  [03](../03-modelo-de-dominio.md) «Un cambio de empresa por la ruta del contacto no toca los tickets», que pasa a
  exceptuar el vínculo por dominio
- Decisiones de producto (2026-10-29): al agregar un dominio a una empresa, los contactos existentes con ese dominio y
  **sin empresa** quedan vinculados a ella; los que ya tienen otra empresa no cambian. Quitar un dominio no desvincula a
  nadie. Los tickets no cerrados ni descartados de esos contactos que **no tienen empresa** toman la empresa y
  recalculan sus relojes de SLA con la política de esa empresa, por el mismo camino de ADR-0041 y ADR-0060 §5, con un
  actor de sistema; los tickets con empresa, los `CLOSED` y los descartados no cambian. El historial de cada ticket dice
  que el sistema asignó la empresa por dominio. El panel sugiere crear una empresa para un dominio no gratuito que tiene
  contactos sin empresa y ninguna empresa dueña; es solo una sugerencia: el administrador confirma y edita el nombre, y
  una empresa nunca se crea sola.
- Relacionada con: [ADR-0032](0032-contactos-resolucion-y-administracion.md) (resolución, unicidad, proveedores
  gratuitos, quitar un dominio), [ADR-0030](0030-workspace-multi-tenant.md) (empresas por organización; `TENANT_ADMIN`),
  [ADR-0017](0017-roles-y-permisos.md) (mínimo privilegio de la marca de plataforma),
  [ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md) y
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (quién lee empresas y contactos),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (instantánea del contacto y `ticketing.ticket-company-changed`),
  [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (§2: metas fijas y sus
  excepciones), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (integraciones),
  [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (campo de lectura `companyTagIds`, que sigue a la empresa del
  ticket), [11](../11-oportunidades-y-paridad.md) (vínculo y sugerencia por dominio)

## Contexto
Una empresa tiene un nombre y varios dominios de correo; los proveedores gratuitos se rechazan y un dominio es de una
sola empresa (índice único). Solo el administrador de la organización (`PLATFORM_ADMIN`; `TENANT_ADMIN` en el código,
ADR-0030 §4) escribe el registro de empresas (ADR-0032 «Administración»; `CompanyAdministrationPolicy.check` en
`apps/api/src/contacts/application/company-administration.policy.ts`; [03](../03-modelo-de-dominio.md), «Quién lee la
configuración»).

Hoy agregar un dominio solo lo guarda: `AddCompanyDomain`
(`apps/api/src/contacts/application/add-company-domain.ts`) emite `contacts.company-domain-added` (`companyId`,
`domain`) y no vincula ningún contacto. El dominio actúa solo en la resolución de contacto (ADR-0032, paso 3;
`resolve-contact.ts`, líneas 132-133 y 147): al crear un contacto, o cuando un contacto sin empresa vuelve a escribir.
El claim decide; el dominio solo llena un hueco y nunca reemplaza una empresa ya vinculada. Así, cuando la mesa
registra la empresa de un cliente que ya escribió, sus contactos siguen sin empresa hasta que cada uno vuelva a
escribir, y sus tickets abiertos corren con la política de SLA por defecto.

Además, un cambio de empresa por la ruta del contacto no toca los tickets (ADR-0041 §1, ADR-0060 §4); solo el cambio
hecho desde el ticket reescribe la instantánea (`contact.companyId`) y recalcula los relojes desde su inicio con la
política de la nueva empresa (ADR-0060 §5 y §8.9), por `ticketing.ticket-company-changed`.

Lo que hacen otras herramientas (búsqueda en sus centros de ayuda oficiales, 2026-10-29; no se probó cada producto):

- **HubSpot:** un ajuste opcional asocia contactos y empresas por el dominio del correo y crea la empresa si no existe;
  se puede aplicar a los contactos existentes, no reemplaza una asociación distinta y permite excluir dominios
  ([Automatically create and associate companies with contacts](https://knowledge.hubspot.com/object-settings/automatically-create-and-associate-companies-with-contacts)).
- **Zendesk:** el campo «Domains» de una organización mapea usuarios por dominio; quitar el dominio también los saca de
  la organización ([Creating organizations](https://support.zendesk.com/hc/en-us/articles/4408882246298-Creating-organizations)).
- **Freshdesk:** los dominios de una empresa asocian a sus contactos y los tickets de esos contactos quedan en la empresa
  ([Creating companies and contacts](https://support.freshdesk.com/en/support/articles/37623-creating-companies-and-contacts)).

Conclusión: vincular por dominio a los contactos existentes es lo habitual. La creación automática de HubSpot y el
desvínculo al quitar el dominio de Zendesk chocan con ADR-0032 (una empresa nunca se crea sola; el dominio nunca
reemplaza una empresa vinculada), así que no se adoptan.

## Decisión

### 1. Vincular los contactos sin empresa al agregar un dominio (modifica ADR-0032, paso 4)
- Un consumidor idempotente (outbox) de `contacts.company-domain-added` en `contacts` vincula a esa empresa los
  contactos de la organización cuyo correo tiene **exactamente** ese dominio (dominio completo, no sufijo, como el
  paso 3) y que **no tienen empresa**. Los que ya tienen una, por claim, por dominio o por un administrador, no cambian:
  el dominio solo llena un hueco.
- Recorre los contactos por páginas de ids, fuera de la petición del administrador, como ADR-0041 §2 y ADR-0091 §4.
  Cada contacto se guarda con su propio `changeCompany` y su evento `contacts.contact-company-changed`.
- Repetir el evento no cambia nada: un contacto ya vinculado deja de cumplir «sin empresa». Si el dominio se quitó o
  pasó a otra empresa antes de procesarse, el consumidor relee la empresa dueña del dominio y no vincula a nadie a una
  empresa que ya no lo tiene.
- Para encontrar a esos contactos sin pipelines (`TenantScopedCollection`, ADR-0064 §5), el contacto guarda el dominio
  de su correo normalizado en `pii.emailDomain`, derivado de `pii.email` y escrito cada vez que el correo cambia. Va
  bajo `pii` porque un dominio propio puede identificar a una persona (§3) y la anonimización de la Fase 4 debe
  borrarlo. Índice `{tenantId, pii.emailDomain, companyId}`. Los contactos existentes lo reciben con una migración hacia
  adelante.
- Una carrera estrecha (un contacto creado mientras se agrega el dominio, que no ve el dominio al resolverse y se guarda
  después de la página que lo habría encontrado) queda cubierta por el paso 4 de siempre: en su próxima resolución se
  vincula. Se acepta.
- **Quitar un dominio no desvincula a nadie** (ADR-0032, actualización del 2026-10-08), tampoco a los vinculados por
  este punto.
- El evento del contacto suma un motivo: `contacts.contact-company-changed` lleva `reason`, `DOMAIN_ADDED` en este
  caso; los demás cambios llevan el motivo que corresponda a su ruta. Es un código, no un dato personal, y permite que
  `ticketing` reaccione solo a este caso (§2).

### 2. Los tickets sin empresa siguen al contacto y recalculan su SLA (modifica ADR-0060 §4 y §5)
- Un consumidor idempotente en `ticketing` de `contacts.contact-company-changed` con `reason: DOMAIN_ADDED` asigna la
  empresa a los tickets de ese contacto, en todos los productos, cuya instantánea **no tiene empresa**
  (`contact.companyId` nulo). Un ticket que ya tiene empresa no cambia, aunque sea otra.
- **Qué tickets:** todos menos los `CLOSED` y los descartados, que conservan su historia y no mueven los informes de
  cumplimiento de SLA ya cerrados. Un ticket `SOLVED` **sí** toma la empresa (confirmado por el dueño del producto, 2026-10-29), y su reloj de resolución detenido se
  recalcula como dice ADR-0060 §8.9: si se reabre, corre con la política de la empresa; un reloj ya cumplido de forma
  definitiva (la primera respuesta) no cambia. Se aparta a propósito de «abierto» en ADR-0041 §2, que excluye `SOLVED`
  para los demás tickets de un cliente: allí la decisión la toma un administrador desde otro ticket y aquí se aplica la
  misma regla que ADR-0060 §8.9 para el ticket que cambia de empresa. Un ticket en triage también toma la empresa; no
  tiene relojes que recalcular.
- **Mismo mecanismo que ADR-0060 §5:** la empresa de la instantánea cambia por el mismo método del agregado del ticket
  que usa ADR-0041, sus relojes en curso se recalculan desde su inicio con la política de la empresa para la prioridad
  actual, los de los tramos abiertos de sus derivaciones también, y cada ticket emite
  `ticketing.ticket-company-changed` (`ticketId`, `productId`, `from: null`, `to`). Los avisos de en riesgo y vencido
  se reagendan, y el campo `companyTagIds` de ADR-0091 se recalcula con el consumidor de `ticketing.ticket-company-changed`.
- **Actor:** un actor de sistema (`SYSTEM`, motivo `company-domain`), no el administrador que agregó el dominio: el
  cambio es una consecuencia automática que alcanza tickets que ese administrador no lee (ADR-0057 §2).
- Repetir el evento no cambia nada: un ticket que ya tiene la empresa deja de cumplir «sin empresa». El recorrido va
  por páginas de ids, por contacto.
- ADR-0060 §4 dice hoy que cambiar la empresa de un contacto por la ruta del contacto no reescribe ningún ticket. Esa
  regla sigue para la ruta del contacto de ADR-0032 y para la resolución de contacto (un claim que cambia la empresa no
  toca los tickets); este ADR suma solo la excepción del vínculo por dominio, y solo para tickets sin empresa.

### 3. Sugerencias de empresas por dominio
- El panel muestra, en el registro de empresas, sugerencias del tipo «12 contactos de acme.cl sin empresa → crear una
  empresa con este dominio». Un dominio es sugerible cuando no es un proveedor gratuito (la misma lista de ADR-0032),
  ninguna empresa lo tiene y tiene al menos un contacto sin empresa.
- **Solo una sugerencia:** el administrador confirma y escribe o edita el nombre (el panel propone la primera etiqueta
  del dominio, por ejemplo «Acme»); nunca se crea una empresa sola (ADR-0032). Crear desde la sugerencia es
  `CreateCompany` y `AddCompanyDomain` con sus reglas de siempre (nombre único, dominio único), y el dominio agregado
  dispara el §1 y el §2.
- **Por qué solo sugerir:** un dominio puede ser personal (juan@juanperez.cl) o de un proveedor que no está en la lista
  de gratuitos. Solo una persona distingue una empresa de un dominio propio.
- **Descartar por dominio:** el administrador descarta una sugerencia y ese dominio no vuelve a sugerirse; los
  descartados se ven aparte y se pueden restaurar. Es la exclusión de dominios de HubSpot, sin un ajuste global.
- **Quién la ve:** solo el administrador de la organización, el único que escribe empresas. Los `PRODUCT_ADMIN` leen
  el registro (ADR-0036, ADR-0038), pero no lo escriben, así que no ven sugerencias.
- **Qué muestra:** solo el dominio y el número de contactos sin empresa. Ni nombres, ni correos, ni enlaces a los
  contactos: el administrador de la organización no tiene una vista de todos los contactos y la marca de plataforma no
  da acceso a datos personales de clientes (ADR-0057 §2, ADR-0017). El número es un agregado; el dominio es el dato
  que la empresa tendría al crearse.
- **Cómo se calcula:** una colección de lectura en `contacts` con una fila por dominio (`domain`, `count`, descartada o
  no). Un consumidor idempotente la recalcula para un dominio contando con el índice del §1 (no suma ni resta), así que
  un evento repetido o fuera de orden converge. Lo disparan la creación de un contacto, el cambio de su correo o de su
  empresa y el alta o la baja de un dominio de una empresa. Hay un desfase breve (el del relay del outbox); se acepta.

### 4. Privacidad y reglas de oro
- **Regla de oro 7:** nada de esto llega a Slack, Linear ni a otra integración más allá de lo que ya produce
  `ticketing.ticket-company-changed`. Los eventos llevan ids, el dominio de la empresa (como hoy, ADR-0032 «Modelo») y
  el código del motivo; nunca un correo ni un nombre.
- **Logs:** el consumidor registra ids, el dominio de la empresa y cuántos contactos y tickets cambió; nunca una
  dirección. La colección de sugerencias no se registra por dominio en los logs: un dominio sugerido aún no es de una
  empresa y puede ser personal.
- El cliente no ve nada nuevo: la empresa de un ticket nunca fue parte del contrato del cliente.

### 5. Historial y auditoría
- Cada ticket que toma la empresa registra el hecho «empresa» de ADR-0067 §3 («Ticket»: valor anterior → nuevo), a
  nombre del sistema: «Sistema asignó la empresa Acme por el dominio del correo». No hace falta un tipo de hecho nuevo:
  es el mismo hecho con otro actor.
- El vínculo de cada contacto queda en la auditoría por ids con su motivo, como hoy `contacts.contact-company-changed`.
  Crear una empresa desde una sugerencia y descartar o restaurar una sugerencia quedan en la auditoría a nombre del
  administrador.

### 6. API y panel
- Por la API pública (ADR-0016), como cambios aditivos en `/v1` y solo para el administrador de la organización:
  `GET /v1/company-suggestions` (dominio y número; con o sin descartadas), descartar y restaurar una sugerencia por
  dominio. Crear desde una sugerencia usa las rutas de empresas de siempre.
- Panel: la sección de sugerencias en el registro de empresas, con «Crear empresa» (nombre editable) y «Descartar». Al
  agregar un dominio a una empresa, el panel avisa que los contactos sin empresa de ese dominio y sus tickets no
  cerrados sin empresa la tomarán.

## Consecuencias
- Registrar la empresa de un cliente que ya escribió basta para que sus contactos y sus tickets en curso queden en ella
  y corran con su política de SLA, sin esperar a que cada contacto vuelva a escribir ni vincular ticket por ticket.
- Agregar un dominio pasa a tener efectos en lote sobre contactos y tickets que el administrador no ve. El aviso del
  panel y el historial de cada ticket los hacen visibles.
- ADR-0060 suma una tercera vía que recalcula relojes; los informes de cumplimiento de tickets `SOLVED` pueden moverse
  si se reabren, como ya ocurre con el cambio desde el ticket (§8.9). Los `CLOSED` no se mueven.
- El contacto gana `pii.emailDomain`, un índice y una migración hacia adelante; `contacts` gana una colección de lectura
  y dos consumidores, y `ticketing` uno.
- `contacts.contact-company-changed` gana el campo `reason`; los consumidores existentes lo ignoran.

## Alternativas consideradas
- **Crear la empresa automáticamente por dominio (HubSpot):** contradice ADR-0032 y crearía empresas para dominios
  personales.
- **Desvincular al quitar el dominio (Zendesk):** contradice ADR-0032 («el dominio nunca reemplaza una empresa
  vinculada») y desharía vínculos que pudo hacer un administrador.
- **Vincular también los contactos que ya tienen otra empresa:** el dominio pasaría a decidir sobre el claim y sobre el
  administrador.
- **Esperar a que cada contacto vuelva a escribir (lo de hoy):** deja tickets en curso con la política por defecto.
- **Reescribir todos los tickets del contacto, incluidos `CLOSED` y descartados:** altera la historia que la
  instantánea protege y los informes de cumplimiento cerrados (ADR-0041).
- **Que `ticketing` reaccione a todo `contacts.contact-company-changed`:** cambiaría la ruta del contacto y la
  resolución, que por decisión no tocan los tickets (ADR-0041 §1, ADR-0060 §4). El motivo del evento acota el efecto.
- **Buscar los tickets por el dominio de la instantánea:** el correo de la instantánea vive bajo `pii` del ticket y no
  tiene índice por dominio; ir por los contactos vinculados usa ids.
- **Sugerencias con la lista de contactos:** expondría datos personales al administrador de la organización, que no los
  lee (ADR-0057 §2).
- **Calcular las sugerencias en cada lectura:** requiere agrupar contactos por dominio, un pipeline vedado por
  `TenantScopedCollection`.

## Preguntas abiertas
1. **Umbral mínimo de contactos** para sugerir un dominio: un mínimo de 2 ocultaría la mayoría de los dominios
   personales y reduciría lo que ve el administrador, a costa de no sugerir a la empresa de un único cliente. No
   decidido; por ahora basta un contacto y el descarte por dominio.
2. **Subdominios:** `soporte.acme.cl` y `acme.cl` son dominios distintos (dominio completo, ADR-0032). Si una sugerencia
   debe agrupar subdominios, no decidido.
3. **Contactos con empresa de otro dominio:** mostrar al administrador cuántos contactos de un dominio agregado quedaron
   en otra empresa, para revisarlos, no decidido.
