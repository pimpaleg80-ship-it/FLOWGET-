import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { previewPath, type AppContext } from '../src/context.ts';

describe('FLUXGET Two Photo Deletion Options', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ownerToken: string;
  let ownerPhotographerId: string;
  let otherToken: string;
  let albumAId: string;
  let albumBId: string;
  const deletedStorageIds: string[] = [];
  let failStorageId: string | null = null;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-del-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'del.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-for-del-32-bytes!',
      JWT_SECRET: 'test-jwt-secret-del-32-bytes!!',
      ADMIN_EMAIL: 'admin-del@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    // Wrap storage.deleteObject to track Drive deletions & simulate Drive failures
    const origDelete = ctx.storage.deleteObject.bind(ctx.storage);
    ctx.storage.deleteObject = async (photographerId: string, storageObjectId: string) => {
      if (failStorageId && storageObjectId === failStorageId) {
        throw new Error('Drive API 503 unavailable');
      }
      deletedStorageIds.push(storageObjectId);
      await origDelete(photographerId, storageObjectId);
    };

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
    });
    const adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner-del@fluxget.test', full_name: 'Owner Studio', password: 'Password123!', activate_immediately: true }),
    });
    await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'other-del@fluxget.test', full_name: 'Other Studio', password: 'Password123!', activate_immediately: true }),
    });

    ownerToken = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner-del@fluxget.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    otherToken = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'other-del@fluxget.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    const phRow = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['owner-del@fluxget.test'],
    );
    assert.ok(phRow);
    ownerPhotographerId = phRow.id;

    const aRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Album A', event_date: '2026-12-10' }),
    });
    assert.equal(aRes.status, 201);
    albumAId = ((await aRes.json()) as { data: { album: { id: string } } }).data.album.id;

    const bRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Album B', event_date: '2026-12-11' }),
    });
    assert.equal(bRes.status, 201);
    albumBId = ((await bRes.json()) as { data: { album: { id: string } } }).data.album.id;
  });

  after(async () => {
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function seedPhoto(opts: {
    eventId: string;
    storageObjectId: string;
    thumbDriveId?: string;
    previewDriveId?: string;
    filename?: string;
  }) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const sha = crypto.createHash('sha256').update(`${id}-${opts.storageObjectId}`).digest('hex');

    await ctx.db.run(
      `INSERT INTO photo_assets (
        id, event_id, photographer_id, storage_provider, original_filename, mime_type, media_type,
        byte_size, sha256_hash, storage_object_id, thumbnail_file_id, preview_file_id,
        status, created_at, updated_at
      ) VALUES ($1, $2, $3, 'gdrive', $4, 'image/jpeg', 'image', 1024, $5, $6, $7, $8, 'ready', $9, $9)`,
      [
        id,
        opts.eventId,
        ownerPhotographerId,
        opts.filename ?? 'photo.jpg',
        sha,
        opts.storageObjectId,
        opts.thumbDriveId ?? null,
        opts.previewDriveId ?? null,
        now,
      ],
    );

    await ctx.db.run(
      `INSERT INTO face_index_records (id, event_id, photo_asset_id, provider, embedding_json, bbox_json, status, created_at)
       VALUES ($1, $2, $3, 'python_local', '[]', '{}', 'active', $4)`,
      [crypto.randomUUID(), opts.eventId, id, now],
    );
    await ctx.db.run(
      `INSERT INTO processing_jobs (id, job_type, photographer_id, event_id, photo_asset_id, status, run_after, created_at, updated_at)
       VALUES ($1, 'generate_preview', $2, $3, $4, 'succeeded', $5, $5, $5)`,
      [crypto.randomUUID(), ownerPhotographerId, opts.eventId, id, now],
    );

    const thumbFile = previewPath(ctx.config, opts.eventId, id, 'thumb');
    const mediumFile = previewPath(ctx.config, opts.eventId, id, 'medium');
    fs.mkdirSync(path.dirname(thumbFile), { recursive: true });
    fs.writeFileSync(thumbFile, 'thumb');
    fs.writeFileSync(mediumFile, 'medium');

    return id;
  }

  it('1. single-album photo: remove_from_album preserves Drive original and is idempotent; delete_permanently removes Drive original', async () => {
    deletedStorageIds.length = 0;
    const p1 = await seedPhoto({
      eventId: albumAId,
      storageObjectId: 'drive-orig-single-1',
      thumbDriveId: 'drive-thumb-single-1',
    });

    const removeRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [p1], mode: 'remove_from_album' }),
    });
    assert.equal(removeRes.status, 200);
    assert.equal(deletedStorageIds.includes('drive-orig-single-1'), false);
    assert.equal(deletedStorageIds.includes('drive-thumb-single-1'), true);
    assert.equal(fs.existsSync(previewPath(ctx.config, albumAId, p1, 'thumb')), false);
    assert.equal(fs.existsSync(previewPath(ctx.config, albumAId, p1, 'medium')), false);

    const row = await ctx.db.get<{ status: string; deleted_at: string | null }>(
      `SELECT status, deleted_at FROM photo_assets WHERE id = $1`,
      [p1],
    );
    assert.equal(row?.status, 'deleted');
    assert.ok(row?.deleted_at);

    const faceLeft = await ctx.db.get(`SELECT id FROM face_index_records WHERE photo_asset_id = $1`, [p1]);
    assert.equal(faceLeft, undefined);

    // Idempotent repeat call
    const repeatRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [p1], mode: 'remove_from_album' }),
    });
    assert.equal(repeatRes.status, 200);

    // Now test delete_permanently on a single-album photo
    deletedStorageIds.length = 0;
    const p2 = await seedPhoto({
      eventId: albumAId,
      storageObjectId: 'drive-orig-single-2',
      thumbDriveId: 'drive-thumb-single-2',
    });
    const permRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [p2], mode: 'delete_permanently' }),
    });
    assert.equal(permRes.status, 200);
    assert.equal(deletedStorageIds.includes('drive-orig-single-2'), true);
    assert.equal(deletedStorageIds.includes('drive-thumb-single-2'), true);
  });

  it('2. multi-album shared photo: remove_from_album keeps other album intact; delete_permanently removes from all albums', async () => {
    deletedStorageIds.length = 0;
    const sharedStorage = 'drive-shared-orig-1';
    const sharedThumb = 'drive-shared-thumb-1';

    const inA = await seedPhoto({ eventId: albumAId, storageObjectId: sharedStorage, thumbDriveId: sharedThumb });
    const inB = await seedPhoto({ eventId: albumBId, storageObjectId: sharedStorage, thumbDriveId: sharedThumb });

    // Remove from Album A only
    const resA = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [inA], mode: 'remove_from_album' }),
    });
    assert.equal(resA.status, 200);
    assert.equal(deletedStorageIds.includes(sharedStorage), false);
    assert.equal(deletedStorageIds.includes(sharedThumb), false);

    const rowB = await ctx.db.get<{ status: string; deleted_at: string | null }>(
      `SELECT status, deleted_at FROM photo_assets WHERE id = $1`,
      [inB],
    );
    assert.equal(rowB?.status, 'ready');
    assert.equal(rowB?.deleted_at, null);

    // Seed Album A again with the same shared Drive file, then delete_permanently from Album A -> deletes both A & B
    const inA2 = await seedPhoto({ eventId: albumAId, storageObjectId: sharedStorage, thumbDriveId: sharedThumb });
    const permAll = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [inA2], mode: 'delete_permanently' }),
    });
    assert.equal(permAll.status, 200);
    assert.equal(deletedStorageIds.includes(sharedStorage), true);
    assert.equal(deletedStorageIds.includes(sharedThumb), true);

    const rowAAfter = await ctx.db.get<{ status: string }>(`SELECT status FROM photo_assets WHERE id = $1`, [inA2]);
    const rowBAfter = await ctx.db.get<{ status: string }>(`SELECT status FROM photo_assets WHERE id = $1`, [inB]);
    assert.equal(rowAAfter?.status, 'deleted');
    assert.equal(rowBAfter?.status, 'deleted');
  });

  it('3. failed Google Drive deletion returns error, records status, and allows safe retry', async () => {
    const driveId = 'drive-fail-1';
    const pFail = await seedPhoto({ eventId: albumAId, storageObjectId: driveId });

    failStorageId = driveId;
    const failRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [pFail], mode: 'delete_permanently' }),
    });
    assert.equal(failRes.status, 502);

    const midRow = await ctx.db.get<{ status: string; deleted_at: string | null; deletion_error: string | null }>(
      `SELECT status, deleted_at, deletion_error FROM photo_assets WHERE id = $1`,
      [pFail],
    );
    assert.equal(midRow?.status, 'deleting');
    assert.equal(midRow?.deleted_at, null);
    assert.ok(midRow?.deletion_error?.includes('503'));

    // Recover Drive and safely retry
    failStorageId = null;
    const retryRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [pFail], mode: 'delete_permanently' }),
    });
    assert.equal(retryRes.status, 200);

    const finalRow = await ctx.db.get<{ status: string; deleted_at: string | null; deletion_error: string | null }>(
      `SELECT status, deleted_at, deletion_error FROM photo_assets WHERE id = $1`,
      [pFail],
    );
    assert.equal(finalRow?.status, 'deleted');
    assert.ok(finalRow?.deleted_at);
    assert.equal(finalRow?.deletion_error, null);
  });

  it('4. failed related-data cleanup records error, avoids false success, and succeeds on retry', async () => {
    const pCleanup = await seedPhoto({ eventId: albumAId, storageObjectId: 'drive-cleanup-1' });

    const origRun = ctx.db.run.bind(ctx.db);
    let failOnce = true;
    ctx.db.run = async (sql: string, params?: unknown[]) => {
      if (failOnce && sql.includes('DELETE FROM face_index_records')) {
        failOnce = false;
        throw new Error('Transient cleanup lock');
      }
      return origRun(sql, params);
    };

    try {
      const failRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ file_ids: [pCleanup], mode: 'remove_from_album' }),
      });
      assert.equal(failRes.status, 502);

      const midRow = await ctx.db.get<{ status: string; deleted_at: string | null; deletion_error: string | null }>(
        `SELECT status, deleted_at, deletion_error FROM photo_assets WHERE id = $1`,
        [pCleanup],
      );
      assert.equal(midRow?.status, 'deleting');
      assert.equal(midRow?.deleted_at, null);
      assert.ok(midRow?.deletion_error?.includes('Transient cleanup lock'));

      const retryRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ file_ids: [pCleanup], mode: 'remove_from_album' }),
      });
      assert.equal(retryRes.status, 200);

      const finalRow = await ctx.db.get<{ status: string; deleted_at: string | null }>(
        `SELECT status, deleted_at FROM photo_assets WHERE id = $1`,
        [pCleanup],
      );
      assert.equal(finalRow?.status, 'deleted');
      assert.ok(finalRow?.deleted_at);
    } finally {
      ctx.db.run = origRun;
    }
  });

  it('5. user without deletion permission cannot remove or permanently delete the photo', async () => {
    deletedStorageIds.length = 0;
    const pProtected = await seedPhoto({ eventId: albumAId, storageObjectId: 'drive-protected-1' });

    const unauthRes = await app.request(`/api/albums/${albumAId}/media/${pProtected}?mode=delete_permanently`, {
      method: 'DELETE',
    });
    assert.equal(unauthRes.status, 401);

    const otherSingleRes = await app.request(`/api/albums/${albumAId}/media/${pProtected}?mode=delete_permanently`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherSingleRes.status, 404);

    const otherBatchRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [pProtected], mode: 'delete_permanently' }),
    });
    assert.equal(otherBatchRes.status, 200);
    const body = (await otherBatchRes.json()) as { data: { deleted_count: number } };
    assert.equal(body.data.deleted_count, 0);
    assert.equal(deletedStorageIds.includes('drive-protected-1'), false);

    const row = await ctx.db.get<{ status: string; deleted_at: string | null }>(
      `SELECT status, deleted_at FROM photo_assets WHERE id = $1`,
      [pProtected],
    );
    assert.equal(row?.status, 'ready');
    assert.equal(row?.deleted_at, null);
  });
});
