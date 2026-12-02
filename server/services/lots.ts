// server/services/lots.ts
// Lot CRUD, bytea photo upload/serving (D-006), watchlist, and activity queries.

import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { getRequiredMinBid } from '../../shared/increment.ts';
import type { IncrementMode, LotStatus } from '../../shared/bidding.ts';
import type {
  AnonBid,
  LotDetail,
  LotPhotoSummary,
  LotSummary,
  SettlementInfo,
} from '../../shared/types.ts';
import {
  bids,
  lotPhotos,
  lots,
  participants,
  proxyBids,
  rooms,
  watchlist,
} from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import type { LotLockManager } from '../lib/lock.ts';
import type { RealtimeBroadcaster } from '../ws/broadcaster.ts';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB (D-006)
export const MAX_PHOTOS_PER_LOT = 5; // D-006
export const ALLOWED_PHOTO_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function detectImageMime(buf: Buffer): string | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6) {
    const hdr = buf.subarray(0, 6).toString('ascii');
    if (hdr === 'GIF87a' || hdr === 'GIF89a') {
      return 'image/gif';
    }
  }
  return null;
}

function toPhotoSummary(row: {
  id: string;
  sourceType: 'upload' | 'url';
  externalUrl: string | null;
  sortOrder: number;
}): LotPhotoSummary {
  return {
    id: row.id,
    sourceType: row.sourceType,
    url:
      row.sourceType === 'upload'
        ? `/api/lot-photos/${row.id}`
        : (row.externalUrl ?? ''),
    sortOrder: row.sortOrder,
  };
}

function resolveSellerLabel(
  lotStatus: LotStatus,
  seller: { id: string; nickname: string; anonLabel: string },
  winningBidderId: string | null,
  requester: { id: string; isAdmin: boolean },
): string {
  const canReveal =
    lotStatus === 'closed' &&
    (requester.isAdmin ||
      requester.id === seller.id ||
      (winningBidderId !== null && requester.id === winningBidderId));
  return canReveal ? seller.nickname : seller.anonLabel;
}

export async function buildLotSummaryList(
  db: DrizzleDb,
  lotRows: (typeof lots.$inferSelect)[],
  requester: { id: string; isAdmin: boolean },
): Promise<LotSummary[]> {
  if (lotRows.length === 0) return [];

  const lotIds = lotRows.map((l) => l.id);
  const participantIds = new Set<string>();
  for (const l of lotRows) {
    participantIds.add(l.sellerId);
    if (l.winningBidderId) participantIds.add(l.winningBidderId);
  }

  const [photoRows, participantRows, bidCountRows] = await Promise.all([
    db
      .select({
        id: lotPhotos.id,
        lotId: lotPhotos.lotId,
        sourceType: lotPhotos.sourceType,
        mimeType: lotPhotos.mimeType,
        externalUrl: lotPhotos.externalUrl,
        sortOrder: lotPhotos.sortOrder,
      })
      .from(lotPhotos)
      .where(inArray(lotPhotos.lotId, lotIds))
      .orderBy(asc(lotPhotos.sortOrder)),
    db
      .select({
        id: participants.id,
        nickname: participants.nickname,
        anonLabel: participants.anonLabel,
      })
      .from(participants)
      .where(inArray(participants.id, [...participantIds])),
    db
      .select({
        lotId: bids.lotId,
        count: sql<number>`count(*)::int`,
      })
      .from(bids)
      .where(and(inArray(bids.lotId, lotIds), eq(bids.isVoided, false)))
      .groupBy(bids.lotId),
  ]);

  const participantMap = new Map(participantRows.map((p) => [p.id, p]));
  const photosByLot = new Map<string, LotPhotoSummary[]>();
  for (const p of photoRows) {
    const arr = photosByLot.get(p.lotId) ?? [];
    arr.push(toPhotoSummary(p));
    photosByLot.set(p.lotId, arr);
  }
  const bidCountMap = new Map(bidCountRows.map((r) => [r.lotId, r.count]));

  return lotRows.map((lot) => {
    const bidCount = bidCountMap.get(lot.id) ?? 0;
    const seller = participantMap.get(lot.sellerId) ?? {
      id: lot.sellerId,
      nickname: 'Seller',
      anonLabel: 'Seller',
    };
    const leader = lot.winningBidderId
      ? participantMap.get(lot.winningBidderId)
      : undefined;

    return {
      id: lot.id,
      roomId: lot.roomId,
      title: lot.title,
      description: lot.description,
      startingPrice: lot.startingPrice,
      currentPrice: lot.currentPrice,
      nextMinBid: getRequiredMinBid({
        startingPrice: lot.startingPrice,
        currentPrice: lot.currentPrice,
        hasActiveBids: bidCount > 0,
        incrementMode: lot.incrementMode,
        fixedIncrement: lot.fixedIncrement,
      }),
      bidCount,
      leadingBidderLabel: leader?.anonLabel ?? null,
      isYourLead: lot.winningBidderId === requester.id,
      sellerLabel: resolveSellerLabel(
        lot.status,
        seller,
        lot.winningBidderId,
        requester,
      ),
      isSeller: lot.sellerId === requester.id,
      incrementMode: lot.incrementMode,
      fixedIncrement: lot.fixedIncrement,
      antiSnipingMinutes: lot.antiSnipingMinutes,
      startsAt: lot.startsAt.toISOString(),
      endsAt: lot.endsAt.toISOString(),
      status: lot.status,
      settlementStatus: lot.settlementStatus,
      photos: photosByLot.get(lot.id) ?? [],
      createdAt: lot.createdAt.toISOString(),
    };
  });
}

export async function listRoomLots(
  db: DrizzleDb,
  roomCode: string,
  requester: { id: string; roomId: string; isAdmin: boolean },
  filters: { status?: string; q?: string },
): Promise<{ serverNow: string; lots: LotSummary[] }> {
  const normalizedCode = roomCode.trim().toUpperCase();
  const roomRows = await db
    .select()
    .from(rooms)
    .where(eq(rooms.code, normalizedCode))
    .limit(1);

  const room = roomRows[0];
  if (!room) {
    throw new HttpError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }
  if (room.id !== requester.roomId) {
    throw new HttpError(403, 'FORBIDDEN', 'You do not belong to this Room.');
  }

  const conditions = [eq(lots.roomId, room.id)];
  if (
    filters.status &&
    ['upcoming', 'live', 'closed', 'cancelled'].includes(filters.status)
  ) {
    conditions.push(eq(lots.status, filters.status as LotStatus));
  }
  if (filters.q && filters.q.trim()) {
    const pattern = `%${filters.q.trim()}%`;
    conditions.push(
      or(ilike(lots.title, pattern), ilike(lots.description, pattern))!,
    );
  }

  const lotRows = await db
    .select()
    .from(lots)
    .where(and(...conditions))
    .orderBy(asc(lots.endsAt), asc(lots.createdAt));

  const summaries = await buildLotSummaryList(db, lotRows, requester);
  return {
    serverNow: new Date().toISOString(),
    lots: summaries,
  };
}

export async function buildLotSnapshotData(
  db: DrizzleDb,
  lotId: string,
  requesterId: string | null,
  requesterIsAdmin = false,
): Promise<{
  roomCode: string;
  lotRow: typeof lots.$inferSelect;
  lot: LotDetail;
  bids: AnonBid[];
  sellerNickname: string;
  winnerNickname: string | null;
}> {
  const lotRows = await db
    .select()
    .from(lots)
    .where(eq(lots.id, lotId))
    .limit(1);

  const lotRow = lotRows[0];
  if (!lotRow) {
    throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
  }

  const [roomRow] = await db
    .select({ code: rooms.code })
    .from(rooms)
    .where(eq(rooms.id, lotRow.roomId))
    .limit(1);

  const summaries = await buildLotSummaryList(db, [lotRow], {
    id: requesterId ?? '',
    isAdmin: requesterIsAdmin,
  });
  const summary = summaries[0]!;

  const lot: LotDetail = {
    ...summary,
    paidAt: lotRow.paidAt ? lotRow.paidAt.toISOString() : null,
    handedOverAt: lotRow.handedOverAt
      ? lotRow.handedOverAt.toISOString()
      : null,
  };

  const bidRows = await db
    .select({
      id: bids.id,
      amount: bids.amount,
      bidderId: bids.bidderId,
      isAutoProxy: bids.isAutoProxy,
      sequenceNo: bids.sequenceNo,
      createdAt: bids.createdAt,
      anonLabel: participants.anonLabel,
    })
    .from(bids)
    .innerJoin(participants, eq(bids.bidderId, participants.id))
    .where(and(eq(bids.lotId, lotId), eq(bids.isVoided, false)))
    .orderBy(desc(bids.sequenceNo));

  const anonBids: AnonBid[] = bidRows.map((b) => ({
    id: b.id,
    amount: b.amount,
    bidderLabel: b.anonLabel,
    isAutoProxy: b.isAutoProxy,
    isYou: requesterId !== null && b.bidderId === requesterId,
    sequenceNo: b.sequenceNo,
    createdAt: b.createdAt.toISOString(),
  }));

  const [sellerRow] = await db
    .select({ nickname: participants.nickname })
    .from(participants)
    .where(eq(participants.id, lotRow.sellerId))
    .limit(1);

  let winnerNickname: string | null = null;
  if (lotRow.winningBidderId) {
    const [winnerRow] = await db
      .select({ nickname: participants.nickname })
      .from(participants)
      .where(eq(participants.id, lotRow.winningBidderId))
      .limit(1);
    winnerNickname = winnerRow?.nickname ?? null;
  }

  return {
    roomCode: roomRow?.code ?? '',
    lotRow,
    lot,
    bids: anonBids,
    sellerNickname: sellerRow?.nickname ?? 'Seller',
    winnerNickname,
  };
}

export async function getLotDetail(
  db: DrizzleDb,
  lotId: string,
  requester: { id: string; roomId: string; isAdmin: boolean },
): Promise<{
  serverNow: string;
  lot: LotDetail;
  bids: AnonBid[];
  yourProxyMax: number | null;
  isWatched: boolean;
  settlement?: SettlementInfo;
}> {
  const snapshot = await buildLotSnapshotData(
    db,
    lotId,
    requester.id,
    requester.isAdmin,
  );

  if (snapshot.lotRow.roomId !== requester.roomId) {
    throw new HttpError(403, 'FORBIDDEN', 'Lot belongs to a different Room.');
  }

  const [proxyRows, watchRows] = await Promise.all([
    db
      .select({ maxAmount: proxyBids.maxAmount })
      .from(proxyBids)
      .where(
        and(
          eq(proxyBids.lotId, lotId),
          eq(proxyBids.bidderId, requester.id),
          eq(proxyBids.isActive, true),
        ),
      )
      .limit(1),
    db
      .select({ lotId: watchlist.lotId })
      .from(watchlist)
      .where(
        and(
          eq(watchlist.lotId, lotId),
          eq(watchlist.participantId, requester.id),
        ),
      )
      .limit(1),
  ]);

  const result: {
    serverNow: string;
    lot: LotDetail;
    bids: AnonBid[];
    yourProxyMax: number | null;
    isWatched: boolean;
    settlement?: SettlementInfo;
  } = {
    serverNow: new Date().toISOString(),
    lot: snapshot.lot,
    bids: snapshot.bids,
    yourProxyMax: proxyRows[0]?.maxAmount ?? null,
    isWatched: watchRows.length > 0,
  };

  if (snapshot.lotRow.status === 'closed') {
    const canSeeHandles =
      requester.isAdmin ||
      requester.id === snapshot.lotRow.sellerId ||
      (snapshot.lotRow.winningBidderId !== null &&
        requester.id === snapshot.lotRow.winningBidderId);

    result.settlement = {
      settlementStatus: snapshot.lotRow.settlementStatus,
      paidAt: snapshot.lotRow.paidAt
        ? snapshot.lotRow.paidAt.toISOString()
        : null,
      handedOverAt: snapshot.lotRow.handedOverAt
        ? snapshot.lotRow.handedOverAt.toISOString()
        : null,
      sellerNickname: canSeeHandles ? snapshot.sellerNickname : null,
      winnerNickname: canSeeHandles ? snapshot.winnerNickname : null,
    };
  }

  return result;
}

export async function createLot(
  db: DrizzleDb,
  seller: { id: string; roomId: string; isAdmin: boolean },
  roomDefaultAntiSniping: number,
  input: {
    title: string;
    description?: string;
    startingPrice: number;
    incrementMode: IncrementMode;
    fixedIncrement?: number;
    antiSnipingMinutes?: number;
    startsAt: string;
    endsAt: string;
    photoUrls?: string[];
  },
): Promise<LotDetail> {
  const title = input.title.trim();
  if (!title) {
    throw new HttpError(400, 'INVALID_INPUT', 'Title is required.');
  }
  if (!Number.isInteger(input.startingPrice) || input.startingPrice < 1) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'startingPrice must be an integer >= 1.',
    );
  }
  const fixedIncrement = input.fixedIncrement ?? 1;
  if (!Number.isInteger(fixedIncrement) || fixedIncrement < 1) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'fixedIncrement must be an integer >= 1.',
    );
  }
  const antiSnipingMinutes =
    input.antiSnipingMinutes ?? roomDefaultAntiSniping;
  if (!Number.isInteger(antiSnipingMinutes) || antiSnipingMinutes < 0) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'antiSnipingMinutes must be an integer >= 0.',
    );
  }

  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid startsAt or endsAt.');
  }
  if (endsAt <= startsAt) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'endsAt must be after startsAt.',
    );
  }

  const photoUrls = (input.photoUrls ?? [])
    .map((u) => u.trim())
    .filter((u) => u.length > 0);
  if (photoUrls.length > MAX_PHOTOS_PER_LOT) {
    throw new HttpError(
      400,
      'TOO_MANY_PHOTOS',
      `Maximum ${MAX_PHOTOS_PER_LOT} photos allowed per Lot.`,
    );
  }
  for (const rawUrl of photoUrls) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new HttpError(
        400,
        'INVALID_PHOTO_URL',
        'External photo URLs must be valid http:// or https:// URLs.',
      );
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new HttpError(
        400,
        'INVALID_PHOTO_URL',
        'External photo URLs must use http:// or https://.',
      );
    }
  }

  const now = new Date();
  const status: LotStatus = startsAt <= now ? 'live' : 'upcoming';
  const lotId = randomUUID();

  await db.transaction(async (tx) => {
    await tx.insert(lots).values({
      id: lotId,
      roomId: seller.roomId,
      sellerId: seller.id,
      title,
      description: (input.description ?? '').trim(),
      startingPrice: input.startingPrice,
      currentPrice: input.startingPrice,
      incrementMode: input.incrementMode,
      fixedIncrement,
      antiSnipingMinutes,
      startsAt,
      endsAt,
      status,
      settlementStatus: 'unsold',
    });

    if (photoUrls.length > 0) {
      await tx.insert(lotPhotos).values(
        photoUrls.map((url, idx) => ({
          id: randomUUID(),
          lotId,
          sourceType: 'url' as const,
          externalUrl: url,
          sortOrder: idx,
        })),
      );
    }
  });

  const snapshot = await buildLotSnapshotData(
    db,
    lotId,
    seller.id,
    seller.isAdmin,
  );
  return snapshot.lot;
}

export async function updateLot(
  db: DrizzleDb,
  lotId: string,
  seller: { id: string; roomId: string; isAdmin: boolean },
  patch: {
    title?: string;
    description?: string;
    startingPrice?: number;
    incrementMode?: IncrementMode;
    fixedIncrement?: number;
    antiSnipingMinutes?: number;
    startsAt?: string;
    endsAt?: string;
  },
): Promise<LotDetail> {
  const lotRows = await db
    .select()
    .from(lots)
    .where(eq(lots.id, lotId))
    .limit(1);

  const lot = lotRows[0];
  if (!lot) {
    throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
  }
  if (lot.roomId !== seller.roomId) {
    throw new HttpError(403, 'FORBIDDEN', 'Cannot edit a Lot in another Room.');
  }
  if (lot.sellerId !== seller.id && !seller.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Only the Seller can edit this Lot.');
  }

  const bidCountRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(bids)
    .where(and(eq(bids.lotId, lotId), eq(bids.isVoided, false)));
  const hasBids = (bidCountRows[0]?.count ?? 0) > 0;
  const started = lot.status !== 'upcoming' || lot.startsAt <= new Date();

  const touchesLockedFields =
    patch.startingPrice !== undefined ||
    patch.incrementMode !== undefined ||
    patch.fixedIncrement !== undefined ||
    patch.antiSnipingMinutes !== undefined ||
    patch.startsAt !== undefined ||
    patch.endsAt !== undefined;

  if (touchesLockedFields && (started || hasBids)) {
    throw new HttpError(
      409,
      'LOT_FIELDS_LOCKED',
      'Price, increment, and timing fields are locked once bidding starts.',
    );
  }

  const nextStartsAt = patch.startsAt ? new Date(patch.startsAt) : lot.startsAt;
  const nextEndsAt = patch.endsAt ? new Date(patch.endsAt) : lot.endsAt;
  if (nextEndsAt <= nextStartsAt) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'endsAt must be after startsAt.',
    );
  }

  const nextStartingPrice = patch.startingPrice ?? lot.startingPrice;
  if (!Number.isInteger(nextStartingPrice) || nextStartingPrice < 1) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'startingPrice must be an integer >= 1.',
    );
  }

  await db
    .update(lots)
    .set({
      title: patch.title !== undefined ? patch.title.trim() : lot.title,
      description:
        patch.description !== undefined
          ? patch.description.trim()
          : lot.description,
      startingPrice: nextStartingPrice,
      currentPrice: hasBids ? lot.currentPrice : nextStartingPrice,
      incrementMode: patch.incrementMode ?? lot.incrementMode,
      fixedIncrement: patch.fixedIncrement ?? lot.fixedIncrement,
      antiSnipingMinutes: patch.antiSnipingMinutes ?? lot.antiSnipingMinutes,
      startsAt: nextStartsAt,
      endsAt: nextEndsAt,
    })
    .where(eq(lots.id, lotId));

  const snapshot = await buildLotSnapshotData(
    db,
    lotId,
    seller.id,
    seller.isAdmin,
  );
  return snapshot.lot;
}

export async function uploadLotPhoto(
  db: DrizzleDb,
  lotId: string,
  seller: { id: string; roomId: string; isAdmin: boolean },
  file: { mimeType: string; buffer: Buffer },
): Promise<{ id: string; sortOrder: number; url: string }> {
  if (!ALLOWED_PHOTO_MIMES.has(file.mimeType)) {
    throw new HttpError(
      400,
      'INVALID_PHOTO_TYPE',
      'Only PNG, JPG/JPEG, WebP, and GIF photos are allowed.',
    );
  }
  if (file.buffer.length === 0 || file.buffer.length > MAX_PHOTO_BYTES) {
    throw new HttpError(
      400,
      'PHOTO_TOO_LARGE',
      'Photo must be between 1 byte and 5 MB.',
    );
  }
  const detectedMime = detectImageMime(file.buffer);
  if (detectedMime !== file.mimeType) {
    throw new HttpError(
      400,
      'INVALID_PHOTO_TYPE',
      'Uploaded file bytes do not match the declared image format.',
    );
  }

  return db.transaction(async (tx) => {
    const lotRows = await tx
      .select()
      .from(lots)
      .where(eq(lots.id, lotId))
      .for('update');

    const lot = lotRows[0];
    if (!lot) {
      throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
    }
    if (lot.roomId !== seller.roomId) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Cannot upload photos to a Lot in another Room.',
      );
    }
    if (lot.sellerId !== seller.id && !seller.isAdmin) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Only the Seller can upload photos to this Lot.',
      );
    }

    const existing = await tx
      .select({ sortOrder: lotPhotos.sortOrder })
      .from(lotPhotos)
      .where(eq(lotPhotos.lotId, lotId))
      .orderBy(asc(lotPhotos.sortOrder));

    if (existing.length >= MAX_PHOTOS_PER_LOT) {
      throw new HttpError(
        409,
        'TOO_MANY_PHOTOS',
        `Maximum ${MAX_PHOTOS_PER_LOT} photos allowed per Lot.`,
      );
    }

    const usedOrders = new Set(existing.map((e) => e.sortOrder));
    let sortOrder = 0;
    while (usedOrders.has(sortOrder)) sortOrder++;

    const photoId = randomUUID();
    await tx.insert(lotPhotos).values({
      id: photoId,
      lotId,
      sourceType: 'upload',
      mimeType: file.mimeType,
      byteSize: file.buffer.length,
      data: file.buffer,
      sortOrder,
    });

    return {
      id: photoId,
      sortOrder,
      url: `/api/lot-photos/${photoId}`,
    };
  });
}

export async function getLotPhotoBinary(
  db: DrizzleDb,
  photoId: string,
): Promise<{ mimeType: string; data: Buffer }> {
  const rows = await db
    .select({
      sourceType: lotPhotos.sourceType,
      mimeType: lotPhotos.mimeType,
      data: lotPhotos.data,
    })
    .from(lotPhotos)
    .where(eq(lotPhotos.id, photoId))
    .limit(1);

  const row = rows[0];
  if (!row || row.sourceType !== 'upload' || !row.data) {
    throw new HttpError(404, 'PHOTO_NOT_FOUND', 'Photo not found.');
  }

  return {
    mimeType: row.mimeType ?? 'application/octet-stream',
    data: row.data,
  };
}

export async function toggleWatch(
  db: DrizzleDb,
  participantId: string,
  roomId: string,
  lotId: string,
  watch: boolean,
): Promise<{ isWatched: boolean }> {
  const lotRows = await db
    .select({ id: lots.id, roomId: lots.roomId })
    .from(lots)
    .where(eq(lots.id, lotId))
    .limit(1);

  const lot = lotRows[0];
  if (!lot) {
    throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
  }
  if (lot.roomId !== roomId) {
    throw new HttpError(403, 'FORBIDDEN', 'Lot belongs to a different Room.');
  }

  if (watch) {
    await db
      .insert(watchlist)
      .values({ participantId, lotId, endingSoonNotified: false })
      .onConflictDoNothing();
    return { isWatched: true };
  }

  await db
    .delete(watchlist)
    .where(
      and(
        eq(watchlist.participantId, participantId),
        eq(watchlist.lotId, lotId),
      ),
    );
  return { isWatched: false };
}

export async function getMyActivity(
  db: DrizzleDb,
  participant: typeof participants.$inferSelect,
): Promise<{
  recoveryCode: string;
  watchedLots: LotSummary[];
  wonLots: LotSummary[];
  soldLots: LotSummary[];
}> {
  const [watchedRows, wonRows, soldRows] = await Promise.all([
    db
      .select({ lot: lots })
      .from(watchlist)
      .innerJoin(lots, eq(watchlist.lotId, lots.id))
      .where(eq(watchlist.participantId, participant.id))
      .orderBy(asc(lots.endsAt)),
    db
      .select()
      .from(lots)
      .where(
        and(
          eq(lots.winningBidderId, participant.id),
          eq(lots.status, 'closed'),
        ),
      )
      .orderBy(desc(lots.endsAt)),
    db
      .select()
      .from(lots)
      .where(eq(lots.sellerId, participant.id))
      .orderBy(desc(lots.createdAt)),
  ]);

  const [watchedLots, wonLots, soldLots] = await Promise.all([
    buildLotSummaryList(
      db,
      watchedRows.map((r) => r.lot),
      participant,
    ),
    buildLotSummaryList(db, wonRows, participant),
    buildLotSummaryList(db, soldRows, participant),
  ]);

  return {
    recoveryCode: participant.recoveryCode,
    watchedLots,
    wonLots,
    soldLots,
  };
}

export async function cancelLot(
  db: DrizzleDb,
  lockManager: LotLockManager,
  broadcaster: RealtimeBroadcaster | null,
  admin: { id: string; roomId: string; isAdmin: boolean },
  lotId: string,
): Promise<LotDetail> {
  if (!admin.isAdmin) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access required.');
  }

  await lockManager.runExclusive(lotId, async () => {
    await db.transaction(async (tx) => {
      const [lot] = await tx
        .select()
        .from(lots)
        .where(eq(lots.id, lotId))
        .for('update');

      if (!lot) {
        throw new HttpError(404, 'LOT_NOT_FOUND', 'Lot not found.');
      }
      if (lot.roomId !== admin.roomId) {
        throw new HttpError(403, 'FORBIDDEN', 'Lot belongs to a different Room.');
      }
      if (lot.status === 'closed' || lot.status === 'cancelled') {
        throw new HttpError(
          409,
          'INVALID_STATE',
          `Cannot cancel a ${lot.status} Lot.`,
        );
      }

      await tx
        .update(lots)
        .set({ status: 'cancelled', settlementStatus: 'unsold' })
        .where(eq(lots.id, lotId));

      await tx
        .update(proxyBids)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(proxyBids.lotId, lotId));
    });
  });

  const snapshot = await buildLotSnapshotData(db, lotId, null, false);
  broadcaster?.broadcastLotSnapshot(
    snapshot.roomCode,
    snapshot.lot,
    snapshot.bids,
  );
  return snapshot.lot;
}
