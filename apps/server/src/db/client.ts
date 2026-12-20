import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  pool: Pool;
  db: Database;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createDatabase(connectionString: string): DbHandle {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  const db = drizzle(pool, { schema });

  return {
    pool,
    db,
    async ping() {
      try {
        const res = await pool.query('SELECT 1 AS ok');
        return res.rowCount === 1;
      } catch {
        return false;
      }
    },
    async close() {
      await pool.end();
    },
  };
}
