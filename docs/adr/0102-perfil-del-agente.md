# ADR-0102: Perfil del agente

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-06
- Aceptada: 2026-11-06 (dueño del producto, con las preguntas abiertas 1, 2, 3 y 5 resueltas)
- Relacionada con: [ADR-0011](0011-autenticacion.md) (no la modifica: sigue sin haber contraseñas propias), [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§3 y §13: flujo OIDC y nombre tomado del proveedor), [ADR-0049](0049-adjuntos.md) y [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacenamiento de archivos), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (zona horaria del calendario), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría)
- Modificada por: [ADR-0139](0139-formato-del-tiempo-del-sla-como-preferencia-del-agente.md) (§5.2: suma la preferencia «Tiempo del SLA»),
  [ADR-0140](0140-suscripcion-a-contactos-y-empresas.md) (§6.1: el agente puede seguir contactos y empresas; §6.2: existe el canal `SLACK`, apagado por defecto; §6.4: lo que no se silencia vale para la campana)
- Modifica: [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (§5: la preferencia de tema del panel pasa a guardarse en el agente; el navegador conserva una copia para pintar sin parpadeo)

> Los nombres de archivo de los ADR enlazados se comprueban al implementar; los números son los vigentes.

## Contexto

El agente no tiene hoy ningún lugar donde ver o cambiar sus propios datos:

- El agregado `Agent` (`apps/api/src/identity/domain/agent.ts`) guarda `displayName`, `email`, `active`, `tenantAdmin`, las identidades vinculadas (`{ provider, subject }`) y las membresías por producto. No tiene imagen, idioma, zona horaria ni preferencias.
- El nombre visible se toma una sola vez, en el alta automática (ADR-0046 §13: claim `name`, si no la parte local del correo, si no el proveedor) o lo escribe quien da de alta al agente. Nunca se vuelve a sincronizar y no existe un caso de uso para cambiarlo.
- El panel muestra al agente con sus iniciales (`UiAgentMark`), porque la API no tiene una foto.
- Las preferencias que existen viven en el navegador: el tema en `localStorage` `tasuke.theme` (ADR-0097 §5), la disposición de la bandeja en `tasuke.inbox.layout` y el idioma del panel en la cookie `tasuke_locale`. Cambian por navegador y no siguen a la persona.
- Las notificaciones solo llegan a la campana del panel. Quién las recibe lo deciden reglas, roles y automatizaciones que configura un administrador; no hay preferencias por agente.
- `unlinkIdentity` existe en el dominio, pero ningún endpoint la usa.

ADR-0011 descartó las contraseñas propias de Tasuke Desk: el agente entra solo por proveedores de identidad enchufables (Google Workspace, Google personal según ADR-0047, OIDC genérico o el puente de usuarios del producto). Una instalación autohospedada sin SSO corporativo usa uno de ellos; `tools/dev-idp` es solo para desarrollo e integración continua.

El nombre visible del agente sale del sistema. Llega al cliente en el nombre del remitente (`«Nombre · Producto»`, salvo que el producto use `PRODUCT_ONLY`) y en el marcador `agentDisplayName` de la firma, que quedan fijos por respuesta (ADR-0048). También aparece en los resúmenes y en el App Home de Slack (ADR-0074). El correo del agente es el vínculo con su usuario de Slack (ADR-0054 §5) y no aparece en eventos, auditoría, registros ni `GET /v1/me`.

## Decisión

### 1. Página «Mi perfil»

1. El panel suma la página `/profile`, que se abre desde el nombre del agente al pie del riel (`AppRail`). El pie del riel ya no lleva el idioma ni el tema: se eligen solo en las preferencias de `/profile` (§5). Las pantallas previas al ingreso conservan su selector de tema ([ADR-0101](0101-selector-de-tema-en-todas-las-pantallas-previas-al-ingreso.md)), porque antes de iniciar sesión no hay preferencias del agente. (Enmienda del 2026-11-13: antes el idioma y el tema seguían en el pie como accesos rápidos a la misma preferencia).
2. La página tiene cuatro secciones: **Identidad** (imagen, nombre y correo), **Acceso** (cuentas vinculadas y gestión de la cuenta), **Preferencias** y **Notificaciones**.
3. Sigue el lenguaje visual de `apps/admin/DESIGN.md`: superficies blancas sobre el lienzo teñido, acciones en índigo, sin elementos nuevos fuera del sistema. Todos los textos van por claves de i18n (`es` y `en`).
4. Solo el propio agente edita su perfil. Ninguna sección permite cambiar roles, equipos, membresías ni la marca de administrador: eso sigue en la administración de agentes (ADR-0026).

### 2. Imagen

1. **Subida y recorte.** El agente elige un archivo o lo arrastra. El recorte es cuadrado y ocurre en el navegador, que envía el resultado ya recortado. El servidor no confía en el recorte: vuelve a validar y a codificar la imagen.
2. **Formatos y tamaño.** Se aceptan PNG, JPEG y WebP, detectados por la firma de bytes como en ADR-0049 §3. Se rechazan siempre SVG, GIF animado, HEIC y cualquier otro tipo. El máximo es 5 MB antes del recorte y 1 MB por envío, con dimensiones entre 128 × 128 y 4096 × 4096 px.
3. **Normalización.** La API decodifica la imagen, descarta metadatos (EXIF con ubicación incluido) y la vuelve a codificar como WebP cuadrado de 256 px más una variante de 64 px. Nunca guarda ni sirve el archivo original.
4. **Almacenamiento.** Se usa un puerto nuevo, `AgentAvatarStore`, con los mismos adaptadores que los adjuntos (GridFS por defecto y S3 o MinIO con `ATTACHMENT_STORE`), pero en un espacio propio: el bucket `agent_avatars` en GridFS o el prefijo `<prefix>/<org>/avatars/` en S3. No comparte la colección ni la retención de los adjuntos (ADR-0072), porque una imagen de perfil no es contenido de un ticket y no debe borrarse a los 90 días.
5. **Entrega.** La imagen pasa por la API y el BFF, nunca con una URL prefirmada (ADR-0049 §4), solo para agentes autenticados de la misma organización. La URL lleva la versión de la imagen (`/v1/agents/{id}/avatar?v=<n>&size=64|256`) para poder usar `Cache-Control: private, max-age` largo, con `nosniff` y `Content-Type: image/webp`.
6. **Sin imagen.** Se muestran las iniciales de `UiAgentMark`, con un color derivado del id del agente dentro de la paleta del sistema. Quitar la imagen vuelve a las iniciales.
7. **Foto del proveedor.** La sección ofrece «Usar la foto de mi cuenta» solo cuando la sesión vino de un proveedor confiable (Google Workspace u OIDC con claim `picture`) y el claim trae una URL `https`. La URL del claim se guarda solo en la sesión del servidor (§9.1). Es una acción explícita, de una sola vez: la API descarga la imagen con tiempo y tamaño acotados, la valida y la normaliza como en los puntos 2 y 3, y la guarda como propia. No se enlaza la URL del proveedor ni se sincroniza en cada ingreso. Google personal no la ofrece, porque sus claims no son confiables (ADR-0047).
8. **Accesibilidad.** El recorte se maneja con teclado: las flechas mueven, `+` y `-` hacen zoom, y Enter confirma. Tiene foco visible, un nombre accesible y una vista previa con texto alternativo («Foto de perfil de {nombre}»). En el resto del panel la imagen es decorativa (`alt=""`) cuando el nombre ya está al lado.
9. **Qué ven las integraciones.** La imagen nunca sale de Tasuke Desk (regla de oro 7):
   - Slack muestra el nombre visible y, cuando hay un mensaje del bot, su propia identidad. La foto del agente en Slack es la de su usuario de Slack, que Tasuke no toca.
   - Linear no recibe datos del agente más allá del nombre visible cuando exista un adaptador (ADR-0070).
   - Los correos al cliente llevan el nombre en el remitente y en la firma según ADR-0048, sin imagen. El widget y la página de encuesta (ADR-0086) tampoco la muestran: la imagen es solo para agentes.
10. **Administrador.** Un `TENANT_ADMIN` no puede subir ni cambiar la imagen de otro agente, pero sí **quitarla** (no reemplazarla), con un motivo que queda en la auditoría. Es la única excepción a «solo el propio agente edita su perfil» y existe para retirar una imagen inapropiada sin tener que desactivar a la persona. El agente recibe en la campana el aviso `AGENT_AVATAR_REMOVED` con el motivo, igual que el aviso del cambio de nombre (§3.6): va solo a ese agente, no pasa por las reglas de la organización y no dice quién la quitó; quitar la imagen propia no avisa a nadie.

### 3. Nombre visible y correo

1. **El nombre lo manda el proveedor.** El agente no lo edita en el perfil. La página lo muestra como solo lectura, con el texto «Tu nombre viene de {proveedor}» y el enlace de gestión de la cuenta (§4.3) cuando lo hay.
2. **Sincronización en cada ingreso.** Al completar un ingreso con un proveedor confiable (Google Workspace, OIDC genérico o el puente del producto), la API compara el claim `name` del token con el `displayName`. Si el claim no está vacío, es válido (máximo de 255 caracteres, sin caracteres de control) y es distinto, lo reemplaza dentro del mismo caso de uso de ingreso y emite `identity.agent-renamed`.
   Si el agente tiene varias identidades confiables con nombres distintos, gana la del último ingreso. En una migración (ADR-0011: vincular una identidad nueva y desactivar el proveedor anterior), el nombre del proveedor nuevo queda solo.
3. **Google personal no sincroniza.** Con un proveedor `GOOGLE`, el nombre queda como estaba: el que se tomó al dar de alta o el que escribió el administrador en la invitación (ADR-0069). Para corregir un error, un `TENANT_ADMIN` puede cambiar el nombre (`RenameAgent`), pero solo mientras el agente no tenga ninguna identidad vinculada a un proveedor confiable. Si la tiene, el nombre lo manda ese proveedor y la API rechaza el cambio. Es la única excepción a «el nombre lo manda el proveedor», y queda auditada.
4. **Un claim vacío o inválido nunca borra el nombre.** Se conserva el anterior, y el ingreso no falla por eso.
5. **Lo que ya se envió no cambia.** Los correos ya enviados conservan el nombre congelado en cada respuesta (ADR-0048). Las respuestas siguientes y Slack usan el nombre nuevo.
6. **Aviso del cambio.** Cuando un ingreso o un administrador cambia el nombre visible, el agente recibe la notificación `AGENT_RENAMED` en la campana («Tu nombre visible ahora es {nombre}, tomado de {proveedor}»), porque cambia lo que ven los clientes en el remitente. La notificación va solo al propio agente y no pasa por las reglas de la organización.
7. **El correo no se edita.** Se muestra como solo lectura porque identifica la cuenta y es el vínculo con Slack (ADR-0054 §5). Solo lo ve el propio agente en su perfil; sigue fuera de eventos, auditoría, registros y `GET /v1/me`. Su cambio, cuando haga falta, es tarea de un administrador y queda fuera de este ADR.

### 4. Acceso y cuentas vinculadas

1. **Sin contraseña propia.** ADR-0011 se mantiene: Tasuke Desk no guarda contraseñas, MFA ni recuperación de cuentas. La sección «Acceso» dice qué proveedor protege la cuenta y enlaza a su gestión.
2. **Listado.** Se muestran las identidades vinculadas con el nombre visible del proveedor, su tipo y la fecha del último ingreso con cada una. Nunca se muestra el `subject`.
   - **Qué cuenta como ingreso.** Abrir una sesión del panel (ADR-0040) con esa identidad: por el puente de usuarios del producto, por el flujo OIDC de ADR-0046 §3 o al canjear una invitación (ADR-0069). Renovar la sesión, el intercambio de tokens sin sesión (ADR-0016) y vincular una identidad no cuentan.
   - **Dónde se guarda.** En una colección propia, `agent_sign_ins`, con una fila por identidad (organización, agente, proveedor y `subject`) y el instante del último ingreso. No se guarda en el agente: cada vez que se guarda el agente se reescriben sus identidades, y dos escrituras simultáneas perderían el dato. La escritura es de mejor esfuerzo: si falla, el ingreso sigue y el registro lo dice solo con el id del agente y el proveedor, nunca con el `subject`. La lectura también: si falla, el perfil se devuelve igual, sin la fecha de ninguna identidad (`lastSignInAt` en `null`), y el registro lo dice solo con el id del agente. No se emite ningún evento.
   - **Sin datos anteriores.** Las identidades vinculadas antes de este cambio no tienen fecha hasta su próximo ingreso, y el panel muestra «Sin ingresos registrados». La colección es nueva y empieza vacía, así que su índice único se crea al arrancar, como el de cualquier modelo, y no hace falta una migración.
   - **Cuándo se borra.** Al desvincular la identidad (punto 5), en la misma transacción; hoy es el único camino por el que una identidad deja al agente, y el perfil solo muestra la fecha de las identidades vinculadas en ese momento. El borrado del perfil al desactivar al agente (§9.2) no la toca: es un dato de seguridad, no de personalización.
   - El panel muestra la fecha y la hora en la zona horaria del agente (§5.4).
3. **Enlace de gestión de la cuenta.** Cada proveedor de la organización suma un campo opcional `accountManagementUrl` (`https`), que configura el `TENANT_ADMIN` (ADR-0046 §11). Viene precargado para Google Workspace y Google personal (`https://myaccount.google.com`). Para OIDC y el puente se deja vacío hasta que el administrador lo complete, y entonces la sección explica «Tu cuenta la gestiona {proveedor}; pídele a tu administrador los cambios de contraseña».
4. **Vincular otra cuenta.** El agente puede vincular una identidad de otro proveedor activo de su organización. El flujo es el OIDC de ADR-0046 §3, con `selectAccount`, armado por la API, y el resultado se vincula al agente de la sesión. ADR-0026 ya lo permite porque no amplía privilegios. Una identidad que ya pertenece a otro agente se rechaza.
5. **Desvincular.** El agente puede desvincular una identidad con tres condiciones:
   - nunca la última;
   - nunca la de la sesión actual, para que nadie se deje afuera a sí mismo a mitad de la sesión;
   - nunca, si eso lo deja sin identidad en un proveedor activo.

   Al desvincular se revocan las sesiones abiertas con esa identidad (ADR-0046 §12).
6. Un administrador no desvincula identidades de otro agente desde el perfil. Si necesita cortar un acceso, desactiva al agente o deshabilita el proveedor, como hasta ahora.

### 5. Preferencias

1. Las preferencias del agente se guardan **en la API, en el agente**, como un objeto `preferences` con valores por defecto explícitos, y siguen a la persona en cualquier navegador. El panel mantiene una copia local solo para pintar antes de que llegue la respuesta. Al iniciar sesión, la copia del servidor gana.
2. **Las preferencias del agente:**

   | Preferencia | Valores | Por defecto | Notas |
   |---|---|---|---|
   | Tema | `system`, `light`, `dark` | `system` | Modifica ADR-0097 §5: deja de ser solo del navegador. Las pantallas previas al ingreso siguen usando la copia local (ADR-0101). |
   | Idioma del panel | `es`, `en` | idioma del navegador si está soportado; si no, `es` | Reemplaza la cookie `tasuke_locale` como fuente de verdad; la cookie queda como copia. Servirá para correos y mensajes directos de Slack a agentes cuando existan. |
   | Zona horaria | IANA, p. ej. `America/Santiago` | la del navegador en el primer ingreso | Ver §5.4. |
   | Densidad de la bandeja | `comfortable`, `compact` | `comfortable` | |
   | Disposición de la bandeja | la de `tasuke.inbox.layout` | la actual | Pasa de `localStorage` al agente. |
   | Vista inicial | una vista de la bandeja que el agente puede ver | la bandeja por defecto | Si la vista deja de existir o de ser visible, se usa la por defecto sin error. |
   | Tiempo del SLA | `relative`, `dateTime`, `auto`, `both` | `relative` | Agregada por [ADR-0139](0139-formato-del-tiempo-del-sla-como-preferencia-del-agente.md): cómo escribe el badge del SLA el vencimiento. |

3. **Lo que no es del agente.** Esto lo deciden la organización, un administrador o el producto, y no aparece en el perfil más que como información: el calendario laboral y su zona (por producto, ADR-0058), el idioma de los mensajes al cliente (por producto), el remitente y la firma de las respuestas (por producto, ADR-0048), el idioma de Slack de la instalación (`SLACK_LOCALE`), quién recibe cada notificación (reglas y automatizaciones), los proveedores habilitados, y los roles y equipos.
4. **Zona horaria y SLA.** La zona del agente solo cambia **cómo se muestran** las fechas y horas en el panel. Los relojes de SLA, los vencimientos y los feriados se siguen calculando con el calendario del producto (ADR-0058). Cuando la zona del agente es distinta de la del calendario, el detalle del SLA muestra también la hora en la zona del producto («vence 18:00, 15:00 en Santiago») para que nadie interprete mal el horario laboral.
5. Cada preferencia se valida por separado. Un valor desconocido se rechaza con Problem Details, nunca se descarta en silencio.

### 6. Notificaciones

1. **Quién recibe cada aviso lo sigue decidiendo la organización:** reglas, roles y automatizaciones (`notification.policy.ts`, ADR-0085). El agente no puede suscribirse a algo que la política no le envía.
2. **El agente decide por qué canal le llega.** Las preferencias son una matriz de tipo de aviso (`NotificationKind`) por canal (`PANEL`, `EMAIL`, `SLACK`). Hoy solo existe `PANEL`; los otros dos se muestran deshabilitados con «Próximamente» y no se guardan hasta que haya un notificador (SP-18/19 para Slack, el correo a agentes que ADR-0069 dejó para después).
3. **La campana del panel no se apaga.** El panel es el espacio de trabajo completo (ADR-0037), así que toda notificación queda en la campana. En `PANEL` el agente solo elige si un tipo **además** suena o aparece como aviso emergente.
4. **Avisos que no se pueden silenciar.** Solo `SLA_BREACHED` y las asignaciones directas (`TICKET_ASSIGNED`) no se pueden silenciar, en ningún canal que exista. Las derivaciones (`ESCALATION_*`) sí se pueden silenciar, porque igual quedan en la campana.

### 7. Casos de uso, eventos y errores

1. Cada cambio es un caso de uso del contexto `identity` y autoriza en su política, nunca en la UI ni en el guard (regla de oro 9). Las políticas comparan el actor con el agente que se modifica; el guard solo produce el `ActorRef`.

   | Caso de uso | Actor | Evento |
   |---|---|---|
   | `ChangeOwnAvatar` (subir o tomar del proveedor) | el propio agente | `identity.agent-avatar-changed` |
   | `RemoveOwnAvatar` | el propio agente | `identity.agent-avatar-removed` |
   | `RemoveAgentAvatar` | `TENANT_ADMIN`, con motivo | `identity.agent-avatar-removed` (con `reason` y `removedBy`) |
   | `SyncAgentDisplayName` (dentro del ingreso) | el agente que ingresa | `identity.agent-renamed` |
   | `RenameAgent` (solo sin proveedor confiable, §3.3) | `TENANT_ADMIN` | `identity.agent-renamed` (con `renamedBy`) |
   | `UpdateOwnPreferences` | el propio agente | `identity.agent-preferences-updated` (claves cambiadas, sin valores) |
   | `LinkOwnIdentity` | el propio agente | `identity.identity-linked` (ya existe) |
   | `UnlinkOwnIdentity` | el propio agente | `identity.identity-unlinked` (ya existe) |
   | `SetProviderAccountManagementUrl` | `TENANT_ADMIN` | el evento de actualización del proveedor que ya existe |

2. Los eventos se publican por el outbox en la misma transacción y alimentan la auditoría (ADR-0021). Llevan ids, el proveedor, las claves cambiadas y la versión de la imagen. Nunca llevan el nombre, el correo, la imagen ni la zona horaria: la auditoría registra **que** cambió el nombre, no el valor. Las preferencias no generan actividad en tickets.
3. Los errores son de dominio, se traducen a Problem Details (RFC 9457) y cada uno suma su fila en `domain-error-problems.ts`:

   | Código | HTTP | Cuándo |
   |---|---|---|
   | `AVATAR_TOO_LARGE` | 413 | el archivo o las dimensiones superan el máximo |
   | `UNSUPPORTED_AVATAR_TYPE` | 415 | la firma de bytes no es PNG, JPEG ni WebP |
   | `INVALID_AVATAR_IMAGE` | 422 | la imagen no se puede decodificar o es más chica que 128 px |
   | `PROVIDER_PICTURE_UNAVAILABLE` | 422 | el proveedor no es confiable, no hay `picture`, la descarga falló o la sesión es desconocida; el motivo va en `problemField` (`UNTRUSTED_PROVIDER`, `NOT_LINKED`, `NO_PICTURE`, `FETCH_FAILED`, `SESSION_UNKNOWN`), nunca la URL |
   | `LAST_IDENTITY_CANNOT_BE_UNLINKED` | 409 | se intenta quitar la última identidad o la única en un proveedor activo |
   | `CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED` | 409 | se intenta quitar la identidad de la sesión actual |
   | `CURRENT_SESSION_UNKNOWN` | 409 | el token no nombra su sesión (§9.1), así que no se sabe cuál es la identidad de la sesión actual y no se desvincula ninguna |
   | `IDENTITY_ALREADY_LINKED` | 409 | la identidad ya pertenece a otro agente |
   | `INVALID_AGENT_PREFERENCES` | 422 | un valor desconocido, con `problemField`; silenciar un aviso del §6.4 da el motivo `UNSILENCEABLE_NOTIFICATION` |
   | `SELF_ONLY_OPERATION` | 403 | un agente intenta cambiar el perfil de otro |
   | `DISPLAY_NAME_MANAGED_BY_PROVIDER` | 409 | un administrador intenta renombrar a un agente que tiene un proveedor confiable vinculado |
   | `IDENTITY_LINK_REFUSED` | 422 | no se pudo iniciar o completar la vinculación (proveedor desconocido o deshabilitado, URI de retorno no registrada, estado desconocido, usado, vencido o de otro agente, código o token rechazado); una sola respuesta para todos los casos, y el motivo queda solo en el registro |
   | `AGENT_AVATAR_NOT_FOUND` | 404 | no hay imagen de esa versión para ese agente en la organización de quien pide (sin imagen, otra versión u otra organización responden igual) |

   La vinculación también gasta el presupuesto de la identidad verificada que gastan sus ingresos (ADR-0046 §6), con la misma clave: superado, responde 429 `RATE_LIMITED`.

### 8. Contrato de la API y del SDK

1. Todo es aditivo dentro de `/v1`. No se renombra ni se quita nada.
   - `GET /v1/me` suma `avatar` (`{ version, url64, url256 } | null`) y `preferences`. Sigue sin el correo.
   - `GET /v1/me/profile` devuelve lo que necesita la página, incluidos el correo (solo para el propio agente) y las identidades vinculadas, con el proveedor, el tipo, el último ingreso y `accountManagementUrl`.
   - `PUT /v1/me/avatar` (multipart), `POST /v1/me/avatar/from-provider`, `DELETE /v1/me/avatar` y `DELETE /v1/agents/{id}/avatar` (administrador, con motivo).
   - `GET /v1/agents/{id}/avatar?size=64|256&v=<n>`.
   - `PATCH /v1/me/preferences` (fusión parcial y validada).
   - `POST /v1/me/identities/link` (inicia el flujo OIDC de ADR-0046 §3) y `DELETE /v1/me/identities/{provider}`.
   - Las listas de agentes que ya devuelven `displayName` (`GET /v1/agents` y `GET /v1/products/{id}/agents`) suman `avatar`, también opcional.
   - `GET /v1/me/account-notices`, `GET /v1/me/account-notices/unread-count` y `POST /v1/me/account-notices/{id}/read`: los avisos sin ticket del propio agente (hoy `AGENT_RENAMED`, §3.6, y `AGENT_AVATAR_REMOVED`, §2.10). `GET /v1/me/notifications` exige el ticket en cada aviso, así que estos van aparte para no romper `/v1`; la campana del panel junta las dos listas. El conteo de no leídos se detiene en el mismo tope que el de los avisos de tickets.
   - `POST /v1/me/identities/link/callback` completa la vinculación del §4.4 con el `state` y el `code` del proveedor.
2. Se regenera `apps/api/openapi.json` y el SDK (`pnpm turbo run generate`). El panel usa estos endpoints solo a través de `@tasuke/sdk` y del BFF. Un cliente de `/v1` que ignora los campos nuevos sigue funcionando.
3. Los endpoints del perfil aceptan solo tokens de agente. Un token de cliente o una clave de servicio se rechazan (regla de oro 10).

### 9. Datos personales, desactivación y retención

1. **Datos mínimos.** El perfil suma la imagen (normalizada y sin metadatos), la zona horaria y las preferencias de presentación y notificación. Nunca se guarda el archivo original.
   - **URL de la foto del proveedor.** Se guarda solo en la sesión del servidor (`agent_sessions`), tal como llegó en el claim `picture` del ingreso y solo si es una URL `https` sin credenciales, para que «Usar la foto de mi cuenta» (§2.7) pueda descargarla durante esa sesión. Se borra con la sesión, cuando se purga (vencimiento absoluto más 7 días). Nunca se guarda en el agente, en los eventos, en la auditoría ni en los registros.
   - **Token sin sesión.** Los tokens de agente nombran su sesión con el claim `sid`. Un token emitido antes de que existiera, o por el intercambio de tokens, no lo trae, y entonces la API no sabe con qué identidad ni con qué foto se ingresó. Falla cerrado hasta el siguiente ingreso o refresco de la sesión del panel: desvincular responde 409 `CURRENT_SESSION_UNKNOWN`, y «Usar la foto de mi cuenta» responde 422 `PROVIDER_PICTURE_UNAVAILABLE` con el motivo `SESSION_UNKNOWN`.
2. **Al desactivar un agente** (`identity.agent-deactivated`), un consumidor idempotente borra el contenido de su imagen de `AgentAvatarStore` y pone `avatar` en `null`. También borra las preferencias de notificación y restablece las demás. Se conservan el nombre visible (los tickets, la auditoría y los correos ya enviados lo necesitan para la historia), las identidades vinculadas (ADR-0046 §13 impide reactivar por JIT a quien ya las tiene) y la fecha del último ingreso con cada una (§4.2), que es un dato de seguridad. Si se reactiva, vuelve con iniciales y preferencias por defecto.

   **Reactivación antes del borrado.** El consumidor corre después de la desactivación, por el outbox, y con el agente activo ya no borra nada. Por eso la reactivación (`ReactivateAgent`) borra lo mismo en su propia transacción: si el consumidor todavía no corrió, quita la imagen y restablece las preferencias junto con la reactivación, con los mismos eventos (`identity.agent-avatar-removed` e `identity.agent-preferences-updated`, solo con la versión y las claves). El contenido de la imagen se borra después de confirmar; si falla el almacenamiento, lo borra el barrido del punto 3. Si el consumidor ya corrió, la reactivación no encuentra nada que borrar. Los agentes que se reactivaron antes de este cambio conservan lo que tenían: no se limpian con una migración.
3. **Retención de la imagen.** Se guarda solo la versión vigente. Al reemplazarla o quitarla, el contenido anterior se borra en la misma operación, o lo borra un barrido programado si falla el almacenamiento. Nunca se borra por antigüedad mientras el agente está activo. La regla de retención de adjuntos de ADR-0072 no la alcanza.
4. **Registros.** No se registran el nombre, el correo, la imagen ni la URL del proveedor (skill `observability-logging`). Los registros llevan solo el id del agente y los ids de los eventos.

## Consecuencias

- El agente tiene un lugar propio para su imagen, sus preferencias y sus cuentas, sin que Tasuke Desk asuma contraseñas ni MFA.
- Las preferencias siguen a la persona entre navegadores. A cambio, cada cambio es una escritura auditada, y el panel necesita la copia local para no pintar dos veces.
- El nombre siempre coincide con el del proveedor confiable. Quien quiera otro nombre lo cambia en su proveedor o se lo pide a TI. Un cambio en el proveedor modifica el remitente de las respuestas siguientes al cliente sin que nadie lo apruebe en Tasuke.
- Con Google personal el nombre queda fijo desde el alta, sin forma de cambiarlo dentro de Tasuke (ver Preguntas abiertas).
- Aparece un espacio de almacenamiento nuevo, `AgentAvatarStore`, con su barrido de huérfanos y su copia de seguridad en las instalaciones con GridFS.
- La API necesita una biblioteca de decodificación de imágenes (por ejemplo `sharp`) solo en el adaptador de infraestructura, con límites de píxeles para evitar bombas de descompresión.
- Los proveedores suman `accountManagementUrl`, y la configuración de proveedores del administrador tiene un campo más.
- La política de notificaciones suma un paso final que filtra por los canales que eligió el agente, y los avisos que no se pueden silenciar quedan fijados en código.

## Alternativas consideradas

- **Contraseñas propias solo en instalaciones autohospedadas sin SSO.** Descartada. Reemplazaba en parte a ADR-0011 y obligaba a resolver el hasheo, la política, MFA, la recuperación sin correo a agentes y el límite de intentos. Era un segundo camino de ingreso que mantener y no sirve para el servicio administrado. Google personal u OIDC ya cubren a quien no tiene SSO corporativo.
- **Empaquetar un IdP (Keycloak, Authentik o Zitadel) en el compose autohospedado.** No se decide aquí. Mantiene ADR-0011, pero suma un servicio que operar. Puede documentarse más adelante como guía de despliegue sin cambiar este ADR, porque se registraría como un proveedor OIDC más.
- **Nombre editable por el agente.** Descartada. El nombre llega al cliente en el remitente y la firma, y una sola fuente evita nombres que confundan al cliente.
- **Nombre editable que se sincroniza hasta que el agente lo edita.** Descartada. Obliga a guardar el origen del nombre y explicar dos comportamientos.
- **Guardar las preferencias solo en el navegador** (lo que hoy dice ADR-0097 §5). Descartada. No siguen a la persona, y las preferencias de notificación necesitan servidor de todos modos.
- **Repartir las preferencias entre la API y el navegador** (el tema, la densidad y la disposición locales). Descartada. Deja dos lugares para el mismo perfil y el tema no viaja entre dispositivos.
- **Guardar la imagen como un adjunto más.** Descartada. La retención por días de ADR-0072 la borraría, y mezclaría un dato del agente con el contenido de los tickets.
- **Enlazar la foto del proveedor por URL.** Descartada. Expone al navegador del agente a un tercero en cada carga, no respeta la normalización y la URL puede cambiar o vencer.
- **Mostrar la imagen al cliente en el widget o los correos.** Descartada por datos personales mínimos: el cliente ya ve el nombre según la configuración del producto.
- **Permitir al administrador editar el perfil de otros.** Descartada, salvo quitar la imagen con motivo (§2.10).

## Preguntas abiertas

1. **Correo de un agente.** El cambio del correo (con su efecto en el vínculo con Slack) queda fuera. ¿Va en un ADR de administración de agentes?

Resueltas al aceptar (2026-11-06): con varias identidades confiables gana el último ingreso (§3.2); un `TENANT_ADMIN` corrige el nombre solo sin proveedor confiable (§3.3); el cambio de nombre se avisa con `AGENT_RENAMED` (§3.6); solo `SLA_BREACHED` y `TICKET_ASSIGNED` no se pueden silenciar (§6.4).

## Tareas de implementación (si se acepta)

1. API, dominio: sumar `avatar`, `preferences` y los métodos `changeAvatar`, `removeAvatar`, `rename` y `updatePreferences` al agregado `Agent`, con sus eventos y errores, y las pruebas primero.
2. API, aplicación: los casos de uso y políticas del §7, incluido `UnlinkOwnIdentity` sobre el `unlinkIdentity` existente.
3. API, ingreso: sincronizar `displayName` en `complete-oidc-sign-in` y `open-agent-session` según §3, con pruebas por tipo de proveedor.
4. API, infraestructura: el puerto `AgentAvatarStore` con sus adaptadores GridFS y S3, la normalización de imágenes con límites, la descarga acotada de la foto del proveedor y las pruebas de contrato del repositorio.
5. API, desactivación: el consumidor de `identity.agent-deactivated` que borra la imagen y restablece las preferencias, y el barrido de imágenes huérfanas en `scheduled_tasks`.
6. API, proveedores: el campo `accountManagementUrl`, su validación y los valores precargados para Google.
7. API, HTTP: los controladores del §8, las filas de Problem Details, la regeneración de `openapi.json` y del SDK, y la verificación de compatibilidad con `/v1`.
8. API, notificaciones: el filtro por canal en `notification.policy.ts` y la lista de avisos que no se pueden silenciar.
9. Panel: la página `/profile` con sus cuatro secciones, el recorte accesible por teclado, `UiAgentMark` con imagen, y el pie del riel enlazado al perfil.
10. Panel: llevar el tema, el idioma, la densidad, la disposición y la vista inicial a las preferencias del servidor con copia local, y migrar los valores locales existentes en el primer ingreso.
11. Panel: mostrar las horas en la zona del agente, con la hora del calendario del producto en el SLA (§5.4).
12. Panel: las claves de i18n en `es` y `en`, y las pruebas de Playwright del recorte con teclado, del cambio de preferencias y de la desvinculación.
13. Documentación: actualizar el encabezado de ADR-0097 (`Modificada por`), el glosario (`docs/03-modelo-de-dominio.md`: imagen, preferencias del agente y la fila obsoleta de `PLATFORM_ADMIN`), y sumar la fila en `docs/11-oportunidades-y-paridad.md`.
