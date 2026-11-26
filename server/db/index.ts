// server/db/index.ts
// DB client factory used by services and tests.
//
// - When DATABASE_URL is set → real pg.Pool (production / CI)
// - When DATABASE_URL is unset → PGlite in-memory (local tests, no install required)
//
// createDb(url?) returns { db, close } where db is a DrizzleDb instance.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type { DrizzleDb } from './types.ts';

export interface DbHandle {
  db: import('./types.ts').DrizzleDb;
  close: () => Promise<void>;
}

const MIGRATIONS_DIR = join(
  fileURLToPath(import.meta.url),
  '..',
  'migrations',
);

/**
 * Applies all *.sql migration files in MIGRATIONS_DIR in lexicographic order.
 * Uses a _migrations tracking table so each file runs at most once.
 * rawExec must accept a SQL string and return { rows: unknown[] } or similar.
 */
export async function runMigrations(
  rawExec: (sql: string) => Promise<{ rows?: unknown[] } | unknown>,
): Promise<void> {
  await rawExec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const rows = (await rawExec(
      `SELECT 1 FROM _migrations WHERE name = '${file.replace(/'/g, "''")}'`,
    )) as { rows?: unknown[] } | null;

    const count = rows && Array.isArray(rows.rows) ? rows.rows.length : 0;
    if (count > 0) continue;

    const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
    await rawExec(sql);
    await rawExec(`INSERT INTO _migrations (name) VALUES ('${file.replace(/'/g, "''")}')`);
  }
}

/**
 * Creates a DrizzleDB handle using pg.Pool (requires DATABASE_URL).
 */
export async function createPgDb(databaseUrl: string): Promise<DbHandle> {
  const { Pool } = await import('pg');
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const schema = await import('./schema.ts');

  const pool = new Pool({ connectionString: databaseUrl });

  await runMigrations(async (sql) => pool.query(sql));

  return {
    db: drizzle(pool, { schema }) as import('./types.ts').DrizzleDb,
    close: async () => { await pool.end(); },
  };
}

/**
 * Creates a DrizzleDB handle using PGlite (in-memory, no install required).
 * Used in tests when DATABASE_URL is unset.
 */
export async function createMemoryDb(): Promise<DbHandle> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const schema = await import('./schema.ts');

  const client = new PGlite();
  await client.waitReady;

  // PGlite exec supports multi-statement SQL scripts (migrations) and returns Results[]
  await runMigrations(async (sql) => {
    const results = await client.exec(sql);
    return { rows: results[0]?.rows ?? [] };
  });

  return {
    db: drizzle(client, { schema }) as unknown as import('./types.ts').DrizzleDb,
    close: async () => { await client.close(); },
  };
}

/**
 * Returns the appropriate DB handle based on environment.
 * Tests and dev tools call this; production code calls createPgDb directly.
 */
export async function createDb(): Promise<DbHandle> {
  const url = process.env['DATABASE_URL'];
  return url ? createPgDb(url) : createMemoryDb();
}
