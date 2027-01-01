FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV DB_FILE=/data/optical.db
ENV UPLOAD_DIR=/data/uploads

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js db.js db.sqlite.js db.postgres.js db.postgres.sql.js storage.js realtime.js encryption.js encryption-health.js media-inspect.js mentor-requirements.js ./
COPY config ./config
COPY public ./public
COPY views ./views

RUN mkdir -p /data/uploads && chown -R node:node /data /app
USER node

EXPOSE 3000

CMD ["node", "server.js"]
