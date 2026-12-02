# Photo Studio: one image for the API server and the generation worker.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 LOCAL_BLOB_DIR=/data/blobs UPLOAD_TMP_DIR=/data/uploads
WORKDIR /app
# Fixed uid so a bind-mounted data folder on Linux can be chown'ed to it (10001).
RUN groupadd -r -g 10001 app && useradd -r -u 10001 -g app app && mkdir -p /data && chown app:app /data
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app package.json scripts/start-all.mjs ./
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# API + worker in one container (see docker-compose.yml).
CMD ["node", "start-all.mjs"]
