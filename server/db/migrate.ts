// server/db/migrate.ts
// CLI migration runner: `npm run db:migrate`
// Applies all SQL migrations in server/db/migrations/ using the DATABASE_URL env var.

import { createPgDb, createMemoryDb } from './index.ts';

function redactDatabaseUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.password) {
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return raw.replace(/\/\/([^:@/]+):([^@/]+)@/, '//$1:***@');
  }
}

const url = process.env['DATABASE_URL'];
console.log(
  url
    ? `Migrating against ${redactDatabaseUrl(url)}`
    : 'DATABASE_URL unset — using in-memory PGlite (dry run)',
);

const handle = url ? await createPgDb(url) : await createMemoryDb();
await handle.close();
console.log('Migrations applied successfully.');
