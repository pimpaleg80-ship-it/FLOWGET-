import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { computeEventExpiryAt, EventCleanupService } from '../src/services/albums/event-cleanup.service.ts';
import { encryptCredential } from '../src/services/security/encryption.service.ts';

describe('FLUXGET 5-Day Event Expiry & Google Drive Cleanup', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  const trashedDriveIds: string[] = [];
  const permanentDeletes: string[] = [];
  let forceDrive401 = false;
  const restoreFetch = globalThis.fetch;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-expiry-'));

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        if (forceDrive401) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        return new Response(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ id: `DRV_DIR_${Math.random().toString(36).slice(2, 7)}` }), { status: 200 });
        }
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const fileId = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
        if (init?.method === 'DELETE') {
          permanentDeletes.push(fileId);
          return new Response(null, { status: 204 });
        }
        if (init?.method === 'PATCH') {
          if (forceDrive401) {
            return new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), { status: 401 });
          }
          trashedDriveIds.push(fileId);
          return new Response(JSON.stringify({ id: fileId, trashed: true }), { status: 200 });
        }
      }
      return restoreFetch(input as never, init);
    }) as typeof fetch;

    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'gdrive',
      GOOGLE_CLIENT_ID: 'test-client-id',
      GOOGLE_CLIENT_SECRET: 'test-client-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/google/callback',
      SQLITE_PATH: path.join(tmpDir, 'test.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
    });
    const built = await createApp(cfg);
    app = built.app;
    ctx = built.ctx;
  });

  after(async () => {
    globalThis.fetch = restoreFetch;
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('computes 5-day expiry, preserves active/no-end events, keeps or trashes Drive safely, and blocks expired QR/media', async () => {
    assert.equal(computeEventExpiryAt('2026-12-04T16:30:00.000Z'), '2026-12-09T16:30:00.000Z');

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ctx.config.localAdminEmail, password: ctx.config.localAdminPassword }),
    });
    const adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    const inv1 = await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'expiry1@studio.test', full_name: 'Expiry One', password: 'Password123!', activate_immediately: true }),
    });
    const ph1Id = ((await inv1.json()) as { data: { photographer_id: string } }).data.photographer_id;
    const inv2 = await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'expiry2@studio.test', full_name: 'Expiry Two', password: 'Password123!', activate_immediately: true }),
    });
    const ph2Id = ((await inv2.json()) as { data: { photographer_id: string } }).data.photographer_id;

    const ph1Jwt = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'expiry1@studio.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    const ph2Jwt = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'expiry2@studio.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    // Seed Drive connection for ph1 with protected root folders
    const connNow = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO google_drive_connections
         (id, photographer_id, google_account_id, google_account_email, encrypted_refresh_token,
          root_folder_id, albums_folder_id, status, connected_at, created_at, updated_at)
       VALUES ('88888888-8888-4888-8888-888888888888', $1, 'g-acc-1', 'expiry1@gmail.com', $2,
               'ROOT_FLUXGET', 'ROOT_ALBUMS', 'connected', $3, $3, $3)`,
      [
        ph1Id,
        encryptCredential('fake-refresh-token', ctx.config.encryptionKey),
        connNow,
      ],
    );

    const now = Date.now();
    const sixDaysAgo = new Date(now - 6 * 86_400_000).toISOString();
    const twoDaysAgo = new Date(now - 2 * 86_400_000).toISOString();

    // 1. Keep-photos expired album
    const evKeepRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Keep Expired Album',
        event_type: 'wedding',
        event_date: '2026-11-28',
        event_ends_at: sixDaysAgo,
        drive_retention_action: 'keep',
      }),
    });
    const evKeepId = ((await evKeepRes.json()) as { data: { album: { id: string } } }).data.album.id;
    const qrKeep = ((await (await app.request(`/api/albums/${evKeepId}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: '{}',
    })).json()) as { data: { qr_url: string } }).data.qr_url;
    const keepTok = qrKeep.split('/album/')[1];

    // Expired event MUST already block QR access even before cron runs!
    assert.equal((await app.request(`/api/public/albums/${keepTok}`)).status, 410);

    // 2. Active album (ended 2 days ago -> expiry in +3 days -> MUST NOT be deleted)
    const evActiveRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Still Active Album',
        event_type: 'wedding',
        event_date: '2026-12-02',
        event_ends_at: twoDaysAgo,
        drive_retention_action: 'trash',
      }),
    });
    const evActiveId = ((await evActiveRes.json()) as { data: { album: { id: string } } }).data.album.id;

    // 3. No-end-date album (MUST NOT be auto-deleted)
    const evNoEndRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'No End Album', event_type: 'corporate', event_date: '2026-12-01' }),
    });
    const evNoEndId = ((await evNoEndRes.json()) as { data: { album: { id: string } } }).data.album.id;

    // 4. Trash-photos expired album with original + 3 Sharp derivatives + album folders
    const evTrashRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Trash Expired Album',
        event_type: 'wedding',
        event_date: '2026-11-28',
        event_ends_at: sixDaysAgo,
        drive_retention_action: 'trash',
      }),
    });
    const evTrashId = ((await evTrashRes.json()) as { data: { album: { id: string } } }).data.album.id;
    await ctx.db.run(
      `UPDATE events SET storage_folder_id = 'ALBUM_TRASH_DIR', photos_folder_id = 'ORIG_DIR' WHERE id = $1`,
      [evTrashId],
    );
    await ctx.db.run(
      `INSERT INTO photo_assets
         (id, event_id, photographer_id, storage_provider, storage_object_id, thumbnail_file_id,
          preview_file_id, large_preview_file_id, original_filename, mime_type, media_type, byte_size,
          sha256_hash, status, created_at, updated_at)
       VALUES ('77777777-7777-4777-8777-777777777777', $1, $2, 'gdrive', 'DRV_ORIG_1', 'DRV_THUMB_1',
               'DRV_PREV_1', 'DRV_LARGE_1', 'shot.jpg', 'image/jpeg', 'image', 10485760, 'h1', 'ready', $3, $3)`,
      [evTrashId, ph1Id, sixDaysAgo],
    );

    // Cross-tenant isolation: ph2 cannot edit ph1's retention setting
    const crossTenant = await app.request(`/api/albums/${evActiveId}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${ph2Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ drive_retention_action: 'keep' }),
    });
    assert.equal(crossTenant.status, 404);
    assert.ok(ph2Id);

    // Run two concurrent cleanup batches -> no duplicate processing!
    const [b1, b2] = await Promise.all([
      new EventCleanupService(ctx).runCleanupBatch(10),
      new EventCleanupService(ctx).runCleanupBatch(10),
    ]);
    assert.equal(b1.events_cleaned + b2.events_cleaned, 2);

    // Expired events deleted; active & no-end events preserved; account & OAuth preserved!
    assert.equal(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [evKeepId]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [evTrashId]), undefined);
    assert.ok(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [evActiveId]));
    assert.ok(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [evNoEndId]));
    assert.ok(await ctx.db.get(`SELECT id FROM photographers WHERE id = $1`, [ph1Id]));
    assert.ok(await ctx.db.get(`SELECT id FROM google_drive_connections WHERE photographer_id = $1`, [ph1Id]));

    // Drive trash verification: ONLY evTrash's 4 file IDs + 2 album folders trashed; NEVER roots or permanent delete!
    assert.equal(permanentDeletes.length, 0);
    assert.equal(trashedDriveIds.includes('ROOT_FLUXGET'), false);
    assert.equal(trashedDriveIds.includes('ROOT_ALBUMS'), false);
    assert.equal(trashedDriveIds.includes('DRV_ORIG_1'), true);
    assert.equal(trashedDriveIds.includes('DRV_THUMB_1'), true);
    assert.equal(trashedDriveIds.includes('DRV_PREV_1'), true);
    assert.equal(trashedDriveIds.includes('DRV_LARGE_1'), true);
    assert.equal(trashedDriveIds.includes('ALBUM_TRASH_DIR'), true);

    // Re-running cleanup does not repeat trashes
    const prevCount = trashedDriveIds.length;
    await new EventCleanupService(ctx).runCleanupBatch(10);
    assert.equal(trashedDriveIds.length, prevCount);

    // Expired OAuth 401 -> marks job reconnect_required while still deleting Supabase event metadata
    const ev401Res = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${ph1Jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '401 Expired Album',
        event_type: 'wedding',
        event_date: '2026-11-28',
        event_ends_at: sixDaysAgo,
        drive_retention_action: 'trash',
      }),
    });
    const ev401Id = ((await ev401Res.json()) as { data: { album: { id: string } } }).data.album.id;
    await ctx.db.run(
      `UPDATE events SET storage_folder_id = 'ALBUM_401_DIR' WHERE id = $1`,
      [ev401Id],
    );
    forceDrive401 = true;
    ctx.gdrive?.tokens.clearAccessToken(ph1Id);
    await new EventCleanupService(ctx).runCleanupBatch(10);
    assert.equal(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [ev401Id]), undefined);
    const job401 = await ctx.db.get<{ status: string }>(
      `SELECT status FROM event_cleanup_jobs WHERE event_id = $1`,
      [ev401Id],
    );
    assert.equal(job401?.status, 'reconnect_required');

    // Cron endpoint security check
    const prevCron = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      assert.equal((await app.request('/api/cron/cleanup-expired-events')).status, 503);
      process.env.CRON_SECRET = 'expiry-cron-secret';
      assert.equal((await app.request('/api/cron/cleanup-expired-events')).status, 401);
      const okCron = await app.request('/api/cron/cleanup-expired-events', {
        headers: { authorization: 'Bearer expiry-cron-secret' },
      });
      assert.equal(okCron.status, 200);
    } finally {
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
  });
});
