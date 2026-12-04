import { loadConfig } from '../src/config.ts';
import { runPostgresMigrations } from '../src/db/index.ts';
import { PostgresDb } from '../src/db/postgres-db.ts';

const config = loadConfig();
if (!config.databaseUrl) {
  console.error('DATABASE_URL is missing in .env');
  process.exit(1);
}

const db = new PostgresDb(config.databaseUrl);
try {
  const files = await runPostgresMigrations(db);
  const tables = await db.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  console.log('[db:push] Applied PostgreSQL migrations:', files.join(', '));
  console.log('[db:push] Public tables:', tables.map((t) => t.tablename).join(', '));
} finally {
  await db.close();
}
