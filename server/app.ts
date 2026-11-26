// server/app.ts
// Fastify application factory (REST API C-001 + multipart photo upload D-006).

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { DrizzleDb } from './db/types.ts';
import { HttpError } from './lib/auth.ts';
import type { LotLockManager } from './lib/lock.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerBidRoutes } from './routes/bids.ts';
import { registerLotRoutes } from './routes/lots.ts';
import { registerNotificationRoutes } from './routes/notifications.ts';
import { registerRoomRoutes } from './routes/rooms.ts';
import { registerSettlementRoutes } from './routes/settlement.ts';
import { MAX_PHOTO_BYTES } from './services/lots.ts';
import { authenticateToken, type AuthContext } from './services/rooms.ts';
import type { RealtimeBroadcaster } from './ws/broadcaster.ts';

export interface AppDeps {
  db: DrizzleDb;
  lockManager: LotLockManager;
  broadcaster?: RealtimeBroadcaster | null;
  roomCreationKey?: string;
}

export async function requireAuth(
  db: DrizzleDb,
  req: FastifyRequest,
): Promise<AuthContext> {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Missing Bearer token.');
  }
  const token = header.slice('Bearer '.length);
  return authenticateToken(db, token);
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  const roomCreationKey =
    deps.roomCreationKey ?? process.env['ROOM_CREATION_KEY'] ?? '';
  const broadcaster = deps.broadcaster ?? null;

  void app.register(multipart, {
    limits: {
      fileSize: MAX_PHOTO_BYTES + 1024, // allow handler to return clean 400 on > 5 MB
      files: 1,
    },
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
      });
    }
    const maybeMultipart = err as { statusCode?: number; code?: string; message?: string };
    if (maybeMultipart.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.status(400).send({
        error: 'PHOTO_TOO_LARGE',
        message: 'Photo exceeds maximum 5 MB size limit.',
      });
    }
    if (maybeMultipart.statusCode && maybeMultipart.statusCode >= 400 && maybeMultipart.statusCode < 500) {
      return reply.status(maybeMultipart.statusCode).send({
        error: maybeMultipart.code ?? 'BAD_REQUEST',
        message: maybeMultipart.message ?? 'Bad request.',
      });
    }
    return reply.status(500).send({
      error: 'INTERNAL_ERROR',
      message: 'Internal server error.',
    });
  });

  app.get('/api/health', async () => ({
    ok: true,
    serverNow: new Date().toISOString(),
  }));

  registerRoomRoutes(app, deps.db, roomCreationKey);
  registerLotRoutes(app, deps.db);
  registerBidRoutes(app, deps.db, deps.lockManager, broadcaster);
  registerNotificationRoutes(app, deps.db);
  registerSettlementRoutes(app, deps.db);
  registerAdminRoutes(app, deps.db, deps.lockManager, broadcaster);

  const clientDistDir = join(
    fileURLToPath(import.meta.url),
    '..',
    '..',
    'dist',
    'client',
  );
  if (existsSync(join(clientDistDir, 'index.html'))) {
    void app.register(fastifyStatic, {
      root: clientDistDir,
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: 'Endpoint not found.',
        });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
