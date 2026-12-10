FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV DB_FILE=/data/optical.db
ENV UPLOAD_DIR=/data/uploads

WORKDIR /app

# Native build toolchain required by better-sqlite3 (node-gyp)
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js db.js db.sqlite.js storage.js ./
COPY public ./public
COPY views ./views

RUN mkdir -p /data/uploads && chown -R node:node /data /app
USER node

EXPOSE 3000

CMD ["node", "server.js"]
