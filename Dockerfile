# syntax=docker/dockerfile:1

# Two deployable targets:
#   runtime (default) - the API server, for the Cloud Run service
#   migrate           - runs `prisma migrate deploy`, for a Cloud Run job

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-slim AS base
WORKDIR /app
ENV HUSKY=0

# Full dependency tree, including the Prisma CLI. openssl must be present
# before `npm ci` so Prisma installs the matching schema-engine binary.
FROM base AS deps
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
# prisma.config.ts requires DATABASE_URL to be set, but `prisma generate`
# never connects to the database, so a placeholder is enough here.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run build

FROM deps AS migrate
COPY prisma.config.ts ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma/migrations ./prisma/migrations
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# Kept last so a plain `docker build` produces the API image.
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
# The generated Prisma client (JS + query compiler wasm); no native engine needed.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
