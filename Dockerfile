# Photo Studio: one image for the API server and the generation worker.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
WORKDIR /app
RUN groupadd -r app && useradd -r -g app app && mkdir -p /app/.data && chown app:app /app/.data
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app package.json scripts/start-all.mjs ./
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Default: API + worker in one container. To split them, run two services from this image with
# "node dist/server.js" and "node dist/worker.js" as their start commands.
CMD ["node", "start-all.mjs"]
