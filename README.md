# ref-bot

A Telegram bot and Mini App for running referral (invite) events in groups and
channels.

An admin adds the bot to their group or channel and starts an invite event.
Every member can get a personal invite link, each join through it is
attributed to them, and the admin follows the results in a Telegram Mini App.

> Status: implementation in progress. See [DEVELOPMENT.md](DEVELOPMENT.md) for
> setup and milestone progress, and [ARCHITECTURE.md](ARCHITECTURE.md) for the design.

## Features (planned)

- **Personal invite links** for every member of the chat during an event
- **Accurate attribution** from Telegram's own join data (`chat_member` and
  `chat_join_request` updates)
- **Verified referrals only:** joins count after a minimum stay, first
  attribution wins, existing members and self-referrals don't count
- **Anti-fraud:** account quality heuristics, ring and burst detection, and a
  review queue for admins
- **Admin dashboard** in the Mini App: live leaderboard, growth and retention
  stats, final summary with winners, CSV export
- **Participant view:** my link, my rank, verified and pending invites
- Works with **groups, supergroups and channels**

## How it works

1. Add the bot to your group or channel as an admin with the
   **Invite users via link** right.
2. Create an event in the Mini App: dates, minimum stay, prizes, winner mode.
3. The bot posts the event in the chat with a **Get my link** button.
4. Members open the Mini App and get a personal invite link to share.
5. Joins through each link are tracked and verified, and the leaderboard
   updates live.
6. When the event ends, the admin gets the final summary and winners.

## Tech stack (proposed)

- TypeScript, NestJS, grammY
- Postgres (Prisma), Redis (BullMQ)
- React + Vite Mini App with `@telegram-apps/sdk-react`
- Bun workspaces (Node 22 server runtime)

## Getting started

See [DEVELOPMENT.md](DEVELOPMENT.md) for local setup, commands, and feature workflow.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): components, Telegram integration, data
  model, anti-fraud, event lifecycle and roadmap
- [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md): MVP build plan, milestones, and a
  guide to every concept the project uses
