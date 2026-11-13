# syntax=docker/dockerfile:1.7
# Tasuke Desk admin panel image (Nuxt SPA and its BFF; ADR-0031: the panel has an image of its own).
#   docker build -f apps/admin/Dockerfile -t tasuke-panel:local .      (context: the repository root)
# Configuration is read at start from NUXT_* variables (docs/09-autenticacion.md, docs/13-instalacion.md).

# Node 24 is the version of .nvmrc and of "engines" (ADR-0022). Change the major only together with them.
ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
# pnpm comes from "packageManager" in package.json through corepack.
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Dependencies first: this layer is reused while the lockfile does not change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=tasuke-pnpm-store,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=tasuke-pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "admin..."
# The installed version, shown at the foot of the rail; Nuxt bakes it into the build (runtimeConfig.public.version). Blank builds show `dev`.
ARG TASUKE_VERSION=""
ENV TASUKE_VERSION=${TASUKE_VERSION}
# Builds @tasuke/sdk first, then the panel. Nitro bundles the server and its dependencies into .output.
RUN pnpm --filter "admin..." run build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/admin/.output ./.output
# Files stay owned by root and read-only for the process user.
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/login').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", ".output/server/index.mjs"]
