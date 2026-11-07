FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 10001 app

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV DATABASE_URL=postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder
ENV AUTH_SECRET=build_only_placeholder_change_me_please_32
ENV REDIS_URL=redis://127.0.0.1:6379
RUN npx prisma generate && npm run build \
  && mkdir -p /data/artifacts \
  && chown -R app:app /app /data/artifacts

USER app
ENV NODE_ENV=production
ENV ARTIFACT_DIR=/data/artifacts
EXPOSE 3000
CMD ["sh", "scripts/start-web.sh"]
