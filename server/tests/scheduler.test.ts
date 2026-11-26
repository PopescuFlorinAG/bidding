// server/tests/scheduler.test.ts
// Background scheduler (D-005) integration tests:
// startup catch-up, lock-aware 1s closing sweep, and 10m ending_soon alerts.

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications, watchlist } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import { AuctionScheduler } from '../jobs/scheduler.ts';
import { LotLockManager } from '../lib/lock.ts';
import { placeBid } from '../services/bidding.ts';
import { createTestDb, type DbHandle } from './helpers/db.ts';
import { getLot, seedLot, seedParticipant, seedRoom } from './helpers/fixtures.ts';

describe('AuctionScheduler (D-005)', () => {
  let handle: DbHandle;
  let db: DrizzleDb;
  let lockManager: LotLockManager;

  beforeAll(async () => {
    handle = await createTestDb();
    db = handle.db;
    lockManager = new LotLockManager();
  });

  afterAll(async () => {
    await handle.close();
  });

  it('startup catch-up opens overdue upcoming lots and closes overdue live lots', async () => {
    const roomId = await seedRoom(db);
    const sellerId = await seedParticipant(db, roomId);
    const now = new Date();

    const upcomingLotId = await seedLot(db, roomId, sellerId, {
      status: 'upcoming',
      startsAt: new Date(now.getTime() - 10_000),
      endsAt: new Date(now.getTime() + 60_000),
    });

    const overdueLiveLotId = await seedLot(db, roomId, sellerId, {
      status: 'live',
      startsAt: new Date(now.getTime() - 120_000),
      endsAt: new Date(now.getTime() - 5_000),
    });

    const scheduler = new AuctionScheduler(db, lockManager);
    await scheduler.runStartupCatchUp(now);

    const opened = await getLot(db, upcomingLotId);
    expect(opened?.status).toBe('live');

    const closed = await getLot(db, overdueLiveLotId);
    expect(closed?.status).toBe('closed');
    expect(closed?.settlementStatus).toBe('unsold');
  });

  it('skips closing an expired live lot while a Bid lock is active or queued, then closes once drained', async () => {
    const roomId = await seedRoom(db);
    const sellerId = await seedParticipant(db, roomId);
    const bidderId = await seedParticipant(db, roomId);
    const now = new Date();

    const lotId = await seedLot(db, roomId, sellerId, {
      status: 'live',
      startingPrice: 100,
      antiSnipingMinutes: 0,
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 500),
    });

    const scheduler = new AuctionScheduler(db, lockManager);

    let releaseLock!: () => void;
    const holdLock = new Promise<void>((res) => {
      releaseLock = res;
    });

    // Hold the lot lock while a bid is in flight
    const heldTask = lockManager.runExclusive(lotId, async () => {
      await holdLock;
    });

    // Queue a valid bid arriving before endsAt
    const queuedBid = placeBid(db, lockManager, {
      lotId,
      bidderId,
      mode: 'manual',
      amount: 100,
      now,
    });

    // Sweep runs after endsAt, but lock is held/queued -> must skip!
    const skippedIds = await scheduler.closeExpiredLots(
      new Date(now.getTime() + 2_000),
    );
    expect(skippedIds).not.toContain(lotId);
    expect((await getLot(db, lotId))?.status).toBe('live');

    // Release lock -> queued bid completes -> next sweep closes lot as pending
    releaseLock();
    await heldTask;
    await queuedBid;

    const closedIds = await scheduler.closeExpiredLots(
      new Date(now.getTime() + 2_000),
    );
    expect(closedIds).toContain(lotId);

    const finalLot = await getLot(db, lotId);
    expect(finalLot?.status).toBe('closed');
    expect(finalLot?.settlementStatus).toBe('pending');
    expect(finalLot?.winningBidderId).toBe(bidderId);
  });

  it('emits ending_soon_10m notification once per watched lot inside the 10-minute window', async () => {
    const roomId = await seedRoom(db);
    const sellerId = await seedParticipant(db, roomId);
    const watcherId = await seedParticipant(db, roomId);
    const now = new Date();

    const lotId = await seedLot(db, roomId, sellerId, {
      status: 'live',
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 5 * 60_000), // 5 min left (< 10m)
    });

    await db.insert(watchlist).values({
      participantId: watcherId,
      lotId,
      endingSoonNotified: false,
    });

    const scheduler = new AuctionScheduler(db, lockManager);
    const sent1 = await scheduler.sendEndingSoonAlerts(now);
    expect(sent1).toBe(1);

    const sent2 = await scheduler.sendEndingSoonAlerts(now);
    expect(sent2).toBe(0);

    const notifRows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.participantId, watcherId));
    expect(notifRows).toHaveLength(1);
    expect(notifRows[0]?.type).toBe('ending_soon_10m');
  });
});
