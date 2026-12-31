FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production CHROMIUM_PATH=/usr/bin/chromium
COPY package*.json ./
RUN --mount=type=secret,id=ca,target=/run/catalog-ca.pem \
    if [ -f /run/catalog-ca.pem ]; then export NODE_EXTRA_CA_CERTS=/run/catalog-ca.pem; fi && \
    npm ci --omit=dev --fetch-retries=1 && npm cache clean --force
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-noto-cjk && apt-get clean
COPY --chown=node:node *.mjs ./
COPY --chown=node:node games/ games/
COPY --chown=node:node test/smoke.mjs ./test/smoke.mjs
RUN chmod a+r package*.json
USER node
CMD ["node","worker.mjs"]
