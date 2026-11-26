# Contracts — bidding

<!-- graffino-agentic:begin v1 -->
> Promises across a boundary. **Provided:** this repo owns the contract; the text
> lives here only. **Consumed:** a link to the provider's entry plus the fields this
> repo relies on. **External:** what we rely on from a third-party service.
> Changing a provided contract is a PROPOSAL (AGENTS.md → The gate) and the plan
> lists the consumers' files too. Status: `approved` · `proposed` · `superseded-by`.
<!-- graffino-agentic:end -->

## Index
- C-001 · REST HTTP API (Rooms, Lots, Photos, Bids, Watchlist, Notifications, Settlement, Admin) · provided
- C-002 · WebSocket Real-Time Protocol (Clock Sync, Subscriptions, Resync & Notifications) · provided

---

## Provided

### C-001 · REST HTTP API (Rooms, Lots, Photos, Bids, Watchlist, Notifications, Settlement, Admin)
- **Status:** approved
- **Interface:** JSON + multipart HTTP endpoints served by Fastify (`D-001`, `D-002`, `D-006`–`D-010`). Auth header: `Authorization: Bearer <sessionToken>`.
  - `GET /api/health` → `200 { ok: true, serverNow }`
  - `POST /api/rooms` `{ title, code, adminPin, roomCreationKey, defaultAntiSnipingMinutes? }` → `201 { room }` (`403` on invalid `ROOM_CREATION_KEY` per `D-007`)
  - `POST /api/rooms/:code/join` `{ nickname, adminPin? }` → `201 { participant: { id, roomId, nickname, anonLabel, isAdmin }, sessionToken, recoveryCode }` (`409` duplicate nickname, `403` invalid `adminPin`)
  - `POST /api/rooms/:code/recover` `{ recoveryCode }` → `200 { participant, sessionToken }` (`404`/`403` invalid code, `403` banned)
  - `GET /api/me` → `200 { participant, room, unreadCount }`
  - `GET /api/rooms/:code/lots?status=&q=` → `200 { serverNow, lots: LotSummary[] }` (Seller handle masked until `closed`, then revealed to Winner/Seller/Admin per `D-010`)
  - `GET /api/lots/:id` → `200 { serverNow, lot: LotDetail, bids: AnonBid[], yourProxyMax, isWatched, settlement? }`
  - `POST /api/lots` `{ title, description, startingPrice, incrementMode, fixedIncrement?, antiSnipingMinutes?, startsAt, endsAt, photoUrls?, uploadedPhotoIds? }` → `201 { lot }` (direct publish; max 5 total photos per `D-006`)
  - `PATCH /api/lots/:id` → `200 { lot }` (Seller only; once `startsAt` reached or `bids.length > 0`, price/increment/`endsAt` fields rejected with `409`)
  - `POST /api/lots/:id/photos` (multipart file: PNG/JPG/WebP <= 5 MB, total <= 5 per `D-006`) → `201 { photo: { id, sortOrder, url } }`
  - `GET /api/lot-photos/:photoId` → `200` binary stream from PostgreSQL `bytea` with `Content-Type` (`D-006`)
  - `POST /api/lots/:id/bids` `{ mode: 'manual' | 'proxy', amount: number }` → `201 { lot, acceptedBids, extendedByMinutes }` (`D-004`, `D-008`; `400`/`409` for non-integer, self-bid, leader manual bid, proxy lower than `currentPrice`, or closed/upcoming Lot)
  - `POST /api/lots/:id/watch` & `DELETE /api/lots/:id/watch` → `200 { isWatched }`
  - `GET /api/me/activity` → `200 { recoveryCode, watchedLots, wonLots, soldLots }`
  - `GET /api/notifications` & `POST /api/notifications/:id/read` & `POST /api/notifications/read-all` → `200`
  - `POST /api/lots/:id/settlement/paid` & `POST /api/lots/:id/settlement/handed-over` → `200 { lot }` (Lot Seller or Admin only; `403` for Winner/others per `D-010`)
  - `POST /api/admin/lots/:id/cancel` → `200 { lot }` (Admin only)
  - `GET /api/admin/participants` & `POST /api/admin/participants/:id/ban` & `POST /api/admin/participants/:id/unban` → `200` (Admin only; ban voids active Bids on live Lots and recalculates lead per `D-009`; unban restores `is_banned = false` while keeping previously voided bids voided)
  - `GET /api/admin/settlement-report?format=csv|json` → `200` CSV or JSON report including `orgFeeTokens: 0` column (`D-010`)
- **Evidence:** Designed in `docs/agents/PLAN.md` from `README.md` and `D-001`–`D-010`. Approved by user on 2026-11-26.

### C-002 · WebSocket Real-Time Protocol (Clock Sync, Subscriptions, Resync & Notifications)
- **Status:** approved
- **Interface:** Bidirectional JSON protocol at `WS /ws?token=<sessionToken>` (`D-003`, `D-004`, `D-005`), plus 25s server ping/pong heartbeat.
  - **Client → Server:**
    - `{ type: 'clock_ping', clientSentAt: number }`
    - `{ type: 'subscribe_room', roomCode: string }`
    - `{ type: 'subscribe_lot', lotId: string }` / `{ type: 'unsubscribe_lot', lotId: string }`
  - **Server → Client:**
    - `{ type: 'hello', serverNow: string, participantId: string, roomCode: string }`
    - `{ type: 'clock_pong', clientSentAt: number, serverNow: string }`
    - `{ type: 'lot_snapshot', serverNow: string, lot: LotDetail, bids: AnonBid[] }`
    - `{ type: 'bid_accepted', serverNow: string, lotId: string, currentPrice: number, nextMinBid: number, leadingBidderLabel: string | null, endsAt: string, antiSnipingExtendedBy: number, latestBids: AnonBid[] }`
    - `{ type: 'lot_closed', serverNow: string, lotId: string, status: 'closed', settlementStatus: 'pending' | 'unsold', winningBid: number | null, winningBidderLabel: string | null }`
    - `{ type: 'notification_created', serverNow: string, notification: NotificationItem }` (targeted to `participantId` for `outbid`, `ending_soon_10m`, `won`)
- **Evidence:** Designed in `docs/agents/PLAN.md` from `D-003`, `D-004`, `D-005`, and `DS-003`.

## Consumed

## External
