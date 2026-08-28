# Stage 1 — Build
FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src/ src/
COPY tsconfig.json ./
RUN npm run build

# Stage 2 — Production
FROM node:24-alpine
RUN apk add --no-cache tini
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist dist/
RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV NODE_ENV=production

# Asserts the bot has a recent heartbeat AND reports itself connected to the
# Discord gateway. The previous check was `node -e "process.exit(0)"`, which
# could never fail — so an unhealthy container could replace a working one
# during a rolling restart.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "dist/health-check.js"]

ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/index.js"]
