// server/routes/lots.ts
// Lot CRUD, bytea photo upload/streaming (D-006), and watchlist routes (C-001).

import type { FastifyInstance } from 'fastify';
import type { IncrementMode } from '../../shared/bidding.ts';
import { requireAuth } from '../app.ts';
import type { DrizzleDb } from '../db/types.ts';
import { HttpError } from '../lib/auth.ts';
import {
  createLot,
  getLotDetail,
  getLotPhotoBinary,
  listRoomLots,
  toggleWatch,
  updateLot,
  uploadLotPhoto,
} from '../services/lots.ts';

export function registerLotRoutes(app: FastifyInstance, db: DrizzleDb): void {
  app.get<{
    Params: { code: string };
    Querystring: { status?: string; q?: string };
  }>('/api/rooms/:code/lots', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const filters: { status?: string; q?: string } = {};
    if (req.query.status !== undefined) filters.status = req.query.status;
    if (req.query.q !== undefined) filters.q = req.query.q;
    const data = await listRoomLots(
      db,
      req.params.code,
      auth.participant,
      filters,
    );
    return reply.status(200).send(data);
  });

  app.get<{ Params: { id: string } }>('/api/lots/:id', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const data = await getLotDetail(db, req.params.id, auth.participant);
    return reply.status(200).send(data);
  });

  app.post<{
    Body: {
      title: string;
      description?: string;
      startingPrice: number;
      incrementMode: IncrementMode;
      fixedIncrement?: number;
      antiSnipingMinutes?: number;
      startsAt: string;
      endsAt: string;
      photoUrls?: string[];
    };
  }>('/api/lots', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const lot = await createLot(
      db,
      auth.participant,
      auth.room.defaultAntiSnipingMinutes,
      req.body,
    );
    return reply.status(201).send({ lot });
  });

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      description?: string;
      startingPrice?: number;
      incrementMode?: IncrementMode;
      fixedIncrement?: number;
      antiSnipingMinutes?: number;
      startsAt?: string;
      endsAt?: string;
    };
  }>('/api/lots/:id', async (req, reply) => {
    const auth = await requireAuth(db, req);
    const lot = await updateLot(db, req.params.id, auth.participant, req.body);
    return reply.status(200).send({ lot });
  });

  app.post<{ Params: { id: string } }>(
    '/api/lots/:id/photos',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const file = await req.file();
      if (!file) {
        throw new HttpError(400, 'MISSING_FILE', 'Multipart photo file is required.');
      }
      const buffer = await file.toBuffer();
      const photo = await uploadLotPhoto(db, req.params.id, auth.participant, {
        mimeType: file.mimetype,
        buffer,
      });
      return reply.status(201).send({ photo });
    },
  );

  app.get<{ Params: { photoId: string } }>(
    '/api/lot-photos/:photoId',
    async (req, reply) => {
      const { mimeType, data } = await getLotPhotoBinary(
        db,
        req.params.photoId,
      );
      return reply
        .status(200)
        .header('Content-Type', mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'public, max-age=86400')
        .send(data);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/lots/:id/watch',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const res = await toggleWatch(
        db,
        auth.participant.id,
        auth.participant.roomId,
        req.params.id,
        true,
      );
      return reply.status(200).send(res);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/lots/:id/watch',
    async (req, reply) => {
      const auth = await requireAuth(db, req);
      const res = await toggleWatch(
        db,
        auth.participant.id,
        auth.participant.roomId,
        req.params.id,
        false,
      );
      return reply.status(200).send(res);
    },
  );
}
