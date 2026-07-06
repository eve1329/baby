FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY tsconfig.base.json tsconfig.base.json
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --workspace @baby/api --workspace @baby/shared --include-workspace-root

COPY apps/api apps/api
COPY packages/shared packages/shared
COPY scripts scripts

RUN npm run build --workspace @baby/shared \
  && npm run build --workspace @baby/api

FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV APP_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3110

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --omit=dev --workspace @baby/api --workspace @baby/shared --include-workspace-root \
  && npm cache clean --force

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY scripts/env-utils.mjs scripts/env-utils.mjs
COPY scripts/run-api-with-env.mjs scripts/run-api-with-env.mjs
COPY scripts/run-api-migration.mjs scripts/run-api-migration.mjs
COPY config/environments config/environments

USER node

EXPOSE 3110

CMD ["npm", "run", "api:start"]
