// server/index.ts
// Production/dev entrypoint: boots PostgreSQL/PGlite, Fastify REST, WS hub, and scheduler.

import { buildApp } from './app.ts';
import { createDb } from './db/index.ts';
import { AuctionScheduler } from './jobs/scheduler.ts';
import { LotLockManager } from './lib/lock.ts';
import { RealtimeHub } from './ws/hub.ts';

async function main(): Promise<void> {
  const { db, close: closeDb } = await createDb();
  const lockManager = new LotLockManager();
  const hub = new RealtimeHub(db);
  const app = buildApp({ db, lockManager, broadcaster: hub });
  const scheduler = new AuctionScheduler(db, lockManager, hub);

  hub.attach(app.server);
  await scheduler.runStartupCatchUp();
  scheduler.start();

  const port = Number(process.env['PORT'] ?? 3000);
  const host = process.env['HOST'] ?? '0.0.0.0';
  await app.listen({ port, host });
  console.log(`Bidding server listening on http://${host}:${port}`);

  const shutdown = async () => {
    scheduler.stop();
    await hub.close();
    await app.close();
    await closeDb();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
