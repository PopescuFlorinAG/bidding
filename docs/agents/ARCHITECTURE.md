# Architecture — bidding

<!-- graffino-agentic:begin v1 -->
> How this repo is built, generated from the code at backfill and kept current by
> whoever changes the structure. The code wins: when this page is wrong, fix it.
<!-- graffino-agentic:end -->

## Overview
Real-time timed Auction platform (`D-001`–`D-005`) for Room-scoped Lots, live Proxy Bids / Auto-Bids, Anti-Sniping extensions, persisted Notifications, and Settlement tracking.

```text
[ React + Vite + Tailwind SPA ] <--- REST + WS (D-003) ---> [ Node.js + Fastify + Scheduler ] <---> [ PostgreSQL + Drizzle ORM ]
```

## Parts
| Part | Path | Responsibility | Talks to |
|---|---|---|---|
| Frontend | `client/` (planned) | Six screens (`DS-001`–`DS-006`), client clock-offset countdowns, WS reconnect/resync | Backend REST & WS |
| Backend | `server/` (planned) | Room auth, Lot CRUD, per-Lot mutex + Proxy Bid engine (`D-004`), WS hub (`D-003`), closing & alert scheduler (`D-005`) | PostgreSQL |
| Database | PostgreSQL (`D-002`) | Rooms, Participants, Lots, LotPhotos (`bytea` + URLs), Bids/ProxyBids, Watchlist, Notifications | Backend |

## Data flow
1. Participant creates a Room (`ROOM_CREATION_KEY`) or joins via Room Code + Discord Nickname (receiving a session token + 8-char recovery code).
2. Seller creates a Lot (direct photo uploads up to 5×5 MB stored in PostgreSQL `bytea` or external URLs, starting price, Fixed/Tiered increment, start/end times, Anti-Sniping `N`); price/increment/end-time fields lock once bidding starts.
3. Bidder submits a Bid or Proxy Bid over REST/WS; backend acquires the per-Lot FIFO mutex + PostgreSQL `SELECT ... FOR UPDATE` row lock (`D-004`), resolves Proxy Bids/Auto-Bids deterministically with monotonic `sequence_no`, applies at most one `+N` min Anti-Sniping extension if inside the final window, and broadcasts `< 1s` updates + Notifications via WebSocket (`D-003`).
4. In-process background scheduler (`D-005`) closes expired `live` Lots (respecting queued Bid locks) and emits `ending_soon_10m` alerts for watched Lots.
5. After close, Seller and Winner see each other's Discord handle for 24h DM Settlement (`0%` / `0 Tokens` fee); Seller or Admin marks **Paid** and **Handed Over**, and Admin exports CSV/JSON reports.

## State and storage
| What | Where | Owner | Notes |
|---|---|---|---|
| Auction & Settlement entities | PostgreSQL (`D-002`) | Backend | Rooms, Participants, Lots, Bids/ProxyBids, Watchlist, Notifications |
| Uploaded Lot photos | PostgreSQL `bytea` table | Backend | Max 5 photos/Lot, max 5 MB each (PNG/JPG/WebP), persistent across PaaS restarts |
| Per-Lot concurrency queue | Backend in-memory mutex + PG row lock (`D-004`) | Backend | Serializes concurrent Bids and blocks premature job closing |

## Configuration
| Name | Where set | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | Environment | Backend | PostgreSQL connection string (`D-002`) |
| `ROOM_CREATION_KEY` | Environment | Backend | Passcode gating new Room creation on `DS-001` |
<!-- names only, never values -->
