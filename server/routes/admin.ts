// server/routes/admin.ts
// Admin lot cancellation, participant ban/unban + replay, and settlement export (C-001, D-009, D-010).

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import type { LotLockManager } from '../lib/lock.ts';
import { cancelLot } from '../services/lots.ts';
import {
  banParticipantAndReplay,
  listRoomParticipants,
  unbanParticipant,
} from '../services/moderation.ts';
import { buildSettlementReport } from '../services/settlement.ts';
import type { RealtimeBroadcaster } from '../ws/broadcaster.ts';

export function registerAdminRoutes(
  app: FastifyInstance,
  db: DrizzleDb,
  lockManager: LotLockManager,
  broadcaster: RealtimeBroadcaster | null,
): void {
  app.post<{ Params: { id: string } }>(
    '/api/admin/lots/:id/cancel',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const lot = await cancelLot(
        db,
        lockManager,
        broadcaster,
        auth.participant,
        req.params.id,
      );
      return reply.status(200).send({ lot });
    },
  );

  app.get('/api/admin/participants', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const list = await listRoomParticipants(db, auth.participant);
    return reply.status(200).send({ participants: list });
  });

  app.post<{ Params: { id: string } }>(
    '/api/admin/participants/:id/ban',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const result = await banParticipantAndReplay(
        db,
        lockManager,
        broadcaster,
        auth.participant,
        req.params.id,
      );
      return reply.status(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/admin/participants/:id/unban',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const participant = await unbanParticipant(
        db,
        auth.participant,
        req.params.id,
      );
      return reply.status(200).send({ participant });
    },
  );

  app.get<{ Querystring: { format?: string } }>(
    '/api/admin/settlement-report',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const format = req.query.format === 'json' ? 'json' : 'csv';
      const report = await buildSettlementReport(db, auth.participant, format);
      return reply
        .status(200)
        .header('Content-Type', report.contentType)
        .send(report.body);
    },
  );
}
