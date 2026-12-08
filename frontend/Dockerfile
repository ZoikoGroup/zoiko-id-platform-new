# Zoiko iD web app (Next.js standalone, DEC-H1). Build context: frontend/.
#   docker build -t zid/web .                     # the console (apps/web)
#   docker build --build-arg APP=operator -t zid/operator .
# Versions are pinned and dependencies come only from package-lock.json (npm ci) for reproducible builds (DEC-G4).
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /repo
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
# Only the package manifests go in before the install, so changing source code does not throw away the (slow) npm ci layer. Add a line here when a workspace is added.
COPY apps/operator/package.json ./apps/operator/
COPY apps/web/package.json ./apps/web/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/assistant-widget/package.json ./packages/assistant-widget/
COPY packages/auth-bff/package.json ./packages/auth-bff/
COPY packages/config/package.json ./packages/config/
COPY packages/console-guide/package.json ./packages/console-guide/
COPY packages/ui/package.json ./packages/ui/
RUN npm ci --ignore-scripts

FROM deps AS build
ARG APP=web
ENV NEXT_TELEMETRY_DISABLED=1
COPY packages ./packages
COPY apps ./apps
RUN mkdir -p apps/${APP}/public && npm run build -w @zoiko/${APP}

FROM ${NODE_IMAGE} AS runtime
ARG APP=web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 APP_DIR=apps/${APP}
RUN groupadd --system --gid 10001 zid && useradd --system --uid 10001 --gid zid --no-create-home zid
# The server runs as `node server.js` and nothing at runtime needs a package manager. The base image's own npm and corepack carry copies of libraries
# (cross-spawn among them) that image scanners count against this image, so they are removed rather than kept as attack surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /srv
# Standalone output keeps the monorepo layout: <root>/apps/<app>/server.js
COPY --from=build --chown=zid:zid /repo/apps/${APP}/.next/standalone ./
COPY --from=build --chown=zid:zid /repo/apps/${APP}/.next/static ./apps/${APP}/.next/static
COPY --from=build --chown=zid:zid /repo/apps/${APP}/public ./apps/${APP}/public
USER zid
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "exec node ${APP_DIR}/server.js"]
