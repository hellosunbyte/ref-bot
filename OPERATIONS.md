# Running ref-bot

The MVP is one Node 22 application: Telegram receiver, authenticated API, worker,
and the built Mini App. Postgres holds durable state; Redis runs BullMQ. Start
with one application instance. The Docker image serves both UI and `/api`.

## Local Telegram setup

1. Create a development bot through BotFather. Keep production on another bot.
2. Register a Mini App with `/newapp`; choose a short name such as `app`.
3. Copy `.env.example` to `.env`. Fill `BOT_TOKEN`, `BOT_USERNAME` (without `@`),
   `TMA_SHORT_NAME`, and the public `VITE_BOT_USERNAME`.
4. Run `docker compose up -d`, `bun install`, and `bun run db:deploy`.
5. Run `bun run dev:server` and `bun run dev:tma` in separate terminals.
6. Give Vite an HTTPS tunnel, for example
   `cloudflared tunnel --url http://localhost:5173`. Set `TMA_DEV_HOST` to its
   hostname and `TMA_ORIGIN` to its HTTPS origin, then restart the dev commands.
7. Set the Mini App URL in BotFather to that tunnel URL. Add the bot as an admin
   to a test supergroup and channel. Grant invite permission; channels also need
   posting permission. Pinning is optional.
8. Open the Mini App from the bot's `/start` message, create a draft, publish it,
   and use a second account to join through a participant's personal link.

The default start time is five minutes ahead. An event published after its
start time begins on the next sweep if its end time has not passed. Minimum
stay is at least one hour; automated tests use an injected clock to move faster.

Polling is the local default. It removes the development bot's webhook without
dropping updates. `BOT_MODE=disabled` isolates automated tests from Telegram.
Never run polling and webhook deployments against the same bot simultaneously.

## Production configuration

Use a production bot, persistent Postgres, Redis with `noeviction`, and an HTTPS
host in front of port 3000. For one domain:

```dotenv
NODE_ENV=production
BOT_MODE=webhook
PORT=3000
BOT_USERNAME=your_production_bot
TMA_SHORT_NAME=app
TMA_ORIGIN=https://ref.example.com
WEBHOOK_URL=https://ref.example.com/api/telegram/webhook
VITE_BOT_USERNAME=your_production_bot
```

Set `BOT_TOKEN`, `DATABASE_URL`, `REDIS_URL`, and a random `WEBHOOK_SECRET` in
the host's secret/environment settings. The webhook secret must contain 32–256
letters, digits, `_`, or `-`; `openssl rand -hex 32` generates one locally.
Use your database provider's SSL settings. Set the production Mini App URL in
BotFather to `https://ref.example.com`.

Authentication expires after `AUTH_MAX_AGE_SECONDS` (3600 by default). Users
reopen the Mini App in Telegram to refresh it. Leave `VITE_API_BASE_URL` empty
for same-origin hosting; set an HTTPS `/api` URL for separate frontend hosting.

```sh
docker compose -f docker-compose.production.yml build
docker compose -f docker-compose.production.yml up -d
```

This Compose file runs the app only and expects managed database/Redis URLs.
It does not reuse local database containers. Port 3000 binds to localhost for
an HTTPS reverse proxy. A container host can build `Dockerfile` directly and
provide HTTPS ingress. Only public `VITE_` settings enter the build; `.env` is
excluded. The container migrates before starting, runs as `node`, and has a
health check. Preserve state across deploys and restore-test database backups.

## Diagnostics and recovery

Run `bun run diagnose` from the repo or inside the container. It reports health,
pending/retrying updates and deliveries, overdue stay checks, and event counts.
It does not print tokens, invite URLs, user identities, or raw update payloads.
Application logs are JSON lines. `/api/health` verifies Postgres and Redis; it
does not assert Telegram permissions or an empty business backlog.

- **Postgres unavailable:** webhooks fail so Telegram retries. Polling stops
  rather than advancing past an update it could not store.
- **Redis unavailable or cleared:** due work remains in Postgres and the sweep
  discovers it when Redis and the application recover.
- **Update-handler error:** the inbox records attempts and an error class.
  Scoring/finalization waits. Fix the cause and restart; retries are automatic.
- **Telegram outage:** checks remain pending and outgoing actions retry with
  backoff. An API failure is never classified as a departed member.
- **Permissions lost:** restore the bot's invite/posting rights. The dashboard
  shows recorded chat availability and link issuance pauses.
- **Late restart:** finalization waits at least ten minutes after startup too,
  allowing Telegram's queued deliveries to catch up.

The worker sweeps every five seconds. Finalization waits until the cutoff plus
minimum stay plus ten minutes, with no pending stay checks or received updates.
Joins must occur before the cutoff; an earlier request alone does not qualify.
Telegram timestamps determine credit and tie-breaks. Finalized winner rows stay
stable; later deliveries do not rewrite them.

State changes and credit are idempotent. Telegram delivery is at least once:
a crash after sending but before recording completion can duplicate a message.
The product does not claim exactly-once external delivery.

Telegram's delivery history is limited. The bot cannot reconstruct membership
from before it was added or prove continuous membership after evidence is lost.
Fraud scoring/review and automatic prize payments are outside this MVP.

The MVP retains event, referral, inbox, and outbox records. There is no automatic
retention/deletion job; retention and backups are operator decisions.

## Verification and release

```sh
bun run check
bun run test:integration
bun run test:e2e
docker build -t refbot:local .
```

Integration tests require a dedicated database ending in `_test` and Redis
databases 13 and 14. Browser tests use Chrome locally and bundled Chromium on CI.
API and Telegram fixtures exist only inside tests.

Live acceptance still needs the user's bot: verify permissions, authenticated
launch, personal links, direct and approved joins, early departure, minimum stay,
and final results with two accounts in both a test group and a channel.

PRs are stacked. Merge the parent first, retarget the child to `dev`, and
continue in order. Prefer merge commits: squash/rebase changes parent commit
identities and requires rebasing dependent branches before merging.
