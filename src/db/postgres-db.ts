import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg, { type PoolClient } from 'pg';
import type { DbClient } from './types.ts';

const { Pool, types } = pg;

// Keep Postgres INT8/DATE/TIMESTAMPTZ output types identical to SQLite so domain queries stay uniform.
types.setTypeParser(20, (val) => Number(val));
types.setTypeParser(1082, (val) => val);
types.setTypeParser(1184, (val) => new Date(val).toISOString());

class PgTxClient implements DbClient {
  readonly dialect = 'postgres' as const;
  private client: PoolClient;

  constructor(client: PoolClient) {
    this.client = client;
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.client.query(sql, params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const res = await this.client.query(sql, params);
    return res.rows[0] as T | undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = await this.client.query(sql, params);
    return { changes: res.rowCount ?? 0 };
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    // PostgreSQL supports nested transactions via SAVEPOINT. Each nested
    // transaction creates a unique savepoint so inner failures can roll back
    // to that point without aborting the entire outer transaction.
    const savepointName = `fg_sp_${crypto.randomBytes(8).toString('hex')}`;
    await this.client.query(`SAVEPOINT ${savepointName}`);
    try {
      const result = await fn(new PgTxClient(this.client));
      await this.client.query(`RELEASE SAVEPOINT ${savepointName}`);
      return result;
    } catch (err) {
      await this.client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
      throw err;
    }
  }

  async close(): Promise<void> {}
}

function shouldUseSsl(databaseUrl: string): boolean {
  const lower = databaseUrl.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  return !lower.includes('localhost') && !lower.includes('127.0.0.1');
}

export class PostgresDb implements DbClient {
  readonly dialect = 'postgres' as const;
  private pool: InstanceType<typeof Pool>;

  constructor(databaseUrl: string) {
    // Reuse a single tiny Pool per Lambda container so Supabase Session Pooler (max 15) is never exhausted.
    const g = globalThis as typeof globalThis & { __fgPgPools?: Map<string, InstanceType<typeof Pool>> };
    if (!g.__fgPgPools) g.__fgPgPools = new Map();
    const existing = g.__fgPgPools.get(databaseUrl);
    if (existing) {
      this.pool = existing;
      return;
    }

    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const pool = new Pool({
      connectionString: databaseUrl,
      max: isServerless ? 2 : 6,
      idleTimeoutMillis: isServerless ? 5_000 : 30_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: isServerless,
      ssl: shouldUseSsl(databaseUrl) ? { rejectUnauthorized: false } : undefined,
    });
    g.__fgPgPools.set(databaseUrl, pool);
    this.pool = pool;
  }

  async migrate(migrationPath: string): Promise<void> {
    const schema = fs.readFileSync(migrationPath, 'utf8');
    const name = path.basename(migrationPath);
    const checksum = crypto.createHash('sha256').update(schema).digest('hex');

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existing = await this.pool.query<{ checksum: string }>(
      `SELECT checksum FROM public.schema_migrations WHERE name = $1`,
      [name],
    );
    if (existing.rows[0]?.checksum === checksum) {
      return;
    }

    await this.pool.query(schema);
    await this.pool.query(
      `INSERT INTO public.schema_migrations (name, checksum, applied_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = NOW()`,
      [name, checksum],
    );
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(sql, params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const res = await this.pool.query(sql, params);
    return res.rows[0] as T | undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = await this.pool.query(sql, params);
    return { changes: res.rowCount ?? 0 };
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new PgTxClient(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
