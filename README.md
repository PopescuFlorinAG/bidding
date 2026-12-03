# bidding — Live Auctions with Proxy Bidding & Anti-Sniping (P17)

Real-time timed auction platform for an active Discord / roleplay community using its own virtual server currency (**Tokens**).

See [docs/brief.md](docs/brief.md) for the original P17 project sheet, [CONTEXT.md](CONTEXT.md) for project vocabulary, [EVENT.md](EVENT.md) for the live 3-day event setup, and [INTERVIEW.md](INTERVIEW.md) for planned post-event interviews.

---

## Stack & Technical Decisions
- **Runtime & Frontend (`D-001`, answers `Q-001` & `Q-002`):** TypeScript full-stack — Node.js + Fastify backend (REST, WebSocket, scheduler) and React + Vite + Tailwind CSS SPA using `docs/design/DESIGN.md` tokens.
- **Database (`D-002`):** PostgreSQL with Drizzle ORM and SQL migrations.
- **Real-Time (`D-003`):** WebSocket (`ws`) with server clock sync (`ends_at = T`), heartbeat, and reconnect/resync.
- **Concurrency (`D-004`):** Per-Lot FIFO mutex + PostgreSQL `SELECT ... FOR UPDATE` transaction with persisted `sequence_no`.
- **Background Jobs (`D-005`, answers `Q-007`):** In-process 1s Lot closing sweep (lock-aware), 10s `ending_soon_10m` sweep, and startup catch-up.
- **Remaining Open Questions:** Post-deployment `Q-003`–`Q-005` in [docs/agents/OPEN-QUESTIONS.md](docs/agents/OPEN-QUESTIONS.md) (`Q-006`, `Q-008`, and `Q-009` answered).

---

## Personal & Event Variables
- **Community / Cause:** Active online Discord / roleplay server that already uses virtual server **Tokens** and runs regular item Auctions among Participants.
- **UI Language:** English.
- **Currency:** Integer **Tokens** (`>= 1` / whole numbers only; no multi-currency or fractions).
- **Real-World Event Target (post-deployment):** Minimum **3 days** live, **10+ Lots** (fictional/roleplay items with artwork/screenshots, descriptions, and lore) listed by real Participants, and **8+ real Bidders**.
- **Increment Scheme (per Lot, set at creation):**
  - **Fixed** (default: `1 Token`).
  - **Tiered** (default table computed from current price: `0–99` Tokens → `+1`, `100–499` Tokens → `+5`, `500+` Tokens → `+10`).
  - Bidders may enter any integer Bid `>= current_price + min_increment`.
- **Anti-Sniping (`N`):** Configurable per Lot with global default **`N = 2` minutes**. A valid Bid (or Auto-Bid that changes the leading price/Bidder) placed in the final `N` minutes extends `ends_at` by `N` minutes—applied at most once per submitted bid event.
- **Reserve Price:** None (every Lot sells to the highest valid Bid `>= starting_price`, or closes unsold with no Bids).
- **Settlement Rules:**
  - **Organization / Server Fee:** `0%` (`0 Tokens`; still included as a column in the final Settlement report).
  - **Payment Deadline:** `24 hours` after Lot close.
  - **Handover Flow:** After close, the Winner sees read-only Settlement status and the Seller's revealed Discord handle to DM on Discord for Token transfer and RP item handover. Only the Seller or Admin can mark the Lot **Paid** and **Handed Over** in the app.

---

## Scope

### Roles & Room Access
- **Room-based entry (no accounts/passwords):** Creating a new Room requires an environment-configured `ROOM_CREATION_KEY`. Participants join an existing **Room** via a **Room Code** and pick a unique **Nickname** (their Discord handle) for that Room, receiving a persistent **session token** and an **8-character alphanumeric recovery code** for multi-device / 3-day continuity.
- **Unified Bidder / Seller:** Any joined Participant can list Lots directly (no Admin approval required) and Bid on other Sellers' Lots, while blocked from bidding on their own Lots. If a Bidder is already leading, Manual Bids are blocked with guidance to raise their Proxy Bid ceiling instead; Proxy Bid ceilings can be raised anytime (silently when already leading) and cannot be lowered below `current_price`.
- **Public Anonymization:** Public bid history shows auto-assigned anonymous labels (`Bidder 1`, `Bidder 2`, …), and the Seller's Discord handle stays masked until close. Real Discord Nicknames are revealed between Seller and Winner only after close for DM Settlement.
- **Admin:** Joins with a Room **Admin PIN** (set at Room creation, no self-service reset UI); can moderate/cancel Lots, remove/ban Participants (voiding their active Bids on live Lots and recalculating/reverting the lead to the next-highest valid Bidder or `starting_price`), mark Lots **Paid** / **Handed Over**, and view/export the final Settlement report.

### Core Capabilities & Screens
1. **Room Entry / Recovery (`DS-001`)** — Join via Room Code + Discord Nickname, recover session via 8-char recovery code, create Room (gated by `ROOM_CREATION_KEY`), or enter Admin PIN.
2. **Auction Catalog (Room) (`DS-002`)** — Upcoming/live/closed Lots, live prices, server-synced countdowns, watchlist toggle, unread notification badge.
3. **Lot Detail & Live Bidding (`DS-003`)** — Multi-photo gallery (up to 5 photos/Lot, max 5 MB PNG/JPG/WebP stored in PostgreSQL `bytea` + external URLs), description/lore, server-synced countdown, manual & Proxy Bid controls, anonymized bid history, post-close Settlement instructions (Winner read-only; Seller/Admin **Paid** & **Handed Over** actions).
4. **Create / Edit Lot (`DS-004`)** — Multi-photo upload/URL, description, starting price, fixed/tiered increment, start/end times, anti-sniping `N`. Sellers can edit freely before start (or before first Bid); once bidding starts, price, increment, and end-time fields lock.
5. **Profile & Notifications (`DS-005`)** — Recovery code display, watched Lots, won Lots, sold Lots, persisted in-app notification feed (*outbid*, *watched lot ending in 10 minutes*, *won*) + live toast + optional browser Notification API.
6. **Admin Dashboard & Settlement Report (`DS-006`)** — Participant & Lot moderation, **Paid** / **Handed Over** tracking, final Settlement report (winning bid, `0 Tokens` fee column, seller payout, status) with CSV (primary) and JSON export.

### Technical & Concurrency Guarantees
- Real-time updates (`< 1s`) with automatic reconnect and Lot state resync.
- Server-authoritative clock (`ends_at = T`, rendered client-side via measured clock offset).
- Per-Lot serialized Bid processing with persisted deterministic sequence order (verified by a deterministic 20-concurrent-bids test).
- Proxy tie-break & twist rules: `A=100`, `B=120` → `B` leads at `100 + increment`; `B=100` tie → `A` keeps the lead; tiered jumps computed from current price; Lot never closes while unprocessed Bids remain in queue.
- Background job closes Lots (never driven by a client's final request).

### Explicitly Out of Scope
- Discord bot, Discord OAuth, or automated Token wallet / ledger integration.
- Reserve prices.
- "Buy It Now" / instant-purchase pricing (strictly timed auctions only).
- In-app DMs or public comment threads on Lots (winner and seller coordinate on Discord DMs).
- Email, SMS, or external push notifications.
- Physical shipping / address tracking, multi-currency / fractional Tokens, and automated escrow or refunds.


---

## Architecture

```text
[ React + Vite + Tailwind SPA ] <--- REST (C-001) + WS (C-002) ---> [ Node.js + Fastify + Scheduler ] <---> [ PostgreSQL + Drizzle ORM ]
       (client/src/)                                                     (server/routes, ws, jobs)             (rooms, participants, lots,
                                                                                                                lot_photos bytea, bids,
                                                                                                                proxy_bids, watchlist,
                                                                                                                notifications)
```

---

## Environment Variables & Commands

### Environment Variables
| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Production | PostgreSQL connection string (`D-002`). If unset, `createDb()` falls back to in-memory PGlite for local tests. |
| `ROOM_CREATION_KEY` | Yes (to create rooms) | Passcode gating `POST /api/rooms` (`D-007`). |
| `ADMIN_PIN` | Per-Room (at creation) | Set when creating a Room (`adminPin` field in `POST /api/rooms` / `DS-001`) and entered on `POST /api/rooms/:code/join` to authenticate as Room Admin. |
| `PORT` | No (default `3000`) | Port for the unified Fastify REST, WebSocket (`/ws`), and static SPA server. |

### Run Locally with Docker Compose (5 minutes)
1. Copy the environment template and set your local secrets:
   ```bash
   cp .env.example .env
   # Edit .env and set POSTGRES_PASSWORD and ROOM_CREATION_KEY
   ```
2. Start PostgreSQL (with persistent `pgdata` volume) and the application:
   ```bash
   docker compose up -d --build
   ```
3. Open `http://localhost:3000` (SQL migrations in `server/db/migrations/` run automatically on startup).

### Commands
- `npm run build` — Builds the React + Vite frontend into `dist/client/`.
- `npm start` — Starts the unified Node.js + Fastify backend (serving REST, WebSocket, background scheduler, and `dist/client/` when built).
- `npm run dev` / `npm run dev:client` — Runs the backend server (`tsx`) and Vite dev server (`:5173`, proxying `/api` and `/ws` to `:3000`).
- `npm run typecheck` — Runs `tsc --noEmit` across `shared/`, `server/`, and `client/`.
- `npm test` — Runs the Vitest unit & integration test suite.
