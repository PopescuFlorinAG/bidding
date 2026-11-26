// server/services/rooms.ts
// Room creation, participant join, recovery code session rotation, and auth (D-007).

import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { ParticipantPublic, RoomPublic } from '../../shared/types.ts';
import { notifications, participants, rooms } from '../db/schema.ts';
import type { DrizzleDb } from '../db/types.ts';
import {
  generateRecoveryCode,
  generateSessionToken,
  hashPin,
  hashToken,
  HttpError,
  verifyPin,
} from '../lib/auth.ts';

export interface AuthContext {
  participant: typeof participants.$inferSelect;
  room: typeof rooms.$inferSelect;
}

export function toRoomPublic(room: typeof rooms.$inferSelect): RoomPublic {
  return {
    id: room.id,
    code: room.code,
    title: room.title,
    defaultAntiSnipingMinutes: room.defaultAntiSnipingMinutes,
    createdAt: room.createdAt.toISOString(),
  };
}

export function toParticipantPublic(
  p: typeof participants.$inferSelect,
  includeBanned = false,
): ParticipantPublic {
  const base: ParticipantPublic = {
    id: p.id,
    roomId: p.roomId,
    nickname: p.nickname,
    anonLabel: p.anonLabel,
    isAdmin: p.isAdmin,
  };
  if (includeBanned) {
    base.isBanned = p.isBanned;
  }
  return base;
}

export async function createRoom(
  db: DrizzleDb,
  expectedCreationKey: string,
  input: {
    title: string;
    code: string;
    adminPin: string;
    roomCreationKey: string;
    defaultAntiSnipingMinutes?: number;
  },
): Promise<RoomPublic> {
  if (!expectedCreationKey || input.roomCreationKey !== expectedCreationKey) {
    throw new HttpError(403, 'INVALID_CREATION_KEY', 'Invalid room creation key.');
  }

  const normalizedCode = input.code.trim().toUpperCase();
  const title = input.title.trim();
  const adminPin = input.adminPin.trim();
  const antiSniping = input.defaultAntiSnipingMinutes ?? 2;

  if (!normalizedCode || !title || !adminPin) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'Room title, code, and adminPin are required.',
    );
  }
  if (!Number.isInteger(antiSniping) || antiSniping < 0) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'defaultAntiSnipingMinutes must be a non-negative integer.',
    );
  }

  const existing = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.code, normalizedCode))
    .limit(1);

  if (existing.length > 0) {
    throw new HttpError(409, 'ROOM_CODE_EXISTS', 'Room code already exists.');
  }

  const [created] = await db
    .insert(rooms)
    .values({
      id: randomUUID(),
      code: normalizedCode,
      title,
      adminPinHash: hashPin(adminPin),
      defaultAntiSnipingMinutes: antiSniping,
    })
    .returning();

  return toRoomPublic(created!);
}

export async function joinRoom(
  db: DrizzleDb,
  roomCode: string,
  input: { nickname: string; adminPin?: string },
): Promise<{
  participant: ParticipantPublic;
  sessionToken: string;
  recoveryCode: string;
}> {
  const normalizedCode = roomCode.trim().toUpperCase();
  const nickname = input.nickname.trim();
  if (!nickname) {
    throw new HttpError(400, 'INVALID_INPUT', 'Nickname is required.');
  }

  return db.transaction(async (tx) => {
    const roomRows = await tx
      .select()
      .from(rooms)
      .where(eq(rooms.code, normalizedCode))
      .for('update');

    const room = roomRows[0];
    if (!room) {
      throw new HttpError(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }

    let isAdmin = false;
    if (input.adminPin !== undefined && input.adminPin !== '') {
      if (!verifyPin(input.adminPin, room.adminPinHash)) {
        throw new HttpError(403, 'INVALID_ADMIN_PIN', 'Invalid Admin PIN.');
      }
      isAdmin = true;
    }

    const dupRows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.roomId, room.id),
          eq(participants.nickname, nickname),
        ),
      )
      .limit(1);

    if (dupRows.length > 0) {
      throw new HttpError(
        409,
        'DUPLICATE_NICKNAME',
        'That nickname is already taken in this Room.',
      );
    }

    const countRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(participants)
      .where(eq(participants.roomId, room.id));

    const nextNum = (countRows[0]?.count ?? 0) + 1;
    const anonLabel = `Bidder ${nextNum}`;
    const sessionToken = generateSessionToken();
    const recoveryCode = generateRecoveryCode();

    const [created] = await tx
      .insert(participants)
      .values({
        id: randomUUID(),
        roomId: room.id,
        nickname,
        anonLabel,
        sessionTokenHash: hashToken(sessionToken),
        recoveryCode,
        isAdmin,
        isBanned: false,
      })
      .returning();

    return {
      participant: toParticipantPublic(created!),
      sessionToken,
      recoveryCode,
    };
  });
}

export async function recoverSession(
  db: DrizzleDb,
  roomCode: string,
  recoveryCode: string,
): Promise<{
  participant: ParticipantPublic;
  sessionToken: string;
}> {
  const normalizedCode = roomCode.trim().toUpperCase();
  const normalizedRecovery = recoveryCode.trim().toUpperCase();

  const roomRows = await db
    .select()
    .from(rooms)
    .where(eq(rooms.code, normalizedCode))
    .limit(1);

  const room = roomRows[0];
  if (!room) {
    throw new HttpError(404, 'ROOM_NOT_FOUND', 'Room not found.');
  }

  const participantRows = await db
    .select()
    .from(participants)
    .where(
      and(
        eq(participants.roomId, room.id),
        eq(participants.recoveryCode, normalizedRecovery),
      ),
    )
    .limit(1);

  const participant = participantRows[0];
  if (!participant) {
    throw new HttpError(404, 'INVALID_RECOVERY_CODE', 'Invalid recovery code.');
  }

  if (participant.isBanned) {
    throw new HttpError(
      403,
      'PARTICIPANT_BANNED',
      'You have been removed from this Room.',
    );
  }

  const sessionToken = generateSessionToken();
  await db
    .update(participants)
    .set({ sessionTokenHash: hashToken(sessionToken) })
    .where(eq(participants.id, participant.id));

  return {
    participant: toParticipantPublic(participant),
    sessionToken,
  };
}

export async function authenticateToken(
  db: DrizzleDb,
  rawToken: string,
): Promise<AuthContext> {
  const token = rawToken.trim();
  if (!token) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Missing session token.');
  }

  const tokenHash = hashToken(token);
  const rows = await db
    .select({
      participant: participants,
      room: rooms,
    })
    .from(participants)
    .innerJoin(rooms, eq(participants.roomId, rooms.id))
    .where(eq(participants.sessionTokenHash, tokenHash))
    .limit(1);

  const found = rows[0];
  if (!found) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid session token.');
  }

  if (found.participant.isBanned) {
    throw new HttpError(
      403,
      'PARTICIPANT_BANNED',
      'You have been removed from this Room.',
    );
  }

  return found;
}

export async function getMeInfo(
  db: DrizzleDb,
  auth: AuthContext,
): Promise<{
  participant: ParticipantPublic;
  room: RoomPublic;
  unreadCount: number;
}> {
  const unreadRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(
      and(
        eq(notifications.participantId, auth.participant.id),
        isNull(notifications.readAt),
      ),
    );

  return {
    participant: toParticipantPublic(auth.participant),
    room: toRoomPublic(auth.room),
    unreadCount: unreadRows[0]?.count ?? 0,
  };
}
