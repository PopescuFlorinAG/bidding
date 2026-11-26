# Plan — P17 Live Auctions with Proxy Bidding & Anti-Sniping

## Size
**L** — Full-stack TypeScript web application (`D-001`–`D-010`) spanning PostgreSQL schema/migrations, Fastify REST + WebSocket (`ws`) backend with per-Lot serialized concurrency & Proxy Bid engine, server-side closing/alert scheduler, and 6 responsive React + Tailwind CSS screens (`DS-001`–`DS-006`) wired to `docs/design/DESIGN.md` tokens.

## Approach
Build a single persistent Node.js + TypeScript service (`server/`) paired with a React + Vite + Tailwind CSS SPA (`client/`) and shared types/increment helpers (`shared/`). Fastify serves REST endpoints (`C-001`), the `ws` real-time hub (`C-002`), the in-process 1s/10s background scheduler (`D-005`), and the built SPA bundle in production—avoiding serverless WebSocket/timer limitations (`D-001`). All persistent state—including uploaded Lot photos in `bytea` (`D-006`)—lives in PostgreSQL via Drizzle ORM (`D-002`). Incoming Bid/Proxy commands and Admin ban recalculations pass through an in-process per-Lot FIFO mutex paired with PostgreSQL `SELECT ... FOR UPDATE` (`D-004`) to guarantee deterministic ordering and prevent premature job closing (`D-005`).

Rejected alternative: Next.js serverless routes + external Redis/S3, which adds deployment complexity and breaks single-process WebSocket/mutex guarantees for a 3-day community auction.

---

## Database Schema & Migrations (PostgreSQL + Drizzle ORM, `D-002`)
SQL migrations under `server/db/migrations/` define 8 normalized tables:

1. **`rooms`**: `id (uuid PK)`, `code (text UNIQUE)`, `title (text)`, `admin_pin_hash (text)`, `default_anti_sniping_minutes (int DEFAULT 2)`, `created_at (timestamptz)`.
2. **`participants`**: `id (uuid PK)`, `room_id (FK -> rooms)`, `nickname (text)`, `anon_label (text, "Bidder N")`, `session_token_hash (text UNIQUE)`, `recovery_code (text)`, `is_admin (bool DEFAULT false)`, `is_banned (bool DEFAULT false)`, `created_at (timestamptz)`. Constraints: `UNIQUE (room_id, nickname)`, `UNIQUE (room_id, anon_label)`, `UNIQUE (room_id, recovery_code)`. (See Assumptions below regarding readable `recovery_code` for `DS-005` Profile display.)
3. **`lots`**: `id (uuid PK)`, `room_id (FK -> rooms)`, `seller_id (FK -> participants)`, `title (text)`, `description (text)`, `starting_price (int CHECK >= 1)`, `current_price (int)`, `winning_bidder_id (uuid NULL FK -> participants)`, `increment_mode ('fixed' | 'tiered')`, `fixed_increment (int DEFAULT 1 CHECK >= 1)`, `anti_sniping_minutes (int DEFAULT 2 CHECK >= 0)`, `starts_at (timestamptz)`, `ends_at (timestamptz)`, `status ('upcoming' | 'live' | 'closed' | 'cancelled')`, `settlement_status ('pending' | 'paid' | 'handed_over' | 'unsold')`, `paid_at (timestamptz NULL)`, `handed_over_at (timestamptz NULL)`, `created_at (timestamptz)`. Index: `(room_id, status, ends_at)`.
4. **`lot_photos`**: `id (uuid PK)`, `lot_id (FK -> lots ON DELETE CASCADE)`, `source_type ('upload' | 'url')`, `external_url (text NULL)`, `mime_type (text NULL)`, `byte_size (int NULL)`, `data (bytea NULL)`, `sort_order (int)`. Constraint: `CHECK` enforcing `byte_size <= 5242880` (`D-006`) and max 5 photos per Lot enforced inside upload/create transaction.
5. **`bids`**: `id (uuid PK)`, `lot_id (FK -> lots)`, `bidder_id (FK -> participants)`, `amount (int CHECK >= 1)`, `is_auto_proxy (bool)`, `is_voided (bool DEFAULT false)`, `sequence_no (int)`, `created_at (timestamptz)`. Constraint: `UNIQUE (lot_id, sequence_no)`.
6. **`proxy_bids`**: `id (uuid PK)`, `lot_id (FK -> lots)`, `bidder_id (FK -> participants)`, `max_amount (int CHECK >= 1)`, `is_active (bool DEFAULT true)`, `created_at (timestamptz)`, `updated_at (timestamptz)`. Constraint: `UNIQUE (lot_id, bidder_id)`.
7. **`watchlist`**: `participant_id (FK -> participants)`, `lot_id (FK -> lots)`, `ending_soon_notified (bool DEFAULT false)`, `created_at (timestamptz)`. PK: `(participant_id, lot_id)`.
8. **`notifications`**: `id (uuid PK)`, `participant_id (FK -> participants)`, `lot_id (FK -> lots)`, `type ('outbid' | 'ending_soon_10m' | 'won')`, `message (text)`, `read_at (timestamptz NULL)`, `created_at (timestamptz)`. Index: `(participant_id, read_at, created_at DESC)`.

---

## Core Engine: Concurrency, Proxy Bidding, Anti-Sniping & Ban Recalculation
1. **Per-Lot Serialization (`D-004`):** `LotLockManager` maintains a FIFO promise-chain queue keyed by `lotId`, plus `hasActiveOrQueued(lotId)`. Every Bid submission, Admin ban recalculation, and Lot close acquires this mutex and opens a PostgreSQL transaction with `SELECT * FROM lots WHERE id = $1 FOR UPDATE`.
2. **Increment Helper (`shared/increment.ts`):**
   - `Fixed`: returns `lot.fixedIncrement` (default `1`).
   - `Tiered`: `0–99` → `+1`, `100–499` → `+5`, `500+` → `+10` evaluated at `currentPrice`.
   - Minimum valid first Bid (when zero active Bids exist) is `startingPrice`; subsequent Bids require `>= currentPrice + minIncrement(lot, currentPrice)`.
3. **Manual & Proxy Resolution (`D-008` + P17 Twist):**
   - Reject if `lot.status !== 'live'`, `participant.isBanned`, `lot.sellerId === participant.id`, or non-integer `amount`.
   - **If `bidderId === lot.winningBidderId`:**
     - If `mode === 'manual'`: reject `409` (`"You are already the leading bidder—raise your Proxy Bid max instead"` per `D-008`).
     - If `mode === 'proxy'`: reject `400` if `amount < currentPrice`; otherwise silently update `proxy_bids.max_amount` without changing `currentPrice`, creating `bids`, triggering `outbid`, or extending `endsAt` (`D-008`).
   - **If no active Bids yet:** accept at `startingPrice` (if `proxy`) or `amount` (if `manual`, must be `>= startingPrice`), insert `bids` row with `sequence_no = nextSeq++`, upsert `proxy_bids` if `proxy`, set leader.
   - **If competing against current leader `A` (with `proxyA` or `currentPrice` if `A` placed manual):**
     - `B` submits `amount` (`manual` acts as `effectiveMax = amount` without recurring ceiling; `proxy` persists `max_amount = amount`).
     - Compare `effectiveMaxB` vs `effectiveMaxA` (from `proxy_bids` where `is_active = true`, else `lot.currentPrice`):
       - **Case 1 (`effectiveMaxB <= effectiveMaxA`):** `A` keeps the lead (`A` arrived first, including exact tie `B == A`). Log `B`'s Bid at `effectiveMaxB` (must satisfy `>= requiredMin`), and if `currentPrice < effectiveMaxB`, advance `A`'s Auto-Bid to `min(effectiveMaxA, effectiveMaxB + minIncrement(lot, effectiveMaxB))` — or exact `effectiveMaxA` on an equal tie `effectiveMaxB === effectiveMaxA` (`A` stays ahead at `effectiveMaxA`). Both `B`'s Bid and `A`'s Auto-Bid receive persisted monotonic `sequence_no`.
       - **Case 2 (`effectiveMaxB > effectiveMaxA`):** `A`'s max is exhausted at `effectiveMaxA` (record `A`'s defensive Auto-Bid at `effectiveMaxA` if `currentPrice < effectiveMaxA`), then `B` takes the lead at `min(effectiveMaxB, effectiveMaxA + minIncrement(lot, effectiveMaxA))`, and an `outbid` Notification is persisted for `A`.
   - **Anti-Sniping:** Applied **at most once per submitted bid event** (`extendedBy = 0` or `lot.antiSnipingMinutes`) if `(leadingPriceChanged || leaderChanged)` and `(endsAt - txNow <= lot.antiSnipingMinutes * 60_000)`.
4. **Admin Ban Voiding (`D-009`):** Under each affected live Lot's lock, mark banned Participant's `bids.is_voided = true` and `proxy_bids.is_active = false`, then replay remaining non-voided Bids/ProxyBids in ascending `sequence_no` order to recompute `currentPrice` and `winningBidderId` (reverting to `startingPrice` / `null` if none remain) and broadcast `lot_snapshot`.

---

## Background Jobs (`D-005`)
- **Scheduler (`server/jobs/scheduler.ts`):**
  1. **Startup Catch-Up:** Immediately on boot, promotes any `upcoming` Lots where `starts_at <= NOW()` to `live`, then runs both sweeps below.
  2. **1-Second Lifecycle Sweep:**
     - Opens `upcoming` Lots whose `starts_at <= NOW()` → `status = 'live'`, broadcasts `lot_snapshot`.
     - Queries `live` Lots with `ends_at <= NOW()`. If `lotLockManager.hasActiveOrQueued(lot.id)` is true, skips on this tick (`D-005`). Otherwise acquires the Lot lock, re-checks `ends_at <= NOW()`, closes Lot (`status = 'closed'`, `settlement_status = winningBidderId ? 'pending' : 'unsold'`), inserts `won` Notification if sold, and broadcasts `lot_closed` (`C-002`).
  3. **10-Second Watchlist Alert Sweep:** Finds `watchlist` rows on `live` Lots where `ending_soon_notified = false` and `ends_at - NOW() <= 10 minutes`, inserts `ending_soon_10m` Notifications, sets `ending_soon_notified = true`, and pushes `notification_created` over WS.

---

## Files
| Action | Path | What |
|---|---|---|
| Create | `package.json`, `tsconfig.json`, `vite.config.ts` | Workspace scripts (`dev`, `build`, `test`, `lint`, `db:migrate`), TypeScript & Vite/Tailwind setup (`D-001`) |
| Create | `shared/types.ts`, `shared/increment.ts` | Shared DTOs, WS message types (`C-001`, `C-002`), Fixed & Tiered increment math |
| Create | `server/db/schema.ts`, `server/db/migrations/0001_init.sql`, `server/db/index.ts` | Drizzle schema + SQL migration for all 8 PostgreSQL tables (`D-002`, `D-006`) |
| Create | `server/lib/lock.ts`, `server/services/bidding.ts` | Per-Lot FIFO mutex (`D-004`), Proxy/Auto-Bid engine, Anti-Sniping, ban recalculation (`D-008`, `D-009`) |
| Create | `server/services/rooms.ts`, `server/services/lots.ts`, `server/services/settlement.ts` | Room auth/recovery (`D-007`), photo `bytea` validation (`D-006`), Seller/Admin Settlement & CSV/JSON export (`D-010`) |
| Create | `server/ws/hub.ts`, `server/jobs/scheduler.ts` | WebSocket `ws` hub with clock sync & snapshot resync (`D-003`, `C-002`) + 1s/10s/startup scheduler (`D-005`) |
| Create | `server/routes/*.ts`, `server/index.ts` | Fastify REST routes (`C-001`), static SPA serving, graceful shutdown |
| Create | `client/src/styles/tokens.css`, `client/src/hooks/useAuctionSocket.ts`, `client/src/hooks/useServerClock.ts` | `DESIGN.md` CSS custom properties, WS auto-reconnect/resync, server clock-offset hook |
| Create | `client/src/pages/*.tsx`, `client/src/components/*.tsx` | Six screens (`DS-001`–`DS-006`) + shared `TopBar`, `CountdownTimer`, `LotCard`, `BidPanel`, `SettlementCard` |
| Create | `server/tests/*.test.ts`, `client/tests/*.test.tsx` | Unit, concurrency (20 concurrent bids), scheduler, auth, Settlement, and clock-offset tests |
| Create | `docs/design/mocks/DS-001.html`, `DS-002.html`, `DS-004.html`, `DS-005.html`, `DS-006.html` | Remaining screen mocks required before building those screens (`DESIGN.md`) |

---

## Tests
| # | Behaviour | Test (file · kind) | Not automated? why |
|---|---|---|---|
| 1 | Fixed & Tiered increment calculation + Proxy Twist (`A=100`/`B=120` → `100+inc`; `A=100`/`B=100` tie → `A`; `D-008` silent ceiling raise, lower blocked, leader manual blocked) | `server/tests/bidding.test.ts` · unit/integration | — |
| 2 | Anti-sniping extends `ends_at` by `+N` min once per submitted bid event (never multiple times across auto-bid bounces) | `server/tests/bidding.test.ts` · integration | — |
| 3 | **20 concurrent Bids/ProxyBids** fired via `Promise.all` on one Lot produce deterministic leader, price, and monotonic `sequence_no` `1..20` (`D-004`) | `server/tests/concurrency.test.ts` · integration | — |
| 4 | Scheduler closes expired `live` Lot only after active/queued Bid lock drains; startup sweep closes overdue Lots; 10m alert fires once per watch (`D-005`) | `server/tests/scheduler.test.ts` · integration | — |
| 5 | Admin participant ban voids active Bids and recalculates/reverts Lot lead (`D-009`) | `server/tests/moderation.test.ts` · integration | — |
| 6 | Photo upload limits (5 photos, 5 MB, MIME check, `bytea` roundtrip `D-006`), `ROOM_CREATION_KEY` & recovery code (`D-007`), Settlement `403` for Winner & CSV/JSON export (`D-010`) | `server/tests/api.test.ts` · integration | — |
| 7 | Client clock-offset countdown & WebSocket disconnect/reconnect snapshot resync (`D-003`) | `client/tests/clock-ws.test.tsx` · unit/integration | — |

---

## Design (UI only)
- **Approved:** `DS-003` (`Lot Detail & Live Bidding`, [DS-003.html](file:///home/gabif/Work/bidding/docs/design/mocks/DS-003.html)) is `approved` in [registry.yaml](file:///home/gabif/Work/bidding/docs/design/registry.yaml#L19-L24).
- **To draw & confirm before building UI screens (`DESIGN.md` step 1):** `DS-001` (Room Entry / Recovery), `DS-002` (Auction Catalog (Room)), `DS-004` (Create / Edit Lot), `DS-005` (Profile & Notifications), `DS-006` (Admin Dashboard & Settlement Report).
- **Tokens & States:** Uses only [DESIGN.md](file:///home/gabif/Work/bidding/docs/design/DESIGN.md) tokens (`--color-bg` `#090b0f` / `#f8fafc`, `--color-primary` `#22c55e` / `#15803d`, `--color-secondary` `#b377ff` / `#6d28d9`, `'Bricolage Grotesque'`, `'DM Sans'`, `'Fira Code'` with `tabular-nums`, `4px/6px/8px` radii, `120ms/150ms` motion), covering default/hover/focus/disabled, empty, loading, error, success, long text, and Dark/Light themes at `320px`, `640px`, and `1024px+`, with screenshots saved to `docs/design/screens/<DS-id>.<light|dark>.png`.

---

## Sequencing
1. **Mocks First (UI Gate):** Draw & confirm `DS-001`, `DS-002`, `DS-004`, `DS-005`, `DS-006` mocks (can run before or alongside backend scaffolding, but no UI screen code is built before its mock is approved).
2. **Backend Foundation (One Builder):** Workspace setup → Drizzle schema & SQL migration → `shared/` increment math → `LotLockManager` & bidding engine + 20-concurrent-bids test → scheduler & WS hub → REST routes + API/moderation tests.
3. **Frontend & Verification (One Builder):** `tokens.css` & WS/clock hooks → screens `DS-001`–`DS-006` → light/dark screenshots & full test/build/lint verification.

---

## Risks
- **DB lock + in-memory mutex divergence if scaled to >1 Node instance:** Mitigated by `D-001` single-instance Node deployment plus PostgreSQL `SELECT ... FOR UPDATE` row locking (`D-004`) as DB-level safety net.
- **PostgreSQL `bytea` storage growth during 3-day event:** Mitigated by `D-006` hard caps (max 5 photos/Lot × 5 MB).
- **Clock skew on mobile sleep/resume:** Mitigated by re-running `clock_ping` / `clock_pong` and `lot_snapshot` resync on every `visibilitychange` + WS reconnect (`D-003`).

---

## Out of scope
- Discord bot, Discord OAuth, or automated Token wallet/ledger integration.
- Reserve prices, "Buy It Now" pricing, in-app DMs or public Lot comments.
- Email/SMS/external push servers, physical shipping tracking, multi-currency/fractional Tokens, and automated escrow/refunds.
- Post-deployment live event data (`Q-003`–`Q-005` in [OPEN-QUESTIONS.md](file:///home/gabif/Work/bidding/docs/agents/OPEN-QUESTIONS.md#L40-L62)).

---

## Knowledge used
| Entry | What it says | Why it applies | Call |
|---|---|---|---|
| D-001 | Unified TypeScript stack (Fastify + React/Vite/Tailwind) | Defines runtime, build, and SPA structure | confirm |
| D-002 | PostgreSQL primary database (Drizzle ORM + SQL migrations) | Defines schema, migrations, and row locking | confirm |
| D-003 | WebSocket (`ws`) with clock sync and snapshot resync | Defines `C-002` and client countdown/reconnect hooks | confirm |
| D-004 | Per-Lot FIFO mutex + `SELECT ... FOR UPDATE` + `sequence_no` | Defines bidding serialization & 20-concurrent-bids test | confirm |
| D-005 | In-process 1s closing sweep, 10s alert sweep, startup catch-up | Defines background scheduler & lock awareness | confirm |
| D-006 | Max 5 photos/Lot × 5 MB (PNG/JPG/WebP) in PG `bytea` + URLs | Defines `lot_photos` table and upload validation | confirm |
| D-007 | `ROOM_CREATION_KEY` gate, 8-char recovery code, Room Admin PIN | Defines Room auth endpoints & `DS-001` | confirm |
| D-008 | Proxy ceiling raise anytime (silent when leading), no lower below price, leader manual bid blocked | Defines Proxy/Manual validation in bidding engine | confirm |
| D-009 | Admin Participant ban voids active Bids and recalculates/reverts lead | Defines ban endpoint and replay logic | confirm |
| D-010 | Masked Seller until close, Seller/Admin-only Settlement actions, CSV + JSON report | Defines `DS-003`/`DS-005`/`DS-006` permissions & export | confirm |
| C-001 | Proposed REST HTTP API contract | Defines backend routes & frontend API client | confirm (promote `proposed` → `approved`?) |
| C-002 | Proposed WebSocket protocol contract | Defines WS hub & client sync messages | confirm (promote `proposed` → `approved`?) |
| Q-001 | Target tech stack and framework | Recorded as `D-001`, `D-002` | answered |
| Q-002 | UI framework and design token system | Recorded as `D-001` | answered |
| Q-003 | Live 3-day schedule, Room Code, Admin PIN | Post-deployment only; not hardcoded | open (confirm out of scope) |
| Q-004 | Real 10+ Lots inventory | Post-deployment only; not hardcoded | open (confirm out of scope) |
| Q-005 | Real 8+ Bidders & 3 post-event interviews | Post-deployment only; not hardcoded | open (confirm out of scope) |
| Q-006 | Lot photo upload limits & PG `bytea` storage | Recorded as `D-006` | answered |
| Q-007 | Background closing job cadence & startup catch-up | Recorded as `D-005` | answered |
| Q-008 | Recovery code format & Admin PIN policy | Recorded as `D-007` | answered |
| Q-009 | Updating an existing Proxy Bid ceiling | Recorded as `D-008` | answered |

### Assumptions (no entry behind them)
- **`recovery_code` storage & display:** Because `DS-005` displays the Participant's recovery code on their Profile screen (`README.md`), `participants.recovery_code` is stored readable to the authenticated session owner (not one-way hashed) while `session_token` and `admin_pin` are stored hashed (`SHA-256` / `scrypt`). If you prefer one-way hashing with one-time display on join, we should adjust before `/build`.
- **Upcoming Lot auto-activation:** Lots created with a future `starts_at` stay `upcoming` until the 1s scheduler promotes them to `live` at `starts_at` (and manual start before `starts_at` is done by editing `starts_at` while `upcoming`).
