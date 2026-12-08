FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs twelve.mjs demo.mjs ingest.mjs ./
COPY public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000
USER node
EXPOSE 10000
CMD ["node", "server.mjs"]
