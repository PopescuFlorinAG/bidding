// server/routes/rooms.ts
// Room creation, join, recovery, /api/me, and /api/me/activity (C-001, D-007).

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { getMyActivity } from '../services/lots.ts';
import {
  createRoom,
  getMeInfo,
  joinRoom,
  recoverSession,
} from '../services/rooms.ts';

export function registerRoomRoutes(
  app: FastifyInstance,
  db: DrizzleDb,
  roomCreationKey: string,
): void {
  app.post<{
    Body: {
      title: string;
      code: string;
      adminPin: string;
      roomCreationKey: string;
      defaultAntiSnipingMinutes?: number;
    };
  }>('/api/rooms', async (req, reply) => {
    const room = await createRoom(db, roomCreationKey, req.body);
    return reply.status(201).send({ room });
  });

  app.post<{
    Params: { code: string };
    Body: { nickname: string; adminPin?: string };
  }>('/api/rooms/:code/join', async (req, reply) => {
    const result = await joinRoom(db, req.params.code, req.body);
    return reply.status(201).send(result);
  });

  app.post<{
    Params: { code: string };
    Body: { recoveryCode: string };
  }>('/api/rooms/:code/recover', async (req, reply) => {
    const result = await recoverSession(
      db,
      req.params.code,
      req.body.recoveryCode ?? '',
    );
    return reply.status(200).send(result);
  });

  app.get('/api/me', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const info = await getMeInfo(db, auth);
    return reply.status(200).send(info);
  });

  app.get('/api/me/activity', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const activity = await getMyActivity(db, auth.participant);
    return reply.status(200).send(activity);
  });
}
