# ref-bot

A Telegram bot and Mini App for running referral (invite) events in groups and
channels.

An admin adds the bot to their group or channel and starts an invite event.
Every member can get a personal invite link, each join through it is
attributed to them, and the admin follows the results in a Telegram Mini App.

> Status: the documented MVP is implemented and covered by automated tests.
> Live Telegram acceptance and production deployment require your bot and hosting
> configuration. Start with [DEVELOPMENT.md](DEVELOPMENT.md).

## Implemented MVP

- **Personal invite links** for every member of the chat during an event
- **Accurate attribution** from Telegram's own join data (`chat_member` and
  `chat_join_request` updates)
- **Verified referrals only:** joins count after a minimum stay, first
  attribution wins, existing members and self-referrals don't count
- **Admin dashboard:** event setup, live leaderboard, daily referred joins,
  final summary and top-N winners
- **Participant view:** my link, my rank, verified and pending invites
- Works with **groups, supergroups and channels**
- **Recovery:** durable Telegram inbox and action outbox; restart-safe workers
- **Mini App:** responsive layout, dark theme, native sharing, clear event rules

Account scoring, fraud review, raffles, CSV export, payments, and TON are future
features. Prizes are descriptive; community admins arrange rewards themselves.

## How it works

1. Add the bot to your group or channel as an admin with the
   **Invite users via link** right. Channels also need posting permission.
2. Create a draft in the Mini App: dates, minimum stay, prizes and winner count.
3. The bot posts the event in the chat with a **Get my link** button.
4. Members open the Mini App and get a personal invite link to share.
5. Joins through each link are tracked and verified, and the leaderboard
   updates live.
6. After the event closes and final stay checks finish, winners are published.

## Tech stack

- TypeScript, NestJS, grammY
- Postgres (Prisma), Redis (BullMQ)
- React + Vite, TanStack Query, Telegram's official JavaScript bridge
- Bun workspaces (Node 22 server runtime)

## Getting started

See [DEVELOPMENT.md](DEVELOPMENT.md) for local setup, commands, and feature workflow.

```sh
bun install
docker compose up -d
cp .env.example .env
# Fill the bot settings in .env before starting the server.
bun run db:deploy
bun run dev:server
# In a second terminal:
bun run dev:tma
```

`bun run check` runs formatting, lint, typechecks (including tests), unit tests,
and production builds. `bun run test:integration` uses real Postgres and Redis;
`bun run test:e2e` runs desktop/mobile browser tests with isolated API fixtures.

The bot can only reject existing members it has observed. It cannot reconstruct
membership history from before it was added, or prove continuous membership
when Telegram's update history is unavailable.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): components, Telegram integration, data
  model, anti-fraud, event lifecycle and roadmap
- [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md): MVP build plan, milestones, and a
  guide to every concept the project uses
- [OPERATIONS.md](OPERATIONS.md): production configuration, Docker deployment,
  diagnostics, and recovery behavior
