# ── API image ─────────────────────────────────────────────────────────────────
# Multi-stage: install + build, then a slim runtime image. Prisma client is
# generated at build time; migrations + seed run from docker-compose.
FROM node:22-alpine AS build
WORKDIR /app

# Workspace manifests first (dependency layer cache).
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspaces --include-workspace-root

# Sources.
COPY tsconfig.base.json ./
COPY prisma ./prisma
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

# Generate the Prisma client, build the API, compile the seed script
# into the API dist folder (run by docker-compose before the API starts).
# NOTE: outDir is apps/api/dist (not apps/api/dist/prisma): seed.ts imports
# apps/api source files, so tsc's inferred rootDir is the repo root and the
# seed lands at dist/prisma/seed.js. Do not "simplify" this to
# --outDir apps/api/dist/prisma or the seed ends up nested one level deeper.
RUN npx prisma generate
RUN npm run build --workspace=@sms/api
RUN npx tsc prisma/seed.ts --outDir apps/api/dist --rootDir . \
      --module commonjs --target ES2022 --esModuleInterop \
      --skipLibCheck --moduleResolution node

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache dumb-init

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspaces --include-workspace-root --omit=dev && npm cache clean --force

# Built API + seed, Prisma schema (migrations) and the generated client.
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

EXPOSE 3001
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
