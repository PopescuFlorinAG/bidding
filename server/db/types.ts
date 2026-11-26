// server/db/types.ts
// Shared Drizzle DB type alias used across services and tests.
// Covers both pg (production) and pglite (tests): both satisfy the drizzle query API.

import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema.ts';

// PgliteDatabase has the same surface area as NodePgDatabase for the query methods
// we use (select, insert, update, delete, transaction, for('update')).
// We type as NodePgDatabase<typeof schema> and cast at construction time.
export type DrizzleDb = NodePgDatabase<typeof schema>;
