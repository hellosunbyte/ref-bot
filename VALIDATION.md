# MVP validation — 2026-11-29

The complete documented MVP is implemented across the stacked feature PRs.
Learning comments explain the important decisions; tests show expected behavior
and failure cases. This report records what was actually exercised.

| Check                                                             | Result                                |
| ----------------------------------------------------------------- | ------------------------------------- |
| Formatting, ESLint, strict TypeScript (application and test code) | Passed                                |
| Unit tests                                                        | 33 passed                             |
| Postgres/Redis/HTTP integration tests                             | 28 passed                             |
| Desktop/mobile Chrome browser tests                               | 14 passed                             |
| Production server and Mini App builds                             | Passed                                |
| Docker image build                                                | Passed                                |
| Container smoke test with isolated test services                  | Health 200, UI 200, anonymous API 401 |
| Container diagnostics                                             | Healthy services, no pending work     |

Integration coverage includes signature validation, concurrent publishing/link
creation, durable deduplication, direct/request attribution, leave/rejoin rules,
delayed leave evidence, live resource permissions, webhook secrets, native share
identity binding, ranking, deterministic finalization, failed-action retries,
inbox backlog, restart catch-up, and a real BullMQ worker.

Browser coverage includes event form validation, dashboard rendering, confirming
or dismissing an early end, participant link creation, native sharing, expired
authentication, new-community guidance, dark-theme colors, and horizontal layout
on desktop/mobile. Screenshots were visually inspected. Browser mock data and
identities are isolated to tests; the application has no demo auth bypass.

The container smoke test used `BOT_MODE=disabled`, a fake token, the dedicated
test database, and a separate Redis database. It did not contact Telegram. The
temporary container was stopped and removed afterward.

Live acceptance using a real dev bot and two accounts in a group/channel is
still pending `.env` and BotFather configuration. No production deployment or
real community event has been claimed. See `OPERATIONS.md` for those steps and
the product's Telegram-history and delivery limitations.
