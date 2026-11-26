// server/tests/helpers/db.ts
// Shared test helper: creates a fresh in-memory PGlite DB with migrations applied.
// Each test file should call createTestDb() in beforeAll and close() in afterAll.

import { createMemoryDb } from '../../db/index.ts';
import type { DbHandle } from '../../db/index.ts';

export type { DbHandle };

export async function createTestDb(): Promise<DbHandle> {
  return createMemoryDb();
}
