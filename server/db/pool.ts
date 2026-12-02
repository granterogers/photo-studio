import pg from 'pg';
import { config } from '../config';

// Return numerics as numbers (costs are small) and bigints as numbers (file sizes < 2^53).
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

let pool: pg.Pool | null = null;

export function db(): pg.Pool {
  if (!pool) {
    const c = config();
    pool = new pg.Pool({
      connectionString: c.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      ssl: c.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
      options: '-c search_path=studio,public',
    });
  }
  return pool;
}

export async function closeDb() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

export async function one<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T> {
  const r = await q.query(sql, params);
  if (r.rows.length === 0) throw Object.assign(new Error('Not found'), { statusCode: 404, code: 'NOT_FOUND' });
  return r.rows[0] as T;
}

export async function maybe<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await q.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

export async function many<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await q.query(sql, params);
  return r.rows as T[];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
