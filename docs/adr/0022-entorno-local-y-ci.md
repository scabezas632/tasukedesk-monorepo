# ADR-0022: Entorno local y CI

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0031](0031-perfiles-de-instalacion.md) (Compose de producción e imagen con roles)
- Fecha: 2026-10-03

## Contexto
ADR-0001 dejó abierto el orquestador del monorepo ("Turborepo/Nx"), las skills mencionaban Jest y
Vitest, Testcontainers y `mongodb-memory-server` como alternativas, y Express y Fastify como
adaptadores HTTP. ADR-0021 exige un réplica set de Mongo desde el día uno. Este ADR fija el
entorno de desarrollo, las herramientas de prueba y el pipeline de CI.

## Decisión

### Monorepo
pnpm workspaces + **Turborepo**. Nx queda descartado.

### Node.js
**Node.js 24** (nombre en clave Krypton), fijado en `.nvmrc`. Según el calendario oficial de
versiones (nodejs/Release), es la LTS activa desde 2025-10-28; pasa a mantenimiento el
2026-10-20 y recibe soporte hasta 2028-04-30. Node 26 será LTS el 2026-10-28. Se mantiene 24
porque es el objetivo con que se verificaron NestJS 12 y Nuxt 4.5 (skill `monorepo`); migrar a
26 exige comprobarlo y una nota en este ADR.

### Desarrollo local
Docker Compose con **MongoDB como réplica set de un solo nodo** (imagen `mongo:8.2`: la serie 8.0 no arranca en kernels Linux 6.19 o superiores, SERVER-121912; `--replSet`,
inicialización automática) para soportar transacciones. La API corre en el host y se conecta con
`directConnection=true`. RabbitMQ se agrega al Compose en la Fase 2. La versión de MongoDB debe
coincidir con la de producción (pendiente de confirmar).

### Pruebas
- **Vitest** es el único ejecutor de pruebas (dominio, casos de uso, contrato, e2e, paquetes y
  panel). No se usa Jest.
- Las pruebas con Mongo usan `MongoMemoryReplSet` de `mongodb-memory-server` (11.x) con
  `replSet: { count: 1, storageEngine: 'wiredTiger' }`, necesario para transacciones. La versión del
  binario se fija con `MONGOMS_VERSION` en la misma serie que el Compose.
- E2E de la API con supertest sobre el adaptador Express; Playwright para widget y panel.
- Testcontainers solo se admite para RabbitMQ (topología, Fase 2), que no tiene equivalente en
  memoria.

### Adaptador HTTP
Express (`@nestjs/platform-express`). Cambiar a Fastify requiere un ADR nuevo.

### CI (GitHub Actions)
En cada pull request, con historial completo para `--affected`:
1. `pnpm install --frozen-lockfile` con Node de `.nvmrc`.
2. Comprobaciones de límites (panel solo importa `@tasuke/sdk`; `oxide.ts` solo en el núcleo).
3. `lint`, `typecheck` y `test` vía Turborepo (`--affected`; completo en `main`).
4. `generate:check`: el SDK no está desactualizado.
5. Diferencia de `openapi.json` contra `main`: falla ante cambios incompatibles sin versionar
   (ADR-0016).
6. `build`.
7. `test:e2e`.

Se cachean el almacén de pnpm, el directorio `.turbo` y el binario descargado por
`mongodb-memory-server`. El caché remoto de Turborepo es opcional y no recibe archivos `.env`.

## Consecuencias
- Un solo ejecutor de pruebas y una sola forma de levantar Mongo en local y en CI.
- Las pruebas con Mongo descargan un binario la primera vez; el caché de CI lo evita.
- Subir de Node 24 a 26 es una decisión explícita, no un efecto de "LTS actual".
- Fijar Express evita ramas condicionales en filtros, logging e instrumentación.

## Alternativas consideradas
- **Nx:** más funciones, pero Turborepo cubre las tareas y el caché con menos configuración.
- **Jest:** su soporte de ESM con NestJS 12 es más frágil que el de Vitest.
- **Testcontainers para Mongo:** más fiel, pero más lento y exige Docker en cada ejecución;
  `MongoMemoryReplSet` basta para transacciones.
- **Mongo sin réplica set en local:** no permite transacciones y haría divergir el entorno.
- **Fastify:** mejor rendimiento bruto, sin necesidad medida; Express es el predeterminado de Nest.
