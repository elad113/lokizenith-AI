# Production image for Cloud Run (lokizenith.com)
# BUI-36: lslint (real LSL compiler front-end) for LokiCode self-verification, built static from a pinned commit
FROM debian:bookworm-slim AS lslint
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git g++ make flex bison && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/Makopo/lslint /src/lslint && cd /src/lslint && git checkout 25fb60bfa9f516557c95bda22e7fc24f22170c86 && make -j4 && strip lslint

FROM node:24-slim
WORKDIR /app
# BUI-14 site agent / search: system Chromium for playwright-core (one browser per instance, idle-closed)
# BUI-19: sandbox for the AI computer (bubblewrap isolation + common tools)
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium xvfb \
      fonts-liberation fonts-noto-color-emoji \
      bubblewrap python3 python3-pip zip unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN pip3 install --no-cache-dir --break-system-packages gradio_client numpy trimesh pillow
ENV CHROMIUM_PATH=/usr/bin/chromium
COPY --from=lslint /src/lslint/lslint /usr/local/bin/lslint
ENV LSLINT_PATH=/usr/local/bin/lslint
ENV NODE_ENV=production
COPY package.json package-lock.json .npmrc ./
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN node --check public/model3d.js && node --check src/server/model3dAi.ts && node --check src/server/model3dReal.ts && node scripts/model3d-collada-test.mjs
# Validate this auth module with the same native TypeScript support as the runtime CMD.
RUN node --check src/server/adminInvitations.ts
RUN npm run build
# the sandbox fallback runs commands as 'nobody': keep the app (source, env files) unreadable to it
RUN chmod -R o-rwx /app
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.ts"]
