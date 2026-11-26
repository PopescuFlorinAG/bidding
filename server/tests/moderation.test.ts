// server/tests/moderation.test.ts
// Admin participant ban/unban + D-009 deterministic bid-replay integration tests.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { LotLockManager } from '../lib/lock.ts';
import { placeBid } from '../services/bidding.ts';
import { createTestDb, type DbHandle } from './helpers/db.ts';
import { getLot, seedLot, seedParticipant, seedRoom } from './helpers/fixtures.ts';

describe('Admin Ban Bid-Replay Engine (D-009)', () => {
  let handle: DbHandle;
  let db: DrizzleDb;
  let lockManager: LotLockManager;
  let app: ReturnType<typeof buildApp>;
  const ROOM_KEY = 'mod-key';

  beforeAll(async () => {
    handle = await createTestDb();
    db = handle.db;
    lockManager = new LotLockManager();
    app = buildApp({ db, lockManager, roomCreationKey: ROOM_KEY });
  });

  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  it('reverts lot to startingPrice with no leader when the sole bidder is banned, then allows unban', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Mod Room 1',
        code: 'MOD1',
        adminPin: '1111',
        roomCreationKey: ROOM_KEY,
      },
    });
    const admin = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD1/join',
        payload: { nickname: 'Admin1', adminPin: '1111' },
      })
    ).json();
    const seller = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD1/join',
        payload: { nickname: 'Seller1' },
      })
    ).json();
    const badBidder = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD1/join',
        payload: { nickname: 'BadBidder' },
      })
    ).json();

    const now = Date.now();
    const lot = (
      await app.inject({
        method: 'POST',
        url: '/api/lots',
        headers: { authorization: `Bearer ${seller.sessionToken}` },
        payload: {
          title: 'Crystal Orb',
          startingPrice: 100,
          incrementMode: 'fixed',
          fixedIncrement: 5,
          startsAt: new Date(now - 60_000).toISOString(),
          endsAt: new Date(now + 600_000).toISOString(),
        },
      })
    ).json().lot;

    await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: { authorization: `Bearer ${badBidder.sessionToken}` },
      payload: { mode: 'manual', amount: 150 },
    });

    const banRes = await app.inject({
      method: 'POST',
      url: `/api/admin/participants/${badBidder.participant.id}/ban`,
      headers: { authorization: `Bearer ${admin.sessionToken}` },
    });
    expect(banRes.statusCode).toBe(200);
    expect(banRes.json().participant.isBanned).toBe(true);
    expect(banRes.json().affectedLotIds).toContain(lot.id);

    const updatedLot = await getLot(db, lot.id);
    expect(updatedLot?.currentPrice).toBe(100);
    expect(updatedLot?.winningBidderId).toBeNull();

    // Banned bidder cannot bid or access API
    const blockedBid = await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: { authorization: `Bearer ${badBidder.sessionToken}` },
      payload: { mode: 'manual', amount: 100 },
    });
    expect(blockedBid.statusCode).toBe(403);

    // Unban restores access while keeping voided bids voided
    const unbanRes = await app.inject({
      method: 'POST',
      url: `/api/admin/participants/${badBidder.participant.id}/unban`,
      headers: { authorization: `Bearer ${admin.sessionToken}` },
    });
    expect(unbanRes.statusCode).toBe(200);
    expect(unbanRes.json().participant.isBanned).toBe(false);

    const lotStillReverted = await getLot(db, lot.id);
    expect(lotStillReverted?.currentPrice).toBe(100);
    expect(lotStillReverted?.winningBidderId).toBeNull();

    // Unbanned bidder can bid again
    const retryBid = await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: { authorization: `Bearer ${badBidder.sessionToken}` },
      payload: { mode: 'manual', amount: 100 },
    });
    expect(retryBid.statusCode).toBe(201);
  });

  it('deterministically replays surviving proxy and manual bids when a competing bidder is banned', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Mod Room 2',
        code: 'MOD2',
        adminPin: '2222',
        roomCreationKey: ROOM_KEY,
      },
    });
    const admin = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD2/join',
        payload: { nickname: 'Admin2', adminPin: '2222' },
      })
    ).json();
    const seller = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD2/join',
        payload: { nickname: 'Seller2' },
      })
    ).json();
    const alice = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD2/join',
        payload: { nickname: 'Alice2' },
      })
    ).json();
    const bob = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD2/join',
        payload: { nickname: 'Bob2' },
      })
    ).json();
    const carol = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/MOD2/join',
        payload: { nickname: 'Carol2' },
      })
    ).json();

    const now = Date.now();
    const lot = (
      await app.inject({
        method: 'POST',
        url: '/api/lots',
        headers: { authorization: `Bearer ${seller.sessionToken}` },
        payload: {
          title: 'Replay Relic',
          startingPrice: 100,
          incrementMode: 'fixed',
          fixedIncrement: 5,
          startsAt: new Date(now - 60_000).toISOString(),
          endsAt: new Date(now + 600_000).toISOString(),
        },
      })
    ).json().lot;

    // 1. Alice places Proxy 200 -> price 100
    await placeBid(db, lockManager, {
      lotId: lot.id,
      bidderId: alice.participant.id,
      mode: 'proxy',
      amount: 200,
    });
    // 2. Bob (will be banned!) places Manual 150 -> Alice auto-bids to 155
    await placeBid(db, lockManager, {
      lotId: lot.id,
      bidderId: bob.participant.id,
      mode: 'manual',
      amount: 150,
    });
    // 3. Carol places Proxy 130 (against 155? No, Carol must bid >= 160) -> Carol bids 170 -> Alice auto-bids 175
    await placeBid(db, lockManager, {
      lotId: lot.id,
      bidderId: carol.participant.id,
      mode: 'proxy',
      amount: 170,
    });

    let beforeBan = await getLot(db, lot.id);
    expect(beforeBan?.currentPrice).toBe(175);
    expect(beforeBan?.winningBidderId).toBe(alice.participant.id);

    // Now suppose Carol is banned instead, and Bob stays!
    // Without Carol, Alice (Proxy 200) vs Bob (Manual 150) -> Alice leads at 155!
    const banCarol = await app.inject({
      method: 'POST',
      url: `/api/admin/participants/${carol.participant.id}/ban`,
      headers: { authorization: `Bearer ${admin.sessionToken}` },
    });
    expect(banCarol.statusCode).toBe(200);

    const afterBanCarol = await getLot(db, lot.id);
    expect(afterBanCarol?.currentPrice).toBe(155);
    expect(afterBanCarol?.winningBidderId).toBe(alice.participant.id);

    // Now also ban Bob -> only Alice remains -> reverts to startingPrice 100!
    await app.inject({
      method: 'POST',
      url: `/api/admin/participants/${bob.participant.id}/ban`,
      headers: { authorization: `Bearer ${admin.sessionToken}` },
    });

    const afterBanBob = await getLot(db, lot.id);
    expect(afterBanBob?.currentPrice).toBe(100);
    expect(afterBanBob?.winningBidderId).toBe(alice.participant.id);
  });
});
