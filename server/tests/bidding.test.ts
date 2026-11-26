// server/tests/bidding.test.ts
// Unit + integration tests for the core bidding engine (D-004, D-008).
// Uses in-memory PGlite — no DATABASE_URL required.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from './helpers/db.ts';
import {
  getLot,
  seedLot,
  seedParticipant,
  seedRoom,
} from './helpers/fixtures.ts';
import type { DbHandle } from './helpers/db.ts';
import { LotLockManager } from '../lib/lock.ts';
import { placeBid, evaluateBidEvent } from '../services/bidding.ts';
import { bids, notifications, proxyBids } from '../db/schema.ts';
import type { LotSnapshot } from '../services/bidding.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeLot(overrides: Partial<LotSnapshot> = {}): LotSnapshot {
  return {
    id: 'lot-1',
    status: 'live',
    sellerId: 'seller-1',
    startingPrice: 100,
    currentPrice: 100,
    winningBidderId: null,
    incrementMode: 'fixed',
    fixedIncrement: 1,
    antiSnipingMinutes: 2,
    endsAt: new Date(Date.now() + 3_600_000),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Pure evaluateBidEvent unit tests (no DB)
// ---------------------------------------------------------------------------

describe('evaluateBidEvent — opening bids', () => {
  it('proxy opening: price lands at startingPrice regardless of max ceiling', () => {
    const result = evaluateBidEvent({
      lot: makeLot(),
      leaderProxy: null,
      challengerProxy: null,
      nextSeq: 1,
      mode: 'proxy',
      bidderId: 'bidder-A',
      amount: 300,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('opened');
    expect(result.newCurrentPrice).toBe(100); // startingPrice, not 300
    expect(result.newWinningBidderId).toBe('bidder-A');
    expect(result.insertedBids).toHaveLength(1);
    expect(result.insertedBids[0]!.amount).toBe(100);
    expect(result.insertedBids[0]!.submittedMaxAmount).toBe(300);
    expect(result.insertedBids[0]!.isAutoProxy).toBe(false);
    expect(result.upsertChallengerProxy).toEqual({ bidderId: 'bidder-A', maxAmount: 300 });
  });

  it('manual opening: exact startingPrice accepted', () => {
    const result = evaluateBidEvent({
      lot: makeLot(),
      leaderProxy: null,
      challengerProxy: null,
      nextSeq: 1,
      mode: 'manual',
      bidderId: 'bidder-A',
      amount: 100,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('opened');
    expect(result.newCurrentPrice).toBe(100);
    expect(result.upsertChallengerProxy).toBeNull();
  });

  it('manual opening: below startingPrice is rejected with AMOUNT_BELOW_MINIMUM', () => {
    expect(() =>
      evaluateBidEvent({
        lot: makeLot(),
        leaderProxy: null,
        challengerProxy: null,
        nextSeq: 1,
        mode: 'manual',
        bidderId: 'bidder-A',
        amount: 99,
        receivedAt: new Date(),
      }),
    ).toThrow(expect.objectContaining({ code: 'AMOUNT_BELOW_MINIMUM', httpStatus: 400 }));
  });
});

describe('evaluateBidEvent — P17 Proxy Twist', () => {
  it('A proxy 100, B proxy 120 → B leads at 100+inc (101 fixed)', () => {
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A' });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 120,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('leading');
    expect(result.newWinningBidderId).toBe('B');
    // A's defensive auto-bid at 100, then B wins at min(120, 100+1) = 101
    expect(result.newCurrentPrice).toBe(101);
    expect(result.insertedBids).toHaveLength(2);
    expect(result.insertedBids[0]!.bidderId).toBe('A'); // defensive auto-bid
    expect(result.insertedBids[0]!.amount).toBe(100);
    expect(result.insertedBids[0]!.isAutoProxy).toBe(true);
    expect(result.insertedBids[1]!.bidderId).toBe('B');
    expect(result.insertedBids[1]!.amount).toBe(101);
    expect(result.outbidParticipantId).toBe('A');
  });

  it('A proxy 100, B proxy 120 (tiered) → B leads at 105 (100–499 +5)', () => {
    const lot = makeLot({
      currentPrice: 100,
      winningBidderId: 'A',
      incrementMode: 'tiered',
    });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 120,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('leading');
    expect(result.newCurrentPrice).toBe(105); // 100 + 5 (tiered at 100)
    expect(result.newWinningBidderId).toBe('B');
  });

  it('Tie: A proxy 100, B proxy 100 → A keeps lead at 100', () => {
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A' });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 100,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('outbid_by_proxy');
    expect(result.newWinningBidderId).toBe('A');
    expect(result.newCurrentPrice).toBe(100);
    expect(result.outbidParticipantId).toBeNull();
  });

  it('Defense: A proxy 150, B bids 120 (tiered at 100→+5) → A leads at 125', () => {
    const lot = makeLot({
      currentPrice: 100,
      winningBidderId: 'A',
      incrementMode: 'tiered',
    });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 150 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 120,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('outbid_by_proxy');
    expect(result.newWinningBidderId).toBe('A');
    // B bid 120; inc at 120 (100–499) → +5; A bids min(150, 125) = 125
    expect(result.newCurrentPrice).toBe(125);
  });

  it('Tiered boundary: A proxy 99, B proxy 120 (crosses into 100-499 bracket)', () => {
    const lot = makeLot({
      currentPrice: 95,
      winningBidderId: 'A',
      startingPrice: 90,
      incrementMode: 'tiered',
    });
    // A's proxy at 99; B bids 120 → B > A, A's defensive = 99, B lands at min(120, 99+1) = 100
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 99 },
      challengerProxy: null,
      nextSeq: 3,
      mode: 'proxy',
      bidderId: 'B',
      amount: 120,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('leading');
    expect(result.newWinningBidderId).toBe('B');
    // inc at 99 (0–99 bracket) → +1 → B lands at min(120, 100) = 100
    expect(result.newCurrentPrice).toBe(100);
  });
});

describe('evaluateBidEvent — D-008 guards', () => {
  it('leader manual bid rejected with LEADER_MANUAL_BID_BLOCKED (409)', () => {
    const lot = makeLot({ currentPrice: 150, winningBidderId: 'A' });
    expect(() =>
      evaluateBidEvent({
        lot,
        leaderProxy: { bidderId: 'A', maxAmount: 200 },
        challengerProxy: null,
        nextSeq: 5,
        mode: 'manual',
        bidderId: 'A',
        amount: 200,
        receivedAt: new Date(),
      }),
    ).toThrow(expect.objectContaining({ code: 'LEADER_MANUAL_BID_BLOCKED', httpStatus: 409 }));
  });

  it('leader proxy raise is silent: no bid rows, no price change, no anti-sniping', () => {
    const lot = makeLot({ currentPrice: 150, winningBidderId: 'A', antiSnipingMinutes: 2 });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 200 },
      challengerProxy: null,
      nextSeq: 5,
      mode: 'proxy',
      bidderId: 'A',
      amount: 300,
      receivedAt: new Date(),
    });
    expect(result.outcome).toBe('proxy_raised');
    expect(result.insertedBids).toHaveLength(0);
    expect(result.newCurrentPrice).toBe(150);
    expect(result.extendedByMinutes).toBe(0);
    expect(result.upsertChallengerProxy).toEqual({ bidderId: 'A', maxAmount: 300 });
    expect(result.outbidParticipantId).toBeNull();
  });

  it('proxy lower than currentPrice rejected with PROXY_LOWER_THAN_CURRENT_PRICE (400)', () => {
    const lot = makeLot({ currentPrice: 200, winningBidderId: 'A' });
    expect(() =>
      evaluateBidEvent({
        lot,
        leaderProxy: { bidderId: 'A', maxAmount: 250 },
        challengerProxy: null,
        nextSeq: 5,
        mode: 'proxy',
        bidderId: 'A',
        amount: 199,
        receivedAt: new Date(),
      }),
    ).toThrow(expect.objectContaining({ code: 'PROXY_LOWER_THAN_CURRENT_PRICE', httpStatus: 400 }));
  });

  it('challenger bid below minimum is rejected with AMOUNT_BELOW_MINIMUM', () => {
    const lot = makeLot({ currentPrice: 200, winningBidderId: 'A', fixedIncrement: 10 });
    expect(() =>
      evaluateBidEvent({
        lot,
        leaderProxy: { bidderId: 'A', maxAmount: 300 },
        challengerProxy: null,
        nextSeq: 5,
        mode: 'proxy',
        bidderId: 'B',
        amount: 209, // needs >= 210
        receivedAt: new Date(),
      }),
    ).toThrow(expect.objectContaining({ code: 'AMOUNT_BELOW_MINIMUM', httpStatus: 400 }));
  });
});

describe('evaluateBidEvent — Anti-Sniping', () => {
  const N = 2; // minutes

  it('extends endsAt by +N min when in final window and leader changes', () => {
    const endsAt = new Date(Date.now() + N * 60_000 - 10_000); // 10s before sniping window end
    const receivedAt = new Date(endsAt.getTime() - 30_000); // 30s before ends — inside window
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A', antiSnipingMinutes: N, endsAt });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 200,
      receivedAt,
    });
    expect(result.extendedByMinutes).toBe(N);
    expect(result.newEndsAt.getTime()).toBeCloseTo(endsAt.getTime() + N * 60_000, -2);
  });

  it('does NOT extend when outside anti-sniping window', () => {
    const endsAt = new Date(Date.now() + 10 * 60_000); // 10 min remaining
    const receivedAt = new Date();
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A', antiSnipingMinutes: N, endsAt });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 200,
      receivedAt,
    });
    expect(result.extendedByMinutes).toBe(0);
    expect(result.newEndsAt.getTime()).toBe(endsAt.getTime());
  });

  it('does NOT extend when antiSnipingMinutes = 0', () => {
    const endsAt = new Date(Date.now() + 30_000);
    const receivedAt = new Date();
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A', antiSnipingMinutes: 0, endsAt });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 200,
      receivedAt,
    });
    expect(result.extendedByMinutes).toBe(0);
  });

  it('extends only once per submitted bid event even when two bid rows are emitted (proxy bounce)', () => {
    // B beats A's proxy → 2 bid rows (A defensive + B winning), but only 1 extension.
    const endsAt = new Date(Date.now() + N * 60_000 - 10_000);
    const receivedAt = new Date(endsAt.getTime() - 30_000);
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A', antiSnipingMinutes: N, endsAt });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 100 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'B',
      amount: 200,
      receivedAt,
    });
    expect(result.insertedBids).toHaveLength(2);
    expect(result.extendedByMinutes).toBe(N); // exactly once
  });

  it('silent proxy raise does NOT trigger anti-sniping even inside the window', () => {
    const endsAt = new Date(Date.now() + N * 60_000 - 10_000);
    const receivedAt = new Date(endsAt.getTime() - 30_000);
    const lot = makeLot({ currentPrice: 100, winningBidderId: 'A', antiSnipingMinutes: N, endsAt });
    const result = evaluateBidEvent({
      lot,
      leaderProxy: { bidderId: 'A', maxAmount: 150 },
      challengerProxy: null,
      nextSeq: 2,
      mode: 'proxy',
      bidderId: 'A',
      amount: 300, // raise
      receivedAt,
    });
    expect(result.extendedByMinutes).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Integration tests via placeBid (requires DB)
// ---------------------------------------------------------------------------

describe('placeBid — integration', () => {
  let handle: DbHandle;
  let roomId: string;
  let sellerId: string;
  let lockMgr: LotLockManager;

  beforeAll(async () => {
    handle = await createTestDb();
  });

  afterAll(async () => {
    await handle.close();
  });

  beforeEach(async () => {
    lockMgr = new LotLockManager();
    roomId = await seedRoom(handle.db);
    sellerId = await seedParticipant(handle.db, roomId);
  });

  it('rejects non-integer amounts (400)', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId);
    const bidderId = await seedParticipant(handle.db, roomId);

    await expect(
      placeBid(handle.db, lockMgr, { lotId, bidderId, mode: 'manual', amount: 100.5 }),
    ).rejects.toMatchObject({ code: 'NON_INTEGER_AMOUNT', httpStatus: 400 });
  });

  it('rejects self-bid (403)', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId);

    await expect(
      placeBid(handle.db, lockMgr, { lotId, bidderId: sellerId, mode: 'manual', amount: 100 }),
    ).rejects.toMatchObject({ code: 'SELF_BID', httpStatus: 403 });
  });

  it('rejects banned participant (403)', async () => {
    const bannedId = await seedParticipant(handle.db, roomId, { isBanned: true });
    const lotId = await seedLot(handle.db, roomId, sellerId);

    await expect(
      placeBid(handle.db, lockMgr, { lotId, bidderId: bannedId, mode: 'manual', amount: 100 }),
    ).rejects.toMatchObject({ code: 'PARTICIPANT_BANNED', httpStatus: 403 });
  });

  it('rejects bid on upcoming lot (409)', async () => {
    const future = new Date(Date.now() + 7_200_000);
    const lotId = await seedLot(handle.db, roomId, sellerId, {
      status: 'upcoming',
      startsAt: future,
      endsAt: new Date(future.getTime() + 3_600_000),
    });
    const bidderId = await seedParticipant(handle.db, roomId);

    await expect(
      placeBid(handle.db, lockMgr, { lotId, bidderId, mode: 'manual', amount: 100 }),
    ).rejects.toMatchObject({ code: 'LOT_NOT_LIVE', httpStatus: 409 });
  });

  it('rejects bid arriving after endsAt (BIDDING_WINDOW_ENDED)', async () => {
    const endsAt = new Date(Date.now() - 1_000); // already ended
    const lotId = await seedLot(handle.db, roomId, sellerId, {
      startsAt: new Date(endsAt.getTime() - 3_600_000),
      endsAt,
      status: 'live',
    });
    const bidderId = await seedParticipant(handle.db, roomId);

    await expect(
      placeBid(handle.db, lockMgr, {
        lotId,
        bidderId,
        mode: 'manual',
        amount: 100,
        now: new Date(), // receivedAt after endsAt
      }),
    ).rejects.toMatchObject({ code: 'BIDDING_WINDOW_ENDED', httpStatus: 409 });
  });

  it('places opening bid and updates lot currentPrice', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId, { startingPrice: 100 });
    const bidderId = await seedParticipant(handle.db, roomId);

    const result = await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId,
      mode: 'proxy',
      amount: 300,
    });

    expect(result.outcome).toBe('opened');
    expect(result.currentPrice).toBe(100);
    expect(result.winningBidderId).toBe(bidderId);

    const lot = await getLot(handle.db, lotId);
    expect(lot?.currentPrice).toBe(100);
    expect(lot?.winningBidderId).toBe(bidderId);

    // Bid row persisted
    const bidRows = await handle.db.select().from(bids).where(eq(bids.lotId, lotId));
    expect(bidRows).toHaveLength(1);
    expect(bidRows[0]!.sequenceNo).toBe(1);
    expect(bidRows[0]!.submittedMaxAmount).toBe(300);
  });

  it('D-008: leader proxy raise updates proxy_bids silently (no bid row, no notification)', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId, { startingPrice: 100 });
    const bidderId = await seedParticipant(handle.db, roomId);

    // Open
    await placeBid(handle.db, lockMgr, { lotId, bidderId, mode: 'proxy', amount: 200 });

    // Silent raise
    const result = await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId,
      mode: 'proxy',
      amount: 350,
    });

    expect(result.outcome).toBe('proxy_raised');
    expect(result.currentPrice).toBe(100); // unchanged

    // No extra bid row
    const bidRows = await handle.db.select().from(bids).where(eq(bids.lotId, lotId));
    expect(bidRows).toHaveLength(1);

    // Proxy ceiling updated
    const proxyRows = await handle.db
      .select()
      .from(proxyBids)
      .where(eq(proxyBids.lotId, lotId));
    expect(proxyRows[0]!.maxAmount).toBe(350);

    // No notifications
    const notifs = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.lotId, lotId));
    expect(notifs).toHaveLength(0);
  });

  it('Twist: A proxy 100, B proxy 120 → B leads at 101, A outbid notification persisted', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId, { startingPrice: 100 });
    const bidderA = await seedParticipant(handle.db, roomId);
    const bidderB = await seedParticipant(handle.db, roomId);

    // A opens at 100
    await placeBid(handle.db, lockMgr, { lotId, bidderId: bidderA, mode: 'proxy', amount: 100 });

    // B beats A with proxy 120
    const result = await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId: bidderB,
      mode: 'proxy',
      amount: 120,
    });

    expect(result.outcome).toBe('leading');
    expect(result.winningBidderId).toBe(bidderB);
    expect(result.currentPrice).toBe(101); // 100 + 1

    const lot = await getLot(handle.db, lotId);
    expect(lot?.winningBidderId).toBe(bidderB);
    expect(lot?.currentPrice).toBe(101);

    // 3 bid rows: A opening, A defensive (auto), B winning
    const bidRows = await handle.db
      .select()
      .from(bids)
      .where(eq(bids.lotId, lotId))
      .orderBy(bids.sequenceNo);
    expect(bidRows).toHaveLength(3);
    expect(bidRows[0]!.bidderId).toBe(bidderA);
    expect(bidRows[0]!.amount).toBe(100); // opening
    expect(bidRows[1]!.bidderId).toBe(bidderA);
    expect(bidRows[1]!.amount).toBe(100); // defensive auto
    expect(bidRows[1]!.isAutoProxy).toBe(true);
    expect(bidRows[2]!.bidderId).toBe(bidderB);
    expect(bidRows[2]!.amount).toBe(101); // winning

    // Outbid notification for A
    const notifs = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.participantId, bidderA));
    expect(notifs).toHaveLength(1);
    expect(notifs[0]!.type).toBe('outbid');
  });

  it('Twist tie: A proxy 100, B proxy 100 → A keeps lead, no outbid notification', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId, { startingPrice: 100 });
    const bidderA = await seedParticipant(handle.db, roomId);
    const bidderB = await seedParticipant(handle.db, roomId);

    await placeBid(handle.db, lockMgr, { lotId, bidderId: bidderA, mode: 'proxy', amount: 100 });
    const result = await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId: bidderB,
      mode: 'proxy',
      amount: 100,
    });

    expect(result.outcome).toBe('outbid_by_proxy');
    expect(result.winningBidderId).toBe(bidderA);
    expect(result.currentPrice).toBe(100);

    const notifs = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.participantId, bidderA));
    expect(notifs).toHaveLength(0); // A never lost the lead
  });

  it('Anti-sniping: extends endsAt once and persists to DB', async () => {
    const N = 2;
    const now = Date.now();
    const endsAt = new Date(now + 10 * 60_000); // 10 minutes from now
    const lotId = await seedLot(handle.db, roomId, sellerId, {
      startingPrice: 100,
      antiSnipingMinutes: N,
      startsAt: new Date(now - 60_000),
      endsAt,
    });
    const bidderA = await seedParticipant(handle.db, roomId);
    const bidderB = await seedParticipant(handle.db, roomId);

    await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId: bidderA,
      mode: 'proxy',
      amount: 100,
      now: new Date(endsAt.getTime() - 5 * 60_000), // 5m before close: outside 2m window
    });

    const result = await placeBid(handle.db, lockMgr, {
      lotId,
      bidderId: bidderB,
      mode: 'proxy',
      amount: 200,
      now: new Date(endsAt.getTime() - 30_000), // 30s before close: inside 2m window
    });

    expect(result.extendedByMinutes).toBe(N);
    const lot = await getLot(handle.db, lotId);
    expect(lot!.endsAt.getTime()).toBe(endsAt.getTime() + N * 60_000);
  });

  it('sequence numbers are contiguous (1, 2, 3, ...) across multiple bids', async () => {
    const lotId = await seedLot(handle.db, roomId, sellerId, { startingPrice: 10 });
    const bidderA = await seedParticipant(handle.db, roomId);
    const bidderB = await seedParticipant(handle.db, roomId);

    await placeBid(handle.db, lockMgr, { lotId, bidderId: bidderA, mode: 'proxy', amount: 50 });
    await placeBid(handle.db, lockMgr, { lotId, bidderId: bidderB, mode: 'proxy', amount: 80 });

    const bidRows = await handle.db
      .select()
      .from(bids)
      .where(eq(bids.lotId, lotId))
      .orderBy(bids.sequenceNo);

    const seqs = bidRows.map((r) => r.sequenceNo);
    expect(seqs).toEqual(Array.from({ length: bidRows.length }, (_, i) => i + 1));
  });
});
