// server/routes/bids.ts
// Bidding endpoint wired to placeBid + real-time WS broadcasts (C-001, C-002, D-004).

import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { BidError, BidMode } from '../../shared/bidding.ts';
import { requireAuth } from '../app.ts';
import { notifications } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import type { LotLockManager } from '../lib/lock.ts';
import { placeBid } from '../services/bidding.ts';
import { buildLotSnapshotData } from '../services/lots.ts';
import { toNotificationItem } from '../services/notifications.ts';
import type { RealtimeBroadcaster } from '../ws/broadcaster.ts';

function isBidError(err: unknown): err is BidError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    'httpStatus' in err &&
    'message' in err
  );
}

export function registerBidRoutes(
  app: FastifyInstance,
  db: DrizzleDb,
  lockManager: LotLockManager,
  broadcaster: RealtimeBroadcaster | null,
): void {
  app.post<{
    Params: { id: string };
    Body: { mode: BidMode; amount: number };
  }>('/api/lots/:id/bids', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const { mode, amount } = req.body;

    if (mode !== 'manual' && mode !== 'proxy') {
      throw new HttpError(
        400,
        'INVALID_MODE',
        'Bid mode must be "manual" or "proxy".',
      );
    }

    try {
      const result = await placeBid(db, lockManager, {
        lotId: req.params.id,
        bidderId: auth.participant.id,
        mode,
        amount,
      });

      const snapshot = await buildLotSnapshotData(
        db,
        req.params.id,
        auth.participant.id,
        auth.participant.isAdmin,
      );

      if (broadcaster && result.insertedBids.length > 0) {
        broadcaster.broadcastBidAccepted(snapshot.roomCode, {
          lotId: req.params.id,
          currentPrice: result.currentPrice,
          nextMinBid: snapshot.lot.nextMinBid,
          leadingBidderLabel: snapshot.lot.leadingBidderLabel,
          endsAt: result.endsAt.toISOString(),
          antiSnipingExtendedBy: result.extendedByMinutes,
          latestBids: snapshot.bids.slice(0, 10),
        });
      }

      if (broadcaster && result.outbidParticipantId) {
        const [notif] = await db
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.participantId, result.outbidParticipantId),
              eq(notifications.lotId, req.params.id),
              eq(notifications.type, 'outbid'),
            ),
          )
          .orderBy(desc(notifications.createdAt))
          .limit(1);

        if (notif) {
          broadcaster.sendNotificationCreated(
            result.outbidParticipantId,
            toNotificationItem(notif),
          );
        }
      }

      return reply.status(201).send({
        lot: snapshot.lot,
        acceptedBids: result.insertedBids,
        extendedByMinutes: result.extendedByMinutes,
      });
    } catch (err) {
      if (isBidError(err)) {
        return reply.status(err.httpStatus).send({
          error: err.code,
          message: err.message,
        });
      }
      throw err;
    }
  });
}
