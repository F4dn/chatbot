# ---------- Stage 1: Build ----------
FROM node:20-bullseye-slim AS builder

# Install build tools for native modules
RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 build-essential && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

# Copy package files first (for caching)
COPY package.json package-lock.json* ./

# Reproducible install
RUN npm ci

# Copy application source
COPY . .

# ---------- Stage 2: Production ----------
FROM node:20-bullseye-slim AS production

WORKDIR /usr/src/app

# Copy node_modules + app files from builder
COPY --from=builder /usr/src/app/node_modules ./node_modules
COPY --from=builder /usr/src/app ./

ENV NODE_ENV=production
EXPOSE 5001

CMD ["node", "/usr/src/app/server.js"]
