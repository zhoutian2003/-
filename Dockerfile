FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./
COPY vendor ./vendor
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN --mount=type=cache,target=/root/.npm \
    npm ci \
      --registry="${NPM_REGISTRY}" \
      --replace-registry-host=npmjs \
      --fetch-timeout=60000 \
      --fetch-retries=2 \
      --fetch-retry-factor=2 \
      --fetch-retry-mintimeout=1000 \
      --fetch-retry-maxtimeout=10000 \
      --prefer-offline \
      --no-audit \
      --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001

EXPOSE 3001

CMD ["npm", "start"]
