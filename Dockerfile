# syntax=docker/dockerfile:1
# One image serves the website and the API: the backend serves the built frontend from
# FRONTEND_DIST_DIR, so there is one URL, no CORS, and same-origin auth cookies.

# --- frontend build -------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# --- backend build --------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS backend
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
# The postinstall hook runs `prisma generate`, which needs the schema.
COPY backend/prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY backend/ ./
RUN npm run build \
  && npm prune --omit=dev --no-audit --no-fund \
  && npx prisma generate

# --- runtime --------------------------------------------------------------------------------------
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    FRONTEND_DIST_DIR=/app/public
WORKDIR /app
COPY --from=backend /app/backend/package.json ./
COPY --from=backend /app/backend/node_modules ./node_modules
COPY --from=backend /app/backend/prisma ./prisma
COPY --from=backend /app/backend/dist ./dist
COPY --from=frontend /app/frontend/dist ./public
USER node
# Listens on PORT (hosting platforms set it) or 4000.
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.API_PORT||process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Apply pending migrations (never destructive), then start.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/server.js"]
