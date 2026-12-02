// server/ws/hub.ts
// WebSocket Real-Time Hub implementing C-002 (D-003).

import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AnonBid,
  LotDetail,
  NotificationItem,
  WsClientMessage,
  WsServerMessage,
} from '../../shared/types.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import { buildLotSnapshotData } from '../services/lots.ts';
import { authenticateToken } from '../services/rooms.ts';
import type { RealtimeBroadcaster } from './broadcaster.ts';

interface ClientMeta {
  ws: WebSocket;
  participantId: string;
  isAdmin: boolean;
  roomCode: string;
  lotIds: Set<string>;
  isAlive: boolean;
}

export class RealtimeHub implements RealtimeBroadcaster {
  private readonly db: DrizzleDb;
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly clients = new Map<WebSocket, ClientMeta>();
  private readonly roomSubscribers = new Map<string, Set<ClientMeta>>();
  private readonly lotSubscribers = new Map<string, Set<ClientMeta>>();
  private readonly participantSockets = new Map<string, Set<ClientMeta>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private attachedServer: HttpServer | null = null;
  private upgradeListener:
    | ((req: IncomingMessage, socket: Duplex, head: Buffer) => void)
    | null = null;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  attach(httpServer: HttpServer): void {
    this.attachedServer = httpServer;
    this.upgradeListener = (req, socket, head) => {
      void this.handleUpgrade(req, socket, head);
    };
    httpServer.on('upgrade', this.upgradeListener);

    // 25s server ping/pong heartbeat (C-002)
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients.values()) {
        if (!client.isAlive) {
          client.ws.terminate();
          this.removeClient(client);
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref();
  }

  private async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const token = url.searchParams.get('token') ?? '';
      const auth = await authenticateToken(this.db, token);

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.registerClient(ws, {
          participantId: auth.participant.id,
          isAdmin: auth.participant.isAdmin,
          roomCode: auth.room.code,
        });
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.statusCode : 401;
      const reason = status === 403 ? 'Forbidden' : 'Unauthorized';
      socket.write(`HTTP/1.1 ${status} ${reason}\r\n\r\n`);
      socket.destroy();
    }
  }

  private registerClient(
    ws: WebSocket,
    info: { participantId: string; isAdmin: boolean; roomCode: string },
  ): void {
    const meta: ClientMeta = {
      ws,
      participantId: info.participantId,
      isAdmin: info.isAdmin,
      roomCode: info.roomCode,
      lotIds: new Set(),
      isAlive: true,
    };

    this.clients.set(ws, meta);
    this.addToMapSet(this.roomSubscribers, info.roomCode, meta);
    this.addToMapSet(this.participantSockets, info.participantId, meta);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      void this.handleMessage(meta, raw.toString());
    });

    ws.on('close', () => {
      this.removeClient(meta);
    });

    ws.on('error', () => {
      this.removeClient(meta);
    });

    this.send(ws, {
      type: 'hello',
      serverNow: new Date().toISOString(),
      participantId: info.participantId,
      roomCode: info.roomCode,
    });
  }

  private async handleMessage(meta: ClientMeta, raw: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return;
    }
    const msg = parsed as Record<string, unknown>;
    if (typeof msg['type'] !== 'string') {
      return;
    }

    switch (msg['type']) {
      case 'clock_ping': {
        const clientSentAt = msg['clientSentAt'];
        if (typeof clientSentAt !== 'number' || !Number.isFinite(clientSentAt)) {
          return;
        }
        this.send(meta.ws, {
          type: 'clock_pong',
          clientSentAt,
          serverNow: new Date().toISOString(),
        });
        break;
      }
      case 'subscribe_room': {
        const roomCode = msg['roomCode'];
        if (typeof roomCode !== 'string') {
          return;
        }
        const code = roomCode.trim().toUpperCase();
        if (code === meta.roomCode) {
          this.addToMapSet(this.roomSubscribers, code, meta);
        }
        break;
      }
      case 'subscribe_lot': {
        const lotId = msg['lotId'];
        if (typeof lotId !== 'string' || lotId.trim().length === 0) {
          return;
        }
        try {
          const snapshot = await buildLotSnapshotData(
            this.db,
            lotId,
            meta.participantId,
            meta.isAdmin,
          );
          if (snapshot.roomCode !== meta.roomCode) {
            return;
          }
          meta.lotIds.add(lotId);
          this.addToMapSet(this.lotSubscribers, lotId, meta);
          this.send(meta.ws, {
            type: 'lot_snapshot',
            serverNow: new Date().toISOString(),
            lot: snapshot.lot,
            bids: snapshot.bids,
          });
        } catch {
          // Lot not found or inaccessible; ignore silently.
        }
        break;
      }
      case 'unsubscribe_lot': {
        const lotId = msg['lotId'];
        if (typeof lotId !== 'string') {
          return;
        }
        meta.lotIds.delete(lotId);
        this.lotSubscribers.get(lotId)?.delete(meta);
        break;
      }
    }
  }

  broadcastLotSnapshot(
    roomCode: string,
    lot: LotDetail,
    bids: AnonBid[],
  ): void {
    const payload: WsServerMessage = {
      type: 'lot_snapshot',
      serverNow: new Date().toISOString(),
      lot,
      bids,
    };
    this.broadcastToLotAndRoom(roomCode, lot.id, payload);
  }

  broadcastBidAccepted(
    roomCode: string,
    payload: {
      lotId: string;
      currentPrice: number;
      nextMinBid: number;
      leadingBidderLabel: string | null;
      endsAt: string;
      antiSnipingExtendedBy: number;
      latestBids: AnonBid[];
    },
  ): void {
    const msg: WsServerMessage = {
      type: 'bid_accepted',
      serverNow: new Date().toISOString(),
      ...payload,
    };
    this.broadcastToLotAndRoom(roomCode, payload.lotId, msg);
  }

  broadcastLotClosed(
    roomCode: string,
    payload: {
      lotId: string;
      status: 'closed';
      settlementStatus: 'pending' | 'unsold';
      winningBid: number | null;
      winningBidderLabel: string | null;
    },
  ): void {
    const msg: WsServerMessage = {
      type: 'lot_closed',
      serverNow: new Date().toISOString(),
      ...payload,
    };
    this.broadcastToLotAndRoom(roomCode, payload.lotId, msg);
  }

  sendNotificationCreated(
    participantId: string,
    notification: NotificationItem,
  ): void {
    const sockets = this.participantSockets.get(participantId);
    if (!sockets) return;
    const msg: WsServerMessage = {
      type: 'notification_created',
      serverNow: new Date().toISOString(),
      notification,
    };
    for (const client of sockets) {
      this.send(client.ws, msg);
    }
  }

  private broadcastToLotAndRoom(
    roomCode: string,
    lotId: string,
    msg: WsServerMessage,
  ): void {
    const targets = new Set<ClientMeta>();
    for (const c of this.roomSubscribers.get(roomCode) ?? []) targets.add(c);
    for (const c of this.lotSubscribers.get(lotId) ?? []) targets.add(c);
    for (const c of targets) {
      this.send(c.ws, msg);
    }
  }

  private send(ws: WebSocket, msg: WsServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  disconnectParticipant(participantId: string): void {
    const sockets = this.participantSockets.get(participantId);
    if (!sockets) return;
    for (const meta of [...sockets]) {
      this.removeClient(meta);
      if (
        meta.ws.readyState === WebSocket.OPEN ||
        meta.ws.readyState === WebSocket.CONNECTING
      ) {
        meta.ws.close(4003, 'Participant banned');
      }
    }
  }

  private addToMapSet<K>(
    map: Map<K, Set<ClientMeta>>,
    key: K,
    meta: ClientMeta,
  ): void {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(meta);
  }

  private removeClient(meta: ClientMeta): void {
    this.clients.delete(meta.ws);
    this.roomSubscribers.get(meta.roomCode)?.delete(meta);
    this.participantSockets.get(meta.participantId)?.delete(meta);
    for (const lotId of meta.lotIds) {
      this.lotSubscribers.get(lotId)?.delete(meta);
    }
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.attachedServer && this.upgradeListener) {
      this.attachedServer.off('upgrade', this.upgradeListener);
      this.upgradeListener = null;
      this.attachedServer = null;
    }
    for (const client of this.clients.values()) {
      client.ws.terminate();
    }
    this.clients.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
