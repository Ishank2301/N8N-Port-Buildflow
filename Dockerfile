FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html index.tsx style.css api.mjs workspace.mjs postgres.mjs vite.config.ts tsconfig.json ./
COPY api ./api
COPY api.test.mjs workspace.test.mjs postgres.test.mjs ./
RUN npm run lint && npm test && npm run build

FROM build AS dependencies
RUN npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json api.mjs workspace.mjs server.mjs ./
USER node
ENV HOST=0.0.0.0 PORT=8080 NODE_ENV=production LUMINA_DB=/data/studio.sqlite
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/live').then(r=>process.exit(r.ok?0:1))"
CMD ["node","server.mjs"]
