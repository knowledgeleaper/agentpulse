FROM node:26-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY docs ./docs

RUN mkdir -p /data && chown -R node:node /app /data

USER node

ENV NODE_ENV=production
ENV PORT=4310
ENV AGENTPULSE_DB=/data/agentpulse.sqlite

EXPOSE 4310

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4310/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/cli.ts", "serve"]
