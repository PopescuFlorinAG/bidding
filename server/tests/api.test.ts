// server/tests/api.test.ts
// REST API integration tests covering C-001, D-006, D-007, D-008, D-010.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { AuctionScheduler } from '../jobs/scheduler.ts';
import { LotLockManager } from '../lib/lock.ts';
import { createTestDb, type DbHandle } from './helpers/db.ts';

function buildMultipartPayload(
  filename: string,
  mimeType: string,
  content: Buffer,
): { payload: Buffer; boundary: string } {
  const boundary = '----TestBoundary123456';
  const header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([header, content, footer]),
    boundary,
  };
}

describe('REST API (C-001)', () => {
  let handle: DbHandle;
  let db: DrizzleDb;
  let lockManager: LotLockManager;
  let app: ReturnType<typeof buildApp>;

  const ROOM_KEY = 'secret-key-2026';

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

  it('GET /api/health returns ok and serverNow', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.serverNow).toBe('string');
  });

  it('enforces ROOM_CREATION_KEY, join, duplicate nickname, adminPin, and recovery_code rotation (D-007)', async () => {
    const badRoom = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Bad Room',
        code: 'BAD1',
        adminPin: '1234',
        roomCreationKey: 'wrong-key',
      },
    });
    expect(badRoom.statusCode).toBe(403);

    const goodRoom = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Dragon Market',
        code: 'drg1',
        adminPin: '9999',
        roomCreationKey: ROOM_KEY,
        defaultAntiSnipingMinutes: 3,
      },
    });
    expect(goodRoom.statusCode).toBe(201);
    expect(goodRoom.json().room.code).toBe('DRG1');

    // Join as Admin
    const badAdmin = await app.inject({
      method: 'POST',
      url: '/api/rooms/DRG1/join',
      payload: { nickname: 'AdminUser', adminPin: '0000' },
    });
    expect(badAdmin.statusCode).toBe(403);

    const adminJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/DRG1/join',
      payload: { nickname: 'AdminUser', adminPin: '9999' },
    });
    expect(adminJoin.statusCode).toBe(201);
    expect(adminJoin.json().participant.isAdmin).toBe(true);
    expect(adminJoin.json().recoveryCode).toHaveLength(8);

    // Join as Bidder
    const aliceJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/DRG1/join',
      payload: { nickname: 'Alice#1' },
    });
    expect(aliceJoin.statusCode).toBe(201);
    const aliceToken = aliceJoin.json().sessionToken as string;
    const aliceRecovery = aliceJoin.json().recoveryCode as string;

    // Duplicate nickname
    const dup = await app.inject({
      method: 'POST',
      url: '/api/rooms/DRG1/join',
      payload: { nickname: 'Alice#1' },
    });
    expect(dup.statusCode).toBe(409);

    // /api/me
    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().participant.nickname).toBe('Alice#1');
    expect(me.json().room.code).toBe('DRG1');

    // Recover session rotates token
    const rec = await app.inject({
      method: 'POST',
      url: '/api/rooms/DRG1/recover',
      payload: { recoveryCode: aliceRecovery },
    });
    expect(rec.statusCode).toBe(200);
    const newToken = rec.json().sessionToken as string;
    expect(newToken).not.toBe(aliceToken);

    const oldMe = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    expect(oldMe.statusCode).toBe(401);

    const newMe = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${newToken}` },
    });
    expect(newMe.statusCode).toBe(200);
  });

  it('supports Lot CRUD, post-start lock, bytea photo upload <= 5 MB & max 5, bidding, watchlist, notifications, and Settlement (D-006, D-010)', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Auction Room 2',
        code: 'AUC2',
        adminPin: '1234',
        roomCreationKey: ROOM_KEY,
      },
    });

    const sellerJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/AUC2/join',
      payload: { nickname: 'Seller#1' },
    });
    const sellerToken = sellerJoin.json().sessionToken as string;

    const bidderJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/AUC2/join',
      payload: { nickname: 'Bidder#1' },
    });
    const bidderToken = bidderJoin.json().sessionToken as string;

    const adminJoin = await app.inject({
      method: 'POST',
      url: '/api/rooms/AUC2/join',
      payload: { nickname: 'Mod#1', adminPin: '1234' },
    });
    const adminToken = adminJoin.json().sessionToken as string;

    const now = Date.now();
    // Create upcoming lot first to test PATCH lock
    const upcomingRes = await app.inject({
      method: 'POST',
      url: '/api/lots',
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        title: 'Upcoming Sword',
        description: 'Fine blade',
        startingPrice: 50,
        incrementMode: 'fixed',
        fixedIncrement: 5,
        startsAt: new Date(now + 60_000).toISOString(),
        endsAt: new Date(now + 3600_000).toISOString(),
      },
    });
    expect(upcomingRes.statusCode).toBe(201);
    const upcomingLotId = upcomingRes.json().lot.id as string;

    const patchOk = await app.inject({
      method: 'PATCH',
      url: `/api/lots/${upcomingLotId}`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { startingPrice: 60 },
    });
    expect(patchOk.statusCode).toBe(200);
    expect(patchOk.json().lot.startingPrice).toBe(60);

    // Create live lot
    const liveRes = await app.inject({
      method: 'POST',
      url: '/api/lots',
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        title: 'Live Shield',
        description: 'Aegis replica',
        startingPrice: 100,
        incrementMode: 'tiered',
        antiSnipingMinutes: 2,
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 120_000).toISOString(),
      },
    });
    expect(liveRes.statusCode).toBe(201);
    const liveLotId = liveRes.json().lot.id as string;

    // PATCH locked fields on live lot -> 409
    const patchLocked = await app.inject({
      method: 'PATCH',
      url: `/api/lots/${liveLotId}`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { startingPrice: 200 },
    });
    expect(patchLocked.statusCode).toBe(409);

    // Upload invalid MIME -> 400
    const badMime = buildMultipartPayload(
      'bad.txt',
      'text/plain',
      Buffer.from('hello'),
    );
    const badMimeRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/photos`,
      headers: {
        authorization: `Bearer ${sellerToken}`,
        'content-type': `multipart/form-data; boundary=${badMime.boundary}`,
      },
      payload: badMime.payload,
    });
    expect(badMimeRes.statusCode).toBe(400);

    // Upload > 5 MB -> 400
    const bigBuf = Buffer.alloc(5 * 1024 * 1024 + 10, 0xaa);
    const bigFile = buildMultipartPayload('big.png', 'image/png', bigBuf);
    const bigRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/photos`,
      headers: {
        authorization: `Bearer ${sellerToken}`,
        'content-type': `multipart/form-data; boundary=${bigFile.boundary}`,
      },
      payload: bigFile.payload,
    });
    expect(bigRes.statusCode).toBe(400);

    // Upload 5 valid PNGs, 6th rejected with 409
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let firstPhotoId = '';
    for (let i = 0; i < 5; i++) {
      const mp = buildMultipartPayload(`p${i}.png`, 'image/png', pngBytes);
      const up = await app.inject({
        method: 'POST',
        url: `/api/lots/${liveLotId}/photos`,
        headers: {
          authorization: `Bearer ${sellerToken}`,
          'content-type': `multipart/form-data; boundary=${mp.boundary}`,
        },
        payload: mp.payload,
      });
      expect(up.statusCode).toBe(201);
      if (i === 0) firstPhotoId = up.json().photo.id as string;
    }
    const sixth = buildMultipartPayload('p6.png', 'image/png', pngBytes);
    const sixthRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/photos`,
      headers: {
        authorization: `Bearer ${sellerToken}`,
        'content-type': `multipart/form-data; boundary=${sixth.boundary}`,
      },
      payload: sixth.payload,
    });
    expect(sixthRes.statusCode).toBe(409);

    // Serve bytea photo
    const photoGet = await app.inject({
      method: 'GET',
      url: `/api/lot-photos/${firstPhotoId}`,
    });
    expect(photoGet.statusCode).toBe(200);
    expect(photoGet.headers['content-type']).toBe('image/png');
    expect(photoGet.rawPayload).toEqual(pngBytes);

    // Watchlist & Bid
    const watchOn = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/watch`,
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(watchOn.statusCode).toBe(200);
    expect(watchOn.json().isWatched).toBe(true);

    // Seller masked before close
    const listBefore = await app.inject({
      method: 'GET',
      url: '/api/rooms/AUC2/lots?status=live&q=Shield',
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(listBefore.statusCode).toBe(200);
    expect(listBefore.json().lots).toHaveLength(1);
    expect(listBefore.json().lots[0].sellerLabel).not.toBe('Seller#1');

    // Place proxy bid
    const bidRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/bids`,
      headers: { authorization: `Bearer ${bidderToken}` },
      payload: { mode: 'proxy', amount: 150 },
    });
    expect(bidRes.statusCode).toBe(201);
    expect(bidRes.json().lot.currentPrice).toBe(100);

    // Force close via scheduler at future time
    const scheduler = new AuctionScheduler(db, lockManager);
    await scheduler.closeExpiredLots(new Date(now + 10 * 60_000));

    // Seller revealed to Winner after close
    const detailAfter = await app.inject({
      method: 'GET',
      url: `/api/lots/${liveLotId}`,
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(detailAfter.statusCode).toBe(200);
    expect(detailAfter.json().lot.status).toBe('closed');
    expect(detailAfter.json().settlement.sellerNickname).toBe('Seller#1');

    // Winner cannot mark paid -> 403 (D-010)
    const winnerPaid = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/settlement/paid`,
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(winnerPaid.statusCode).toBe(403);

    // Seller marks paid & handed over -> 200
    const sellerPaid = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/settlement/paid`,
      headers: { authorization: `Bearer ${sellerToken}` },
    });
    expect(sellerPaid.statusCode).toBe(200);
    expect(sellerPaid.json().lot.settlementStatus).toBe('paid');

    const sellerHanded = await app.inject({
      method: 'POST',
      url: `/api/lots/${liveLotId}/settlement/handed-over`,
      headers: { authorization: `Bearer ${sellerToken}` },
    });
    expect(sellerHanded.statusCode).toBe(200);
    expect(sellerHanded.json().lot.settlementStatus).toBe('handed_over');

    // Admin CSV & JSON settlement report with orgFeeTokens = 0
    const csvRes = await app.inject({
      method: 'GET',
      url: '/api/admin/settlement-report?format=csv',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('orgFeeTokens');
    expect(csvRes.body).toContain('Live Shield');

    const jsonRes = await app.inject({
      method: 'GET',
      url: '/api/admin/settlement-report?format=json',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(jsonRes.statusCode).toBe(200);
    expect(jsonRes.json().rows[0].orgFeeTokens).toBe(0);

    // Activity & Notifications
    const activity = await app.inject({
      method: 'GET',
      url: '/api/me/activity',
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(activity.statusCode).toBe(200);
    expect(activity.json().wonLots).toHaveLength(1);
    expect(activity.json().watchedLots).toHaveLength(1);

    const notifs = await app.inject({
      method: 'GET',
      url: '/api/notifications',
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(notifs.statusCode).toBe(200);
    expect(notifs.json().unreadCount).toBeGreaterThanOrEqual(1);

    const readAll = await app.inject({
      method: 'POST',
      url: '/api/notifications/read-all',
      headers: { authorization: `Bearer ${bidderToken}` },
    });
    expect(readAll.statusCode).toBe(200);
  });

  it('rejects cross-room bid, cross-room lot edit, unsafe photo URLs/magic bytes, and CSV formulas', async () => {
    // Room A setup
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Room A',
        code: 'ROOMA1',
        adminPin: 'pinA',
        roomCreationKey: ROOM_KEY,
      },
    });
    const joinSellerA = await app.inject({
      method: 'POST',
      url: '/api/rooms/ROOMA1/join',
      payload: { nickname: 'SellerA' },
    });
    const sellerAToken = joinSellerA.json().sessionToken as string;

    const now = Date.now();
    // Rejects javascript: external photo URL
    const badUrlLot = await app.inject({
      method: 'POST',
      url: '/api/lots',
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        title: '=SUM(A1:A2)',
        startingPrice: 10,
        incrementMode: 'fixed',
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 600_000).toISOString(),
        photoUrls: ['javascript:alert(1)'],
      },
    });
    expect(badUrlLot.statusCode).toBe(400);

    // Create valid lot in Room A
    const lotARes = await app.inject({
      method: 'POST',
      url: '/api/lots',
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        title: '=HYPERLINK("http://evil","Click")',
        startingPrice: 10,
        incrementMode: 'fixed',
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 600_000).toISOString(),
      },
    });
    expect(lotARes.statusCode).toBe(201);
    const lotAId = lotARes.json().lot.id as string;

    // Rejects spoofed PNG magic bytes
    const spoofed = buildMultipartPayload(
      'photo.png',
      'image/png',
      Buffer.from('not-actually-a-png'),
    );
    const spoofRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${lotAId}/photos`,
      headers: {
        authorization: `Bearer ${sellerAToken}`,
        'content-type': `multipart/form-data; boundary=${spoofed.boundary}`,
      },
      payload: spoofed.payload,
    });
    expect(spoofRes.statusCode).toBe(400);

    // Room B setup (including Room B Admin)
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Room B',
        code: 'ROOMB1',
        adminPin: 'pinB',
        roomCreationKey: ROOM_KEY,
      },
    });
    const joinAdminB = await app.inject({
      method: 'POST',
      url: '/api/rooms/ROOMB1/join',
      payload: { nickname: 'AdminB', adminPin: 'pinB' },
    });
    const adminBToken = joinAdminB.json().sessionToken as string;

    // Cross-room bid from Room B participant -> 403
    const crossBid = await app.inject({
      method: 'POST',
      url: `/api/lots/${lotAId}/bids`,
      headers: { authorization: `Bearer ${adminBToken}` },
      payload: { mode: 'manual', amount: 10 },
    });
    expect(crossBid.statusCode).toBe(403);

    // Cross-room lot edit from Room B Admin -> 403
    const crossEdit = await app.inject({
      method: 'PATCH',
      url: `/api/lots/${lotAId}`,
      headers: { authorization: `Bearer ${adminBToken}` },
      payload: { title: 'Hijacked' },
    });
    expect(crossEdit.statusCode).toBe(403);

    // Close lotA so it appears in Room A settlement report, then check CSV formula neutralization
    const scheduler = new AuctionScheduler(db, lockManager, null);
    await scheduler.closeExpiredLots(new Date(now + 700_000));

    const joinAdminA = await app.inject({
      method: 'POST',
      url: '/api/rooms/ROOMA1/join',
      payload: { nickname: 'AdminA', adminPin: 'pinA' },
    });
    const adminAToken = joinAdminA.json().sessionToken as string;
    const csvReport = await app.inject({
      method: 'GET',
      url: '/api/admin/settlement-report?format=csv',
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(csvReport.statusCode).toBe(200);
    expect(csvReport.body).toContain("'=HYPERLINK");
  });
});
