// server/tests/helpers/fixtures.ts
// Seed helpers: insert rooms, participants, and lots for integration tests.

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { lots, participants, rooms } from '../../db/schema.ts';
import type { DrizzleDb } from '../../db/types.ts';

export async function seedRoom(db: DrizzleDb): Promise<string> {
  const id = randomUUID();
  await db.insert(rooms).values({
    id,
    code: `ROOM-${id.slice(0, 6).toUpperCase()}`,
    title: 'Test Room',
    adminPinHash: 'fakehash',
    defaultAntiSnipingMinutes: 2,
  });
  return id;
}

export async function seedParticipant(
  db: DrizzleDb,
  roomId: string,
  opts: { nickname?: string; isAdmin?: boolean; isBanned?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  const suffix = id.slice(0, 6);
  await db.insert(participants).values({
    id,
    roomId,
    nickname: opts.nickname ?? `User_${suffix}`,
    anonLabel: `Bidder_${suffix}`,
    sessionTokenHash: `hash_${id}`,
    recoveryCode: `RC${suffix}`,
    isAdmin: opts.isAdmin ?? false,
    isBanned: opts.isBanned ?? false,
  });
  return id;
}

export async function seedLot(
  db: DrizzleDb,
  roomId: string,
  sellerId: string,
  opts: {
    startingPrice?: number;
    currentPrice?: number;
    incrementMode?: 'fixed' | 'tiered';
    fixedIncrement?: number;
    antiSnipingMinutes?: number;
    status?: 'upcoming' | 'live' | 'closed' | 'cancelled';
    endsAt?: Date;
    startsAt?: Date;
  } = {},
): Promise<string> {
  const id = randomUUID();
  const now = new Date();
  const startsAt = opts.startsAt ?? new Date(now.getTime() - 60_000);
  const endsAt = opts.endsAt ?? new Date(now.getTime() + 3_600_000);

  await db.insert(lots).values({
    id,
    roomId,
    sellerId,
    title: `Test Lot ${id.slice(0, 6)}`,
    description: 'A test lot',
    startingPrice: opts.startingPrice ?? 100,
    currentPrice: opts.currentPrice ?? (opts.startingPrice ?? 100),
    incrementMode: opts.incrementMode ?? 'fixed',
    fixedIncrement: opts.fixedIncrement ?? 1,
    antiSnipingMinutes: opts.antiSnipingMinutes ?? 2,
    startsAt,
    endsAt,
    status: opts.status ?? 'live',
    settlementStatus: 'unsold',
  });
  return id;
}

/** Returns the latest lot row (re-read after mutations). */
export async function getLot(db: DrizzleDb, lotId: string) {
  const rows = await db.select().from(lots).where(eq(lots.id, lotId));
  return rows[0] ?? null;
}
