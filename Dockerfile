# ==============================================================================
# ARCHITECTURE: Multi-Stage Docker Build
#
# STRATEGY:
# 1. Base:    Common Alpine node environment + telemetry config.
# 2. Deps:    Clean install of dependencies (cached layer).
# 3. Builder: Full source compilation with Privacy Hardening enabled.
# 4. Runner:  Production runtime. Includes 'start.sh' wrapper that syncs the SQLite schema
#             and runs pending data migrations on boot.
#
# PRIVACY GUARANTEES:
# - NEXT_TELEMETRY_DISABLED=1 (Hardcoded)
# - NEXT_PUBLIC_IS_HOSTED=false (Hardcoded)
# ==============================================================================
FROM node:22-alpine AS base
ENV NEXT_TELEMETRY_DISABLED=1

# ------------------------------------------------------------------------------
# STAGE 2: Dependencies
# OBJECTIVE: Install node_modules in a separate cached layer.
# ------------------------------------------------------------------------------
FROM base AS deps
# ARCHITECTURE NOTE: 'libc6-compat' is required for potential native modules on Alpine.
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Install dependencies based on the preferred package manager
COPY package.json yarn.lock* package-lock.json* pnpm-lock.yaml* ./
RUN \
    if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
    elif [ -f package-lock.json ]; then npm ci; \
    elif [ -f pnpm-lock.yaml ]; then corepack enable pnpm && pnpm i --frozen-lockfile; \
    else echo "Lockfile not found." && exit 1; \
    fi

# ------------------------------------------------------------------------------
# STAGE 3: Builder
# OBJECTIVE: Compile source code into Next.js Standalone artifacts.
# ------------------------------------------------------------------------------
FROM base AS builder
WORKDIR /app
RUN apk add --no-cache openssl libc6-compat
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# SECURITY & PRIVACY HARDENING
# ASSERTION: The Docker image MUST act as a "Self-Hosted" instance.
# ACTION: Force IS_HOSTED to false so hosted-only code paths are compiled out.
ARG IS_DOCKER_BUILD=true
ENV IS_DOCKER_BUILD=true
ENV NEXT_PUBLIC_IS_HOSTED=false
RUN npx prisma generate



RUN \
    if [ -f yarn.lock ]; then yarn run build; \
    elif [ -f package-lock.json ]; then npm run build; \
    elif [ -f pnpm-lock.yaml ]; then corepack enable pnpm && pnpm run build; \
    else echo "Lockfile not found." && exit 1; \
    fi

# ------------------------------------------------------------------------------
# STAGE 4: Production Runner
# OBJECTIVE: Minimalist runtime environment.
# ------------------------------------------------------------------------------
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

ENV NEXT_PUBLIC_IS_HOSTED=false

# Install OpenSSL for Prisma and healthcheck tooling
RUN apk add --no-cache openssl libc6-compat wget

# Nothing installs packages at run time (start.sh calls node and the Prisma CLI
# directly), so remove the package managers the base image bundles from the
# container filesystem. Their own dependencies would otherwise be runnable here,
# and need patching, in every release.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg


# IO LAYER: Persistent Storage
# The /app/data volume is the single source of truth for the SQLite database.
# PERMISSION: User 'node' (UID 1000) must own this directory.
RUN mkdir -p /app/data && chown -R node:node /app/data

# Stay as root for setup commands to avoid permission issues during build
# USER node (will switch at the very end)

COPY --from=builder /app/public ./public

# PRE-RENDER CACHE (Permissions Fix)
RUN mkdir .next
RUN chown node:node .next

# ARTIFACT EXTRACTION
# Use 'standalone' output to minimize image size by only copying necessary chunks.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

# ARCHITECTURAL DECISION: Self-Contained Schema Sync
#
# RATIONALE:
# To simplify the self-hosted user experience ("One-Click Start"), this container
# assumes responsibility for its own schema state.
#
# IMPLEMENTATION:
# We explicitly copy the Prisma CLI and engines from the 'builder' stage.
# This allows 'start.sh' to run 'prisma db push' against the SQLite file on
# startup (self-host has no migration history; 'db push' is the contract).
# Self-hosting is SQLite only; start.sh refuses any other DATABASE_URL.
#
# TRADEOFF:
# Increases image size slightly, but removes the need for an external 'initContainer'.
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
# The generated SQLite client (output of 'prisma generate' in the builder). The standalone
# trace only carries the parts server.js touches; scripts/run-data-migrations.mjs imports
# '@prisma/client' directly, which resolves to this folder, so ship all of it.
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
# Only the 'prisma' entry point is linked, for start.sh (not the whole .bin
# directory, which carries every dev tool's shim).
RUN mkdir -p node_modules/.bin && \
    ln -s ../prisma/build/index.js node_modules/.bin/prisma

# Fix permissions so node user can run prisma (which might download engines or write logs)
RUN chown -R node:node /app/node_modules

COPY prisma ./prisma
# Data migration runner and its migration list (run by start.sh after db push). They import
# only node builtins and @prisma/client, so nothing else from scripts/ is needed.
COPY scripts/run-data-migrations.mjs ./scripts/run-data-migrations.mjs
COPY scripts/data-migrations ./scripts/data-migrations
COPY start.sh ./
RUN chmod +x start.sh && chown node:node start.sh

# Switch to node user (UID 1000) for runtime
USER node

EXPOSE 3000

# Liveness probe (shallow: no database round trip; use /api/health?deep=1 for that).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

ENV PORT=3000
# NETWORK BINDING:
# Bind to 0.0.0.0 to ensure the app is accessible outside the container.
ENV HOSTNAME="0.0.0.0"

# ENTRYPOINT STRATEGY
# We use a wrapper script 'start.sh' instead of direct 'node server.js'
# to orchestrate the schema-sync-before-startup sequence.
CMD ["./start.sh"]
