# ADR-0029: Licencia del núcleo

- Estado: Propuesta
- Implementación: Pendiente (propuesta sin aceptar)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (afectaría el registro del SDK, hoy privado)
- Fecha: 2026-10-04

## Contexto
Con el modelo de ADR-0028, la licencia define quién puede ofrecer Tasuke como servicio y
en qué condiciones. Cambiarla después de publicar es costoso: Redis pasó de BSD a
licencias restrictivas y nació el fork Valkey; Terraform tuvo su fork OpenTofu; Redis y
Elastic terminaron volviendo a ofrecer AGPL. Además, el SDK y el widget se embeben en
productos de terceros.

## Decisión propuesta
- Servidor y paquetes de backend bajo AGPL-3.0, como el servidor de Bitwarden, Zammad y
  FreeScout: quien ofrezca Tasuke como servicio debe publicar sus cambios.
- `@tasuke/sdk`, `@tasuke/widget` y `@tasuke/contracts` bajo una licencia permisiva (MIT o
  Apache-2.0), para que cualquier producto los integre sin obligaciones copyleft.
- CLA para contribuciones externas, para conservar la opción de doble licencia.
- Si algún día existe código propietario, irá en un directorio separado desde el inicio,
  como `bitwarden_license/` en Bitwarden o `enterprise/` en Chatwoot.
- Validar con un abogado antes de publicar el repositorio.

## Consecuencias
Protege la versión alojada frente a terceros que revendan el servicio sin aportar
cambios. Algunas empresas evitan AGPL por política interna; se acepta. La licencia
permisiva de los clientes facilita la adopción del widget y el SDK.

## Alternativas consideradas
MIT para todo, como la edición comunitaria de Chatwoot (máxima adopción, pero cualquiera
puede alojarlo y venderlo); licencias "source available" como BSL o SSPL (no son open
source según la OSI y generan rechazo en la comunidad).
