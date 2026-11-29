# ref-bot MVP: Technical Plan and Learning Guide

As of 2026-11-23. Companion to [ARCHITECTURE.md](ARCHITECTURE.md), which holds
the long-term design. This file is the build plan for the MVP and teaches every
concept the MVP uses.

**Implementation update (2026-11-29):** the MVP is now implemented. This remains
the original learning guide; [DEVELOPMENT.md](DEVELOPMENT.md) records feature
milestones and [OPERATIONS.md](OPERATIONS.md) covers actual setup and recovery.
The checked-in source and migrations are authoritative. Notable changes:

- Bun workspaces replace pnpm; Node 22 runs the backend.
- Prisma 7 uses `prisma.config.ts`, the generated `prisma-client`, and the pg adapter.
- Postgres inbox/outbox records make updates and external actions recoverable.
- A five-second BullMQ sweep finds due work from database timestamps instead of
  relying on an individual delayed job for every event and referral.
- Authentication defaults to one hour. Equal scores use the time credit was
  earned, rather than when a delayed worker happened to run.
- Live Telegram acceptance and production deployment await bot/hosting setup.

## Contents

1. [Scope and how to read this](#1-scope-and-how-to-read-this)
2. [The big picture](#2-the-big-picture)
3. [Concepts 1: the Telegram platform](#3-concepts-1-the-telegram-platform)
4. [Concepts 2: Telegram Mini Apps](#4-concepts-2-telegram-mini-apps)
5. [Concepts 3: the backend (TypeScript, Node, NestJS, grammY)](#5-concepts-3-the-backend)
6. [Concepts 4: data (Postgres, Prisma)](#6-concepts-4-data)
7. [Concepts 5: Redis and BullMQ](#7-concepts-5-redis-and-bullmq)
8. [Concepts 6: the frontend (React, Vite, TanStack Query)](#8-concepts-6-the-frontend)
9. [Concepts 7: tooling (Bun, Docker, env, CI)](#9-concepts-7-tooling)
10. [Repository layout and module design](#10-repository-layout-and-module-design)
11. [Data model](#11-data-model)
12. [Core flows, step by step](#12-core-flows-step-by-step)
13. [REST API](#13-rest-api)
14. [Security checklist](#14-security-checklist)
15. [Testing strategy](#15-testing-strategy)
16. [Local development and deployment](#16-local-development-and-deployment)
17. [Milestones](#17-milestones)
18. [Glossary and resources](#18-glossary-and-resources)

---

## 1. Scope and how to read this

The MVP is a Telegram bot plus a Mini App that runs one invite event per chat,
attributes joins to personal links, verifies them after a minimum stay, and
shows a leaderboard and winners. There is no web3 in the MVP. Nothing here
depends on a blockchain, so a TON part can be added later without reworking
the core.

The plan has two halves. Sections 3 to 9 teach each concept once, in the order
you will meet it. Sections 10 to 17 apply those concepts to ref-bot. Each
milestone in section 17 lists the concepts it exercises, so you can read a
concept section right before you build the part that needs it.

**In the MVP**

- Add the bot to a group, supergroup or channel and detect whether it has the
  rights it needs
- Create an event in the Mini App: title, start and end time, minimum stay,
  number of winners, prize text
- The bot posts the announcement in the chat with a **Get my link** button
- Each member gets one personal invite link per event
- Attribution from both direct joins (`chat_member`) and join requests
  (`chat_join_request`, auto-approved)
- Basic rules: minimum stay, first attribution wins, no self-referral, no
  credit for people already seen in the chat
- Participant view (my link, my rank, my counts) and admin view (live
  leaderboard, final summary, top-N winners)

**Not in the MVP** (kept in ARCHITECTURE.md for later)

- Web3 and TON: wallet linking, payouts, escrow
- Account quality scoring, ring and burst detection, the review queue
- The in-Mini-App verification step for join requests
- Raffle winner mode, scheduled leaderboard posts, CSV export, Telegram Stars

**Deliberate simplifications**

| Simplification | Why it's fine for the MVP | Upgrade when |
| --- | --- | --- |
| One server process runs bot, API and worker | Less to deploy and debug | Job load slows API responses |
| Leaderboard computed by a Postgres query | Fast enough for thousands of referrals | Events reach tens of thousands of referrals or queries show up in slow logs |
| Mini App polls every 5 s for "live" data | No WebSocket infrastructure | Many concurrent viewers make polling expensive |
| Event end time can't change once active | Links carry `expire_date`; changing it means editing every link | Admins ask for extensions |
| Join requests are auto-approved | Still gives reliable attribution | Fraud checks arrive |

---

## 2. The big picture

```mermaid
flowchart LR
    U[Telegram users<br/>admins, members, invitees]
    TG[Telegram servers<br/>Bot API]
    subgraph Server [server process - NestJS]
        WH[Webhook controller]
        BOT[Bot handlers<br/>grammY]
        API[REST API<br/>for the Mini App]
        JOBS[Job processors<br/>BullMQ]
    end
    TMA[Mini App<br/>React, static files]
    PG[(Postgres<br/>source of truth)]
    RD[(Redis<br/>queues, dedup, cache)]

    U -- use Telegram apps --> TG
    U -- opens --> TMA
    TG -- POST update --> WH
    WH --> BOT
    BOT -- Bot API calls --> TG
    JOBS -- Bot API calls --> TG
    TMA -- HTTPS + initData --> API
    BOT --> PG
    API --> PG
    JOBS --> PG
    BOT --> RD
    API --> RD
    JOBS --> RD
```

There are four moving parts:

1. **Telegram** owns users, chats and links. We never see a user's phone or
   password. We only see what the Bot API tells us.
2. **The server** is one NestJS app with three entry points: the webhook
   (Telegram talks to us), the REST API (the Mini App talks to us), and job
   processors (timers fire).
3. **The Mini App** is a static React site. Telegram opens it inside the chat
   app and hands it a signed `initData` string that proves who the user is.
4. **Postgres** stores everything that matters. **Redis** holds things that
   are temporary or about timing: job queues, "have I seen this update", and
   short caches.

A useful mental model: Telegram and the Mini App are both clients of the
server. One speaks webhooks, the other speaks REST. Both end up calling the
same services (for example, `AttributionService`) that read and write
Postgres.

---

## 3. Concepts 1: the Telegram platform

A Telegram bot is a Telegram account controlled by your server through HTTPS
calls to the **Bot API**. Everything ref-bot does in Telegram is either a call
you make (send a message, create a link) or an **update** Telegram sends you
(someone joined, someone pressed a button).

### 3.1 Bots and BotFather

You create a bot by talking to [@BotFather](https://t.me/BotFather) in
Telegram. It gives you a **bot token** like `123456:ABC...`. The token is the
bot's password: anyone holding it can act as the bot. It lives only in server
environment variables, never in the Mini App and never in git.

BotFather is also where you:

- register the Mini App with `/newapp` (gives you a short name, so the app opens
  at `https://t.me/<bot>/<app>`),
- set the bot's commands, description and profile picture,
- turn off "Group Privacy" if you want the bot to see all group messages
  (useful for recording members we have seen; see 12.4).

Make **two bots**: one for development and one for production. They have
different tokens, webhooks and Mini App URLs, so testing never touches real
chats.

### 3.2 The Bot API

The Bot API is a set of HTTPS methods:
`https://api.telegram.org/bot<token>/<method>`. Each method takes JSON and
returns `{"ok": true, "result": ...}` or
`{"ok": false, "error_code": ..., "description": ...}`. ref-bot uses:

| Method | What we use it for |
| --- | --- |
| `setWebhook` | Tell Telegram where to deliver updates |
| `sendMessage`, `pinChatMessage` | Post the event announcement |
| `createChatInviteLink`, `revokeChatInviteLink` | Make and retire personal links |
| `approveChatJoinRequest` | Let a join request through |
| `getChatMember` | Is this user an admin? Still in the chat? |
| `getChatAdministrators` | Who may manage events in this chat |
| `getChat` | Chat title and type |

You won't call these by hand. **grammY** (section 5.4) wraps them as
`bot.api.createChatInviteLink(...)`.

### 3.3 Updates

An **update** is a JSON object describing one thing that happened. Each has a
unique, increasing `update_id` and exactly one payload field. ref-bot cares
about five types:

| Update type | Fires when | ref-bot uses it to |
| --- | --- | --- |
| `my_chat_member` | The bot itself is added, promoted, demoted or removed | Register the chat and its rights |
| `chat_member` | Another member's status changes (join, leave, ban) | Attribute direct joins, detect leaves |
| `chat_join_request` | Someone opens a link that requires approval | Attribute the join before approving |
| `message` | A message or command the bot can see | `/start`, `/mylink`, recording seen members |
| `callback_query` | A user presses an inline button with callback data | Small bot-side actions |

A `chat_member` update carries `old_chat_member` and `new_chat_member`. A
**join** is a change from `left` or `kicked` to `member` (or `restricted` with
`is_member: true`). A **leave** is the reverse. Reading the transition, not
just the new status, is how you avoid counting a promotion as a join.

**Trap:** Telegram does not send `chat_member` updates unless you list them in
`allowed_updates` when you set the webhook. Forget it and attribution silently
never happens.

### 3.4 Webhooks vs long polling

There are two ways to receive updates.

- **Long polling:** your server calls `getUpdates` in a loop, and Telegram
  holds each request open until something happens. Works on a laptop with no
  public URL. Use it for local development.
- **Webhook:** you give Telegram a public HTTPS URL and it POSTs each update to
  you. Lower latency, no idle loop, but needs a public URL with valid TLS. Use
  it in production.

With a webhook you also set a `secret_token`. Telegram sends it back in the
`X-Telegram-Bot-Api-Secret-Token` header, and you reject any request without
the right value. This stops strangers from posting fake updates to your URL.

Telegram retries a delivery if your server doesn't answer `200` quickly. So
the same update can arrive twice, and handlers must be **idempotent**: running
twice has the same effect as running once. ref-bot stores each `update_id` in
Redis for a day and skips repeats (section 7.3), and the database constraints
in section 11 catch anything that slips through.

### 3.5 Chat types

- **Private chat:** one user and the bot. The only place the bot can message a
  user, and only after the user pressed **Start**.
- **Group:** a basic group. Telegram can upgrade it to a supergroup, and then
  the **chat id changes**. You receive a message with `migrate_to_chat_id`, and
  must move the chat's data to the new id.
- **Supergroup:** the normal modern group. Ids start with `-100`.
- **Channel:** broadcast only. The bot sees subscribers join and leave through
  `chat_member`, but sees no messages from them.

Telegram ids can exceed 2^31, so they are stored as 64-bit integers
(`bigint`) everywhere.

### 3.6 Admin rights

To create invite links, the bot must be an **administrator** with the
**Invite users via link** right (`can_invite_users`). To receive
`chat_member` updates in a group, it must be an admin. The `my_chat_member`
update tells you the bot's status and rights whenever they change, so the bot
always knows whether it can work in a chat.

### 3.7 Invite links

`createChatInviteLink` makes an additional link for the chat. Options we use:

- `name`: a label of up to 32 characters, visible to admins. We set
  `e<eventShortId>:u<userId>`, which fits in 32 characters and works as a
  fallback for attribution.
- `expire_date`: when the link stops working. We set it to the event end.
- `creates_join_request`: if true, opening the link sends a request to join
  instead of joining immediately.

When someone joins through a link, the update includes an `invite_link`
object with the full URL (because our bot created it). Looking up that URL in
our `participant` table tells us whose link it was. **This lookup is the heart
of the product.**

### 3.8 Join requests

With `creates_join_request = true`, a user who opens the link sends a request,
and the bot receives `chat_join_request` with `invite_link`, the user, and a
`user_chat_id` the bot may message for a few minutes. The bot then calls
`approveChatJoinRequest` or `declineChatJoinRequest`.

Why prefer it: the request is the moment we are surest which link was used.
The `chat_member` update after approval may not include `invite_link`, so we
record the attribution at request time. In the MVP we approve immediately.
Later, fraud checks and a verification step go into the same place without
changing the flow.

### 3.9 Buttons and deep links

- **Inline keyboard** buttons sit under a message. A `url` button opens a link.
  A `callback_data` button sends a `callback_query` to the bot. A `web_app`
  button opens a Mini App, but **only in private chats**.
- So the announcement in a group or channel uses a `url` button pointing to a
  **direct Mini App link**: `https://t.me/<bot>/<app>?startapp=e_<shortId>`.
  Telegram opens the Mini App and passes `e_<shortId>` to it as the **start
  parameter** (up to 64 characters of `A-Za-z0-9_-`).
- `https://t.me/<bot>?start=<payload>` opens a private chat with the bot and
  sends `/start <payload>`. That's the `/mylink` fallback route.

### 3.10 Rate limits

Telegram limits how fast a bot acts: about 30 messages per second overall and
about 20 per minute in one group. Going over returns error `429` with
`retry_after` seconds. ref-bot uses grammY's **auto-retry** plugin (waits and
retries on 429) and **throttler** (spaces calls out) so bursts slow down
instead of failing.

---

## 4. Concepts 2: Telegram Mini Apps

A **Mini App** (TMA) is a normal web page that Telegram opens inside its own
in-app browser (a **webview**). Telegram injects a JavaScript object,
`window.Telegram.WebApp`, that lets the page talk to the Telegram app: read who
the user is, match the theme, show native buttons, close itself.

### 4.1 How it launches

A Mini App can open from:

- a direct link `https://t.me/<bot>/<app>?startapp=<param>` (our group and
  channel announcements),
- a `web_app` button in a private chat with the bot,
- the bot's menu button in a private chat.

Telegram loads the URL you registered with BotFather and adds **launch
parameters** to it: the platform, theme colours, the start parameter, and
`initData`.

### 4.2 initData: who is this user?

`initData` is a URL-encoded string like:

```
query_id=AAH...&user=%7B%22id%22%3A123...%7D&auth_date=1763900000&start_param=e_ab12cd34&hash=9f2c...
```

It holds the `user` (id, name, username, language, premium flag), `auth_date`
(when Telegram signed it), `start_param`, and a `hash`.

The page can read `initDataUnsafe`, an already-parsed object, but as the name
says, it is not trustworthy. Anyone can open your Mini App URL in a normal
browser and invent any user. The server is the only place that can tell real
from fake, using the hash.

### 4.3 HMAC: how the server checks initData

An **HMAC** (hash-based message authentication code) is a fingerprint of a
message computed with a secret key. Only someone with the key can produce the
right fingerprint, and changing one character of the message changes the
fingerprint completely. Telegram knows your bot token; so do you. Nobody else
does.

The check, in words:

1. Split `initData` into key/value pairs and take out `hash`.
2. Sort the remaining pairs by key and join them as `key=value` lines with
   `\n`. This is the **data-check string**.
3. Compute `secret_key = HMAC_SHA256(key = "WebAppData", message = bot_token)`.
4. Compute `expected = hex(HMAC_SHA256(key = secret_key, message = data_check_string))`.
5. Compare `expected` with `hash` using a **constant-time** comparison
   (`crypto.timingSafeEqual`), so an attacker can't learn the hash one byte at
   a time by measuring response times.
6. Reject if `auth_date` is older than your limit (one hour by default), so a
   leaked string can't be replayed forever.

Don't hand-roll this in production. Use `@telegram-apps/init-data-node`'s
`validate()`, which follows Telegram's current rules, and write a test that
proves it rejects a tampered string. But implement it once yourself in a
scratch file, because it's the best way to understand it.

The Mini App sends the raw string on every request:
`Authorization: tma <initData>`. The server validates it in a NestJS **guard**
(section 5.3) and attaches the verified user to the request.

### 4.4 Theme, viewport and native controls

- **Theme:** Telegram passes colours (`bg_color`, `text_color`,
  `button_color`...). The SDK exposes them as CSS variables, so the app looks
  native in light and dark mode without extra work.
- **Viewport:** the webview can be half or full height and changes when the
  user drags it. The SDK gives the current height and safe-area insets.
- **MainButton and BackButton:** native buttons at the bottom and top of the
  Telegram UI. Use BackButton for navigation inside the app so it feels like
  part of Telegram.
- **Haptic feedback and closing:** small touches such as a vibration on copy,
  and `close()` when done.

### 4.5 Sharing a link

The participant wants to send their invite link to friends. The MVP uses
`openTelegramLink("https://t.me/share/url?url=<link>&text=<text>")`, which
opens Telegram's own "share to chat" picker. Copy-to-clipboard is the second
option. The richer card-style share (`savePreparedInlineMessage` plus
`shareMessage`) is a later improvement.

### 4.6 The SDK

`@telegram-apps/sdk-react` wraps `window.Telegram.WebApp` with typed functions
and React hooks: `init()`, `retrieveLaunchParams()`, theme binding, back
button, viewport. You call `init()` once at startup. In a normal browser it
throws because there are no launch parameters. During development, the SDK's
mock helpers let you fake them so you can work in Chrome.

---

## 5. Concepts 3: the backend

### 5.1 TypeScript

TypeScript is JavaScript with **types**. You describe the shape of data
(`interface Event { id: string; endsAt: Date }`) and the compiler checks every
use before the code runs. It catches typos, missing fields and wrong arguments
at build time instead of in production. The code is **compiled** to plain
JavaScript that Node runs.

Things you'll use constantly:

- `strict: true` in `tsconfig.json`. Turns on null checks: a value that can be
  `undefined` must be handled before use. Always on.
- **Union types** for states: `type EventStatus = 'draft' | 'active' | ...`.
- **Generics**: `Promise<Event>` means "a promise that resolves to an Event".
- `bigint`: a separate number type for integers beyond 2^53. Telegram ids
  need it in the database layer (section 6.6).

### 5.2 Node.js and the event loop

Node runs JavaScript on the server, in **one thread**. It stays fast by never
waiting: when code makes a network or database call, Node starts it, moves on
to other work, and comes back when the result arrives. That's what `async`
and `await` express:

```ts
const member = await bot.api.getChatMember(chatId, userId); // Node serves other requests meanwhile
```

The rule that follows: **never block the thread** with long synchronous work
(huge loops, synchronous file reads). One blocked request blocks everyone. Use
Node 24 LTS.

### 5.3 NestJS

NestJS is a framework that organises a Node server into pieces with clear
jobs. Its ideas:

- **Module:** a folder-sized unit that groups related code
  (`EventsModule`, `BotModule`). Modules declare what they provide and what
  they export to other modules.
- **Provider / service:** a class that does work (`EventsService.create()`).
  Business logic lives here.
- **Dependency injection (DI):** a class lists what it needs in its
  constructor, and Nest creates and passes those objects in:

  ```ts
  @Injectable()
  export class EventsService {
    constructor(private prisma: PrismaService, private queue: JobsService) {}
  }
  ```

  You never write `new PrismaService()`. This makes testing easy: in a test you
  hand in a fake `JobsService`.
- **Controller:** maps HTTP routes to methods.
  `@Post('events/:id/publish')` on a method makes it handle that route.
  Controllers stay thin: read input, call a service, return the result.
- **Guard:** runs before a route and decides if the request may continue. Our
  `TmaAuthGuard` validates `initData`; `ChatAdminGuard` checks the user is an
  admin of the chat in the URL.
- **Pipe:** transforms and validates input. A validation pipe turns the JSON
  body into a typed DTO or rejects it with `400`.
- **DTO (data transfer object):** the declared shape of request and response
  bodies. We define them once as **zod** schemas in `packages/shared`, so the
  Mini App and the server agree.
- **Exception filter:** turns thrown errors into consistent JSON responses.
- **Lifecycle hooks:** `onModuleInit` runs when the app starts. The bot
  module uses it to set up grammY and register the webhook.
- **ConfigModule:** loads environment variables. We validate them with zod at
  startup so a missing `BOT_TOKEN` crashes immediately, not at 3 a.m.

How a Mini App request flows through Nest:

```
HTTP request -> TmaAuthGuard -> ChatAdminGuard -> ValidationPipe -> Controller -> Service -> Prisma -> Postgres
```

### 5.4 grammY

grammY is the Telegram bot library. Its ideas:

- **Bot:** `new Bot(token)` gives you `bot.api` (every Bot API method, typed)
  and a place to register handlers.
- **Context (`ctx`):** each update is wrapped in a context object with helpers:
  `ctx.chat`, `ctx.from`, `ctx.reply(...)`, `ctx.chatMember`.
- **Middleware:** handlers form a chain. Each gets `(ctx, next)` and can stop
  the chain or call `next()` to pass the update on. Our dedup check is the
  first middleware: if the `update_id` was seen, it stops.
- **Filter queries:** `bot.on('chat_member', handler)`,
  `bot.on('chat_join_request', ...)`, `bot.command('start', ...)`. These pick
  which updates a handler receives, with correct types for each.
- **Composer:** a group of handlers you can mount, so each handler file is its
  own small unit.
- **webhookCallback / handleUpdate:** turns an incoming HTTP body into a
  processed update. In Nest we write our own webhook controller that checks
  the secret header and calls `bot.handleUpdate(body)`.
- **Plugins:** `@grammyjs/auto-retry` and `@grammyjs/transformer-throttler`
  for rate limits (3.10).

Bot handlers follow the same rule as controllers: parse the update, then call
a service. `AttributionService` doesn't know whether it was called by a
`chat_member` or a `chat_join_request` handler. That keeps the core logic
testable without Telegram.

---

## 6. Concepts 4: data

### 6.1 Relational databases and Postgres

A relational database stores data in **tables** (rows and columns) and lets you
link tables by ids. Postgres is the one we use: reliable, strict about types,
and good at enforcing rules for you.

### 6.2 Keys, relations and constraints

- **Primary key (PK):** the column that uniquely identifies a row
  (`event.id`).
- **Foreign key (FK):** a column that points at another table's PK
  (`participant.event_id -> event.id`). Postgres refuses a participant for an
  event that doesn't exist.
- **Unique constraint:** no two rows may share a value or combination.
  `UNIQUE (event_id, referred_user_id)` on `referral` means a person can be
  credited **once per event**. This one line enforces "first attribution wins"
  even if two updates race.
- **Check constraint and enum:** limit a column to valid values
  (`status in ('draft', 'active', ...)`).
- **NOT NULL:** the column must have a value.

Rule of thumb: **anything that must always be true goes in the database**, not
only in code. Code has bugs and races; constraints don't.

### 6.3 Indexes

An **index** is a sorted lookup structure, like a book's index. Without one,
finding a participant by `invite_link` means scanning every row. Unique
constraints create an index automatically. Add others for columns you filter
or sort by often, such as `referral(event_id, status)` for the leaderboard.
Indexes speed up reads but slow down writes a little, so add them for real
queries, not "just in case".

### 6.4 Transactions and races

A **transaction** groups several statements so they all happen or none do. If
creating an event and scheduling its jobs must succeed together, wrap the
database part in a transaction.

A **race condition** is when two things happen at the same moment and the
result depends on timing. Example: Telegram delivers the same join twice, and
both handlers check "is there a referral for this user?" at the same instant.
Both see "no" and both insert. The unique constraint makes the second insert
fail, and the code treats that error (Prisma code `P2002`) as "already
recorded". This "insert and let the constraint decide" pattern is safer than
"check then insert".

**Upsert** ("insert, or update if it exists") is the same idea for things like
`tg_user`, which we refresh every time we see the user.

A **partial unique index** enforces "only one active event per chat":
`CREATE UNIQUE INDEX ... ON event(chat_id) WHERE status IN ('scheduled','active')`.
Prisma can't express it in the schema, so it goes in a migration as raw SQL.

### 6.5 Time

Store every time as `timestamptz` (a point in time, stored in UTC). Convert to
the user's local time only in the Mini App. Never store "local time without a
zone"; it's ambiguous across time zones and daylight saving changes.

### 6.6 Prisma and migrations

**Prisma** is an ORM (object-relational mapper): you describe tables in
`schema.prisma`, and it generates a typed client so
`prisma.event.findUnique({ where: { id } })` returns a typed `Event`.

A **migration** is a versioned SQL file that changes the database schema
(create a table, add a column). Migrations live in git and run in order, so
every environment has the same schema.

- `prisma migrate dev`: in development. Diffs your schema against the
  database, writes a new migration file and applies it.
- `prisma migrate deploy`: in production. Only applies migrations already in
  git. Never generates new ones.

**BigInt trap:** Prisma returns `BigInt` columns as JavaScript `bigint`, and
`JSON.stringify` throws on `bigint`. Convert ids to strings in DTOs (the
Mini App treats Telegram ids as strings anyway). Decide this once in a shared
serializer, not in every controller.

---

## 7. Concepts 5: Redis and BullMQ

### 7.1 Redis

Redis is an in-memory key-value store: very fast, but data is treated as
temporary. It has data types beyond plain strings:

- **String** with a **TTL** (time to live): the key deletes itself after N
  seconds. Good for caches and "seen" markers.
- **Set:** unique members. **Hash:** a small object.
- **Sorted set:** members with scores, kept sorted. Ideal for leaderboards
  (`ZINCRBY`, `ZREVRANGE`). Not needed in the MVP (see section 1), but it's the
  upgrade path.

### 7.2 Caching

A **cache** stores a slow answer for a while. "Is user X an admin of chat Y?"
costs a Bot API call. We cache the answer in Redis for 60 seconds
(`admin:<chatId>:<userId>`). Sensitive actions (publish, cancel, end) skip the
cache and ask Telegram again, because a removed admin must lose access
immediately.

### 7.3 Dedup with SET NX

`SET update:<update_id> 1 NX EX 86400` sets the key only if it does **N**ot
e**X**ist, with a one-day expiry. It returns OK the first time and nothing
after that. One atomic command, so two copies of an update can't both win.

This protects the claim, not completion. If processing crashes after the key is
set, a retry is suppressed. The implemented bot therefore uses a Postgres inbox
with separate received and processed states; Redis is not its dedup authority.

### 7.4 Queues and jobs

Some work must happen later: check in 48 hours whether a user is still in the
chat, start the event at 18:00. `setTimeout` won't do it: a restart or deploy
wipes every timer. A **job queue** stores jobs in Redis, so they survive
restarts.

**BullMQ** is the queue library (with `@nestjs/bullmq` for Nest):

- **Queue:** a named list of jobs (`referrals`, `events`).
- **Job:** a name plus data, for example
  `stayCheck { referralId }`.
- **Worker / processor:** code that takes jobs from the queue and runs them.
- **Delayed job:** `queue.add('stayCheck', data, { delay: ms })` runs no
  earlier than the delay.
- **Job id:** giving a job a fixed id (`stay-<referralId>`) makes adding it
  twice a no-op. This is dedup for jobs.
- **Retries with backoff:** if a job throws (Telegram is down), BullMQ retries
  it after 1 s, 2 s, 4 s... up to a limit.
- **Idempotent processors:** a job may run twice (crash after the work, before
  the acknowledgement). The stay check reads the referral first and does
  nothing if it's already final.

Jobs in the MVP: `event.start`, `event.end`, `referral.stayCheck`,
`event.finalize` (section 12).

---

## 8. Concepts 6: the frontend

### 8.1 React

React builds UIs from **components**: functions that take **props** (inputs)
and return what to show. **State** is data that changes over time
(`useState`); when it changes, React re-renders the component. **Hooks**
(`useState`, `useEffect`, and custom ones like `useEvent(id)`) are functions
that let components hold state and run side effects.

### 8.2 Vite

Vite is the dev server and build tool. In development it serves your code
instantly with hot reload. `vite build` produces static files (HTML, JS, CSS)
you can host anywhere. Environment variables exposed to the browser must start
with `VITE_` (for example `VITE_API_URL`), and anything in them is public, so
never put secrets there.

### 8.3 TanStack Query

Most of the Mini App's state is **server state**: data that lives on the
server and we display a copy of. TanStack Query manages it:

- `useQuery({ queryKey: ['event', id], queryFn })` fetches, caches, and
  tracks loading and error states.
- `refetchInterval: 5000` polls every 5 seconds. That's our live leaderboard.
- `useMutation` sends changes (create event, get my link) and, on success,
  **invalidates** related queries so they refetch.

This replaces a lot of hand-written loading/error/caching code.

### 8.4 Routing

A **single-page app** switches screens without reloading. We use
`react-router` with a few routes:

| Route | Who | Shows |
| --- | --- | --- |
| `/` | anyone | Decides where to go from `start_param` and role |
| `/e/:shortId` | participant | My link, rank, counts, time left |
| `/admin` | admin | Chats I manage |
| `/admin/chats/:chatId/events/new` | admin | Event form |
| `/admin/events/:id` | admin | Live leaderboard and status |
| `/admin/events/:id/summary` | admin | Winners and totals |

### 8.5 Talking to the API

One small `api.ts` wraps `fetch`: it adds `Authorization: tma <initData>`,
parses JSON, and throws on errors so TanStack Query can show them. Request and
response types come from `packages/shared`, the same zod schemas the server
validates with.

---

## 9. Concepts 7: tooling

### 9.1 Monorepo with Bun workspaces

A **monorepo** keeps several packages in one git repo. **Bun workspaces**
links them: `apps/tma` depends on `@ref-bot/shared` with `"workspace:*"`, and
Bun links the local folder instead of downloading it. One `bun install` at
the root sets up everything, and a change to shared types is immediately
visible to both apps.

### 9.2 Shared package

`packages/shared` holds zod schemas, inferred types and constants (status
names, limits). Example:

```ts
export const CreateEventInput = z.object({
  title: z.string().min(1).max(80),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  minStayHours: z.number().int().min(1).max(720),
  winnerCount: z.number().int().min(1).max(100),
  prizeText: z.string().max(500).optional(),
});
export type CreateEventInput = z.infer<typeof CreateEventInput>;
```

The server validates with it; the Mini App builds forms against it. One
definition, no drift.

### 9.3 Environment configuration

Settings that differ per environment (tokens, URLs, database addresses) come
from **environment variables**, loaded from `.env` locally. `.env` is in
`.gitignore`; `.env.example` (no real values) is committed. The server parses
`process.env` with zod at startup and refuses to start if anything is missing.

| Variable | Example | Notes |
| --- | --- | --- |
| `BOT_TOKEN` | `123:ABC` | Secret |
| `BOT_USERNAME`, `TMA_SHORT_NAME` | `refbot`, `app` | For building `t.me` links |
| `WEBHOOK_URL` | `https://api.example.com/telegram/webhook` | Production only |
| `WEBHOOK_SECRET` | random 32+ chars | Secret |
| `BOT_MODE` | `polling` or `webhook` | Polling locally |
| `DATABASE_URL` | `postgresql://...` | Secret |
| `REDIS_URL` | `redis://localhost:6379` | |
| `TMA_ORIGIN` | `https://app.example.com` | For CORS |

### 9.4 Docker and Docker Compose

**Docker** runs software in **containers**: isolated, reproducible
environments. **Docker Compose** starts several containers from one
`docker-compose.yml`. Locally we run Postgres and Redis in Compose, so nobody
installs them by hand. In production the server ships as a Docker image.

### 9.5 Tunnels

Telegram needs an HTTPS URL for the Mini App. A **tunnel** (Cloudflare Tunnel
via `cloudflared`, or ngrok) gives your local Vite server a public HTTPS
address. You set the dev bot's Mini App URL to it.

### 9.6 Linting, formatting and CI

- **ESLint** catches suspicious code; **Prettier** formats it. Both run on
  save and in CI.
- **CI** (GitHub Actions) runs on every push: install, typecheck, lint, test,
  build. A red CI means don't merge.

---

## 10. Repository layout and module design

```
apps/
  server/
    prisma/
      schema.prisma
      migrations/
    src/
      main.ts                     bootstrap, global pipes and filters
      app.module.ts
      config/                     env schema (zod), ConfigModule
      prisma/                     PrismaService
      redis/                      Redis client provider
      telegram/
        bot.service.ts            creates grammY Bot, plugins, polling or webhook
        webhook.controller.ts     POST /telegram/webhook, secret check
        links.ts                  builds t.me links
      bot/                        grammY handlers, one Composer each
        chat-lifecycle.handler.ts my_chat_member, migrate_to_chat_id
        membership.handler.ts     chat_member joins and leaves
        join-request.handler.ts   chat_join_request
        commands.handler.ts       /start, /mylink
        seen.middleware.ts        records members we observe
        dedup.middleware.ts       update_id dedup
      auth/
        init-data.ts              validate initData
        tma-auth.guard.ts
        chat-admin.guard.ts
        current-user.decorator.ts
      chats/                      chat list for admins, admin cache
      events/                     CRUD, publish, cancel, end, state machine
      participants/               get-or-create personal link
      referrals/
        attribution.service.ts    the core: record, join, leave, verify
        rules.ts                  pure functions: isSelfReferral, isExistingMember...
      leaderboard/                queries for ranks and summaries
      jobs/                       queue definitions and processors
  tma/
    src/
      main.tsx                    SDK init, QueryClient, router
      api/                        fetch wrapper, endpoint functions
      hooks/                      useEvent, useLeaderboard, useMyStats...
      pages/                      Router, Participant, AdminChats, EventForm, Dashboard, Summary
      components/
packages/
  shared/
    src/                          zod schemas, types, constants
docker-compose.yml
package.json                       workspaces and root scripts
bun.lock                           exact dependency versions
.env.example
```

**Dependency direction:** handlers and controllers call services; services
call Prisma, Redis, the Telegram API and queues. Services never import
handlers or controllers. `referrals/rules.ts` imports nothing at all; it's
pure functions over plain data, which makes it the easiest code to test.

---

## 11. Data model

The schema below explains the original model. For runnable Prisma 7 syntax,
explicit column mappings, inbox/outbox tables, and SQL constraints, use
`apps/server/prisma/schema.prisma` and its migrations.

```prisma
generator client {
  provider = "prisma-client-js"   // check the generator syntax for your Prisma major version
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum ChatType   { group supergroup channel }
enum BotStatus  { active no_rights removed }
enum EventStatus { draft scheduled active ended finalized cancelled }
enum ReferralStatus { pending_approval pending_stay verified left rejected }

model TgUser {
  id          BigInt   @id                       // Telegram user id
  username    String?
  firstName   String
  isPremium   Boolean  @default(false)
  firstSeenAt DateTime @default(now()) @db.Timestamptz
  lastSeenAt  DateTime @default(now()) @db.Timestamptz
  @@map("tg_user")
}

model Chat {
  id         BigInt    @id                       // Telegram chat id
  type       ChatType
  title      String
  username   String?
  botStatus  BotStatus
  canInvite  Boolean   @default(false)
  addedById  BigInt?
  createdAt  DateTime  @default(now()) @db.Timestamptz
  events     Event[]
  admins     ChatAdmin[]
  @@map("chat")
}

model ChatAdmin {                                 // refreshed from getChatAdministrators
  chatId     BigInt
  userId     BigInt
  refreshedAt DateTime @db.Timestamptz
  chat       Chat     @relation(fields: [chatId], references: [id], onDelete: Cascade)
  @@id([chatId, userId])
  @@index([userId])
  @@map("chat_admin")
}

model Event {
  id            String      @id @default(uuid()) @db.Uuid
  shortId       String      @unique              // 8 chars, used in links
  chatId        BigInt
  createdById   BigInt
  title         String
  status        EventStatus @default(draft)
  startsAt      DateTime    @db.Timestamptz
  endsAt        DateTime    @db.Timestamptz
  minStayHours  Int
  useJoinRequests Boolean   @default(true)
  winnerCount   Int
  prizeText     String?
  announceMessageId BigInt?
  createdAt     DateTime    @default(now()) @db.Timestamptz
  chat          Chat        @relation(fields: [chatId], references: [id])
  participants  Participant[]
  referrals     Referral[]
  winners       Winner[]
  @@index([chatId, status])
  @@map("event")
}

model Participant {                               // one per (event, referrer)
  id          String   @id @default(uuid()) @db.Uuid
  eventId     String   @db.Uuid
  userId      BigInt
  inviteLink  String   @unique
  linkName    String
  createdAt   DateTime @default(now()) @db.Timestamptz
  event       Event    @relation(fields: [eventId], references: [id])
  referrals   Referral[]
  @@unique([eventId, userId])
  @@map("participant")
}

model Referral {                                  // one per (event, invited user)
  id             String         @id @default(uuid()) @db.Uuid
  eventId        String         @db.Uuid
  participantId  String         @db.Uuid
  referredUserId BigInt
  status         ReferralStatus
  rejectReason   String?                          // self_referral, existing_member, after_end
  requestedAt    DateTime?      @db.Timestamptz
  joinedAt       DateTime?      @db.Timestamptz
  verifiedAt     DateTime?      @db.Timestamptz
  leftAt         DateTime?      @db.Timestamptz
  event          Event          @relation(fields: [eventId], references: [id])
  participant    Participant    @relation(fields: [participantId], references: [id])
  @@unique([eventId, referredUserId])             // first attribution wins
  @@index([eventId, status])
  @@index([participantId, status])
  @@map("referral")
}

model ChatMemberSeen {                            // users known to have been in the chat
  chatId      BigInt
  userId      BigInt
  firstSeenAt DateTime @default(now()) @db.Timestamptz
  @@id([chatId, userId])
  @@map("chat_member_seen")
}

model Winner {
  eventId       String @db.Uuid
  userId        BigInt
  rank          Int
  verifiedCount Int
  event         Event  @relation(fields: [eventId], references: [id])
  @@id([eventId, userId])
  @@map("winner")
}
```

Plus one raw SQL migration for the rule Prisma can't express:

```sql
CREATE UNIQUE INDEX event_one_open_per_chat
  ON event (chat_id) WHERE status IN ('scheduled', 'active');
```

How to read it:

- `@@map("tg_user")` keeps Postgres table names in snake_case while the code
  uses PascalCase models.
- `@@unique([eventId, referredUserId])` is the "credited once per event" rule
  from 6.2.
- `@@unique([eventId, userId])` on `Participant` means one link per person per
  event, so "get my link" can safely be called many times.
- `ChatAdmin` is a cached copy of Telegram's admin list, used to build the
  admin's chat picker without calling Telegram for every chat.
- Referral states:

```mermaid
stateDiagram-v2
    [*] --> pending_approval: join request via a link
    [*] --> pending_stay: direct join via a link
    [*] --> rejected: self-referral, existing member, after end
    pending_approval --> pending_stay: approved and joined
    pending_stay --> verified: still a member after min stay
    pending_stay --> left: left before min stay
    verified --> [*]
    left --> [*]
    rejected --> [*]
```

Policy decision for the MVP: once **verified**, a referral stays verified even
if the person leaves later. The minimum stay is the bar.

---

## 12. Core flows, step by step

### 12.1 Bot added to a chat

1. Admin adds the bot as an administrator.
2. Telegram sends `my_chat_member` (bot status `administrator`).
3. Handler upserts `Chat` with type, title, `botStatus = active`, and
   `canInvite` from the rights. If `can_invite_users` is false, status is
   `no_rights`.
4. Handler calls `getChatAdministrators` and refreshes `ChatAdmin`.
5. If the admin who added the bot has started the bot before, the bot DMs
   them: "ref-bot is ready in <chat>. Create an event", with a `web_app`
   button to `/admin`. If they haven't, they find it by opening the bot.

When the bot is demoted or removed, the same update sets `botStatus` to
`no_rights` or `removed`, and the event service refuses to publish in that
chat. On `migrate_to_chat_id`, move the chat row and its events to the new id
in one transaction.

### 12.2 Admin creates and publishes an event

1. Admin opens the Mini App at `/admin`. The API returns chats where
   `ChatAdmin` contains them and the bot is `active`.
2. Admin fills the form; `POST /chats/:chatId/events` validates with
   `CreateEventInput` and creates a `draft`. Rules: `endsAt > startsAt`,
   `startsAt` not in the past, `minStayHours >= 1`.
3. `POST /events/:id/publish` re-checks admin status **live** (no cache), sets
   `scheduled`, and adds two delayed jobs: `event.start` at `startsAt` and
   `event.end` at `endsAt`, with job ids `start-<eventId>` and `end-<eventId>`.
   The partial unique index rejects a second open event in the same chat.
4. If `startsAt` is now or earlier, the start job runs immediately.

### 12.3 Event starts and a member gets their link

1. `event.start` sets `active` and posts the announcement with a `url` button
   `https://t.me/<bot>/<app>?startapp=e_<shortId>`, then tries to pin it.
2. A member taps the button. The Mini App opens with `start_param = e_<shortId>`
   and routes to `/e/<shortId>`.
3. `POST /e/:shortId/link`:
    1. guard validates `initData` and upserts `TgUser`,
    2. event must be `active`,
    3. `getChatMember(chat, user)` must show a current member,
    4. if a `Participant` exists, return it (idempotent),
    5. otherwise `createChatInviteLink` with
       `name = e<shortId>:u<userId>`, `expire_date = endsAt`,
       `creates_join_request = useJoinRequests`, then insert `Participant`.
       If the insert hits the unique constraint (a double tap), revoke the new
       link and return the existing row.
4. The Mini App shows the link with **Share** and **Copy** buttons.

### 12.4 A friend joins through the link

```mermaid
sequenceDiagram
    participant F as Friend
    participant TG as Telegram
    participant B as Bot handler
    participant S as AttributionService
    participant DB as Postgres
    participant Q as BullMQ

    F->>TG: opens personal link
    TG->>B: chat_join_request (invite_link, from)
    B->>S: recordRequest(chatId, link, user)
    S->>DB: find participant by invite_link
    S->>S: rules: self-referral? existing member? event active?
    S->>DB: insert referral (pending_approval) or (rejected)
    B->>TG: approveChatJoinRequest
    TG->>B: chat_member (left -> member)
    B->>S: recordJoin(chatId, user, inviteLink?)
    S->>DB: referral -> pending_stay, joinedAt = now
    S->>DB: upsert chat_member_seen
    S->>Q: add stayCheck (delay = minStay, jobId = stay-<referralId>)
```

Details that matter:

- **Direct join mode** skips the first half: `chat_member` carries
  `invite_link`, so `recordJoin` creates the referral straight into
  `pending_stay`.
- **Existing member check:** if `ChatMemberSeen` has the user with
  `firstSeenAt` before the event started, reject with `existing_member`. Every
  join, leave and message we see upserts `ChatMemberSeen`, so the bot learns
  the membership over time. In groups, disabling Group Privacy in BotFather
  lets the bot see all messages and learn faster. Channels can't be fully
  covered; this is the known limitation in ARCHITECTURE.md.
- **Self-referral:** `referredUserId == participant.userId` → `rejected`.
- **After the end:** a join after `endsAt` → `rejected` with `after_end`. Links
  also expire then, so this is a safety net.
- **Unique constraint:** a second referral for the same user in the same event
  fails with `P2002`, which we treat as "already credited". First attribution
  wins.
- The friend is approved even when the referral is rejected. Rejection affects
  the leaderboard, not chat access.

### 12.5 The minimum-stay check

1. `stayCheck` runs at `joinedAt + minStayHours`.
2. Load the referral. If its status is not `pending_stay`, stop (idempotent).
3. `getChatMember(chat, referredUser)`. Member, administrator, creator, or
   restricted with `is_member` → `verified`, `verifiedAt = now`. Otherwise →
   `left`.

Leaves are usually caught earlier: a `chat_member` update from `member` to
`left`/`kicked` sets a `pending_stay` referral to `left` immediately. The job
is the safety net for updates missed during downtime.

### 12.6 Event end and finalization

1. `event.end` at `endsAt`: status → `ended`. No new links are issued, and
   existing links have already expired.
2. It schedules `event.finalize` at `endsAt + minStayHours + 10 minutes`. By
   then every referral that joined before the end has had its stay check.
3. `event.finalize`:
    1. waits (reschedules itself in 5 minutes) if any `pending_stay` referrals
       remain, for example when a stay check is still retrying,
    2. ranks participants by verified count; ties go to whoever reached that
       count first (the earlier latest `verifiedAt`),
    3. writes the top `winnerCount` rows to `Winner` in one transaction and
       sets `finalized`,
    4. posts the results in the chat.

### 12.7 Event lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> scheduled: publish
    scheduled --> active: event.start job
    active --> ended: event.end job or admin ends early
    ended --> finalized: event.finalize job
    draft --> cancelled
    scheduled --> cancelled
    active --> cancelled
    finalized --> [*]
    cancelled --> [*]
```

Each transition is a method in `EventsService` that uses a conditional update
(`UPDATE event SET status = 'active' WHERE id = $1 AND status = 'scheduled'`)
and checks that one row changed. If a job and an admin act at the same moment,
only one wins. Ending early also removes the pending `event.end` job and
revokes the links, since they haven't expired yet.

---

## 13. REST API

All routes take `Authorization: tma <initData>`. Ids in JSON are strings.
Errors use one shape: `{ "error": { "code": "EVENT_NOT_ACTIVE", "message": "..." } }`.

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /me` | any user | Verified user, plus whether they admin any chat |
| `GET /chats` | admin | Chats they manage where the bot is active |
| `GET /chats/:chatId/events` | chat admin | Events in that chat |
| `POST /chats/:chatId/events` | chat admin | Create a draft |
| `PATCH /events/:id` | chat admin | Edit a draft or scheduled event |
| `POST /events/:id/publish` | chat admin, live check | Draft → scheduled |
| `POST /events/:id/end` | chat admin, live check | End early |
| `POST /events/:id/cancel` | chat admin, live check | Cancel |
| `GET /events/:id/leaderboard?limit=50` | chat admin | Ranked participants with verified, pending and left counts |
| `GET /events/:id/summary` | chat admin | Winners and totals after finalization |
| `GET /e/:shortId` | any user | Public event info: title, chat title, times, prizes, status |
| `POST /e/:shortId/link` | chat member | Get or create my link |
| `GET /e/:shortId/me` | any user | My link, rank, verified and pending counts |
| `POST /telegram/webhook` | Telegram only | Secret header check, then grammY |
| `GET /health` | infrastructure | `200` if Postgres and Redis answer |

The two route families are deliberate: `/events/:id` uses the internal UUID and
is for admins; `/e/:shortId` uses the short id from links and is for
participants.

---

## 14. Security checklist

- [ ] Bot token, webhook secret and database URL only in server env vars;
      `.env` in `.gitignore`.
- [ ] Webhook rejects requests without the correct
      `X-Telegram-Bot-Api-Secret-Token`.
- [ ] Every API route except `/telegram/webhook` and `/health` is behind
      `TmaAuthGuard`; `auth_date` older than the configured limit is rejected.
- [ ] Never trust ids sent in a body for identity; the user is always the one
      from verified `initData`.
- [ ] Authorization per resource: `ChatAdminGuard` checks the user is an admin
      of the chat that owns the event, not just "an admin somewhere".
- [ ] Destructive actions (publish, end, cancel) re-check admin status live.
- [ ] All input validated with zod; unknown fields stripped.
- [ ] CORS allows only the Mini App origin.
- [ ] API rate limiting per user (`@nestjs/throttler`) so one client can't
      flood link creation.
- [ ] Database constraints enforce the business rules (6.2), not only code.
- [ ] Prisma parameterises queries; any raw SQL uses tagged templates, never
      string concatenation.
- [ ] Logs never print tokens, `initData` or full request headers.
- [ ] HTTPS everywhere; the Mini App never sees secrets (anything `VITE_` is
      public).

---

## 15. Testing strategy

| Layer | Tool | What to test |
| --- | --- | --- |
| Pure rules | Vitest | `rules.ts`: self-referral, existing member, join vs promotion transitions, tie-breaking |
| initData | Vitest | Valid string passes; tampered field, wrong token, expired `auth_date` fail |
| Services with a real database | Vitest + Testcontainers (or the Compose Postgres) | Attribution end to end: duplicate updates, races on the unique constraint, state transitions |
| Bot handlers | Vitest, feeding recorded update JSON to `bot.handleUpdate` with the Bot API mocked | The right service call for each update type |
| API | Nest testing module + supertest | Guards reject missing and wrong auth; admin-only routes refuse members |
| Mini App | Vitest + Testing Library | Pages render loading, error and data states |
| Manual end to end | Dev bot, a test group and a channel, two or three Telegram accounts | The real flow in section 12 |

Tips:

- Save real update payloads from the dev bot (with ids changed) as fixtures.
  They are the best test data you'll have.
- Make time injectable (a `Clock` service) so tests can say "48 hours later"
  without waiting.
- Telegram also runs a separate **test environment** with its own accounts and
  bots, useful once you need many fake users.

---

## 16. Local development and deployment

### 16.1 One-time setup

1. Create the dev bot in BotFather; note the token.
2. In BotFather, `/newapp` for the dev bot. Set the URL later, once the tunnel
   is running.
3. Optionally `/setprivacy` → Disable, so the bot sees group messages.
4. Create a test supergroup and a test channel; add the dev bot as admin with
   **Invite users via link**.

### 16.2 Daily loop

```bash
docker compose up -d                 # Postgres + Redis
bun install
bun run db:migrate
bun run dev:server                   # BOT_MODE=polling, no tunnel needed for the bot
bun run dev:tma                      # Vite on localhost:5173
cloudflared tunnel --url http://localhost:5173   # public HTTPS URL for the Mini App
```

Set the dev bot's Mini App URL to the tunnel address. The Mini App calls the
API through a Vite proxy (`/api` → `localhost:3000`), so only one tunnel is
needed.

Polling locally means no webhook and no public API URL. Note that a bot can't
use polling and a webhook at the same time, which is another reason the dev
and prod bots are separate.

### 16.3 Production

| Piece | Where | Notes |
| --- | --- | --- |
| Server | A Docker image on any container host (Railway, Fly.io, Render, a VPS) | One instance to start |
| Mini App | Static hosting with a CDN (Cloudflare Pages, Vercel, Netlify) | `vite build` output |
| Postgres | Managed Postgres from the same provider | Daily backups on |
| Redis | Managed Redis | Persistence (AOF) on, so queued jobs survive a restart |

Release steps:

1. CI builds and tests.
2. Run `prisma migrate deploy`.
3. Start the new server version. On startup it calls `setWebhook` with the URL,
   `secret_token`, and
   `allowed_updates: ["message", "callback_query", "my_chat_member", "chat_member", "chat_join_request"]`.
4. Check `/health` and `getWebhookInfo` (it shows the last delivery error, if
   any).

Logging: structured JSON logs with `pino` (`nestjs-pino`), with the
`update_id`, event id and user id on each line, so you can follow one join
through the system.

---

## 17. Milestones

Each milestone ends with something you can try in Telegram.

### M0. Repository and tooling

- [x] Bun workspace with `apps/server`, `apps/tma`, `packages/shared`
- [ ] TypeScript strict, ESLint, Prettier
- [ ] `docker-compose.yml` for Postgres and Redis; `.env.example`
- [ ] GitHub Actions: typecheck, lint, test, build

Learn: 9.1 to 9.6, 5.1. Done when CI is green on an empty app.

### M1. Bot skeleton

- [ ] Nest app with ConfigModule and zod env validation
- [ ] `BotService` with grammY, polling in dev, auto-retry and throttler
- [ ] `/start` replies; durable Postgres update inbox
- [ ] Webhook controller with the secret check (tested locally with a fake request)

Learn: 3.1 to 3.4, 3.10, 5.2 to 5.4, 7.3. Done when the dev bot answers
`/start`.

### M2. Data model and chat registration

- [ ] Prisma schema from section 11, first migration, partial unique index
- [ ] `my_chat_member` handler: upsert `Chat`, refresh `ChatAdmin`
- [ ] Supergroup migration handling
- [ ] `ChatMemberSeen` middleware

Learn: 3.5, 3.6, 6.1 to 6.6. Done when adding and removing the bot in the test
group shows up correctly in the database.

### M3. Mini App shell and auth

- [ ] Vite + React + SDK init + router; theme from Telegram
- [ ] `TmaAuthGuard` with initData validation and tests
- [ ] `GET /me` and a page showing "Hello, <name>"
- [ ] Tunnel and BotFather Mini App URL working

Learn: 4.1 to 4.4, 4.6, 8.1 to 8.5, 5.3 guards. Done when the Mini App opens in
Telegram and shows your verified name.

### M4. Events: create, publish, start

- [ ] `GET /chats`, event CRUD, `ChatAdminGuard`
- [ ] BullMQ setup; `event.start` and `event.end` jobs
- [ ] Announcement with the direct Mini App link button
- [ ] Admin pages: chat picker and event form

Learn: 3.9, 7.1, 7.2, 7.4, 12.2, 12.7. Done when publishing an event posts the
announcement at the start time.

### M5. Personal links and attribution

- [ ] `POST /e/:shortId/link` with idempotent link creation
- [ ] `chat_join_request` and `chat_member` handlers → `AttributionService`
- [ ] Rules in `rules.ts` with unit tests
- [ ] Participant page with share and copy

Learn: 3.7, 3.8, 4.5, 6.4, 12.3, 12.4. Done when a second account joins
through your link and a referral row appears with the right participant.

### M6. Stay verification and leaves

- [ ] `referral.stayCheck` job; leave handling
- [ ] Short `minStayHours` in dev (allow minutes via a dev-only setting) to test
      quickly

Learn: 7.4 retries and idempotent processors, 12.5. Done when a referral moves
to `verified` or `left` correctly.

### M7. Leaderboard and live views

- [ ] Leaderboard and my-stats queries with indexes
- [ ] Admin dashboard and participant rank with 5 s polling

Learn: 6.3, 8.3. Done when the dashboard updates within seconds of a
verification.

### M8. End, finalize, summary

- [ ] End early and cancel
- [ ] `event.finalize` with tie-breaking and winners
- [ ] Results message in the chat; summary page

Learn: 12.6, 6.4 transactions. Done when a full event runs from draft to
winners in the test group.

### M9. Hardening and first deploy

- [ ] Security checklist (section 14) ticked
- [ ] Structured logs, `/health`
- [ ] Production bot, hosting, managed Postgres and Redis, webhook mode
- [ ] One real event in a friendly community

Learn: 14, 16.3. Done when a real chat runs an event end to end.

```mermaid
flowchart LR
    M0[M0 tooling] --> M1[M1 bot skeleton] --> M2[M2 data + chats]
    M2 --> M3[M3 Mini App + auth]
    M3 --> M4[M4 events]
    M4 --> M5[M5 links + attribution]
    M5 --> M6[M6 stay checks]
    M6 --> M7[M7 leaderboard]
    M7 --> M8[M8 finalize]
    M8 --> M9[M9 deploy]
```

---

## 18. Glossary and resources

| Term | Meaning |
| --- | --- |
| Attribution | Deciding which participant gets credit for a join |
| Bot API | Telegram's HTTPS interface for bots |
| Constraint | A rule the database enforces on every write |
| DI | Dependency injection: a framework hands a class what it needs |
| DTO | The declared shape of data crossing the API boundary |
| Guard | Nest code that allows or blocks a request before the handler |
| HMAC | A keyed fingerprint proving a message wasn't forged or changed |
| Idempotent | Safe to run more than once with the same result |
| initData | Signed string Telegram gives a Mini App describing the user |
| Job queue | Durable list of work to do later, stored in Redis |
| Migration | Versioned change to the database schema |
| Mini App (TMA) | A web app running inside Telegram |
| Race condition | A bug caused by two things happening at the same time |
| Start parameter | Value passed to a Mini App or bot through a `t.me` link |
| TTL | How long a Redis key lives before it deletes itself |
| Update | One event Telegram sends to the bot |
| Webhook | Telegram calling your URL with each update |

**Official docs worth reading in this order**

1. [Telegram Bot API](https://core.telegram.org/bots/api): sections on
   updates, `ChatMemberUpdated`, `ChatInviteLink`, `ChatJoinRequest`
2. [Telegram Mini Apps](https://core.telegram.org/bots/webapps): launching,
   initData validation, theme
3. [grammY guide](https://grammy.dev/guide/): basics, middleware, filter
   queries, deployment types
4. [NestJS docs](https://docs.nestjs.com/): first steps, modules, providers,
   guards, pipes, queues
5. [Prisma docs](https://www.prisma.io/docs): schema, relations, migrations
6. [BullMQ docs](https://docs.bullmq.io/): queues, workers, delayed jobs,
   retries
7. [Telegram Apps SDK](https://docs.telegram-mini-apps.com/): React SDK and
   init-data validation package
8. [TanStack Query](https://tanstack.com/query/latest): queries, mutations,
   invalidation
