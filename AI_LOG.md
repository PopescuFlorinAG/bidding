# AI_LOG — Project Activity Log

## 2026-11-26 — Part C Scope Interview, Documentation Setup & Architecture Decisions

### Summary
Conducted a structured 7-question scope interview for **P17 (Live Auctions with Proxy Bidding & Anti-Sniping)** with zero fabricated lots, participants, or post-event outcomes. Captured all personal/community variables, roles, data model, screens, out-of-scope boundaries, and initial technical decisions.

### Personal & Event Variables Confirmed
- **Community / Cause:** Active online Discord / roleplay server using its own virtual server currency (**Tokens**, integer amounts); UI in **English**.
- **Real-World Event Plan (post-deployment):** Minimum **3 days** live, **10+ Lots** (fictional/roleplay items with artwork/screenshots, descriptions, lore) from real server members, and **8+ real Bidders**.
- **Increment Scheme:** Per-Lot configuration supporting **Fixed** (default `1 Token`) and **Tiered** (default table from current price: `0–99` → `+1`, `100–499` → `+5`, `500+` → `+10`).
- **Anti-Sniping:** Per-Lot configurable with global default `N = 2` minutes (extends once per submitted bid event in the final `N` minutes).
- **Reserve Price:** None (no confidential floor; sells to highest valid Bid `>= starting_price`).
- **Settlement:** `0%` organization fee (`0 Tokens` column included in final settlement report), `24-hour` payment deadline, Discord DM handover instructions (Seller's handle shown to Winner after close), Seller/Admin marks **Paid** and **Handed Over**.
- **Roles & Room Access:** Room Code entry + unique Discord Nickname + persistent session token & recovery code (no passwords); unified Bidder/Seller role (cannot bid on own Lots); direct Lot publishing with post-start lock on price/increment/end time; Admin PIN access; public `"Bidder N"` anonymization.

### Files Created / Updated
- `docs/brief.md` — Preserved the P17 project sheet verbatim.
- `README.md` — Documented scope, personal/event variables, stack decisions (`D-001`–`D-005`), and out-of-scope items.
- `CONTEXT.md` — Defined auction domain terms (`Room`, `Participant`, `Token`, `Proxy Bid`, `Auto-Bid`, `Increment Tier`, `Anti-Sniping`, `Settlement`, etc.).
- `EVENT.md` — Recorded real initial setup and linked pending live-event fields to `Q-003`, `Q-004`, `Q-005`.
- `INTERVIEW.md` — Recorded settlement context and 7 planned post-event interview questions for 3 real participants (`Q-005`).
- `docs/agents/DECISIONS.md` — Recorded approved decisions `D-001`–`D-005`.
- `docs/agents/OPEN-QUESTIONS.md` — Marked `Q-001`, `Q-002`, and `Q-007` as `answered`; retained `Q-003`–`Q-006`, `Q-008`, and `Q-009` as `open`.

### Approved Decisions
- **D-001:** TypeScript unified service — Node.js + Fastify backend + React + Vite + Tailwind CSS SPA (`docs/design/DESIGN.md` tokens).
- **D-002:** PostgreSQL with Drizzle ORM + SQL migrations.
- **D-003:** WebSocket (`ws`) real-time transport with clock-offset sync and reconnect snapshot resync.
- **D-004:** Per-Lot FIFO mutex + PostgreSQL `SELECT ... FOR UPDATE` transaction with persisted `sequence_no`.
- **D-005:** In-process server background scheduler (1s lock-aware Lot closing sweep, 10s `ending_soon_10m` sweep, startup catch-up).

## 2026-11-26 — Part D Design Tokens, Screen Registry & DS-003 Mock

### Summary
Completed the visual style interview and established the dark-first obsidian/emerald/electric-purple token system, screen registry (`DS-001`–`DS-006`), and confirmed interactive mock for `DS-003` (Lot Detail & Live Bidding).

### Design Decisions & Artifacts
- `docs/design/DESIGN.md` — Updated Light and Dark (primary) WCAG-verified color tokens (`--color-bg` `#090b0f` / `#f8fafc`, `--color-primary` `#22c55e` / `#15803d`, `--color-secondary` `#b377ff` / `#6d28d9`, etc.), Linear-style radii (`4px`/`6px`/`8px`), `120ms`/`150ms` motion tokens, and typography (`'Bricolage Grotesque'`, `'DM Sans'`, `'Fira Code'` with `tabular-nums`).
- `docs/design/registry.yaml` — Registered screens `DS-001` through `DS-006`; `DS-003` drafted, reviewed, and updated to `status: approved` (`DS-001`, `DS-002`, `DS-004`–`DS-006` remain `planned`).
- `docs/design/mocks/DS-003.html` — Created interactive HTML/CSS/JS mock using `DESIGN.md` tokens only, covering Dark/Light toggles and all required states (`Live · Leading`, `Live · Outbid`, `Empty (No Bids)`, `Loading`, `Error / Disconnected`, `Closed · Won` with Winner read-only vs. Seller/Admin controls, and `Long Text`).
- **Part D Completion & Contradictions Sync:** Resolved doc/mock mismatches across `AGENTS.md`, `docs/agents/ARCHITECTURE.md`, `README.md`, `EVENT.md`, `docs/design/registry.yaml`, and `DS-003.html`; recorded approved decisions `D-006`–`D-010` in `docs/agents/DECISIONS.md` and linked `Q-006`, `Q-008`, `Q-009` in `docs/agents/OPEN-QUESTIONS.md`.

## 2026-11-26 — Part E Implementation Plan & Contracts

### Summary
Authored the full pre-build implementation plan (`docs/agents/PLAN.md`) and proposed REST + WebSocket API contracts (`docs/agents/CONTRACTS.md`, `C-001` & `C-002`) covering PostgreSQL/Drizzle schema, deterministic per-Lot mutex + `SELECT ... FOR UPDATE` proxy/anti-sniping engine, background closing/alert jobs, and React UI screens wired to `docs/design/DESIGN.md` tokens. Awaiting user plan approval before scaffolding code.

## 2026-11-26 — Piece 1 Build: Database Schema & Core Bidding Engine

### Summary
Built and verified Piece 1 on branch `feat/db-schema-bidding-engine`:
- **Tooling & DB Schema (`D-002`, `D-004`, `D-006`–`D-010`):** Configured TypeScript + Drizzle ORM + Vitest (`package.json`, `tsconfig.json`, `vitest.config.ts`, `drizzle.config.ts`), authored all 8 normalized PostgreSQL tables in `server/db/schema.ts` and `server/db/migrations/0001_init.sql` (including `bids.submitted_max_amount` for future `D-009` replay), and wired `pg.Pool` (`DATABASE_URL`) with `@electric-sql/pglite` fallback for local tests (`server/db/index.ts`, `server/db/migrate.ts`).
- **Increment Math & Per-Lot FIFO Mutex (`D-004`, `D-005`):** Implemented Fixed/Tiered increment helpers in `shared/increment.ts` and `LotLockManager` in `server/lib/lock.ts` (`runExclusive` FIFO promise chain + `hasActiveOrQueued`).
- **Core Bidding Engine (`D-004`, `D-008`):** Implemented `evaluateBidEvent` and transactional `placeBid` (`SELECT ... FOR UPDATE`, Proxy Bid ceiling & Auto-Bid twist, tie-breaks, silent leader proxy raises, single-shot `+N` min Anti-Sniping, and `'outbid'` notifications for displaced leaders) in `server/services/bidding.ts`.
- **Verification:** `npm run typecheck` (`tsc --noEmit`) and `npm test` (`vitest run`) passed 100% across all 4 suites / 51 tests (`increment.test.ts`, `lock.test.ts`, `bidding.test.ts`, and `concurrency.test.ts` including the deterministic 20-concurrent-bids test).


## 2026-11-26 — Piece 2 Build: Backend API, Realtime Hub & Background Jobs

### Summary
Built and verified Piece 2 on top of Piece 1's database schema and core bidding engine:
- **Contracts & Dependencies (`C-001`, `C-002`):** Approved `C-001` and `C-002` in `docs/agents/CONTRACTS.md`, added `POST /api/admin/participants/:id/unban`, and installed `fastify`, `@fastify/multipart`, `ws`, and `@types/ws`.
- **REST API (`C-001`, `D-006`–`D-010`):** Implemented shared DTOs (`shared/types.ts`), token/PIN/recovery-code crypto (`server/lib/auth.ts`), room & session services (`server/services/rooms.ts`), lot CRUD + `bytea` photo upload/streaming (`server/services/lots.ts`), settlement actions & CSV/JSON export (`server/services/settlement.ts`), notifications (`server/services/notifications.ts`), and Fastify route plugins (`server/app.ts`, `server/routes/*.ts`, `server/index.ts`).
- **Admin Ban Bid-Replay Engine (`D-009`):** Implemented `banParticipantAndReplay` and `unbanParticipant` in `server/services/moderation.ts`, voiding banned participants' bids/proxies on live lots and deterministically replaying surviving bids in `sequence_no` order.
- **WebSocket Hub & Background Scheduler (`C-002`, `D-003`, `D-005`):** Implemented `RealtimeHub` (`server/ws/hub.ts`) with 25s heartbeat, `clock_ping`/`clock_pong`, `lot_snapshot`, `bid_accepted`, `lot_closed`, and `notification_created`, plus `AuctionScheduler` (`server/jobs/scheduler.ts`) with startup catch-up, lock-aware 1s opening/closing sweep, and 10s `ending_soon_10m` sweep.
- **Verification:** `npm run typecheck` (`tsc --noEmit`) and `npm test` (`vitest run`) passed 100% across all 8 suites / 60 tests (`increment.test.ts`, `lock.test.ts`, `bidding.test.ts`, `concurrency.test.ts`, `api.test.ts`, `moderation.test.ts`, `ws.test.ts`, `scheduler.test.ts`).


## 2026-11-26 — Piece 3 Build: Frontend UI Mocks & React Client

### Summary
Built and verified Piece 3 (Frontend UI Mocks, Vite + React + TypeScript SPA, and production Fastify static serving):
- **Design Mocks & Registry (`DS-001`–`DS-006`):** Created interactive HTML mocks for `DS-001`, `DS-002`, `DS-004`, `DS-005`, and `DS-006` in `docs/design/mocks/` using `docs/design/DESIGN.md` tokens, and updated `docs/design/registry.yaml` statuses to `approved`.
- **Vite + React + TypeScript Client (`client/`):** Configured `vite.config.ts`, `tsconfig.json`, `client/src/styles/tokens.css`, typed `C-001` REST client (`client/src/lib/api.ts`), `C-002` WebSocket client (`useAuctionSocket.ts`) with `clock_ping`/`clock_pong` server-clock sync (`useServerClock.ts`), shared components (`TopBar`, `CountdownTimer`, `LotCard`, `BidPanel`, `SettlementCard`), and all 6 screens (`RoomEntryPage`, `CatalogPage`, `LotDetailPage`, `LotFormPage`, `ProfilePage`, `AdminPage`).
- **Production SPA Serving:** Added `@fastify/static` serving of `dist/client/` with SPA `index.html` fallback in `server/app.ts`.
- **Verification:** `npm run typecheck` (`tsc --noEmit`), `npm run build` (`vite build` → `dist/client/`), and `npm test` (`vitest run`: 8 test files, 60 tests) all passed.

## 2026-12-02 — Cyber-Emerald / Geometric Core UI Touchup (`feat/ui-cyber-emerald-touchup`)

### Summary
Refined the frontend UI on branch `feat/ui-cyber-emerald-touchup` with a Cyber-Emerald / Geometric Core aesthetic:
- **Design Tokens (`docs/design/DESIGN.md`, `client/src/styles/tokens.css`):** Shifted the dark palette to deep matte obsidian (`#080B0A` canvas, `#0E1412` surfaces, `#050706` heavy frames) with phosphor emerald (`#10E868` primary, `#00B84D` secondary, `#E4FFF0` text, `#7FA893` muted text, `#4E7562` WCAG-verified borders) and added `.chamfer-shell`, `.chamfer-core`, `.chamfer-panel`, `.emerald-hairline`, `.emerald-tint-row`, `.emerald-leader-badge`, `.tabular-readout`, and `.bid-stage-rays` (`@keyframes cyberPulse`).
- **Centered Bid Core (`LotDetailPage.tsx`, `BidPanel.tsx`):** Centered the active Lot showcase and live bid stage inside a matte-black chamfered geometric frame with an emerald inner border and radiating 45-degree emerald circuit lines that pulse on live bid updates.
- **Emerald Bidder Styling (`BidPanel.tsx`, `LotCard.tsx`, `CountdownTimer.tsx`, `TopBar.tsx`):** Applied translucent emerald tints (`rgba(16, 232, 104, 0.08)`), crisp emerald hairlines, and bright mint-green tabular readouts while keeping anti-sniping and urgent countdown alerts distinct in amber.

## 2026-12-02 — Security, Performance & Accessibility Hardening

### Summary
Resolved critical/high security, performance, and Discord/accessibility findings from the parallel 3-agent PR review:
- **Security:** Enforced `lot.roomId === participant.roomId` in `placeBid`, `updateLot`, and `uploadLotPhoto`; validated `snapshot.roomCode === meta.roomCode` before adding clients to `lotSubscribers` in `RealtimeHub`; added runtime WS JSON message validation and `disconnectParticipant` on admin bans; enforced `http:`/`https:` on `photoUrls`, magic-byte verification (PNG/JPEG/WebP/GIF) + `X-Content-Type-Options: nosniff` on photo uploads/serving, `DATABASE_URL` credential redaction in `server/db/migrate.ts`, and CSV formula neutralization in `escapeCsv`.
- **Performance:** Projected `lotPhotos` summary queries to exclude `bytea` `data`; added `server/db/migrations/0002_indexes.sql` and matching Drizzle indexes in `server/db/schema.ts` for scheduler sweeps, profile queries, ban replay, and notifications; re-subscribed `subscribe_lot` on WS reconnect in `LotDetailPage.tsx` and added `loading="lazy" decoding="async"` to images.
- **Discord Unfurl & Accessibility:** Added description/Open Graph/Twitter meta tags to `client/index.html`, dynamic per-route `document.title` in `client/src/App.tsx`, `<h3>` headings in `LotCard.tsx`, and descriptive `aria-label` + `aria-pressed` on thumbnail buttons in `LotDetailPage.tsx`.
- **Tests:** Added integration tests in `server/tests/api.test.ts` and `server/tests/ws.test.ts` covering cross-room bid/edit/`subscribe_lot` rejections, unsafe photo URL/magic-byte rejection, and CSV formula neutralization.

## 2026-12-02 · Docker Setup (`Dockerfile`, `docker-compose.yml`) & Render Deployment
- **Unealta:** Antigravity (prompt liber)
- **Ce am cerut:** Identificarea variabilelor de environment necesare pentru producție și configurarea rulării PostgreSQL în Docker (`Dockerfile`, `docker-compose.yml`, `.env.example`).
- **Ce am primit:** O analiză a `process.env` din cod și fișierele Docker/Compose cu serviciul `db` (`postgres:16-alpine` cu volum persistent `pgdata`) și `app` (`node:22-alpine` multi-stage).
- **Ce am făcut cu ea:** Am verificat diferența dintre `README.md` și cod (`ADMIN_PIN` era listat ca env var în `README.md`, dar în cod se setează per cameră în `POST /api/rooms`), am observat că Render Free nu rulează `docker-compose.yml`, am creat baza de date PostgreSQL direct în Render, am setat `DATABASE_URL` + `ROOM_CREATION_KEY` și am verificat deploy-ul live.

## 2026-12-03 · Audit de conformitate, CI pe GitHub Actions & Actualizare Documentație
- **Unealta:** Antigravity (audit față de catalogul de proiecte)
- **Ce am cerut:** Verificarea completă a repository-ului față de cerințele tehnice și de livrare din catalogul cursului.
- **Ce am primit:** Raportul de audit cu lipsurile concrete (lipsea `.github/workflows/ci.yml`, comenzile din `AGENTS.md` secțiunea 2 erau încă marcate ca neconfigurate, iar `README.md` nu avea diagrama de arhitectură și ghidul `docker compose up`).
- **Ce am făcut cu ea:** Am adăugat workflow-ul CI (`.github/workflows/ci.yml` pentru `typecheck`, `test`, `build` și `ledger-lint.py`), am actualizat `AGENTS.md` și `README.md`, și am rulat local `npm run typecheck`, `npm run build`, `npm test` (62/62 trecute) și `ledger-lint.py` înainte de prezentare.
