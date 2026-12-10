import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { DbClient } from '../src/db/types.ts';

describe('SQLite transaction serialization & correctness', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: Awaited<ReturnType<typeof createApp>>['ctx'];
  let db: DbClient;

  async function jsonReq(method: string, urlPath: string, body?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-tx-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'tx.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-tx-32-bytes!!',
      JWT_SECRET: 'test-jwt-secret-tx-32-bytes!!!',
      ADMIN_EMAIL: 'admin-tx@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });
    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;
    db = ctx.db;

    // Bootstrap admin
    await jsonReq('POST', '/api/v1/auth/login', {
      email: cfg.localAdminEmail,
      password: cfg.localAdminPassword,
    });
  });

  after(() => {
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('concurrent transactions serialize without deadlock', async () => {
    // Launch 10 concurrent transactions; all must complete.
    const results = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        return db.transaction(async () => {
          const now = new Date().toISOString();
          await db.run(
            `INSERT INTO profiles (id, email, full_name, role, password_hash, created_at, updated_at)
             VALUES ($1, $2, $3, 'photographer', $4, $5, $5)`,
            [`tx-conc-${i}`, `conc${i}@test.test`, `Conc ${i}`, 'hash', now],
          );
          return i;
        });
      }),
    );
    assert.equal(results.length, 10);
    for (const r of results) assert.equal(typeof r, 'number');

    // All 10 rows should be persisted
    for (let i = 0; i < 10; i++) {
      const row = await db.get<{ id: string }>(
        `SELECT id FROM profiles WHERE email = $1`,
        [`conc${i}@test.test`],
      );
      assert.ok(row, `profile conc${i} should exist`);
    }
  });

  it('transaction rollback discards all changes', async () => {
    let threw = false;
    try {
      await db.transaction(async () => {
        const now = new Date().toISOString();
        await db.run(
          `INSERT INTO profiles (id, email, full_name, role, password_hash, created_at, updated_at)
           VALUES ($1, $2, $3, 'photographer', $4, $5, $5)`,
          ['tx-rollback-1', 'rollback1@test.test', 'Rollback 1', 'hash', now],
        );
        throw new Error('simulated failure');
      });
    } catch {
      threw = true;
    }
    assert.equal(threw, true, 'transaction error should propagate');

    // The rolled-back row should NOT exist
    const row = await db.get<{ id: string }>(
      `SELECT id FROM profiles WHERE email = $1`,
      ['rollback1@test.test'],
    );
    assert.equal(row, undefined, 'rolled-back profile should not exist');
  });

  it('committed transaction changes are visible to subsequent transactions', async () => {
    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO profiles (id, email, full_name, role, password_hash, created_at, updated_at)
         VALUES ($1, $2, $3, 'photographer', $4, $5, $5)`,
        ['tx-commit-1', 'commit1@test.test', 'Commit 1', 'hash', now],
      );
    });

    const row = await db.get<{ id: string }>(
      `SELECT id FROM profiles WHERE email = $1`,
      ['commit1@test.test'],
    );
    assert.ok(row, 'committed profile should exist');
  });
});
