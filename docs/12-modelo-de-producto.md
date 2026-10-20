# 12 — Modelo de producto y distribución

Amplía [01 Visión y alcance](01-vision-y-alcance.md): el primer despliegue sigue siendo
el uso interno de la empresa, pero Tasuke Desk se piensa como un producto abierto que
cualquiera puede usar y autohospedar.

| Tema | Estado |
|---|---|
| Producto open source con servicio gestionado pagado | Aceptada — [ADR-0028](adr/0028-producto-open-source-servicio-gestionado.md) |
| Licencia del núcleo | Propuesta — [ADR-0029](adr/0029-licencia-del-nucleo.md) |
| Organización (`Tenant`) como límite de aislamiento | Aceptada — [ADR-0030](adr/0030-workspace-multi-tenant.md) |
| Perfiles de instalación liviano y estándar | Aceptada — [ADR-0031](adr/0031-perfiles-de-instalacion.md) |

## Visión

- Tasuke Desk es open source y autohospedable por cualquier organización, al estilo de
  Bitwarden.
- El uso interno de la empresa es el primer despliegue y la primera fuente de feedback.
- A futuro, una versión alojada (nombre de trabajo: Tasuke Cloud) para quienes no quieren
  operar servidores.

## Qué es libre y qué se cobra

**Libre y completo:** el núcleo (dominio, API, correo, Slack, SLA, automatizaciones,
derivaciones, reportes, exportación e importadores) y el front (panel, widget y SDK).

**Se cobra el servicio gestionado:**
- Hosting, backups y restauración probada.
- Actualizaciones y migraciones de esquema sin intervención.
- Correo entrante y entregabilidad (MX, SPF, DKIM, DMARC).
- App de Slack publicada, con instalación de un clic.
- IA local gestionada: el modelo corre dentro del servicio, sin terceros.
- Soporte.

**Por definir:** funciones empresariales como SAML/SCIM o auditoría avanzada (incluidas
en el núcleo o bajo una licencia aparte).

**Principios**
- No cobrar básicos. El SLA como función enterprise (Chatwoot) y el round-robin como
  add-on (Zendesk) generan rechazo; ver [10](10-analisis-competitivo.md).
- El precio de la nube no debería castigar la suma de agentes: el precio por asiento es
  la queja principal contra Zendesk, y Help Scout es valorado por cobrar por contactos con
  usuarios ilimitados.

## Referentes

### Bitwarden
- Servidor bajo AGPL-3.0 y clientes bajo GPL-3.0. Los módulos para empresas, como el
  portal de negocios y la integración SSO, van bajo una licencia "source available"
  propia, en un directorio separado.
- Autohospedar es gratis, pero algunas funciones se desbloquean con un archivo de
  licencia que fija los asientos de la organización; tras cada renovación hay 60 días
  para actualizarlo.
- Su negocio son los planes Teams y Enterprise para empresas, y Premium y Familias para
  personas. En su foro reconocen que el abuso se contiene con construcciones legales y
  sociales más que con barreras técnicas.
- Diferencia con Tasuke: Bitwarden también cobra funciones; Tasuke cobraría solo el servicio.

### Vaultwarden
- Reimplementación no oficial en Rust (AGPL-3.0), compatible con las apps de Bitwarden.
  Corre en un contenedor con menos de 50 MB de RAM; el servidor oficial usa varios
  contenedores con SQL Server y 2–4 GB.
- Muchos self-hosters la prefieren por liviana. Como no tiene niveles de licencia,
  desbloquea gratis lo que Bitwarden cobra, y a veces queda atrás de las versiones
  oficiales, lo que rompe la compatibilidad.
- Lecciones:
  1. El peso de la instalación decide la adopción.
  2. Con una API abierta, cualquier función cobrada en el código puede reimplementarse:
     el valor pagado debe estar en el servicio.
  3. La API necesita versionado disciplinado, porque los fronts de los productos y de
     terceros dependerán de ella.

### Helpdesks open source
Zammad (todo incluido, pero pesado), FreeScout (liviano, con módulos pagados), osTicket
(veterano) y Chatwoot (edición comunitaria MIT más una carpeta enterprise propietaria).
Detalle en [10](10-analisis-competitivo.md#open-source-autohospedables).

## Licencia

Pendiente de decisión: ver [ADR-0029](adr/0029-licencia-del-nucleo.md). Debe decidirse
antes de publicar el repositorio. Los cambios posteriores generan forks y desconfianza
(Redis → Valkey, Terraform → OpenTofu), y Redis y Elastic terminaron volviendo a ofrecer
AGPL.

## Requisitos del modo autohospedado

El kit del piloto (perfil liviano, rol `api`) está en `deploy/compose`: instalación en [13](13-instalacion.md),
actualización, respaldo y restauración en [14](14-operacion.md). Lo que todavía falta de esta lista está en
[08](08-roadmap.md).

- `docker compose up` como instalación de referencia, con perfiles liviano y estándar
  ([ADR-0031](adr/0031-perfiles-de-instalacion.md)).
- MongoDB como replica set de un nodo en el perfil liviano, porque las transacciones del
  outbox lo requieren.
- Una sola imagen con roles (`api`, `scheduler`, `worker`) elegidos por variable de entorno.
- Migraciones de esquema versionadas y automáticas al iniciar; notas de actualización por
  versión; guía de backup y restauración.
- Slack: manifiesto de app para crearla en minutos y Socket Mode para no exponer una URL
  pública. La versión alojada ofrece la app publicada.
- Correo: buzón IMAP/SMTP o webhook de un proveedor de correo entrante; guía de SPF, DKIM
  y DMARC.
- IA desactivada por defecto; cuando se activa, la organización elige el modelo o el proveedor de IA
  que quiera, bajo su responsabilidad. La exigencia de un modelo local sin terceros es de la versión
  alojada (aclaración del 2026-10-20 a la decisión del 2026-10-09; su ADR está pendiente).
- Interfaz en español e inglés desde el inicio.
- Telemetría solo con consentimiento explícito.
- Avisos de seguridad publicados, porque el self-hoster depende de actualizar.

## Requisitos de la versión alojada

- Multi-tenant con workspace como límite de aislamiento
  ([ADR-0030](adr/0030-workspace-multi-tenant.md)).
- El mismo código que el self-hosted: lo gestionado son adaptadores y operación, no forks.
- Cuotas y límites de uso por workspace; pruebas de aislamiento entre tenants en CI.

## API y SDK como contrato público

- API versionada (`/v1`), SDK con versionado semántico, política de deprecación y changelog.
- Todo lo que hace la UI se puede hacer por la API ([ADR-0016](adr/0016-api-first-y-consumidores.md)).
- Usuarios máquina y webhooks firmados (ver [11](11-oportunidades-y-paridad.md)).

## Riesgos

- Reimplementaciones o forks si la comunidad percibe cambios en las reglas.
- Carga de soporte comunitario a medida que crezca la adopción.
- Seguridad de instalaciones desactualizadas.

## Fuentes

[Bitwarden — licencias en self-hosted](https://bitwarden.com/help/licensing-on-premise/) ·
[Bitwarden — modelo de negocio](https://community.bitwarden.com/t/bitwarden-business-model-open-source-non-free-shared-source/38360) ·
[Bitwarden — licencias del código](https://gitea.smoothnet.org/nhyatt/bitwarden/commit/e0d147a847c636bae74cd0a4b82b6b4f505cef3e) ·
[Wikipedia — Bitwarden](https://wikipedia.com/wiki/Bitwarden) ·
[Vaultwarden vs. Bitwarden](https://wetheflywheel.com/en/comparisons/vaultwarden-vs-bitwarden/) ·
[Vaultwarden en 2026](https://livemy.app/blog/self-host-vaultwarden) ·
[r/Bitwarden — self-hosting](https://www.reddit.com/r/Bitwarden/comments/1la2kgy/self_hosting/) ·
[Redis vuelve a AGPL](https://www.thestack.technology/redis-reverts-to-open-source/) ·
[SD Times — forks por licencias](https://sdtimes.com/os/open-source-wins-again-redis-adds-gnu-agpl-license-to-its-offering/) ·
[Linuxiac — AGPL y servicios](https://linuxiac.com/?p=167143)
