// server/db/migrate.ts
// CLI migration runner: `npm run db:migrate`
// Applies all SQL migrations in server/db/migrations/ using the DATABASE_URL env var.

import { createPgDb, createMemoryDb } from './index.ts';

const url = process.env['DATABASE_URL'];
console.log(url ? `Migrating against ${url}` : 'DATABASE_URL unset — using in-memory PGlite (dry run)');

const handle = url ? await createPgDb(url) : await createMemoryDb();
await handle.close();
console.log('Migrations applied successfully.');
