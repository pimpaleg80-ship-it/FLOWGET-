import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { DbClient } from './types.ts';

function mapDollarParams(sql: string, params: unknown[]): { sql: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = [];
  const mapped = sql.replace(/\$(\d+)/g, (_, numStr) => {
    const idx = Number(numStr) - 1;
    const val = params[idx];
    values.push((val === undefined ? null : val) as SQLInputValue);
    return '?';
  });
  return { sql: mapped, values };
}

export class SqliteDb implements DbClient {
  readonly dialect = 'sqlite' as const;
  private db: DatabaseSync;

  private txChain: Promise<unknown> = Promise.resolve();

  constructor(dbPath: string, migrationPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    const schema = fs.readFileSync(migrationPath, 'utf8');
    this.db.exec(schema);
    this.ensureColumn('google_drive_connections', 'google_account_id', 'TEXT');
    this.ensureColumn('google_drive_connections', 'albums_folder_id', 'TEXT');
    this.ensureColumn('google_drive_connections', 'connected_at', 'TEXT');
    this.ensureColumn('events', 'cover_file_id', 'TEXT');
    this.ensureColumn('events', 'drive_folder_id', 'TEXT');
    this.ensureColumn('events', 'photos_folder_id', 'TEXT');
    this.ensureColumn('events', 'videos_folder_id', 'TEXT');
    this.ensureColumn('events', 'other_media_folder_id', 'TEXT');
    this.ensureColumn('events', 'downloads_enabled', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('event_access_tokens', 'encrypted_token', 'TEXT');
    this.ensureColumn('photo_assets', 'media_type', "TEXT NOT NULL DEFAULT 'image'");
    this.ensureColumn('photo_assets', 'drive_folder_id', 'TEXT');
    this.ensureColumn('photo_assets', 'video_duration_ms', 'INTEGER');
    this.ensureColumn('photo_assets', 'drive_thumbnail_link', 'TEXT');
    this.ensureColumn('photo_assets', 'drive_thumbnail_cached_at', 'TEXT');
    this.ensureColumn('photo_assets', 'drive_modified_at', 'TEXT');
    this.ensureColumn('upload_sessions', 'media_type', "TEXT NOT NULL DEFAULT 'image'");
    this.ensureColumn('upload_sessions', 'drive_folder_id', 'TEXT');
    this.ensureColumn('profiles', 'is_superadmin', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('photo_assets', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('photo_assets', 'last_error', 'TEXT');
    this.ensureColumn('events', 'upload_enabled', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('events', 'thumbnail_folder_id', 'TEXT');
    this.ensureColumn('events', 'preview_folder_id', 'TEXT');
    this.ensureColumn('events', 'large_preview_folder_id', 'TEXT');
    this.ensureColumn('photo_assets', 'thumbnail_file_id', 'TEXT');
    this.ensureColumn('photo_assets', 'preview_file_id', 'TEXT');
    this.ensureColumn('photo_assets', 'large_preview_file_id', 'TEXT');
    this.ensureColumn('photo_assets', 'thumbnail_size', 'INTEGER');
    this.ensureColumn('photo_assets', 'preview_size', 'INTEGER');
    this.ensureColumn('photo_assets', 'large_preview_size', 'INTEGER');
    this.ensureColumn('photo_assets', 'processing_error', 'TEXT');
    this.ensureColumn('events', 'event_ends_at', 'TEXT');
    this.ensureColumn('events', 'event_expiry_at', 'TEXT');
    this.ensureColumn('events', 'drive_retention_action', "TEXT NOT NULL DEFAULT 'keep'");
    this.ensureColumn('events', 'cleanup_status', "TEXT NOT NULL DEFAULT 'none'");
    this.ensureColumn('events', 'cleanup_started_at', 'TEXT');
    this.ensureColumn('events', 'cleanup_completed_at', 'TEXT');
    this.ensureColumn('events', 'guest_design_json', 'TEXT');
    this.ensureColumn('events', 'plan_id', 'TEXT');
    this.ensureColumn('events', 'plan_slug', 'TEXT');
    this.ensureColumn('events', 'plan_name', 'TEXT');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS event_cleanup_jobs (
        id TEXT PRIMARY KEY,
        photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL,
        event_name TEXT NOT NULL,
        drive_retention_action TEXT NOT NULL,
        drive_folder_id TEXT,
        target_drive_ids_json TEXT NOT NULL DEFAULT '[]',
        trashed_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'cleanup_pending',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 6,
        next_retry_at TEXT NOT NULL,
        locked_at TEXT,
        locked_by TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      )
    `);
    this.ensureColumn('event_cleanup_jobs', 'photographer_name', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'photographer_email', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'plan_name', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'plan_slug', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'retention_days', 'INTEGER');
    this.ensureColumn('event_cleanup_jobs', 'album_created_at', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'expiry_at', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'admin_profile_id', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'admin_email', 'TEXT');
    this.ensureColumn('event_cleanup_jobs', 'records_removed_json', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('event_cleanup_jobs', 'total_records_removed', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('event_cleanup_jobs', 'deleted_source', "TEXT NOT NULL DEFAULT 'admin_manual'");
    this.ensureColumn('event_cleanup_jobs', 'override_reason', 'TEXT');
  }

  private ensureColumn(table: string, col: string, def: string): void {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!rows.some((r) => r.name === col)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const mapped = mapDollarParams(sql, params);
    return this.db.prepare(mapped.sql).all(...mapped.values) as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const mapped = mapDollarParams(sql, params);
    return this.db.prepare(mapped.sql).get(...mapped.values) as T | undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const mapped = mapDollarParams(sql, params);
    const res = this.db.prepare(mapped.sql).run(...mapped.values);
    return { changes: Number(res.changes ?? 0) };
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    // txChain serializes concurrent transaction requests on the same
    // SQLite connection so they never interleave. Each transaction runs
    // BEGIN IMMEDIATE ... COMMIT/ROLLBACK atomically.
    const runTx = async () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(this);
        this.db.exec('COMMIT');
        return result;
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    };
    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
