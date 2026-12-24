# ADR-0016: Tasuke Desk como servicio API-first, consumidores externos y versionado

- Estado: Aceptada
- Implementación: Parcial (el SDK no se publica en un registro (`private: true`); los indicadores agregados con el alcance
  `analytics:read` están en [ADR-0164](0164-indicadores-de-soporte-para-un-servidor.md) y
  [ADR-0165](0165-indicadores-de-resolucion-por-tema-para-un-servidor.md))
- Fecha: 2026-10-03
- Modificada por: [ADR-0040](0040-sesion-del-panel-con-refresh-en-el-servidor.md) (el BFF del panel abre una sesión en el servidor con un refresh token rotativo; el intercambio de este ADR no cambia y sigue siendo el camino de los backoffices), [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (la audiencia de un proveedor OIDC es su client id, siempre exclusivo del ingreso del personal; `tasuke-agent` queda para el puente)

## Contexto
Tasuke Desk es agnóstica al producto (ADR-0015). El backoffice de iBuilder, que vive en otro
repositorio, necesita mostrar indicadores de soporte, ver y actuar sobre los tickets de una
empresa y llevar al personal al panel de Tasuke. Otros productos podrán hacer lo mismo. Esto
convierte a la API en un contrato público que debe ser seguro, estable y versionado.

## Decisión

### Modelo
Tasuke Desk es **API-first**: toda funcionalidad está disponible en la API y la autorización
vive en los casos de uso, nunca en una interfaz. Una UI puede ocultar acciones, pero no otorga
permisos ni puede saltarse las reglas de oro. Tasuke ofrece sus propios clientes (Slack para
agentes, el panel para configuración y operación, el widget para clientes); construir una UI
propia es opcional y se reserva para casos que esos clientes no cubren.

Hay tres tipos de llamador, siempre con autenticación distinta: agente (token de agente de
Tasuke), cliente (JWT firmado por el producto, audiencia `tasuke-contact`) y servicio (API key
con alcances, solo servidor a servidor).

### Integración de un backoffice (primer caso: iBuilder)
Toda llamada sale del servidor del backoffice con `@tasuke/sdk`; el navegador nunca habla
directamente con Tasuke.
1. **Indicadores agregados:** API key del producto con alcance de solo lectura de estadísticas
   (`analytics:read`). Devuelve agregados, no contenido de tickets.
2. **Acciones en nombre de una persona:** el backoffice intercambia el token de la persona en
   su proveedor de identidad por un token de agente de Tasuke (`POST /auth/exchange`). Tasuke
   acepta solo emisores configurados como proveedores de agentes, exige una audiencia exclusiva
   para personal interno (`tasuke-agent`) y que la identidad esté vinculada a un `Agent` activo.
   El token emitido dura 15 minutos y no incluye refresh: el backoffice vuelve a intercambiar (el panel, que no puede, usa la sesión de ADR-0040).
   La auditoría registra a la persona, no al backoffice. El mismo intercambio lo usa el BFF del
   panel de Tasuke.
3. **Operación completa:** enlace directo al panel de Tasuke, con el mismo proveedor de
   identidad (sin segundo inicio de sesión).

`@tasuke/sdk` se publica en un registro privado de paquetes con versionado semántico.

### Versionado de la API
- Versión mayor en la ruta (`/v1`). Dentro de una versión mayor solo hay cambios aditivos:
  endpoints nuevos, campos opcionales nuevos, campos nuevos en respuestas.
- Los consumidores deben tolerar campos desconocidos y valores de enumeración nuevos; el SDK lo
  documenta.
- Un cambio incompatible crea una nueva versión mayor que convive con la anterior. La versión
  anterior se marca con los encabezados `Deprecation` y `Sunset`, se avisa a los consumidores
  y se mantiene al menos 6 meses.
- CI compara el OpenAPI del PR con el de la rama principal y falla ante un cambio incompatible
  que no venga con una nueva versión mayor. La versión mayor del SDK acompaña los cambios
  incompatibles.

## Consecuencias
- Cualquier interfaz, propia o de terceros, respeta las mismas reglas de negocio.
- La API pasa a ser un contrato: exige disciplina de versionado, documentación y publicación
  del SDK.
- El intercambio de tokens depende de que el proveedor de identidad de cada producto emita la
  audiencia `tasuke-agent` solo para su personal interno. En iBuilder v2, `api-auth` firma con
  RS256 y publica JWKS, por lo que Tasuke verifica con la clave pública sin compartir secretos.
- Los indicadores del backoffice dependen del contexto `analytics`, previsto para una fase
  posterior del roadmap.

## Alternativas consideradas
- **Backoffice llamando con una API key para todo:** más simple, pero las acciones quedarían
  atribuidas al servicio y no a la persona, sin aplicar sus permisos.
- **Validar en Tasuke cualquier token de iBuilder:** permitiría usar el token de un cliente
  como token de agente, lo que viola la separación de audiencias.
- **Versionado por encabezado o por fecha:** más flexible, pero menos visible para
  consumidores y herramientas que la versión en la ruta.

## Actualización (2026-10-18): cambios incompatibles en /v1 durante 0.x

Mientras el producto esté en `0.x` y `/v1` no tenga consumidores publicados, una versión menor puede romper `/v1` sin
crear `/v2`, solo si se cumplen las tres condiciones:

1. Cada hallazgo de la comprobación de compatibilidad (oasdiff, nivel `ERR`) figura en un archivo de cambios aceptados
   propio de la versión base, `.github/oasdiff/accepted-breaks-<etiqueta base>.txt`, revisado en la pull request o el
   commit de la versión. CI lo aplica solo cuando la base de la comparación es exactamente esa etiqueta, así que
   cualquier otro cambio incompatible sigue fallando.
2. Las notas de versión ([17](../17-notas-de-version.md)) lo declaran en «Cambios que rompen».
3. Lo decide el responsable de producto.

A partir de `1.0.0` rige la regla de este ADR sin excepciones: un cambio incompatible va en `/v2`, con `/v1` marcada con
`Deprecation` y `Sunset` durante al menos 6 meses.

El primer uso es `0.2.0` frente a `v0.1.0` (`accepted-breaks-v0.1.0.txt`), decidido el 2026-10-18 porque `0.1.0` no
tuvo clientes ni entorno desplegado:

- `POST /v1/products` exige la propiedad nueva `timeZone`.
- `GET /v1/tickets`: los filtros `assignee`, `ownerTeamId`, `priority`, `statusCategory` y `topicId` pasan a aceptar uno
  o varios valores (de 1 a 20). Un solo valor sigue funcionando, pero el documento OpenAPI los describe como listas.
- `PUT /v1/tickets/{id}/assignee` responde `assigneeId: null` cuando el ticket queda sin responsable.
