// server/jobs/scheduler.ts
// In-process background scheduler (D-005):
//   1. Startup catch-up sweep
//   2. 1-second Lot opening/closing sweep (skipping Lots with active/queued Bid locks)
//   3. 10-second ending_soon_10m watchlist alert sweep

import { randomUUID } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import { lots, notifications, participants, rooms, watchlist } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import type { LotLockManager } from '../lib/lock.ts';
import { buildLotSnapshotData } from '../services/lots.ts';
import { toNotificationItem } from '../services/notifications.ts';
import type { RealtimeBroadcaster } from '../ws/broadcaster.ts';

export class AuctionScheduler {
  private readonly db: DrizzleDb;
  private readonly lockManager: LotLockManager;
  private readonly broadcaster: RealtimeBroadcaster | null;
  private lifecycleTimer: NodeJS.Timeout | null = null;
  private alertTimer: NodeJS.Timeout | null = null;
  private runningLifecycle = false;
  private runningAlerts = false;

  constructor(
    db: DrizzleDb,
    lockManager: LotLockManager,
    broadcaster: RealtimeBroadcaster | null = null,
  ) {
    this.db = db;
    this.lockManager = lockManager;
    this.broadcaster = broadcaster;
  }

  async runStartupCatchUp(now = new Date()): Promise<void> {
    await this.openUpcomingLots(now);
    await this.closeExpiredLots(now);
    await this.sendEndingSoonAlerts(now);
  }

  start(): void {
    if (!this.lifecycleTimer) {
      this.lifecycleTimer = setInterval(() => {
        if (this.runningLifecycle) return;
        this.runningLifecycle = true;
        void Promise.all([this.openUpcomingLots(), this.closeExpiredLots()])
          .catch(() => {})
          .finally(() => {
            this.runningLifecycle = false;
          });
      }, 1_000);
      this.lifecycleTimer.unref();
    }

    if (!this.alertTimer) {
      this.alertTimer = setInterval(() => {
        if (this.runningAlerts) return;
        this.runningAlerts = true;
        void this.sendEndingSoonAlerts()
          .catch(() => {})
          .finally(() => {
            this.runningAlerts = false;
          });
      }, 10_000);
      this.alertTimer.unref();
    }
  }

  stop(): void {
    if (this.lifecycleTimer) {
      clearInterval(this.lifecycleTimer);
      this.lifecycleTimer = null;
    }
    if (this.alertTimer) {
      clearInterval(this.alertTimer);
      this.alertTimer = null;
    }
  }

  async openUpcomingLots(now = new Date()): Promise<string[]> {
    const dueLots = await this.db
      .select({ id: lots.id })
      .from(lots)
      .where(and(eq(lots.status, 'upcoming'), lte(lots.startsAt, now)));

    const openedIds: string[] = [];
    for (const row of dueLots) {
      const updated = await this.db
        .update(lots)
        .set({ status: 'live' })
        .where(and(eq(lots.id, row.id), eq(lots.status, 'upcoming')))
        .returning({ id: lots.id });

      if (updated.length > 0) {
        openedIds.push(row.id);
        if (this.broadcaster) {
          const snapshot = await buildLotSnapshotData(this.db, row.id, null);
          this.broadcaster.broadcastLotSnapshot(
            snapshot.roomCode,
            snapshot.lot,
            snapshot.bids,
          );
        }
      }
    }
    return openedIds;
  }

  async closeExpiredLots(now = new Date()): Promise<string[]> {
    const expired = await this.db
      .select({ id: lots.id })
      .from(lots)
      .where(and(eq(lots.status, 'live'), lte(lots.endsAt, now)));

    const closedIds: string[] = [];

    for (const candidate of expired) {
      // D-005: Never close a Lot while any Bid lock is active or queued.
      if (this.lockManager.hasActiveOrQueued(candidate.id)) {
        continue;
      }

      const outcome = await this.lockManager.runExclusive(
        candidate.id,
        async () => {
          return this.db.transaction(async (tx) => {
            const [lot] = await tx
              .select()
              .from(lots)
              .where(eq(lots.id, candidate.id))
              .for('update');

            if (!lot || lot.status !== 'live' || lot.endsAt > now) {
              return null;
            }

            const settlementStatus: 'pending' | 'unsold' =
              lot.winningBidderId !== null ? 'pending' : 'unsold';

            await tx
              .update(lots)
              .set({ status: 'closed', settlementStatus })
              .where(eq(lots.id, lot.id));

            const [roomRow] = await tx
              .select({ code: rooms.code })
              .from(rooms)
              .where(eq(rooms.id, lot.roomId))
              .limit(1);

            let winningBidderLabel: string | null = null;
            let wonNotification: typeof notifications.$inferSelect | null =
              null;

            if (lot.winningBidderId !== null) {
              const [winner] = await tx
                .select({ anonLabel: participants.anonLabel })
                .from(participants)
                .where(eq(participants.id, lot.winningBidderId))
                .limit(1);
              winningBidderLabel = winner?.anonLabel ?? null;

              const [notif] = await tx
                .insert(notifications)
                .values({
                  id: randomUUID(),
                  participantId: lot.winningBidderId,
                  lotId: lot.id,
                  type: 'won',
                  message: `You won "${lot.title}" for ${lot.currentPrice} Tokens!`,
                })
                .returning();
              wonNotification = notif ?? null;
            }

            return {
              lotId: lot.id,
              roomCode: roomRow?.code ?? '',
              settlementStatus,
              winningBid:
                lot.winningBidderId !== null ? lot.currentPrice : null,
              winningBidderId: lot.winningBidderId,
              winningBidderLabel,
              wonNotification,
            };
          });
        },
      );

      if (outcome) {
        closedIds.push(outcome.lotId);
        if (this.broadcaster) {
          this.broadcaster.broadcastLotClosed(outcome.roomCode, {
            lotId: outcome.lotId,
            status: 'closed',
            settlementStatus: outcome.settlementStatus,
            winningBid: outcome.winningBid,
            winningBidderLabel: outcome.winningBidderLabel,
          });
          if (outcome.winningBidderId && outcome.wonNotification) {
            this.broadcaster.sendNotificationCreated(
              outcome.winningBidderId,
              toNotificationItem(outcome.wonNotification),
            );
          }
        }
      }
    }

    return closedIds;
  }

  async sendEndingSoonAlerts(now = new Date()): Promise<number> {
    const tenMinFromNow = new Date(now.getTime() + 10 * 60_000);

    const rows = await this.db
      .select({
        participantId: watchlist.participantId,
        lotId: watchlist.lotId,
        lotTitle: lots.title,
      })
      .from(watchlist)
      .innerJoin(lots, eq(watchlist.lotId, lots.id))
      .where(
        and(
          eq(lots.status, 'live'),
          eq(watchlist.endingSoonNotified, false),
          gt(lots.endsAt, now),
          lte(lots.endsAt, tenMinFromNow),
        ),
      );

    let sent = 0;
    for (const row of rows) {
      const notif = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(watchlist)
          .set({ endingSoonNotified: true })
          .where(
            and(
              eq(watchlist.participantId, row.participantId),
              eq(watchlist.lotId, row.lotId),
              eq(watchlist.endingSoonNotified, false),
            ),
          )
          .returning({ lotId: watchlist.lotId });

        if (updated.length === 0) return null;

        const [inserted] = await tx
          .insert(notifications)
          .values({
            id: randomUUID(),
            participantId: row.participantId,
            lotId: row.lotId,
            type: 'ending_soon_10m',
            message: `"${row.lotTitle}" is ending in under 10 minutes!`,
          })
          .returning();

        return inserted ?? null;
      });

      if (notif) {
        sent++;
        this.broadcaster?.sendNotificationCreated(
          row.participantId,
          toNotificationItem(notif),
        );
      }
    }

    return sent;
  }
}
