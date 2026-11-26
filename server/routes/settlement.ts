// server/routes/settlement.ts
// Seller/Admin settlement action routes (C-001, D-010).

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { markLotSettlement } from '../services/settlement.ts';

export function registerSettlementRoutes(
  app: FastifyInstance,
  db: DrizzleDb,
): void {
  app.post<{ Params: { id: string } }>(
    '/api/lots/:id/settlement/paid',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const lot = await markLotSettlement(
        db,
        req.params.id,
        auth.participant,
        'paid',
      );
      return reply.status(200).send({ lot });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/lots/:id/settlement/handed-over',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const lot = await markLotSettlement(
        db,
        req.params.id,
        auth.participant,
        'handed_over',
      );
      return reply.status(200).send({ lot });
    },
  );
}
