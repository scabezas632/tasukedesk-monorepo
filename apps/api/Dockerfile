# syntax=docker/dockerfile:1.7
# Tasuke Desk application image (ADR-0031): one image, the role is chosen at start.
#   docker build -f apps/api/Dockerfile -t tasuke-api:local .      (context: the repository root)
#   Optional: --build-arg TASUKE_VERSION=<tag> (recorded with every data migration applied).
# Roles: `api` (HTTP API plus the in-process outbox dispatcher of the light profile; runs the pending data
# migrations first unless MIGRATIONS_AUTO_RUN=false), `migrate` (only the data migrations, then exits:
# docs/14-operacion.md) and `doctor` (read-only diagnosis of the installation; exit 0 all good, 1 a failure,
# 2 warnings only: docs/14-operacion.md). `worker` and `scheduler` are reserved names that refuse to start until
# they exist.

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
# The widget is built here too (ADR-0113 §3): the API serves its bundle from a directory of files, never by importing the package.
RUN --mount=type=cache,id=tasuke-pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "api..." --filter "@tasuke/widget..."
# The widget bundle records the release version in the ticket context it sends (ADR-0118 §8); empty means "dev".
ARG TASUKE_VERSION=""
RUN TASUKE_VERSION=${TASUKE_VERSION} pnpm --filter "api..." --filter "@tasuke/widget..." run build
# A self-contained copy of the api package with production dependencies only (workspace packages included as built).
RUN --mount=type=cache,id=tasuke-pnpm-store,target=/pnpm/store \
    pnpm --filter api deploy --prod --offline /out

FROM ${NODE_IMAGE} AS runtime
ARG TASUKE_VERSION=""
ENV NODE_ENV=production \
    PORT=3000 \
    TASUKE_ROLE=api \
    TASUKE_VERSION=${TASUKE_VERSION}
WORKDIR /app
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
# ADR-0113 §3 and ADR-0170 §8: the widget's and the academy's files the API serves at /v1/widget/tasuke-widget.js and /v1/widget/tasuke-academy.js
# (WIDGET_BUNDLE_DIR, default /app/widget), without their sourceMappingURL line and precompressed (packages/widget/scripts/served-bundle.mjs).
# Read once at start; no map is served.
COPY --from=build /repo/packages/widget/dist/served/tasuke-widget.js /repo/packages/widget/dist/served/tasuke-widget.js.gz /repo/packages/widget/dist/served/tasuke-widget.js.br \
    /repo/packages/widget/dist/served/tasuke-academy.js /repo/packages/widget/dist/served/tasuke-academy.js.gz /repo/packages/widget/dist/served/tasuke-academy.js.br ./widget/
# ADR-0185 §4: the images of Tasu of each category, served at /v1/widget/tasu/<category>/<pose>.webp.
COPY --from=build /repo/packages/widget/dist/served/tasu ./widget/tasu
COPY --chmod=755 <<'EOF' /usr/local/bin/tasuke-entrypoint
#!/bin/sh
# Starts the role named by the first argument or by TASUKE_ROLE (default `api`). Any other command runs as given.
# `migrate` runs the pending data migrations and exits non-zero if any fails; `doctor [--allow-warnings]` diagnoses the
# installation and exits 0, 1 (a failure) or 2 (warnings only) (docs/14-operacion.md); `attachments copy-store [--verify]` copies the attachments from the
# previous store to the current one and exits 0 when nothing is missing, 1 otherwise (ADR-0072 §4); `privacy reapply` erases
# again, after a restored backup, everybody who was erased, and exits 0 when nothing is left of them, 1 otherwise (ADR-0191 §8).
set -eu
role="${TASUKE_ROLE:-api}"
case "${1:-}" in
  api|migrate|doctor|attachments|privacy|worker|scheduler) role="$1"; shift ;;
  "") ;;
  *) exec "$@" ;;
esac
case "$role" in
  api) exec node dist/main.js "$@" ;;
  migrate) exec node dist/main.js migrate "$@" ;;
  doctor) exec node dist/main.js doctor "$@" ;;
  attachments) exec node dist/main.js attachments "$@" ;;
  privacy) exec node dist/main.js privacy "$@" ;;
  worker|scheduler)
    echo "tasuke: role '$role' is not available in this version; the api role runs the outbox dispatcher in process (light profile, ADR-0031)" >&2
    exit 64 ;;
  *)
    echo "tasuke: unknown role '$role' (expected api, migrate, doctor, attachments, privacy, worker or scheduler)" >&2
    exit 64 ;;
esac
EOF
# Files stay owned by root and read-only for the process user.
USER node
EXPOSE 3000
# Liveness only (no dependency); the Compose file probes readiness (/v1/health/ready) instead.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["tasuke-entrypoint"]
