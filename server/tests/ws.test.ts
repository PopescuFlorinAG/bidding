// server/tests/ws.test.ts
// WebSocket protocol (C-002) integration tests with real ws clients.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { WsServerMessage } from '../../shared/types.ts';
import { buildApp } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { AuctionScheduler } from '../jobs/scheduler.ts';
import { LotLockManager } from '../lib/lock.ts';
import { RealtimeHub } from '../ws/hub.ts';
import { createTestDb, type DbHandle } from './helpers/db.ts';

function connectWs(url: string): Promise<{
  ws: WebSocket;
  nextMessage: (predicate?: (m: WsServerMessage) => boolean) => Promise<WsServerMessage>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue: WsServerMessage[] = [];
    const waiters: Array<{
      predicate: (m: WsServerMessage) => boolean;
      resolve: (m: WsServerMessage) => void;
    }> = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as WsServerMessage;
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx >= 0) {
        const [waiter] = waiters.splice(idx, 1);
        waiter!.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        nextMessage: (predicate = () => true) => {
          const idx = queue.findIndex(predicate);
          if (idx >= 0) {
            const [msg] = queue.splice(idx, 1);
            return Promise.resolve(msg!);
          }
          return new Promise<WsServerMessage>((res) => {
            waiters.push({ predicate, resolve: res });
          });
        },
      });
    });

    ws.on('error', reject);
  });
}

describe('WebSocket Real-Time Hub (C-002)', () => {
  let handle: DbHandle;
  let db: DrizzleDb;
  let lockManager: LotLockManager;
  let hub: RealtimeHub;
  let app: ReturnType<typeof buildApp>;
  let baseUrl: string;
  let wsBaseUrl: string;
  const ROOM_KEY = 'ws-key';

  beforeAll(async () => {
    handle = await createTestDb();
    db = handle.db;
    lockManager = new LotLockManager();
    hub = new RealtimeHub(db);
    app = buildApp({
      db,
      lockManager,
      broadcaster: hub,
      roomCreationKey: ROOM_KEY,
    });
    hub.attach(app.server);
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = addr;
    wsBaseUrl = addr.replace('http://', 'ws://');
  });

  afterAll(async () => {
    await hub.close();
    await app.close();
    await handle.close();
  });

  it('delivers hello, clock_pong, lot_snapshot, bid_accepted, notification_created, and lot_closed', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'WS Room',
        code: 'WSR1',
        adminPin: '1234',
        roomCreationKey: ROOM_KEY,
      },
    });
    const seller = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSR1/join',
        payload: { nickname: 'WsSeller' },
      })
    ).json();
    const alice = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSR1/join',
        payload: { nickname: 'WsAlice' },
      })
    ).json();
    const bob = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSR1/join',
        payload: { nickname: 'WsBob' },
      })
    ).json();

    const now = Date.now();
    const lot = (
      await app.inject({
        method: 'POST',
        url: '/api/lots',
        headers: { authorization: `Bearer ${seller.sessionToken}` },
        payload: {
          title: 'WS Relic',
          startingPrice: 100,
          incrementMode: 'fixed',
          fixedIncrement: 10,
          startsAt: new Date(now - 60_000).toISOString(),
          endsAt: new Date(now + 120_000).toISOString(),
        },
      })
    ).json().lot;

    const clientA = await connectWs(`${wsBaseUrl}/ws?token=${alice.sessionToken}`);
    const clientB = await connectWs(`${wsBaseUrl}/ws?token=${bob.sessionToken}`);

    const helloA = await clientA.nextMessage((m) => m.type === 'hello');
    expect(helloA.type).toBe('hello');
    if (helloA.type === 'hello') {
      expect(helloA.roomCode).toBe('WSR1');
    }

    // clock_ping / clock_pong
    clientA.ws.send(JSON.stringify({ type: 'clock_ping', clientSentAt: 12345 }));
    const pongA = await clientA.nextMessage((m) => m.type === 'clock_pong');
    expect(pongA.type).toBe('clock_pong');
    if (pongA.type === 'clock_pong') {
      expect(pongA.clientSentAt).toBe(12345);
    }

    // subscribe_lot -> lot_snapshot
    clientB.ws.send(JSON.stringify({ type: 'subscribe_lot', lotId: lot.id }));
    const snapB = await clientB.nextMessage((m) => m.type === 'lot_snapshot');
    expect(snapB.type).toBe('lot_snapshot');

    // Alice bids 100 -> Bob receives bid_accepted
    await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: { authorization: `Bearer ${alice.sessionToken}` },
      payload: { mode: 'manual', amount: 100 },
    });
    const bidMsg1 = await clientB.nextMessage((m) => m.type === 'bid_accepted');
    expect(bidMsg1.type).toBe('bid_accepted');
    if (bidMsg1.type === 'bid_accepted') {
      expect(bidMsg1.currentPrice).toBe(100);
    }

    // Bob outbids Alice at 110 -> Alice receives notification_created ('outbid')
    await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: { authorization: `Bearer ${bob.sessionToken}` },
      payload: { mode: 'manual', amount: 110 },
    });
    const outbidNotif = await clientA.nextMessage(
      (m) => m.type === 'notification_created',
    );
    expect(outbidNotif.type).toBe('notification_created');
    if (outbidNotif.type === 'notification_created') {
      expect(outbidNotif.notification.type).toBe('outbid');
    }

    // Scheduler closes lot -> both receive lot_closed, Bob receives 'won' notification
    const scheduler = new AuctionScheduler(db, lockManager, hub);
    await scheduler.closeExpiredLots(new Date(now + 10 * 60_000));

    const closedA = await clientA.nextMessage((m) => m.type === 'lot_closed');
    expect(closedA.type).toBe('lot_closed');
    if (closedA.type === 'lot_closed') {
      expect(closedA.settlementStatus).toBe('pending');
      expect(closedA.winningBid).toBe(110);
    }

    const wonNotif = await clientB.nextMessage(
      (m) => m.type === 'notification_created',
    );
    expect(wonNotif.type).toBe('notification_created');
    if (wonNotif.type === 'notification_created') {
      expect(wonNotif.notification.type).toBe('won');
    }

    clientA.ws.close();
    clientB.ws.close();
  });

  it('rejects cross-room subscribe_lot and prevents cross-room bid broadcasts', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Room A',
        code: 'WSA1',
        adminPin: 'pinA',
        roomCreationKey: ROOM_KEY,
      },
    });
    await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        title: 'Room B',
        code: 'WSB1',
        adminPin: 'pinB',
        roomCreationKey: ROOM_KEY,
      },
    });

    const sellerA = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSA1/join',
        payload: { nickname: 'SellerA' },
      })
    ).json();
    const bidderA = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSA1/join',
        payload: { nickname: 'BidderA' },
      })
    ).json();
    const intruderB = (
      await app.inject({
        method: 'POST',
        url: '/api/rooms/WSB1/join',
        payload: { nickname: 'IntruderB' },
      })
    ).json();

    const now = Date.now();
    const lotA = (
      await app.inject({
        method: 'POST',
        url: '/api/lots',
        headers: { authorization: `Bearer ${sellerA.sessionToken}` },
        payload: {
          title: 'Secret Room A Lot',
          startingPrice: 100,
          incrementMode: 'fixed',
          fixedIncrement: 5,
          startsAt: new Date(now - 60_000).toISOString(),
          endsAt: new Date(now + 600_000).toISOString(),
        },
      })
    ).json().lot;

    const clientB = await connectWs(`${wsBaseUrl}/ws?token=${intruderB.sessionToken}`);
    await clientB.nextMessage((m) => m.type === 'hello');

    // Intruder in Room B attempts to subscribe to Room A's lot
    clientB.ws.send(JSON.stringify({ type: 'subscribe_lot', lotId: lotA.id }));
    // Invalid WS payload must not crash hub
    clientB.ws.send('null');
    clientB.ws.send(JSON.stringify({ type: 'subscribe_room', roomCode: 123 }));

    // Bidder A places a valid bid on Lot A
    const bidRes = await app.inject({
      method: 'POST',
      url: `/api/lots/${lotA.id}/bids`,
      headers: { authorization: `Bearer ${bidderA.sessionToken}` },
      payload: { mode: 'manual', amount: 100 },
    });
    expect(bidRes.statusCode).toBe(201);

    // Intruder B must NOT receive lot_snapshot or bid_accepted from Room A
    await expect(
      Promise.race([
        clientB.nextMessage(
          (m) => m.type === 'lot_snapshot' || m.type === 'bid_accepted',
        ),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Timed out')), 250);
        }),
      ]),
    ).rejects.toThrow(/Timed out/);

    clientB.ws.close();
  });
});
