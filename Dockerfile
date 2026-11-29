FROM oven/bun:1.3.14 AS bun
FROM node:22-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
# Only these public values enter the browser bundle; secrets are runtime env.
ARG VITE_BOT_USERNAME=""
ARG VITE_API_BASE_URL=""
ENV VITE_BOT_USERNAME=$VITE_BOT_USERNAME VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN bun run build

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/bun.lock ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/server ./apps/server
COPY --from=build --chown=node:node /app/apps/tma/dist ./apps/tma/dist
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations run before the app accepts requests. The schema and its constraints
# therefore match the application version being started.
CMD ["sh", "-c", "bun run db:deploy && exec node apps/server/dist/main.js"]
