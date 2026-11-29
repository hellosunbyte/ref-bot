# Architecture

This document describes how ref-bot is designed: the components, how invite
attribution works on top of the Telegram Bot API, the data model, anti-fraud,
and the event lifecycle.

Status: long-term design reference. The MVP is implemented; see DEVELOPMENT.md
for the code's current behavior and OPERATIONS.md for deployment and recovery.

**Implemented MVP profile:** one open event per chat, SQL leaderboards, top-N
winners, automatic join-request approval, and a one-hour configurable auth
lifetime. Telegram updates and outgoing actions are durable Postgres records;
one BullMQ sweep discovers due work every five seconds. Redis is not the source
of truth for update deduplication. Anti-fraud scoring, review, raffles, export,
payments, and TON remain later features. The schema in `apps/server/prisma/`
is authoritative; the examples below describe the broader design.

## 1. Overview

ref-bot lets the admin of a Telegram group or channel run **invite events**.
During an event, every member can get a personal invite link. Each join through
that link is attributed to them, then verified (minimum stay, fraud checks).
Admins follow progress and see the final result in a Telegram Mini App (TMA).

```mermaid
flowchart LR
    TG[Telegram Bot API]
    subgraph Server [server - NestJS]
        BOT[Bot module<br/>webhook + update router]
        API[API module<br/>REST for the TMA]
        WRK[Worker<br/>BullMQ jobs]
    end
    TMA[Mini App<br/>React]
    PG[(Postgres)]
    RD[(Redis)]

    TG -- webhook updates --> BOT
    BOT -- Bot API calls --> TG
    WRK -- Bot API calls --> TG
    TMA -- initData-authenticated REST --> API
    BOT --> PG
    API --> PG
    WRK --> PG
    BOT --> RD
    API --> RD
    WRK --> RD
```

### Components

| Component | Responsibility |
|-----------|----------------|
| **Bot module** | Receives updates by webhook. Handles `my_chat_member`, `chat_member`, `chat_join_request`, `message` (commands) and `callback_query`. Creates and revokes invite links. |
| **API module** | REST API used by the TMA: event CRUD, issuing links to participants, leaderboards, stats, fraud review, export. |
| **Worker** | Delayed and scheduled jobs: event start/end, minimum-stay verification, leaderboard posts, link revocation, finalization. |
| **Mini App** | Two views from one app: **participant** (my link, my rank, my referrals) and **admin** (event setup, live dashboard, review queue, final summary). |
| **Postgres** | Source of truth. |
| **Redis** | BullMQ queues, live leaderboards (sorted sets), update dedup, rate limiting, short-lived caches (admin checks). |

The server is a single NestJS codebase that can run in `bot+api` and `worker`
modes, so it can be deployed as one process at first and split later.

## 2. Telegram integration

### 2.1 Required bot setup

- The bot must be an **administrator** of the chat with the **Invite users via
  link** right (`can_invite_users`). Without it, `createChatInviteLink` fails.
- The webhook must be registered with
  `allowed_updates` including `chat_member` and `chat_join_request`. Telegram
  **does not** deliver `chat_member` by default.
- The webhook is registered with a `secret_token`. Every request is checked
  against the `X-Telegram-Bot-Api-Secret-Token` header.
- Telegram retries failed webhook deliveries. The implemented MVP deduplicates
  by `update_id` in a durable Postgres inbox before acknowledging delivery.

### 2.2 Attribution mechanism

One invite link is created **per participant per event**:

```
createChatInviteLink(
  chat_id,
  name = "e<eventShortId>:u<userId>",   // max 32 chars
  creates_join_request = event.require_verification,
  expire_date = event.ends_at
)
```

The returned URL is stored on the `participant` row. Attribution is a lookup
from link URL to participant, with the link `name` as a fallback.

There are two join modes:

**a) Direct join** (`creates_join_request = false`)
The user joins immediately. The `chat_member` update (status `left`/`kicked`
to `member`) carries `invite_link`, which we use to attribute the join.

**b) Join request** (`creates_join_request = true`, recommended)
The user requests to join. The `chat_join_request` update carries
`invite_link` and `user_chat_id`. We record the attribution **at this point**,
run checks, and optionally ask the user to verify before calling
`approveChatJoinRequest`. The `chat_member` update that follows an approval
may not include `invite_link`, so the attribution recorded at request time is
the one used.

```mermaid
sequenceDiagram
    participant U as Invited user
    participant TG as Telegram
    participant B as Bot
    participant DB as Postgres
    participant W as Worker

    U->>TG: opens personal invite link
    TG->>B: chat_join_request (invite_link, user_chat_id)
    B->>DB: lookup participant by link, create referral (pending_approval)
    B->>B: fraud checks (quality score, self-referral, duplicates)
    alt verification enabled
        B->>U: DM via user_chat_id: "Verify" web_app button
        U->>B: verifies in TMA
    end
    B->>TG: approveChatJoinRequest
    TG->>B: chat_member (left -> member)
    B->>DB: referral -> pending_stay, joined_at = now
    B->>W: schedule stay check at joined_at + min_stay
    W->>TG: getChatMember (still a member?)
    W->>DB: referral -> verified | left
```

The bot can message the user through `user_chat_id` only for a short window
(about 5 minutes) and only until the request is processed. If the user doesn't
verify in that window, the request stays pending and can be declined by a job.

### 2.3 Issuing links to participants

The bot can't message a user who hasn't started it, so participants come to the
bot:

1. When an event starts, the bot posts (and optionally pins) an event message in
   the chat with a button that opens the TMA:
   `https://t.me/<bot>/<app>?startapp=e_<eventShortId>`
   (start parameters are limited to 64 chars of `A-Za-z0-9_-`).
2. The TMA calls the API, which checks with `getChatMember` that the user is a
   current member of the chat.
3. The API creates the link (or returns the existing one) and shows it with
   share actions. Sharing uses `savePreparedInlineMessage` and
   `WebApp.shareMessage` to send a card rather than a bare URL.

`/mylink` in a private chat with the bot is a fallback for clients without
Mini App support.

### 2.4 Bot lifecycle in a chat

- `my_chat_member` (bot added or promoted): upsert `chat`, store rights, send
  the admin who added it a "set up an event" message if possible.
- Rights lost or bot removed: mark the chat `inactive`, pause active events,
  notify admins on the next TMA visit.

### 2.5 Rate limits

Bot API calls go through a single client wrapper that:

- respects `429 retry_after`,
- throttles per chat (groups allow about 20 messages per minute) and globally
  (about 30 messages per second),
- queues link creation through BullMQ when there's a burst (for example, right
  after an event announcement).

## 3. Authorization

### 3.1 Mini App authentication

Every API request carries the raw `Telegram.WebApp.initData` in an
`Authorization: tma <initData>` header. The server:

1. validates the hash: `secret = HMAC_SHA256(key="WebAppData", bot_token)`,
   `hash = HMAC_SHA256(key=secret, data_check_string)`,
2. rejects `auth_date` older than the configured limit (one hour by default),
3. upserts `tg_user` from the `user` field.

The client is never trusted for identity or role.

### 3.2 Admin role

A user may manage a chat's events if `getChatMember(chat, user).status` is
`creator` or `administrator`. The result is cached in Redis for about 60
seconds. Sensitive actions (finalize, cancel, export) re-check without the
cache.

## 4. Data model

Postgres, all Telegram IDs stored as `bigint`.

```
tg_user
  id               bigint PK          -- Telegram user id
  username         text
  first_name       text
  is_premium       bool
  has_photo        bool
  first_seen_at    timestamptz
  last_seen_at     timestamptz

chat
  id               bigint PK          -- Telegram chat id
  type             enum(group, supergroup, channel)
  title            text
  username         text
  bot_status       enum(active, no_rights, removed)
  added_by         bigint FK tg_user
  created_at       timestamptz

event
  id               uuid PK
  short_id         text UNIQUE        -- used in links and start params
  chat_id          bigint FK chat
  created_by       bigint FK tg_user
  title            text
  status           enum(draft, scheduled, active, ended, finalized, cancelled)
  starts_at        timestamptz
  ends_at          timestamptz
  min_stay_hours   int
  require_verification bool
  max_referrals_per_user int NULL
  min_quality_score int NULL
  winner_mode      enum(top_n, raffle)
  winner_count     int
  prizes           jsonb              -- [{rank, label}]
  announce_message_id bigint NULL
  created_at       timestamptz

participant                          -- one per (event, referrer)
  id               uuid PK
  event_id         uuid FK event
  user_id          bigint FK tg_user
  invite_link      text UNIQUE
  link_name        text
  created_at       timestamptz
  revoked_at       timestamptz NULL
  UNIQUE (event_id, user_id)

referral                             -- one per (event, invited user)
  id               uuid PK
  event_id         uuid FK event
  participant_id   uuid FK participant
  referred_user_id bigint FK tg_user
  status           enum(pending_approval, pending_stay, verified,
                        left, rejected, duplicate)
  quality_score    int
  flags            text[]             -- self_referral, ring, burst, low_quality, ...
  requested_at     timestamptz NULL
  joined_at        timestamptz NULL
  verified_at      timestamptz NULL
  left_at          timestamptz NULL
  reviewed_by      bigint NULL FK tg_user
  UNIQUE (event_id, referred_user_id)

chat_member_seen                     -- users known to have been in the chat
  chat_id          bigint
  user_id          bigint
  first_seen_at    timestamptz
  PRIMARY KEY (chat_id, user_id)

winner
  event_id         uuid FK event
  user_id          bigint FK tg_user
  rank             int
  prize            text
  verified_count   int
  PRIMARY KEY (event_id, user_id)
```

`UNIQUE (event_id, referred_user_id)` enforces **first attribution wins** at the
database level.

**Live leaderboard:** a Redis sorted set `lb:<eventId>` (participant ->
verified count) is updated on every status change. Postgres stays the source of
truth, and the sorted set can be rebuilt from it at any time.

## 5. Anti-fraud

Referrals are only valuable if they're real. Checks run when the join request
or join arrives, and the results are stored in `quality_score` and `flags`.

| Check | Rule |
|-------|------|
| Minimum stay | Counts only after `min_stay_hours`, re-checked with `getChatMember`. |
| First attribution | A user can be referred once per event. Rejoins don't count. |
| Existing members | A user in `chat_member_seen` before the event doesn't count. |
| Self-referral | Referrer can't refer themselves. |
| Rings | A refers B and B refers A in the same event: flag both. |
| Burst | Many joins on one link in a short window: flag for review. |
| Account quality | Heuristic score from estimated account age (from the user ID range), username, profile photo, Premium. |
| Per-user cap | Optional `max_referrals_per_user`. |

Flagged referrals go to a **review queue** in the admin TMA, where the admin can
approve or reject them. With join requests enabled, referrals below
`min_quality_score` can be declined before the user ever enters the chat.

**Known limitation:** the bot can't see a chat's history from before it was
added. A user who was a member before the bot arrived, left, and rejoins
through a link can only be detected if the bot saw them earlier (for example,
by a message in a group). In channels this is not detectable. We can reduce it
by recording every member we observe from the moment the bot is added.

## 6. Event lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> scheduled: admin publishes
    scheduled --> active: starts_at (job)
    active --> ended: ends_at (job) or admin ends early
    ended --> finalized: last stay checks done, winners computed
    draft --> cancelled
    scheduled --> cancelled
    active --> cancelled
    finalized --> [*]
    cancelled --> [*]
```

### Jobs (BullMQ)

| Job | Trigger | Does |
|-----|---------|------|
| `event.start` | `starts_at` | Status to `active`, post and pin the announcement. |
| `event.end` | `ends_at` | Status to `ended`, revoke all participant links, stop issuing new ones. |
| `referral.stayCheck` | `joined_at + min_stay` | `getChatMember`; set `verified` or `left`, update the leaderboard. |
| `joinRequest.expire` | request + timeout | Decline join requests that were never verified. |
| `event.leaderboardPost` | interval (optional) | Post or edit the top-N message in the chat. |
| `event.finalize` | after the last stay check of an ended event | Compute winners (top N or weighted raffle), write `winner`, post the announcement. |

Referrals made before `ends_at` can still be verified after the event ends, so
finalization waits until the last stay check is done.

`chat_member` leave timestamps determine whether the minimum stay was completed.
A pre-deadline departure marks credit `left`; a later departure keeps earned
credit. Finalized winner snapshots are stable. The stay check is a safety net
for missing updates, subject to Telegram's limited delivery history.

## 7. Mini App

One React app. The view depends on `startapp` and the user's role.

**Participant**
- My invite link, with share and copy actions
- My rank and verified/pending counts, and time left
- Distance to the next prize tier

**Admin**
- Chat picker (chats where the user is an admin and the bot is active)
- Event create and edit (dates, minimum stay, verification, caps, prizes,
  winner mode)
- Live dashboard: leaderboard, joins over time, verified vs pending vs lost
- Review queue for flagged referrals
- Final summary: winners, net growth, retention of referred users at 7 and 30
  days, CSV export

## 8. Proposed stack

| Area | Choice |
|------|--------|
| Language | TypeScript everywhere |
| Server | NestJS, grammY for the Bot API |
| Database | Postgres with Prisma |
| Queue and cache | Redis with BullMQ |
| Mini App | React, Vite, `@telegram-apps/sdk-react`, TanStack Query |
| Repo | Bun workspaces |

### Repository layout (planned)

```
apps/
  server/          NestJS: bot, api, worker modules
  tma/             React Mini App
packages/
  shared/          shared types and DTOs
ARCHITECTURE.md
README.md
```

## 9. Roadmap

**MVP**
- Add the bot to a chat and create an event
- Per-participant links, attribution through join requests and `chat_member`
- Minimum-stay verification and first-attribution dedup
- Participant view and admin leaderboard with final summary

**Later**
- Account quality scoring, ring and burst detection, review queue
- In-TMA verification step for join requests
- Weighted raffle winner mode
- Scheduled leaderboard posts
- Multiple chats per admin, event templates
- Paid tiers in Telegram Stars (`XTR` invoices)

## 10. Open questions

- Should one event be allowed to span several chats (for example, a channel and
  its discussion group)?
- Do we allow more than one active event per chat at a time?
- Should links stay valid after an event ends (with joins not counted), or be
  revoked? The current design revokes them.
- Data retention: how long do we keep referral data after finalization?
