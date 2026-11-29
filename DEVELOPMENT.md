# Developing ref-bot

We use **Bun as the package manager** and **Node 22 as the server runtime**.
The Mini App runs in Telegram's browser. Bun workspaces link the shared package
into both apps, so input validation and response types have one definition.

## Feature workflow

Features use stacked `feature/*` branches. The first starts from `dev`; each
later feature starts from the last completed branch and opens a PR against it.
Review and merge PRs in order. Once a parent is merged, retarget its child's PR
to `dev` before merging. Each milestone gets a descriptive commit. Implementation
continues without waiting for merges; deployment is a separate step.

Comments explain why a decision matters and how the important parts work. Tests
are examples of the behavior we promise, including failure cases.

## Commands

```sh
bun install
docker compose up -d
cp .env.example .env
bun run db:deploy
bun run dev:server
bun run dev:tma
bun run check
```

The server is at `http://localhost:3000/api`; Vite proxies `/api` to it. Never put
the bot token in a `VITE_` variable: those variables are public browser code.

## Milestone record

- M0 — Bun workspace, strict TypeScript, shared validation, NestJS and React
  entry points, local Postgres/Redis, automated checks.
- M1 — Postgres schema and migrations, durable update inbox and action outbox,
  database constraints, validated configuration, Mini App authentication, API
  error handling, health checks, and real-database constraint tests.
- M2 — Telegram polling/webhook reception, chat permissions and migrations,
  personal links, join-request/direct-join attribution, existing-member rules,
  first-credit deduplication, and leave handling. The next milestone adds the
  worker that consumes the durable inbox and sends queued bot actions.
- M3 — Admin event API, live resource authorization, publishing and lifecycle
  transitions, SQL rankings, stay verification, deterministic winners, bot
  announcements, link revocation, and a recoverable BullMQ worker. HTTP,
  Postgres, and Redis integration tests cover the complete event flow.

Integration tests use a separate database ending in `_test`. For local setup:

```sh
docker compose exec -T postgres psql -U refbot -d postgres -c 'CREATE DATABASE refbot_test;'
DATABASE_URL=postgresql://refbot:refbot_local@localhost:5433/refbot_test bun run db:deploy
bun run test:integration
```

Use `TEST_DATABASE_URL` to select another test database. Never point tests at
production. CI creates and migrates its own Postgres database automatically.

The complete MVP scope is in `TECHNICAL_PLAN.md`. The architecture document also
describes features planned for later; it is not a promise that those features
are already implemented.
