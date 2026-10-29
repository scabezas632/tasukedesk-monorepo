# Documentación — Tasuke Desk

Documentación funcional y de arquitectura de Tasuke Desk interna multiproducto.
La documentación está en español; el código, comentarios, commits y PRs van en inglés
(ver `CLAUDE.md` y el glosario en `03-modelo-de-dominio.md`).

| Documento | Contenido |
|---|---|
| [01 Visión y alcance](01-vision-y-alcance.md) | Objetivo, actores, alcance del MVP |
| [02 Arquitectura](02-arquitectura.md) | Monorepo, hexagonal, bounded contexts, persistencia, mensajería, manejo de errores |
| [03 Modelo de dominio](03-modelo-de-dominio.md) | Agregados, estados, máquinas de estado, glosario ES → código |
| [04 Casos de uso](04-casos-de-uso.md) | Casos de uso por actor |
| [05 Flujos](05-flujos.md) | Ingreso, derivación, envío diferido, automatizaciones |
| [06 Integraciones](06-integraciones.md) | Slack, correo, Linear, widget, API, RabbitMQ |
| [07 Requisitos no funcionales](07-requisitos-no-funcionales.md) | Seguridad, privacidad, auditoría, calidad, observabilidad |
| [08 Roadmap](08-roadmap.md) | Fases e ideas de backlog |
| [09 Autenticación](09-autenticacion.md) | Actores, proveedores de identidad, tokens, API keys |
| [10 Análisis competitivo](10-analisis-competitivo.md) | Qué gusta y qué duele de las principales mesas de ayuda y de los helpdesks open source |
| [11 Oportunidades y paridad](11-oportunidades-y-paridad.md) | Qué igualar, qué resolver mejor, anti-patrones, conflictos pendientes y propuesta para el roadmap |
| [12 Modelo de producto](12-modelo-de-producto.md) | Producto open source autohospedable y servicio gestionado, licencia, requisitos de instalación, contrato de API |
| [13 Instalación](13-instalacion.md) | Instalación autohospedada del piloto con Docker Compose e imágenes publicadas: requisitos, DNS, Google Workspace, secretos, primer administrador, verificación |
| [14 Operación](14-operacion.md) | Actualizaciones, respaldo y restauración, logs y monitoreo de una instalación autohospedada |
| [15 Despliegue en Kubernetes](15-despliegue-en-kubernetes.md) | Instalación en EKS con MongoDB Atlas, ALB y ACM: chart de Helm, secretos en AWS Secrets Manager, bucket de adjuntos con Terraform, actualización, vuelta atrás y respaldo |
| [16 Versiones y publicación](16-versiones-y-publicacion.md) | Política de versiones, qué publica cada versión (imágenes y chart en GHCR), acceso a los paquetes privados, caché de ECR y verificación de firmas y atestaciones |
| [17 Notas de versión](17-notas-de-version.md) | Qué trae cada versión, cómo instalar o actualizar, migraciones de datos, cambios que rompen y artefactos publicados (también es el texto del Release en GitHub) |
| [18 Roles y permisos](18-roles-y-permisos.md) | Qué puede hacer cada rol (agente, supervisor, administrador del producto y de la organización) y los demás actores |
| [ADRs](adr/) | Decisiones de arquitectura |

## Sitio de documentación

Las guías públicas (13 a 16) se publican, junto con la página de inicio, en el sitio de `apps/site` (Astro y
Starlight). El sitio las lee desde esta carpeta, sin copias: se editan aquí y el sitio las toma tal cual. Cada guía
publicada lleva al inicio su frontmatter de Starlight (`title`, `description`, `slug` y `sidebar`), y su `slug` debe
coincidir con la lista de `apps/site/src/guides.ts`. El resto de los documentos y los ADRs no se publican: en el sitio,
un enlace a ellos queda como texto, y un enlace entre guías apunta a su página del sitio.

Para verlo en local:

```bash
corepack pnpm --filter site dev       # http://localhost:4321, se recarga al editar las guías
corepack pnpm --filter site build     # sitio estático en apps/site/dist; falla si hay un enlace interno roto
corepack pnpm --filter site preview   # sirve apps/site/dist en http://localhost:4321
```

El sitio todavía no se publica en ningún servidor; la CI lo construye y valida sus enlaces en cada cambio.
