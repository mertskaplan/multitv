# The Node version is fixed: the server relies on its built-in TypeScript support.
# Everything that has to run runs in this stage, on the building machine: images for other processors need no emulation.
FROM --platform=$BUILDPLATFORM node:26.15.1-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir plugins

FROM node:26.15.1-alpine
LABEL org.opencontainers.image.title="Multi TV" \
      org.opencontainers.image.description="Watch many live channels on one screen" \
      org.opencontainers.image.url="https://github.com/mertskaplan/multitv" \
      org.opencontainers.image.source="https://github.com/mertskaplan/multitv" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json LICENSE PLUGIN-EXCEPTION.md channels.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build --chown=node:node /app/plugins plugins
COPY shared shared
COPY server server
COPY web web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-3000}/api/config" || exit 1
CMD ["node", "server/main.ts"]
