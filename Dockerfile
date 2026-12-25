# Ops Navigator for Dynatrace Managed: screens, BFF and the Dynatrace Managed MCP server in one image.
# Node 26: @dynatrace-oss/dynatrace-managed-mcp-server 2.x requires >=26.12.1.
FROM node:26-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/

# Run-time packages only. Installed on their own (in parallel with the build) because
# `npm prune --omit=dev` after the build takes more than 10 minutes on the image file system.
FROM manifests AS deps
RUN npm ci --omit=dev --no-fund --no-audit

FROM manifests AS build
RUN npm ci --no-fund --no-audit
COPY tsconfig.base.json ./
COPY shared shared
COPY server server
COPY web web
RUN npm run build

FROM node:26-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/shared/package.json shared/
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
# config/ is mounted read-only at run time; data/ holds SQLite and reports.
RUN mkdir -p /app/config /app/data && chown node:node /app/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
