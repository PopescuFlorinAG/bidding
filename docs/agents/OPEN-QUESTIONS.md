# Open questions — bidding

<!-- graffino-agentic:begin v1 -->
> Unknowns. Work that depends on an open question is out of scope until it is
> answered. Only the user answers; an agent never answers by guessing. An agent may
> write a `Proposed answer` the evidence supports; the question stays
> `investigating` until the user confirms it.
> Answered entries stay, with the answer and date, and usually become a D- or PATTERN-.
<!-- graffino-agentic:end -->

## Index
- Q-001 · Target technology stack and framework · _answered_
- Q-002 · UI framework and design token system · _answered_
- Q-003 · Live 3-day auction schedule, Room Code, and Admin PIN
- Q-004 · Real 10+ lots inventory from Discord server members
- Q-005 · Real 8+ participating bidders and 3 post-event interviews
- Q-006 · Lot photo upload limits, storage backend, and accepted formats · _answered_
- Q-007 · Background closing job cadence and server-restart recovery window · _answered_
- Q-008 · Recovery code format and Admin PIN recovery policy · _answered_
- Q-009 · Updating an existing Proxy Bid ceiling on the same Lot · _answered_

---

## Q-001 · Target technology stack and framework
- **Status:** answered
- **Blocks:** project setup, dependencies, build and test commands
- **Who answers:** user
- **Proposed answer:** Next.js / React with Tailwind CSS, or Spring Boot / Thymeleaf, or Express.js.
- **Answer:** TypeScript full-stack: Node.js + Fastify backend (REST, WebSocket, scheduler) + PostgreSQL (Drizzle ORM) + React (Vite). Confirmed 2026-11-26.
- **Recorded as:** D-001, D-002

## Q-002 · UI framework and design token system
- **Status:** answered
- **Blocks:** frontend component implementation, CSS token configuration
- **Who answers:** user
- **Proposed answer:** Tailwind CSS with standard color tokens and responsive viewport breakpoints.
- **Answer:** Tailwind CSS wired to the design tokens and breakpoints in `docs/design/DESIGN.md`. Confirmed 2026-11-26.
- **Recorded as:** D-001

## Q-003 · Live 3-day auction schedule, Room Code, and Admin PIN
- **Status:** open
- **Blocks:** live event execution in `EVENT.md`
- **Who answers:** user (after deployment)
- **Proposed answer:**
- **Answer:**
- **Recorded as:**

## Q-004 · Real 10+ lots inventory from Discord server members
- **Status:** open
- **Blocks:** live event catalog population in `EVENT.md`
- **Who answers:** user / real Discord server sellers (after deployment)
- **Proposed answer:**
- **Answer:**
- **Recorded as:**

## Q-005 · Real 8+ participating bidders and 3 post-event interviews
- **Status:** open
- **Blocks:** completed `EVENT.md` metrics and `INTERVIEW.md` responses
- **Who answers:** user and 3 real participants (after the 3-day live auction)
- **Proposed answer:**
- **Answer:**
- **Recorded as:**

## Q-006 · Lot photo upload limits, storage backend, and accepted formats
- **Status:** answered
- **Blocks:** image upload API, storage config, and client validation (depends on Q-001)
- **Who answers:** user (during `/plan` with Q-001)
- **Proposed answer:**
- **Answer:** Max 5 photos per Lot, max 5 MB per image, accepted formats PNG, JPG/JPEG, WebP (plus external image URLs). Store uploaded images directly in PostgreSQL (`bytea` table) so uploads persist across PaaS restarts without external object storage. Confirmed 2026-11-26.
- **Recorded as:** D-006

## Q-007 · Background closing job cadence and server-restart recovery window
- **Status:** answered
- **Blocks:** Lot closing scheduler and `ending_soon_10m` notification timing
- **Who answers:** user (during `/plan`)
- **Proposed answer:** 1-second sweep for expired live Lots (waiting if a Bid is mid-lock) and 10-second sweep for `ending_soon_10m` alerts, with startup catch-up for any overdue Lots.
- **Answer:** Approved 1-second Lot closing sweep (respecting active/queued per-Lot Bid locks), 10-second `ending_soon_10m` notification sweep, and startup catch-up sweep on boot. Confirmed 2026-11-26.
- **Recorded as:** D-005

## Q-008 · Recovery code format and Admin PIN recovery policy
- **Status:** answered
- **Blocks:** Room entry / session recovery and Admin authentication endpoints
- **Who answers:** user (during `/plan`)
- **Proposed answer:** 8-character alphanumeric recovery code generated on Room join; Admin PIN set at Room creation with no self-service reset (single-event Room admin).
- **Answer:** Approved: generate an 8-character alphanumeric recovery code on Room join; set Admin PIN at Room creation with no self-service reset UI (inspectable/overridable via DB/env if needed). Confirmed 2026-11-26.
- **Recorded as:** D-007

## Q-009 · Updating an existing Proxy Bid ceiling on the same Lot
- **Status:** answered
- **Blocks:** Proxy Bid validation rules when a Bidder submits a new max on a Lot where they already hold a Proxy Bid
- **Who answers:** user (during `/plan`)
- **Proposed answer:** Allow raising a Proxy Bid ceiling anytime (`>= current_price + min_increment`, or above current leading price if already leader without triggering a self-outbid); disallow lowering below current price.
- **Answer:** Approved: Bidder may raise an existing Proxy Bid ceiling anytime (if already leading, updates hidden ceiling silently without changing `current_price` or triggering an outbid alert) and cannot lower below `current_price`. Manual Bids by the current leading Bidder are blocked with guidance to raise their Proxy Bid max instead. Confirmed 2026-11-26.
- **Recorded as:** D-008
