FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV DB_FILE=/data/optical.db

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js db.js ./
COPY public ./public
COPY views ./views

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 3000

CMD ["node", "server.js"]
