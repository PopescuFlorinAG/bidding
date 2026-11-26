// server/routes/notifications.ts
// Notification listing and read-state routes (C-001).

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notifications.ts';

export function registerNotificationRoutes(
  app: FastifyInstance,
  db: DrizzleDb,
): void {
  app.get('/api/notifications', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const data = await listNotifications(db, auth.participant.id);
    return reply.status(200).send(data);
  });

  app.post<{ Params: { id: string } }>(
    '/api/notifications/:id/read',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      await markNotificationRead(db, auth.participant.id, req.params.id);
      return reply.status(200).send({ ok: true });
    },
  );

  app.post('/api/notifications/read-all', async (req, reply) => {
    const auth = await requireAuth(db, req);
    await markAllNotificationsRead(db, auth.participant.id);
    return reply.status(200).send({ ok: true });
  });
}
