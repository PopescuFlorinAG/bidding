// server/services/bidding.ts
// Core bidding engine: proxy evaluation, anti-sniping extension, D-004 / D-008 enforcement.
//
// Exports:
//   evaluateBidEvent(params) → pure state-transition function (fully testable, no DB)
//   placeBid(db, lockManager, input) → transactional wrapper (acquires lock + FOR UPDATE)

import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import {
  getMinIncrement,
  getRequiredMinBid,
} from '../../shared/increment.ts';
import type { IncrementMode } from '../../shared/increment.ts';
import type {
  BidError,
  BidMode,
  BidOutcome,
  PlaceBidInput,
  PlaceBidResult,
  RecordedBidRow,
} from '../../shared/bidding.ts';
import type { DrizzleDb } from '../db/types.ts';
import { bids, lots, notifications, participants, proxyBids } from '../db/schema.ts';
import type { LotLockManager } from '../lib/lock.ts';

// ---------------------------------------------------------------------------
// Internal pure evaluation types
// ---------------------------------------------------------------------------

export interface LotSnapshot {
  id: string;
  status: 'upcoming' | 'live' | 'closed' | 'cancelled';
  sellerId: string;
  startingPrice: number;
  currentPrice: number;
  winningBidderId: string | null;
  incrementMode: IncrementMode;
  fixedIncrement: number;
  antiSnipingMinutes: number;
  endsAt: Date;
}

export interface ProxySnapshot {
  bidderId: string;
  maxAmount: number;
}

export interface EvaluateParams {
  lot: LotSnapshot;
  /** Active proxy for the current leader, or null if leader placed manual only. */
  leaderProxy: ProxySnapshot | null;
  /** Incoming bidder's existing active proxy, or null. */
  challengerProxy: ProxySnapshot | null;
  /** Next available sequence number. */
  nextSeq: number;
  mode: BidMode;
  bidderId: string;
  amount: number;
  /** Timestamp used for anti-sniping window check. */
  receivedAt: Date;
}

export interface BidEventRow {
  id: string;
  lotId: string;
  bidderId: string;
  amount: number;
  submittedMaxAmount: number | null;
  isAutoProxy: boolean;
  sequenceNo: number;
}

export interface EvaluateResult {
  outcome: BidOutcome;
  newCurrentPrice: number;
  newWinningBidderId: string | null;
  newEndsAt: Date;
  extendedByMinutes: number;
  insertedBids: BidEventRow[];
  /** Upsert proxy_bids for bidderId (null = no upsert needed). */
  upsertChallengerProxy: { bidderId: string; maxAmount: number } | null;
  /** Set to false when the leader's proxy is exhausted and they lose lead. */
  deactivateLeaderProxy: boolean;
  /** Set when the previously leading Bidder is displaced → persist 'outbid' notification. */
  outbidParticipantId: string | null;
}

// ---------------------------------------------------------------------------
// Pure state-transition evaluator
// ---------------------------------------------------------------------------

/**
 * Evaluates a submitted bid event without touching the database.
 * All database reads happen before calling this; all writes come from the result.
 *
 * Returns EvaluateResult or throws a BidError (plain object, not Error subclass)
 * which placeBid maps to the appropriate HTTP status.
 */
export function evaluateBidEvent(p: EvaluateParams): EvaluateResult {
  const {
    lot,
    leaderProxy,
    challengerProxy,
    nextSeq,
    mode,
    bidderId,
    amount,
    receivedAt,
  } = p;

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  const makeRow = (
    rowBidderId: string,
    rowAmount: number,
    submittedMaxAmount: number | null,
    isAutoProxy: boolean,
    seq: number,
  ): BidEventRow => ({
    id: randomUUID(),
    lotId: lot.id,
    bidderId: rowBidderId,
    amount: rowAmount,
    submittedMaxAmount,
    isAutoProxy,
    sequenceNo: seq,
  });

  const applyAntiSnipe = (currentEndsAt: Date): { endsAt: Date; extendedBy: number } => {
    const N = lot.antiSnipingMinutes;
    if (N <= 0) return { endsAt: currentEndsAt, extendedBy: 0 };
    const msRemaining = currentEndsAt.getTime() - receivedAt.getTime();
    if (msRemaining > 0 && msRemaining <= N * 60_000) {
      const extended = new Date(currentEndsAt.getTime() + N * 60_000);
      return { endsAt: extended, extendedBy: N };
    }
    return { endsAt: currentEndsAt, extendedBy: 0 };
  };

  // -------------------------------------------------------------------------
  // Case A: No bids yet — opening bid
  // -------------------------------------------------------------------------
  if (lot.winningBidderId === null) {
    const isProxy = mode === 'proxy';

    // Proxy opening: price is always startingPrice regardless of max ceiling.
    // Manual opening: amount must be >= startingPrice.
    if (!isProxy && amount < lot.startingPrice) {
      throw {
        code: 'AMOUNT_BELOW_MINIMUM',
        message: `Opening Bid must be at least ${lot.startingPrice} Tokens (the starting price).`,
        httpStatus: 400,
      } satisfies BidError;
    }

    const openingPrice = lot.startingPrice;
    const submittedMax = isProxy ? amount : null;

    const row = makeRow(bidderId, openingPrice, submittedMax, false, nextSeq);
    const { endsAt, extendedBy } = applyAntiSnipe(lot.endsAt);

    return {
      outcome: 'opened',
      newCurrentPrice: openingPrice,
      newWinningBidderId: bidderId,
      newEndsAt: endsAt,
      extendedByMinutes: extendedBy,
      insertedBids: [row],
      upsertChallengerProxy: isProxy ? { bidderId, maxAmount: amount } : null,
      deactivateLeaderProxy: false,
      outbidParticipantId: null,
    };
  }

  // -------------------------------------------------------------------------
  // Case B: Bidder is already the leader
  // -------------------------------------------------------------------------
  if (bidderId === lot.winningBidderId) {
    if (mode === 'manual') {
      throw {
        code: 'LEADER_MANUAL_BID_BLOCKED',
        message:
          'You are already the leading Bidder. Raise your Proxy Bid max instead of placing a Manual Bid.',
        httpStatus: 409,
      } satisfies BidError;
    }

    // Proxy ceiling raise (D-008): silent when already leading.
    // Cannot lower below currentPrice.
    if (amount < lot.currentPrice) {
      throw {
        code: 'PROXY_LOWER_THAN_CURRENT_PRICE',
        message: `Proxy Bid ceiling cannot be below the current price (${lot.currentPrice} Tokens).`,
        httpStatus: 400,
      } satisfies BidError;
    }

    // Silent raise: no bid row, no price change, no anti-sniping, no notification.
    return {
      outcome: 'proxy_raised',
      newCurrentPrice: lot.currentPrice,
      newWinningBidderId: lot.winningBidderId,
      newEndsAt: lot.endsAt,
      extendedByMinutes: 0,
      insertedBids: [],
      upsertChallengerProxy: { bidderId, maxAmount: amount },
      deactivateLeaderProxy: false,
      outbidParticipantId: null,
    };
  }

  // -------------------------------------------------------------------------
  // Case C: Competing against existing leader
  // -------------------------------------------------------------------------

  // The effective max for the incoming bidder.
  // - proxy mode: amount is the ceiling.
  // - manual mode: amount acts as a one-shot max (no recurring ceiling).
  const effectiveMaxB = amount;

  // The effective max for the current leader.
  // - If leader has an active proxy: use it.
  // - If leader placed manual only: their ceiling is the current price.
  const effectiveMaxA = leaderProxy !== null ? leaderProxy.maxAmount : lot.currentPrice;

  const leaderBidderId = lot.winningBidderId!;
  const submittedMaxB = mode === 'proxy' ? amount : null;

  // Minimum bid required for B to participate.
  // Enforce currentPrice + minIncrement, except for an opening-price proxy tie
  // (currentPrice === startingPrice && mode === 'proxy' && amount === startingPrice).
  const reqMin = getRequiredMinBid({
    startingPrice: lot.startingPrice,
    currentPrice: lot.currentPrice,
    hasActiveBids: true,
    incrementMode: lot.incrementMode,
    fixedIncrement: lot.fixedIncrement,
  });

  const isOpeningPriceProxyTie =
    mode === 'proxy' &&
    lot.currentPrice === lot.startingPrice &&
    amount === lot.startingPrice;

  if (amount < reqMin && !isOpeningPriceProxyTie) {
    throw {
      code: 'AMOUNT_BELOW_MINIMUM',
      message: `Bid must be at least ${reqMin} Tokens (current ${lot.currentPrice} + ${reqMin - lot.currentPrice} tier/fixed increment).`,
      httpStatus: 400,
    } satisfies BidError;
  }

  let seq = nextSeq;
  const rows: BidEventRow[] = [];

  // -------------------------------------------------------------------------
  // Case C1: B ≤ A's ceiling — A keeps the lead
  // -------------------------------------------------------------------------
  if (effectiveMaxB <= effectiveMaxA) {
    // Insert B's challenger bid at effectiveMaxB (the amount they submitted).
    rows.push(makeRow(bidderId, effectiveMaxB, submittedMaxB, false, seq++));

    // A may need to advance their auto-bid if B raised the floor above currentPrice.
    if (lot.currentPrice < effectiveMaxB) {
      // A's auto-bid target:
      //   - Tie (B === A): A bids exactly A's max (keeps lead at same price as B).
      //   - B < A: A bids min(A.max, B + minIncrement(B)).
      let aAutoTarget: number;
      if (effectiveMaxB === effectiveMaxA) {
        // Tie: A arrived first → A leads at their shared ceiling.
        aAutoTarget = effectiveMaxA;
      } else {
        const incAtB = getMinIncrement(
          lot.incrementMode,
          lot.fixedIncrement,
          effectiveMaxB,
        );
        aAutoTarget = Math.min(effectiveMaxA, effectiveMaxB + incAtB);
      }
      rows.push(makeRow(leaderBidderId, aAutoTarget, null, true, seq++));

      const { endsAt, extendedBy } = applyAntiSnipe(lot.endsAt);
      return {
        outcome: 'outbid_by_proxy',
        newCurrentPrice: aAutoTarget,
        newWinningBidderId: leaderBidderId,
        newEndsAt: endsAt,
        extendedByMinutes: extendedBy,
        insertedBids: rows,
        upsertChallengerProxy: null, // B lost to A's proxy, so B has no active proxy
        deactivateLeaderProxy: false,
        outbidParticipantId: null, // B never led, so no outbid notification for A
      };
    }

    // B's amount didn't exceed currentPrice — this means B bid exactly at currentPrice
    // which is only possible if reqMin === currentPrice (no active proxy above it).
    // A still leads; no auto-bid needed. This path is rare but valid.
    const { endsAt, extendedBy } = applyAntiSnipe(lot.endsAt);
    return {
      outcome: 'outbid_by_proxy',
      newCurrentPrice: lot.currentPrice,
      newWinningBidderId: leaderBidderId,
      newEndsAt: endsAt,
      extendedByMinutes: extendedBy,
      insertedBids: rows,
      upsertChallengerProxy: null,
      deactivateLeaderProxy: false,
      outbidParticipantId: null,
    };
  }

  // -------------------------------------------------------------------------
  // Case C2: B > A's ceiling — B takes the lead
  // -------------------------------------------------------------------------

  // A's defensive auto-bid when A had an active proxy: exhaust A at their max.
  if (leaderProxy !== null || lot.currentPrice < effectiveMaxA) {
    rows.push(makeRow(leaderBidderId, effectiveMaxA, null, true, seq++));
  }

  // B's winning bid: for proxy mode, land at min(B.max, A.max + inc(A.max)).
  // For manual mode, B bid exactly amount; that becomes the new price.
  let bWinPrice: number;
  if (mode === 'proxy') {
    const incAtA = getMinIncrement(
      lot.incrementMode,
      lot.fixedIncrement,
      effectiveMaxA,
    );
    bWinPrice = Math.min(effectiveMaxB, effectiveMaxA + incAtA);
  } else {
    bWinPrice = effectiveMaxB;
  }

  rows.push(makeRow(bidderId, bWinPrice, submittedMaxB, false, seq++));

  const { endsAt, extendedBy } = applyAntiSnipe(lot.endsAt);

  return {
    outcome: 'leading',
    newCurrentPrice: bWinPrice,
    newWinningBidderId: bidderId,
    newEndsAt: endsAt,
    extendedByMinutes: extendedBy,
    insertedBids: rows,
    upsertChallengerProxy: mode === 'proxy' ? { bidderId, maxAmount: amount } : null,
    deactivateLeaderProxy: leaderProxy !== null,
    outbidParticipantId: leaderBidderId, // A was leading and lost it
  };
}

// ---------------------------------------------------------------------------
// Transactional wrapper — acquires per-Lot FIFO lock + DB FOR UPDATE row lock
// ---------------------------------------------------------------------------

/**
 * Places a bid atomically:
 *   1. Captures receivedAt before waiting for the lock.
 *   2. Enters the FIFO per-Lot mutex (D-004).
 *   3. Opens a PostgreSQL transaction and locks the Lot row (SELECT ... FOR UPDATE).
 *   4. Runs evaluateBidEvent on the latest DB state.
 *   5. Persists all results and returns PlaceBidResult.
 *
 * Throws BidError (plain object) on validation failures.
 */
export async function placeBid(
  db: DrizzleDb,
  lockManager: LotLockManager,
  input: PlaceBidInput,
): Promise<PlaceBidResult> {
  // Capture arrival time BEFORE waiting for the lock (fair anti-snipe accounting).
  const receivedAt = input.now ?? new Date();

  // Validate amount is a positive integer before even queuing.
  if (!Number.isInteger(input.amount) || input.amount < 1) {
    throw {
      code: 'NON_INTEGER_AMOUNT',
      message: 'Bid amount must be a positive integer number of Tokens.',
      httpStatus: 400,
    } satisfies BidError;
  }

  return lockManager.runExclusive(input.lotId, async () => {
    return db.transaction(async (tx) => {
      // -----------------------------------------------------------------
      // 1. Lock the Lot row (SELECT ... FOR UPDATE)
      // -----------------------------------------------------------------
      const lotRows = await tx
        .select()
        .from(lots)
        .where(eq(lots.id, input.lotId))
        .for('update');

      const lot = lotRows[0];
      if (!lot) {
        throw {
          code: 'LOT_NOT_LIVE',
          message: 'Lot not found.',
          httpStatus: 409,
        } satisfies BidError;
      }

      // -----------------------------------------------------------------
      // 2. Load participant (banned/seller check)
      // -----------------------------------------------------------------
      const participantRows = await tx
        .select()
        .from(participants)
        .where(eq(participants.id, input.bidderId));

      const participant = participantRows[0];
      if (!participant) {
        throw {
          code: 'LOT_NOT_LIVE',
          message: 'Participant not found.',
          httpStatus: 409,
        } satisfies BidError;
      }

      if (lot.roomId !== participant.roomId) {
        throw {
          code: 'FORBIDDEN',
          message: 'Cannot place Bids on a Lot in another Room.',
          httpStatus: 403,
        } satisfies BidError;
      }

      if (participant.isBanned) {
        throw {
          code: 'PARTICIPANT_BANNED',
          message: 'You have been removed from this Room and cannot place Bids.',
          httpStatus: 403,
        } satisfies BidError;
      }

      if (lot.sellerId === input.bidderId) {
        throw {
          code: 'SELF_BID',
          message: 'Sellers cannot place Bids on their own Lots.',
          httpStatus: 403,
        } satisfies BidError;
      }

      // -----------------------------------------------------------------
      // 3. Status + window check
      // -----------------------------------------------------------------
      if (lot.status !== 'live') {
        throw {
          code: 'LOT_NOT_LIVE',
          message: `Lot is ${lot.status}, not live.`,
          httpStatus: 409,
        } satisfies BidError;
      }

      // A bid that arrived before ends_at but waited in the queue is still valid.
      // A bid that arrived after ends_at (even before queueing) is rejected — the
      // closing scheduler owns that transition (D-005).
      if (receivedAt > lot.endsAt) {
        throw {
          code: 'BIDDING_WINDOW_ENDED',
          message: 'The bidding window for this Lot has closed.',
          httpStatus: 409,
        } satisfies BidError;
      }

      // -----------------------------------------------------------------
      // 4. Load proxy bids and next sequence number
      // -----------------------------------------------------------------
      const proxyRows = await tx
        .select()
        .from(proxyBids)
        .where(
          and(eq(proxyBids.lotId, input.lotId), eq(proxyBids.isActive, true)),
        );

      const leaderProxy =
        lot.winningBidderId !== null
          ? (proxyRows.find((r) => r.bidderId === lot.winningBidderId) ?? null)
          : null;
      const challengerProxy =
        proxyRows.find((r) => r.bidderId === input.bidderId) ?? null;

      const bidSeqRows = await tx
        .select({ sequenceNo: bids.sequenceNo })
        .from(bids)
        .where(eq(bids.lotId, input.lotId))
        .orderBy(desc(bids.sequenceNo))
        .limit(1);

      const nextSeq = (bidSeqRows[0]?.sequenceNo ?? 0) + 1;

      // -----------------------------------------------------------------
      // 5. Pure evaluation (may throw BidError)
      // -----------------------------------------------------------------
      const result = evaluateBidEvent({
        lot: {
          id: lot.id,
          status: lot.status,
          sellerId: lot.sellerId,
          startingPrice: lot.startingPrice,
          currentPrice: lot.currentPrice,
          winningBidderId: lot.winningBidderId ?? null,
          incrementMode: lot.incrementMode,
          fixedIncrement: lot.fixedIncrement,
          antiSnipingMinutes: lot.antiSnipingMinutes,
          endsAt: lot.endsAt,
        },
        leaderProxy: leaderProxy
          ? { bidderId: leaderProxy.bidderId, maxAmount: leaderProxy.maxAmount }
          : null,
        challengerProxy: challengerProxy
          ? { bidderId: challengerProxy.bidderId, maxAmount: challengerProxy.maxAmount }
          : null,
        nextSeq,
        mode: input.mode,
        bidderId: input.bidderId,
        amount: input.amount,
        receivedAt,
      });

      // -----------------------------------------------------------------
      // 6. Persist changes (order matters for FK integrity)
      // -----------------------------------------------------------------

      // 6a. Insert bid rows
      if (result.insertedBids.length > 0) {
        await tx.insert(bids).values(
          result.insertedBids.map((r) => ({
            id: r.id,
            lotId: r.lotId,
            bidderId: r.bidderId,
            amount: r.amount,
            submittedMaxAmount: r.submittedMaxAmount,
            isAutoProxy: r.isAutoProxy,
            isVoided: false,
            sequenceNo: r.sequenceNo,
          })),
        );
      }

      // 6b. Upsert challenger proxy (handles both new rows and reactivating previously exhausted ones)
      if (result.upsertChallengerProxy) {
        const { bidderId: proxBidderId, maxAmount } = result.upsertChallengerProxy;
        await tx
          .insert(proxyBids)
          .values({
            id: randomUUID(),
            lotId: input.lotId,
            bidderId: proxBidderId,
            maxAmount,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: [proxyBids.lotId, proxyBids.bidderId],
            set: { maxAmount, isActive: true, updatedAt: new Date() },
          });
      }

      // 6c. Deactivate leader's proxy if B overcame it
      if (result.deactivateLeaderProxy && leaderProxy) {
        await tx
          .update(proxyBids)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(proxyBids.id, leaderProxy.id));
      }

      // 6d. Update lot (price, leader, endsAt)
      await tx
        .update(lots)
        .set({
          currentPrice: result.newCurrentPrice,
          winningBidderId: result.newWinningBidderId,
          endsAt: result.newEndsAt,
        })
        .where(eq(lots.id, input.lotId));

      // 6e. Persist outbid notification for the displaced leader
      if (result.outbidParticipantId) {
        await tx.insert(notifications).values({
          id: randomUUID(),
          participantId: result.outbidParticipantId,
          lotId: input.lotId,
          type: 'outbid',
          message: `You were outbid on "${lot.title}". Current price: ${result.newCurrentPrice} Tokens.`,
        });
      }

      // -----------------------------------------------------------------
      // 7. Build and return PlaceBidResult
      // -----------------------------------------------------------------
      const placedBids: RecordedBidRow[] = result.insertedBids.map((r) => ({
        id: r.id,
        lotId: r.lotId,
        bidderId: r.bidderId,
        amount: r.amount,
        submittedMaxAmount: r.submittedMaxAmount,
        isAutoProxy: r.isAutoProxy,
        sequenceNo: r.sequenceNo,
      }));

      return {
        outcome: result.outcome,
        currentPrice: result.newCurrentPrice,
        winningBidderId: result.newWinningBidderId,
        endsAt: result.newEndsAt,
        extendedByMinutes: result.extendedByMinutes,
        insertedBids: placedBids,
        outbidParticipantId: result.outbidParticipantId,
      } satisfies PlaceBidResult;
    });
  });
}
