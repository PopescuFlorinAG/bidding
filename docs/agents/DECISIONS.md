# Decisions — bidding

<!-- graffino-agentic:begin v1 -->
> Constraints the code must obey. Status: `approved` (obey) · `proposed` (do not
> build on it) · `superseded-by <ID>` (kept to explain old code).
> Adding or changing an entry needs the user's OK (AGENTS.md → The gate).
<!-- graffino-agentic:end -->

## Index
- D-001 · Unified TypeScript stack (Node.js + Fastify, React + Vite + Tailwind CSS)
- D-002 · PostgreSQL primary database (Drizzle ORM + SQL migrations)
- D-003 · WebSocket real-time transport with clock sync and resync
- D-004 · Per-Lot serialized concurrency locking with deterministic sequence
- D-005 · Server-side background scheduler for Lot closing and 10-minute alerts
- D-006 · Lot photo upload limits and PostgreSQL bytea persistence
- D-007 · Room creation gate, recovery codes, and Admin PIN policy
- D-008 · Proxy Bid update rules and self-lead manual bid guard
- D-009 · Admin participant ban bid voiding and lead recalculation
- D-010 · Settlement role visibility, Seller/Admin actions, and report export

---

## D-001 · Unified TypeScript stack (Node.js + Fastify, React + Vite + Tailwind CSS)
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Build the application as a unified TypeScript service: a persistent Node.js + Fastify backend (REST API, WebSocket server, and scheduler) paired with a React + Vite + Tailwind CSS SPA styled from the design tokens in `docs/design/DESIGN.md`.
- **Why:** P17 requires persistent sub-second WebSocket connections, per-Lot serialized locking, and a server-side closing job, which run cleanly in a single persistent Node.js process without serverless WebSocket/timer limitations (answers `Q-001` and `Q-002`).
- **Evidence:** User approval of `D-001` proposal on 2026-11-26.

## D-002 · PostgreSQL primary database (Drizzle ORM + SQL migrations)
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Use PostgreSQL with Drizzle ORM and versioned SQL migrations as the primary persistent data store for Rooms, Participants, Lots, LotPhotos, Bids/ProxyBids, Watchlist, and Notifications.
- **Why:** The 3-day live auction requires durable persistence across deploys/restarts on standard PaaS hosts (avoiding ephemeral-disk SQLite loss) and native row-level locking (`SELECT ... FOR UPDATE`).
- **Evidence:** User approval of `D-002` proposal on 2026-11-26.

## D-003 · WebSocket real-time transport with clock sync and resync
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Use WebSocket (`ws`) for real-time Lot updates (`< 1s`), heartbeat ping/pong, server-clock sync (`server_now` and `ends_at = T` for client offset calculation), and automatic reconnect with full Lot snapshot resync (`current_price`, anonymized bid history, `ends_at`, active leader state).
- **Why:** Satisfies P17 sub-second live updates, server-authoritative countdown rendering, and seamless disconnect recovery on one persistent bidirectional channel.
- **Evidence:** User approval of `D-003` proposal on 2026-11-26.

## D-004 · Per-Lot serialized concurrency locking with deterministic sequence
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Serialize Bid and Proxy Bid placement per `lot_id` using an in-process per-Lot FIFO mutex combined with a PostgreSQL transaction locking the Lot row (`SELECT ... FOR UPDATE`) and persisting a monotonic `sequence_no` (`UNIQUE (lot_id, sequence_no)`).
- **Why:** Guarantees deterministic tie-breaking and proxy evaluation for simultaneous arrivals and passes the deterministic 20-concurrent-bids test.
- **Evidence:** User approval of `D-004` proposal on 2026-11-26.

## D-005 · Server-side background scheduler for Lot closing and 10-minute alerts
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Run an in-process scheduler in the backend with: (1) a 1-second sweep closing expired `live` Lots (`ends_at <= NOW()`) that waits/skips while any Bid lock is active or queued for that Lot, (2) a 10-second sweep emitting `ending_soon_10m` notifications for watched Lots, and (3) a startup catch-up sweep on boot (answers `Q-007`).
- **Why:** Enforces the P17 invariant that Lot closing is executed by a server job rather than a client's last request, and never closes a Lot while queued Bids remain unprocessed.
- **Evidence:** User approval of `D-005` proposal on 2026-11-26.

## D-006 · Lot photo upload limits and PostgreSQL bytea persistence
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Allow up to 5 photos per Lot (direct uploads max 5 MB each in PNG, JPG/JPEG, or WebP, plus external image URLs) and store direct uploads in a PostgreSQL `bytea` table.
- **Why:** Persists uploaded Lot artwork across PaaS container restarts during the 3-day auction without external object-storage dependencies (answers `Q-006`).
- **Evidence:** User approval of `D-006` proposal on 2026-11-26.

## D-007 · Room creation gate, recovery codes, and Admin PIN policy
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Gate new Room creation on `DS-001` with environment-configured `ROOM_CREATION_KEY`; Room join requires `Room Code + Nickname` and issues an 8-character alphanumeric recovery code; Admin PIN is set at Room creation with no self-service reset UI.
- **Why:** Prevents unauthorized Room creation on the deployed app while enabling frictionless 3-day multi-device continuity (answers `Q-008`).
- **Evidence:** User approval of `D-007` proposal on 2026-11-26.

## D-008 · Proxy Bid update rules and self-lead manual bid guard
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Bidders holding a Proxy Bid may raise their ceiling anytime (updating silently without changing `current_price` or triggering an outbid alert when already leading) and may not lower it below `current_price`. Manual Bids by the current leading Bidder are rejected with guidance to raise their Proxy Bid ceiling instead.
- **Why:** Prevents accidental self-outbidding while keeping Proxy Bid increases seamless (answers `Q-009`).
- **Evidence:** User approval of `D-008` proposal on 2026-11-26.

## D-009 · Admin participant ban bid voiding and lead recalculation
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** When an Admin removes/bans a Participant, void their active Bids/ProxyBids on `live` Lots and deterministically recalculate/revert each affected Lot's leading Bidder and `current_price` to the next-highest valid Bidder (or back to `starting_price` with no leader if none remain).
- **Why:** Ensures moderation cleanly removes invalid Bids without leaving phantom prices or stuck leaders on active Lots.
- **Evidence:** User approval of `D-009` proposal on 2026-11-26.

## D-010 · Settlement role visibility, Seller/Admin actions, and report export
- **Status:** approved
- **Confirmed:** 2026-11-26
- **Rule:** Keep Seller Discord handles masked until Lot close; post-close on `DS-003` and `DS-005`, Winners see read-only Settlement status (`Pending Payment` / `Paid` / `Handed Over`) plus the Seller's revealed handle, while only the Lot's Seller and Admin see `Mark Paid` / `Mark Handed Over` controls. `DS-006` exports the Settlement report as CSV (primary) and JSON.
- **Why:** Protects bidder/seller anonymity during bidding, prevents unauthorized status flips by Winners, and provides spreadsheet-ready reporting.
- **Evidence:** User approval of `D-010` proposal on 2026-11-26.
