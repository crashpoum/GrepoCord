# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS deps
WORKDIR /app
# node-canvas ships prebuilt binaries for linux x64/arm64 glibc; build tools are a fallback only.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --foreground-scripts \
    && (node -e "require('canvas')" || npm rebuild canvas --foreground-scripts) \
    && node -e "require('canvas'); console.log('canvas ok')"

FROM deps AS compile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY web ./web
COPY scripts/build-web.mjs ./scripts/build-web.mjs
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/crashpoum/GrepoCord" org.opencontainers.image.title="GrepoCord" org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"
WORKDIR /app
# Runtime libs for node-canvas + fonts with Greek glyphs for charts. setpriv (util-linux) drops privileges in the entrypoint.
RUN apt-get update && apt-get install -y --no-install-recommends libcairo2 libpango-1.0-0 libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 fonts-dejavu-core fontconfig util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/data && chown node:node /app /app/data
ENV NODE_ENV=production DB_PATH=/app/data/grepocord.sqlite
# --chown at copy time instead of a recursive chown layer (that took >2 min on node_modules).
COPY --chown=node:node --from=compile /app/node_modules ./node_modules
COPY --chown=node:node --from=compile /app/compiled ./compiled
COPY --chown=node:node package.json ./
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
VOLUME ["/app/data"]
# Cheap healthcheck: when the web app is enabled (PUBLIC_URL, ACTIVITY_CLIENT_ID or WEB_ENABLED) /healthz must answer;
# without the web app there is no port to probe, so the container is reported healthy while the process runs.
HEALTHCHECK --interval=60s --timeout=5s --start-period=40s --retries=3 CMD ["node", "-e", "const e=process.env;if(!(e.PUBLIC_URL||e.ACTIVITY_CLIENT_ID||e.WEB_ENABLED==='true'))process.exit(0);fetch('http://127.0.0.1:'+(e.WEB_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# The entrypoint starts as root, fixes /app/data ownership, then runs the command as `node` via setpriv.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "compiled/index.js"]
