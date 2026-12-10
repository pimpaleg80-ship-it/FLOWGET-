import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { previewPath, type AppContext } from '../src/context.ts';
import { sanitizeUserErrorMessage } from '../src/routes/http-errors.ts';
import { PlansService } from '../src/services/billing/plans.service.ts';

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
    byteSize?: number;
  }) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const sha = crypto.createHash('sha256').update(`${id}-${opts.storageObjectId}`).digest('hex');
    const byteSize = opts.byteSize ?? 1024;

    await ctx.db.run(
      `INSERT INTO photo_assets (
        id, event_id, photographer_id, storage_provider, original_filename, mime_type, media_type,
        byte_size, sha256_hash, storage_object_id, thumbnail_file_id, preview_file_id,
        status, created_at, updated_at
      ) VALUES ($1, $2, $3, 'gdrive', $4, 'image/jpeg', 'image', $5, $6, $7, $8, $9, 'ready', $10, $10)`,
      [
        id,
        opts.eventId,
        ownerPhotographerId,
        opts.filename ?? 'photo.jpg',
        byteSize,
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
    await ctx.db.run(
      `INSERT INTO upload_sessions (
        id, event_id, photographer_id, photo_asset_id, client_upload_id, original_filename, mime_type,
        media_type, expected_bytes, uploaded_bytes, sha256_hash, status, expires_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 'image/jpeg', 'image', $7, $7, $8, 'completed', $9, $9, $9)`,
      [
        crypto.randomUUID(),
        opts.eventId,
        ownerPhotographerId,
        id,
        `client-${id}`,
        opts.filename ?? 'photo.jpg',
        byteSize,
        sha,
        now,
      ],
    );
    let tokenRow = await ctx.db.get<{ id: string }>(
      `SELECT id FROM event_access_tokens WHERE event_id = $1 LIMIT 1`,
      [opts.eventId],
    );
    if (!tokenRow) {
      const tokenId = crypto.randomUUID();
      await ctx.db.run(
        `INSERT INTO event_access_tokens (id, event_id, token_hash, token_prefix, created_at)
         VALUES ($1, $2, $3, 'tok_', $4)`,
        [tokenId, opts.eventId, crypto.randomUUID(), now],
      );
      tokenRow = { id: tokenId };
    }
    await ctx.db.run(
      `INSERT INTO download_logs (
        id, event_id, photo_asset_id, access_token_id, download_type, asset_count, bytes_served, ip_hash, created_at
      ) VALUES ($1, $2, $3, $4, 'single', 1, $5, 'test-ip-hash', $6)`,
      [crypto.randomUUID(), opts.eventId, id, tokenRow.id, byteSize, now],
    );

    const thumbFile = previewPath(ctx.config, opts.eventId, id, 'thumb');
    const mediumFile = previewPath(ctx.config, opts.eventId, id, 'medium');
    fs.mkdirSync(path.dirname(thumbFile), { recursive: true });
    fs.writeFileSync(thumbFile, 'thumb');
    fs.writeFileSync(mediumFile, 'medium');

    return id;
  }

  it('1. single-album photo: remove_from_album hard-deletes Supabase records while keeping ALL Drive files intact; delete_permanently removes Drive files and DB rows', async () => {
    deletedStorageIds.length = 0;
    const p1 = await seedPhoto({
      eventId: albumAId,
      storageObjectId: 'drive-orig-single-1',
      thumbDriveId: 'drive-thumb-single-1',
      previewDriveId: 'drive-prev-single-1',
      byteSize: 2048,
    });
    await ctx.db.run(`UPDATE events SET cover_file_id = $1 WHERE id = $2`, [p1, albumAId]);

    const albumBeforeRes = await app.request(`/api/albums/${albumAId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(albumBeforeRes.status, 200);
    const albumBefore = (await albumBeforeRes.json()) as { data: { album: { photo_count: number; total_bytes: number } } };
    assert.equal(albumBefore.data.album.photo_count, 1);
    assert.equal(albumBefore.data.album.total_bytes, 2048);

    const removeRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [p1], mode: 'remove_from_album' }),
    });
    assert.equal(removeRes.status, 200);
    // CRITICAL: remove_from_album must NOT delete originals OR Drive thumbnails/previews
    assert.equal(deletedStorageIds.length, 0);
    assert.equal(deletedStorageIds.includes('drive-orig-single-1'), false);
    assert.equal(deletedStorageIds.includes('drive-thumb-single-1'), false);
    assert.equal(deletedStorageIds.includes('drive-prev-single-1'), false);
    assert.equal(fs.existsSync(previewPath(ctx.config, albumAId, p1, 'thumb')), false);
    assert.equal(fs.existsSync(previewPath(ctx.config, albumAId, p1, 'medium')), false);

    const row = await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [p1]);
    assert.equal(row, undefined);

    const faceLeft = await ctx.db.get(`SELECT id FROM face_index_records WHERE photo_asset_id = $1`, [p1]);
    const jobsLeft = await ctx.db.get(`SELECT id FROM processing_jobs WHERE photo_asset_id = $1`, [p1]);
    const sessionsLeft = await ctx.db.get(`SELECT id FROM upload_sessions WHERE photo_asset_id = $1`, [p1]);
    const dlLeft = await ctx.db.get(`SELECT id FROM download_logs WHERE photo_asset_id = $1`, [p1]);
    const evRow = await ctx.db.get<{ cover_file_id: string | null }>(`SELECT cover_file_id FROM events WHERE id = $1`, [albumAId]);
    assert.equal(faceLeft, undefined);
    assert.equal(jobsLeft, undefined);
    assert.equal(sessionsLeft, undefined);
    assert.equal(dlLeft, undefined);
    assert.equal(evRow?.cover_file_id, null);

    const albumAfterRes = await app.request(`/api/albums/${albumAId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(albumAfterRes.status, 200);
    const albumAfter = (await albumAfterRes.json()) as { data: { album: { photo_count: number; total_bytes: number } } };
    assert.equal(albumAfter.data.album.photo_count, 0);
    assert.equal(albumAfter.data.album.total_bytes, 0);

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
      previewDriveId: 'drive-prev-single-2',
    });
    const permRes = await app.request(`/api/albums/${albumAId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [p2], mode: 'delete_permanently' }),
    });
    assert.equal(permRes.status, 200);
    assert.equal(deletedStorageIds.includes('drive-orig-single-2'), true);
    assert.equal(deletedStorageIds.includes('drive-thumb-single-2'), true);
    assert.equal(deletedStorageIds.includes('drive-prev-single-2'), true);
    assert.equal(await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [p2]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM upload_sessions WHERE photo_asset_id = $1`, [p2]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM download_logs WHERE photo_asset_id = $1`, [p2]), undefined);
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

    const rowAAfter = await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [inA2]);
    const rowBAfter = await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [inB]);
    assert.equal(rowAAfter, undefined);
    assert.equal(rowBAfter, undefined);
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

    const finalRow = await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [pFail]);
    assert.equal(finalRow, undefined);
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

      const finalRow = await ctx.db.get(`SELECT id FROM photo_assets WHERE id = $1`, [pCleanup]);
      assert.equal(finalRow, undefined);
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

    // Cleanup pProtected so test 6 starts with clean counts
    const cleanProtected = await app.request(`/api/albums/${albumAId}/media/${pProtected}?mode=remove_from_album`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(cleanProtected.status, 200);
  });

  it('6. batch delete removes multiple photos cleanly, updates billing usage stats, and leaves zero orphans', async () => {
    deletedStorageIds.length = 0;
    const pB1 = await seedPhoto({
      eventId: albumBId,
      storageObjectId: 'drive-batch-1',
      thumbDriveId: 'drive-batch-thumb-1',
      byteSize: 4096,
    });
    const pB2 = await seedPhoto({
      eventId: albumBId,
      storageObjectId: 'drive-batch-2',
      thumbDriveId: 'drive-batch-thumb-2',
      byteSize: 8192,
    });

    const plans = new PlansService(ctx);
    const usageBefore = await plans.getUsageStats(ownerPhotographerId);
    assert.equal(usageBefore.media_count, 2);
    assert.equal(usageBefore.storage_bytes, 12288);

    const batchRes = await app.request(`/api/albums/${albumBId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [pB1, pB2], mode: 'remove_from_album' }),
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as { data: { deleted_count: number; mode: string } };
    assert.equal(batchBody.data.deleted_count, 2);
    assert.equal(batchBody.data.mode, 'remove_from_album');
    assert.equal(deletedStorageIds.length, 0);

    const remainingAssets = await ctx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM photo_assets`);
    const remainingFaces = await ctx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM face_index_records`);
    const remainingJobs = await ctx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM processing_jobs`);
    const remainingDownloads = await ctx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM download_logs`);
    const remainingUploads = await ctx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM upload_sessions`);
    assert.equal(Number(remainingAssets?.cnt ?? -1), 0);
    assert.equal(Number(remainingFaces?.cnt ?? -1), 0);
    assert.equal(Number(remainingJobs?.cnt ?? -1), 0);
    assert.equal(Number(remainingDownloads?.cnt ?? -1), 0);
    assert.equal(Number(remainingUploads?.cnt ?? -1), 0);

    const usageAfter = await plans.getUsageStats(ownerPhotographerId);
    assert.equal(usageAfter.media_count, 0);
    assert.equal(usageAfter.storage_bytes, 0);
  });

  it('7. permanent bulk delete handles 60 photos via batched SQL + throttled Drive calls', async () => {
    deletedStorageIds.length = 0;
    const bulkIds: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      bulkIds.push(
        await seedPhoto({
          eventId: albumBId,
          storageObjectId: `drive-bulk-${i}`,
          thumbDriveId: `drive-bulk-thumb-${i}`,
        }),
      );
    }

    const res = await app.request(`/api/albums/${albumBId}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: bulkIds, mode: 'delete_permanently' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { data: { deleted_count: number; mode: string } };
    assert.equal(body.data.deleted_count, 60);
    assert.equal(body.data.mode, 'delete_permanently');
    assert.equal(deletedStorageIds.length, 120);
  });

  it('8. POST /api/albums/:albumId/delete supports gallery-only (keep Drive) vs permanent Drive delete & recovers stuck albums', async () => {
    deletedStorageIds.length = 0;
    const keepPhoto = await seedPhoto({
      eventId: albumAId,
      storageObjectId: 'drive-keep-album-1',
      thumbDriveId: 'drive-keep-thumb-1',
    });
    assert.ok(keepPhoto);

    // Option 1: delete from gallery only -> Drive untouched, album disappears cleanly
    const resKeep = await app.request(`/api/albums/${albumAId}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true, delete_drive_files: false }),
    });
    assert.equal(resKeep.status, 200);
    assert.equal(deletedStorageIds.length, 0);
    const checkKeep = await app.request(`/api/albums/${albumAId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(checkKeep.status, 404);

    // Option 2: permanent album delete including stuck 'deleting' state -> deletes Drive files & album
    await seedPhoto({
      eventId: albumBId,
      storageObjectId: 'drive-perm-album-1',
      thumbDriveId: 'drive-perm-thumb-1',
    });
    await ctx.db.run(`UPDATE events SET status = 'deleting' WHERE id = $1`, [albumBId]);

    const resPerm = await app.request(`/api/albums/${albumBId}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true, delete_drive_files: true }),
    });
    assert.equal(resPerm.status, 200);
    assert.equal(deletedStorageIds.includes('drive-perm-album-1'), true);
    assert.equal(deletedStorageIds.includes('drive-perm-thumb-1'), true);

    const checkPerm = await app.request(`/api/albums/${albumBId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(checkPerm.status, 404);
  });

  it('9. deletion SQL aligns $N parameters without Postgres type collisions and sanitizes Postgres type errors', async () => {
    const cRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Album C', event_date: '2026-12-12' }),
    });
    assert.equal(cRes.status, 201);
    const albumCId = ((await cRes.json()) as { data: { album: { id: string } } }).data.album.id;

    await seedPhoto({ eventId: albumCId, storageObjectId: 'drive-pg-1' });
    await seedPhoto({ eventId: albumCId, storageObjectId: 'drive-pg-2' });

    const observedTxQueries: Array<{ sql: string; params: unknown[] }> = [];
    const origTx = ctx.db.transaction.bind(ctx.db);
    ctx.db.transaction = (async <T,>(fn: Parameters<typeof ctx.db.transaction>[0]) =>
      origTx(async (tx) => {
        const trackedTx: typeof tx = {
          dialect: tx.dialect,
          query: tx.query.bind(tx),
          get: tx.get.bind(tx),
          transaction: tx.transaction.bind(tx),
          close: tx.close.bind(tx),
          run: async (sql: string, params: unknown[] = []) => {
            observedTxQueries.push({ sql, params });
            return tx.run(sql, params);
          },
        };
        return fn(trackedTx);
      })) as typeof ctx.db.transaction;

    try {
      const delRes = await app.request(`/api/albums/${albumCId}/delete`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true, delete_drive_files: true }),
      });
      assert.equal(delRes.status, 200);
    } finally {
      ctx.db.transaction = origTx;
    }

    const c2cQuery = observedTxQueries.find((q) => q.sql.includes('UPDATE c2c_transfer_jobs'));
    assert.ok(c2cQuery, 'expected UPDATE c2c_transfer_jobs query inside delete transaction');
    assert.equal(c2cQuery.sql.includes('WHERE photo_asset_id IN ($2, $3)'), true);
    assert.equal(c2cQuery.params.length, 3);

    for (const q of observedTxQueries) {
      const indices = Array.from(q.sql.matchAll(/\$(\d+)/g), (m) => Number(m[1]));
      if (indices.length > 0) {
        assert.equal(Math.max(...indices), q.params.length, `placeholder count mismatch for SQL: ${q.sql}`);
      }
    }

    const sanitized = sanitizeUserErrorMessage(
      'column "updated_at" is of type timestamp with time zone but expression is of type uuid',
      'Could not permanently delete the photo. Please try again.',
    );
    assert.equal(sanitized, 'Could not permanently delete the photo. Please try again.');
  });
});
