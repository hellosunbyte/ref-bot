# Developing ref-bot

We use **Bun as the package manager** and **Node 22 as the server runtime**.
The Mini App runs in Telegram's browser. Bun workspaces link the shared package
into both apps, so input validation and response types have one definition.

## Feature workflow

Each feature starts from `dev` and has its own `feature/*` branch. Each milestone
gets a descriptive commit. Tested features can be merged into local `dev` once
the branch workflow has been agreed. Remote pushes and deployment are separate.

Comments explain why a decision matters and how the important parts work. Tests
are examples of the behavior we promise, including failure cases.

## Commands

```sh
bun install
docker compose up -d
cp .env.example .env
bun run dev:server
bun run dev:tma
bun run check
```

The server is at `http://localhost:3000/api`; Vite proxies `/api` to it. Never put
the bot token in a `VITE_` variable: those variables are public browser code.

## Milestone record

- M0 — Bun workspace, strict TypeScript, shared validation, NestJS and React
  entry points, local Postgres/Redis, automated checks.

The complete MVP scope is in `TECHNICAL_PLAN.md`. The architecture document also
describes features planned for later; it is not a promise that those features
are already implemented.
