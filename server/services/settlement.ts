// server/services/settlement.ts
// Seller/Admin settlement status transitions and CSV/JSON report export (D-010).

import { asc, eq, inArray } from 'drizzle-orm';
import type { LotDetail } from '../../shared/types.ts';
import { lots, participants } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import { buildLotSnapshotData } from './lots.ts';

export async function markLotSettlement(
  db: DrizzleDb,
  lotId: string,
  actor: { id: string; roomId: string; isAdmin: boolean },
  targetStatus: 'paid' | 'handed_over',
): Promise<LotDetail> {
  const [lot] = await db
    .select()
    .from(lots)
    .where(eq(lots.id, lotId))
    .limit(1);

  if (!lot) {
    throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
  }
  if (lot.roomId !== actor.roomId) {
    throw new HttpError(403, 'FORBIDDEN', 'Lot belongs to a different Room.');
  }
  // D-010: Only the Lot Seller or Room Admin may mark Paid / Handed Over.
  if (lot.sellerId !== actor.id && !actor.isAdmin) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      'Only the Lot Seller or Admin can update settlement status.',
    );
  }
  if (lot.status !== 'closed' || lot.settlementStatus === 'unsold') {
    throw new HttpError(
      409,
      'INVALID_SETTLEMENT_STATE',
      'Settlement actions require a closed Lot with a winning bid.',
    );
  }

  const now = new Date();
  await db
    .update(lots)
    .set({
      settlementStatus: targetStatus,
      paidAt: lot.paidAt ?? now,
      handedOverAt: targetStatus === 'handed_over' ? now : lot.handedOverAt,
    })
    .where(eq(lots.id, lotId));

  const snapshot = await buildLotSnapshotData(
    db,
    lotId,
    actor.id,
    actor.isAdmin,
  );
  return snapshot.lot;
}

export interface SettlementReportRow {
  lotId: string;
  title: string;
  status: string;
  sellerNickname: string;
  winnerNickname: string | null;
  winningBid: number | null;
  orgFeeTokens: 0;
  settlementStatus: string;
  paidAt: string | null;
  handedOverAt: string | null;
}

function escapeCsv(val: string | number | null): string {
  if (val === null) return '';
  let str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function buildSettlementReport(
  db: DrizzleDb,
  admin: { roomId: string; isAdmin: boolean },
  format: 'csv' | 'json',
): Promise<{ contentType: string; body: string }> {
  if (!admin.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access required.');
  }

  const lotRows = await db
    .select()
    .from(lots)
    .where(eq(lots.roomId, admin.roomId))
    .orderBy(asc(lots.endsAt));

  const closedLots = lotRows.filter((l) => l.status === 'closed');
  const participantIds = new Set<string>();
  for (const l of closedLots) {
    participantIds.add(l.sellerId);
    if (l.winningBidderId) participantIds.add(l.winningBidderId);
  }

  const pRows =
    participantIds.size > 0
      ? await db
          .select({ id: participants.id, nickname: participants.nickname })
          .from(participants)
          .where(inArray(participants.id, [...participantIds]))
      : [];
  const pMap = new Map(pRows.map((p) => [p.id, p.nickname]));

  const rows: SettlementReportRow[] = closedLots.map((l) => ({
    lotId: l.id,
    title: l.title,
    status: l.status,
    sellerNickname: pMap.get(l.sellerId) ?? 'Unknown',
    winnerNickname: l.winningBidderId
      ? (pMap.get(l.winningBidderId) ?? 'Unknown')
      : null,
    winningBid: l.winningBidderId ? l.currentPrice : null,
    orgFeeTokens: 0,
    settlementStatus: l.settlementStatus,
    paidAt: l.paidAt ? l.paidAt.toISOString() : null,
    handedOverAt: l.handedOverAt ? l.handedOverAt.toISOString() : null,
  }));

  if (format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ rows }, null, 2),
    };
  }

  const header = [
    'lotId',
    'title',
    'status',
    'sellerNickname',
    'winnerNickname',
    'winningBid',
    'orgFeeTokens',
    'settlementStatus',
    'paidAt',
    'handedOverAt',
  ].join(',');

  const lines = rows.map((r) =>
    [
      escapeCsv(r.lotId),
      escapeCsv(r.title),
      escapeCsv(r.status),
      escapeCsv(r.sellerNickname),
      escapeCsv(r.winnerNickname),
      escapeCsv(r.winningBid),
      escapeCsv(r.orgFeeTokens),
      escapeCsv(r.settlementStatus),
      escapeCsv(r.paidAt),
      escapeCsv(r.handedOverAt),
    ].join(','),
  );

  return {
    contentType: 'text/csv; charset=utf-8',
    body: [header, ...lines].join('\n'),
  };
}
