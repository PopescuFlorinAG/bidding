// server/services/moderation.ts
// Admin participant moderation and D-009 deterministic bid-replay engine.

import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { ParticipantPublic } from '../../shared/types.ts';
import { bids, lots, participants, proxyBids } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import type { LotLockManager } from '../lib/lock.ts';
import type { RealtimeBroadcaster } from '../ws/broadcaster.ts';
import { evaluateBidEvent, type ProxySnapshot } from './bidding.ts';
import { buildLotSnapshotData } from './lots.ts';
import { toParticipantPublic } from './rooms.ts';

export async function listRoomParticipants(
  db: DrizzleDb,
  admin: { roomId: string; isAdmin: boolean },
): Promise<ParticipantPublic[]> {
  if (!admin.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access required.');
  }

  const rows = await db
    .select()
    .from(participants)
    .where(eq(participants.roomId, admin.roomId))
    .orderBy(asc(participants.createdAt));

  return rows.map((p) => toParticipantPublic(p, true));
}

/**
 * D-009: Bans a participant, voids their active Bids/ProxyBids on live Lots,
 * and deterministically replays surviving non-voided Bids in sequence_no order
 * to recalculate current_price and winning_bidder_id.
 */
export async function banParticipantAndReplay(
  db: DrizzleDb,
  lockManager: LotLockManager,
  broadcaster: RealtimeBroadcaster | null,
  admin: { id: string; roomId: string; isAdmin: boolean },
  targetParticipantId: string,
): Promise<{
  participant: ParticipantPublic;
  affectedLotIds: string[];
}> {
  if (!admin.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access required.');
  }
  if (targetParticipantId === admin.id) {
    throw new HttpError(400, 'CANNOT_BAN_SELF', 'Admin cannot ban themselves.');
  }

  const [target] = await db
    .select()
    .from(participants)
    .where(eq(participants.id, targetParticipantId))
    .limit(1);

  if (!target || target.roomId !== admin.roomId) {
    throw new HttpError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found.');
  }

  // Mark participant banned immediately so new bids are rejected.
  const [updatedParticipant] = await db
    .update(participants)
    .set({ isBanned: true })
    .where(eq(participants.id, targetParticipantId))
    .returning();

  broadcaster?.disconnectParticipant?.(targetParticipantId);

  // Find all live lots in this room where target participated or leads.
  const bidLotRows = await db
    .selectDistinct({ lotId: bids.lotId })
    .from(bids)
    .innerJoin(lots, eq(bids.lotId, lots.id))
    .where(
      and(
        eq(lots.roomId, admin.roomId),
        eq(lots.status, 'live'),
        eq(bids.bidderId, targetParticipantId),
        eq(bids.isVoided, false),
      ),
    );

  const proxyLotRows = await db
    .selectDistinct({ lotId: proxyBids.lotId })
    .from(proxyBids)
    .innerJoin(lots, eq(proxyBids.lotId, lots.id))
    .where(
      and(
        eq(lots.roomId, admin.roomId),
        eq(lots.status, 'live'),
        eq(proxyBids.bidderId, targetParticipantId),
        eq(proxyBids.isActive, true),
      ),
    );

  const leaderLotRows = await db
    .select({ id: lots.id })
    .from(lots)
    .where(
      and(
        eq(lots.roomId, admin.roomId),
        eq(lots.status, 'live'),
        eq(lots.winningBidderId, targetParticipantId),
      ),
    );

  const affectedLotIds = Array.from(
    new Set([
      ...bidLotRows.map((r) => r.lotId),
      ...proxyLotRows.map((r) => r.lotId),
      ...leaderLotRows.map((r) => r.id),
    ]),
  );

  for (const lotId of affectedLotIds) {
    await lockManager.runExclusive(lotId, async () => {
      await db.transaction(async (tx) => {
        const [lot] = await tx
          .select()
          .from(lots)
          .where(eq(lots.id, lotId))
          .for('update');

        if (!lot || lot.status !== 'live') return;

        // 1. Void all bids from the banned participant on this lot.
        await tx
          .update(bids)
          .set({ isVoided: true })
          .where(
            and(
              eq(bids.lotId, lotId),
              eq(bids.bidderId, targetParticipantId),
            ),
          );

        // 2. Deactivate banned participant's proxy on this lot.
        await tx
          .update(proxyBids)
          .set({ isActive: false, updatedAt: new Date() })
          .where(
            and(
              eq(proxyBids.lotId, lotId),
              eq(proxyBids.bidderId, targetParticipantId),
            ),
          );

        // 3. Void all prior auto-proxy bids on this lot so they are cleanly recomputed.
        await tx
          .update(bids)
          .set({ isVoided: true })
          .where(and(eq(bids.lotId, lotId), eq(bids.isAutoProxy, true)));

        // 4. Load all remaining non-voided human-initiated bids in sequence order.
        const survivingHumanBids = await tx
          .select()
          .from(bids)
          .where(
            and(
              eq(bids.lotId, lotId),
              eq(bids.isVoided, false),
              eq(bids.isAutoProxy, false),
            ),
          )
          .orderBy(asc(bids.sequenceNo));

        // Load max sequence_no on this lot so any new auto-proxy rows never collide.
        const allBidSeqs = await tx
          .select({ sequenceNo: bids.sequenceNo })
          .from(bids)
          .where(eq(bids.lotId, lotId));
        let nextSeq =
          allBidSeqs.reduce((m, r) => Math.max(m, r.sequenceNo), 0) + 1;

        // Load existing proxy_bids for non-banned participants (captures silent proxy raises).
        const existingProxies = await tx
          .select()
          .from(proxyBids)
          .where(eq(proxyBids.lotId, lotId));
        const savedProxyMaxByBidder = new Map<string, number>();
        for (const p of existingProxies) {
          if (p.bidderId !== targetParticipantId && p.isActive) {
            savedProxyMaxByBidder.set(p.bidderId, p.maxAmount);
          }
        }

        // Track last proxy bid seq per bidder so we apply silent ceiling raises on their latest proxy.
        const latestProxySeqByBidder = new Map<string, number>();
        for (const b of survivingHumanBids) {
          if (b.submittedMaxAmount !== null) {
            latestProxySeqByBidder.set(b.bidderId, b.sequenceNo);
          }
        }

        // 5. Replay deterministically from startingPrice / null leader.
        let currentPrice = lot.startingPrice;
        let winningBidderId: string | null = null;
        const activeProxies = new Map<string, ProxySnapshot>();

        for (const b of survivingHumanBids) {
          const isProxy = b.submittedMaxAmount !== null;
          let effectiveAmount = isProxy ? b.submittedMaxAmount! : b.amount;

          if (
            isProxy &&
            b.sequenceNo === latestProxySeqByBidder.get(b.bidderId)
          ) {
            const savedMax = savedProxyMaxByBidder.get(b.bidderId);
            if (savedMax !== undefined && savedMax > effectiveAmount) {
              effectiveAmount = savedMax;
            }
          }

          const leaderProxy =
            winningBidderId !== null
              ? (activeProxies.get(winningBidderId) ?? null)
              : null;
          const challengerProxy = activeProxies.get(b.bidderId) ?? null;

          try {
            const res = evaluateBidEvent({
              lot: {
                id: lot.id,
                status: 'live',
                sellerId: lot.sellerId,
                startingPrice: lot.startingPrice,
                currentPrice,
                winningBidderId,
                incrementMode: lot.incrementMode,
                fixedIncrement: lot.fixedIncrement,
                antiSnipingMinutes: 0, // Replay does not re-extend endsAt
                endsAt: lot.endsAt,
              },
              leaderProxy,
              challengerProxy,
              nextSeq,
              mode: isProxy ? 'proxy' : 'manual',
              bidderId: b.bidderId,
              amount: effectiveAmount,
              receivedAt: b.createdAt,
            });

            // Update the surviving human bid row's landed amount if it changed.
            const replayedHuman = res.insertedBids.find((r) => !r.isAutoProxy);
            if (replayedHuman && replayedHuman.amount !== b.amount) {
              await tx
                .update(bids)
                .set({ amount: replayedHuman.amount })
                .where(eq(bids.id, b.id));
            }

            // Insert any newly needed auto-proxy rows.
            const autoRows = res.insertedBids.filter((r) => r.isAutoProxy);
            if (autoRows.length > 0) {
              await tx.insert(bids).values(
                autoRows.map((r) => ({
                  id: r.id,
                  lotId,
                  bidderId: r.bidderId,
                  amount: r.amount,
                  submittedMaxAmount: null,
                  isAutoProxy: true,
                  isVoided: false,
                  sequenceNo: nextSeq++,
                })),
              );
            }

            if (res.deactivateLeaderProxy && leaderProxy) {
              activeProxies.delete(leaderProxy.bidderId);
            }
            if (res.upsertChallengerProxy) {
              activeProxies.set(res.upsertChallengerProxy.bidderId, {
                bidderId: res.upsertChallengerProxy.bidderId,
                maxAmount: res.upsertChallengerProxy.maxAmount,
              });
            }

            currentPrice = res.newCurrentPrice;
            winningBidderId = res.newWinningBidderId;
          } catch {
            // If a surviving bid cannot be validly replayed, void it cleanly.
            await tx
              .update(bids)
              .set({ isVoided: true })
              .where(eq(bids.id, b.id));
          }
        }

        // 6. Sync proxy_bids active state on this lot.
        await tx
          .update(proxyBids)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(proxyBids.lotId, lotId));

        for (const [bidderId, prox] of activeProxies.entries()) {
          await tx
            .update(proxyBids)
            .set({
              maxAmount: prox.maxAmount,
              isActive: true,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(proxyBids.lotId, lotId),
                eq(proxyBids.bidderId, bidderId),
              ),
            );
        }

        // 7. Update lot price and leader.
        await tx
          .update(lots)
          .set({
            currentPrice,
            winningBidderId,
          })
          .where(eq(lots.id, lotId));
      });
    });

    if (broadcaster) {
      const snapshot = await buildLotSnapshotData(db, lotId, null, false);
      broadcaster.broadcastLotSnapshot(
        snapshot.roomCode,
        snapshot.lot,
        snapshot.bids,
      );
    }
  }

  return {
    participant: toParticipantPublic(updatedParticipant!, true),
    affectedLotIds,
  };
}

export async function unbanParticipant(
  db: DrizzleDb,
  admin: { id: string; roomId: string; isAdmin: boolean },
  targetParticipantId: string,
): Promise<ParticipantPublic> {
  if (!admin.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access required.');
  }

  const [target] = await db
    .select()
    .from(participants)
    .where(eq(participants.id, targetParticipantId))
    .limit(1);

  if (!target || target.roomId !== admin.roomId) {
    throw new HttpError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found.');
  }

  const [updated] = await db
    .update(participants)
    .set({ isBanned: false })
    .where(eq(participants.id, targetParticipantId))
    .returning();

  return toParticipantPublic(updated!, true);
}
