import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.ts';
import { PostgresDb } from './postgres-db.ts';
import { SqliteDb } from './sqlite-db.ts';
import type { DbClient } from './types.ts';

export type { DbClient } from './types.ts';

export async function runPostgresMigrations(pg: PostgresDb): Promise<string[]> {
  const dir = path.resolve(process.cwd(), 'migrations/postgres');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await pg.migrate(path.join(dir, file));
  }
  return files;
}

export async function createDb(config: AppConfig): Promise<DbClient> {
  if (config.dbDriver === 'postgres') {
    if (!config.databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
    }
    const pg = new PostgresDb(config.databaseUrl);
    if (process.env.SKIP_DB_MIGRATE !== 'true') {
      await runPostgresMigrations(pg);
    }
    return pg;
  }
  return new SqliteDb(config.sqlitePath, path.resolve(process.cwd(), 'migrations/sqlite/001_init.sql'));
}
