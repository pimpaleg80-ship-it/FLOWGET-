import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { previewPath, type AppContext } from '../src/context.ts';
import { encryptCredential } from '../src/services/security/encryption.service.ts';

describe('FLUXGET Admin Album Expiry & Manual Cleanup Management', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let origFetch: typeof globalThis.fetch;

  let adminJwt: string;
  let phMiniId: string;
  let phMiniJwt: string;
  let phStandardId: string;
  let phStandardJwt: string;
  let phPremiumId: string;
  let phPremiumJwt: string;

  const driveFiles = new Map<string, { id: string; parents: string[]; bytes: Buffer }>();
  const driveFolders = new Map<string, { id: string; name: string; parents: string[] }>();
  const driveDeleteCalls: string[] = [];
  const driveTrashCalls: string[] = [];
  let folderSeq = 1;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-admin-expiry-'));
    origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'adm-exp-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/root')) {
        return new Response(JSON.stringify({ id: 'DRV_ROOT' }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        const u = new URL(url);
        const q = u.searchParams.get('q') ?? '';
        const nameMatch = /name = '([^']+)'/.exec(q);
        const parentMatch = /'([^']+)' in parents/.exec(q);
        const matches = Array.from(driveFolders.values()).filter(
          (f) => (!nameMatch || f.name === nameMatch[1]) && (!parentMatch || f.parents.includes(parentMatch[1])),
        );
        return new Response(JSON.stringify({ files: matches }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; parents?: string[] };
        const id = `DRV_FOLDER_${folderSeq++}`;
        driveFolders.set(id, { id, name: body.name, parents: body.parents ?? ['DRV_ROOT'] });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const fileId = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
        if (init?.method === 'DELETE') {
          driveDeleteCalls.push(fileId);
          driveFiles.delete(fileId);
          return new Response(null, { status: 204 });
        }
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body ?? '{}')) as { trashed?: boolean };
          if (body.trashed) {
            driveTrashCalls.push(fileId);
          }
          return new Response(JSON.stringify({ id: fileId }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: fileId, mimeType: 'application/vnd.google-apps.folder', trashed: false }), { status: 200 });
      }
      return origFetch(input as never, init);
    }) as typeof fetch;

    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'gdrive',
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/google/callback',
      SQLITE_PATH: path.join(tmpDir, 'test.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
      ADMIN_EMAIL: 'admin-expiry@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const built = await createApp(cfg);
    app = built.app;
    ctx = built.ctx;

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
    });
    adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    const createPh = async (email: string, name: string, planSlug: string) => {
      const inv = await app.request('/api/v1/admin/photographers/invite', {
        method: 'POST',
        headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ email, full_name: name, password: 'Password123!', activate_immediately: true, plan_id: planSlug }),
      });
      assert.equal(inv.status, 201);
      const pid = ((await inv.json()) as { data: { photographer_id: string } }).data.photographer_id;

      await ctx.db.run(
        `INSERT INTO google_drive_connections
           (id, photographer_id, google_account_email, encrypted_refresh_token, root_folder_id, albums_folder_id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'DRV_ROOT', 'DRV_ALBUMS', 'connected', $5, $5)`,
        [crypto.randomUUID(), pid, `${name.toLowerCase()}@gmail.com`, encryptCredential('ref-tok', cfg.encryptionKey), new Date().toISOString()],
      );

      const login = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'Password123!' }),
      });
      const jwt = ((await login.json()) as { data: { access_token: string } }).data.access_token;
      return { pid, jwt };
    };

    ({ pid: phMiniId, jwt: phMiniJwt } = await createPh('mini@studio.test', 'MiniStudio', 'mini-monthly'));
    ({ pid: phStandardId, jwt: phStandardJwt } = await createPh('standard@studio.test', 'StandardStudio', 'standard-monthly'));
    ({ pid: phPremiumId, jwt: phPremiumJwt } = await createPh('premium@studio.test', 'PremiumStudio', 'premium-monthly'));
  });

  after(async () => {
    globalThis.fetch = origFetch;
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('TEST A, B, C: computes 7/15/30-day album expiry from assigned plan and preserves historical expiry after plan switch', async () => {
    const createAlbum = async (jwt: string, name: string) => {
      const res = await app.request('/api/albums/create', {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name, event_type: 'wedding', event_date: '2026-12-10' }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { data: { album: { id: string; retention_days: number; plan_name: string; created_at: string; event_expiry_at: string } } }).data.album;
    };

    const miniAlb = await createAlbum(phMiniJwt, 'Mini 7d Gala');
    const stdAlb = await createAlbum(phStandardJwt, 'Standard 15d Gala');
    const premAlb = await createAlbum(phPremiumJwt, 'Premium 30d Gala');

    assert.equal(miniAlb.retention_days, 7);
    assert.equal(miniAlb.plan_name, 'Mini');
    assert.equal(Math.round((Date.parse(miniAlb.event_expiry_at) - Date.parse(miniAlb.created_at)) / 86_400_000), 7);

    assert.equal(stdAlb.retention_days, 15);
    assert.equal(stdAlb.plan_name, 'Standard');
    assert.equal(Math.round((Date.parse(stdAlb.event_expiry_at) - Date.parse(stdAlb.created_at)) / 86_400_000), 15);

    assert.equal(premAlb.retention_days, 30);
    assert.equal(premAlb.plan_name, 'Premium');
    assert.equal(Math.round((Date.parse(premAlb.event_expiry_at) - Date.parse(premAlb.created_at)) / 86_400_000), 30);

    // Changing photographer's subscription plan later must NOT modify historical album's 30-day expiry or snapshot
    await app.request(`/api/v1/admin/customers/${phPremiumId}/plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'mini-monthly', reason: 'Downgrade check' }),
    });
    const listRes = await app.request('/api/v1/admin/album-expiry/albums?tab=active&q=Premium%2030d%20Gala', {
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(listRes.status, 200);
    const listed = ((await listRes.json()) as { data: { items: Array<{ retention_days: number; plan_name: string; expiry_at: string }> } }).data.items;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].retention_days, 30);
    assert.equal(listed[0].plan_name, 'Premium');
    assert.equal(listed[0].expiry_at, premAlb.event_expiry_at);
  });

  it('TEST D, E, F, G: blocks public access & cron auto-delete on expiry, manually cleans FluxGet DB only while 100% preserving Google Drive, protects active albums, and logs retryable history', async () => {
    assert.ok(phMiniId);
    assert.ok(phStandardId);
    driveDeleteCalls.length = 0;
    driveTrashCalls.length = 0;

    // 1. Create an expired album (TEST D) + another active album that must stay protected (TEST F)
    const expRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${phStandardJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Expired Reception', event_type: 'wedding', event_date: '2026-11-15' }),
    });
    const expAlb = ((await expRes.json()) as { data: { album: { id: string; drive_folder_id: string } } }).data.album;

    const actRes = await app.request('/api/albums/create', {
      method: 'POST',
      headers: { authorization: `Bearer ${phMiniJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Active Protected Album', event_type: 'wedding', event_date: '2026-12-12' }),
    });
    const actAlb = ((await actRes.json()) as { data: { album: { id: string } } }).data.album;

    await app.request(`/api/albums/${expAlb.id}/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${phStandardJwt}`, 'content-type': 'application/json' },
      body: '{}',
    });
    const qrRes = await app.request(`/api/albums/${expAlb.id}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${phStandardJwt}`, 'content-type': 'application/json' },
      body: '{}',
    });
    const shareTok = ((await qrRes.json()) as { data: { qr_url: string } }).data.qr_url.split('/album/')[1];

    // Seed Drive objects & rich FluxGet DB rows for expAlb
    const nowIso = new Date().toISOString();
    const photoId = crypto.randomUUID();
    const origDrvId = 'DRV_ORIG_KEEP_ME';
    const thumbDrvId = 'DRV_THUMB_KEEP_ME';
    const prevDrvId = 'DRV_PREV_KEEP_ME';
    const largeDrvId = 'DRV_LARGE_KEEP_ME';
    for (const fid of [origDrvId, thumbDrvId, prevDrvId, largeDrvId]) {
      driveFiles.set(fid, { id: fid, parents: [expAlb.drive_folder_id], bytes: Buffer.from('jpeg-data') });
    }

    await ctx.db.run(
      `INSERT INTO photo_assets
         (id, event_id, photographer_id, storage_provider, storage_object_id,
          thumbnail_file_id, preview_file_id, large_preview_file_id,
          original_filename, mime_type, media_type, byte_size, sha256_hash, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'gdrive', $4, $5, $6, $7, 'bride.jpg', 'image/jpeg', 'image', 4096, $8, 'ready', $9, $9)`,
      [photoId, expAlb.id, phStandardId, origDrvId, thumbDrvId, prevDrvId, largeDrvId, crypto.randomUUID(), nowIso],
    );
    await ctx.db.run(`UPDATE events SET cover_file_id = $1 WHERE id = $2`, [photoId, expAlb.id]);
    await ctx.db.run(
      `INSERT INTO upload_sessions (id, event_id, photographer_id, photo_asset_id, client_upload_id, original_filename, mime_type, media_type, expected_bytes, uploaded_bytes, sha256_hash, status, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'cli-1', 'bride.jpg', 'image/jpeg', 'image', 4096, 4096, 'h', 'completed', $5, $5, $5)`,
      [crypto.randomUUID(), expAlb.id, phStandardId, photoId, nowIso],
    );
    await ctx.db.run(
      `INSERT INTO processing_jobs (id, event_id, photo_asset_id, photographer_id, job_type, status, run_after, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'generate_preview', 'succeeded', $5, $5, $5)`,
      [crypto.randomUUID(), expAlb.id, photoId, phStandardId, nowIso],
    );
    await ctx.db.run(
      `INSERT INTO face_index_records (id, event_id, photo_asset_id, provider, embedding_json, bbox_json, status, created_at)
       VALUES ($1, $2, $3, 'python_local', '[]', '{}', 'active', $4)`,
      [crypto.randomUUID(), expAlb.id, photoId, nowIso],
    );
    const localThumb = previewPath(ctx.config, expAlb.id, photoId, 'thumb');
    fs.mkdirSync(path.dirname(localThumb), { recursive: true });
    fs.writeFileSync(localThumb, 'thumb');

    // Move expAlb into expired state cleanly
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await ctx.db.run(`UPDATE events SET event_expiry_at = $1 WHERE id = $2`, [twoDaysAgo, expAlb.id]);

    // Cron enforces expiry (410) WITHOUT auto-deleting the album!
    const prevCron = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'test-cron-sec';
    try {
      const cronRes = await app.request('/api/cron/cleanup-expired-events', {
        headers: { authorization: 'Bearer test-cron-sec' },
      });
      assert.equal(cronRes.status, 200);
    } finally {
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
    assert.ok(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [expAlb.id]));
    assert.equal((await app.request(`/api/public/albums/${shareTok}`)).status, 410);

    // Non-admin access check
    assert.equal(
      (
        await app.request(`/api/v1/admin/album-expiry/albums/${expAlb.id}/delete`, {
          method: 'POST',
          headers: { authorization: `Bearer ${phStandardJwt}`, 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        })
      ).status,
      403,
    );

    // TEST F: Active album cannot be accidentally deleted through normal cleanup controls
    const activeBlock = await app.request(`/api/v1/admin/album-expiry/albums/${actAlb.id}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(activeBlock.status, 409);
    const activeBadOverride = await app.request(`/api/v1/admin/album-expiry/albums/${actAlb.id}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true, override_active: true, override_reason: 'short' }),
    });
    assert.equal(activeBadOverride.status, 400);

    // TEST G (part 1): Simulate transient DB error during cleanup -> marks failed -> Retry succeeds!
    const origTx = ctx.db.transaction.bind(ctx.db);
    let failOnce = true;
    ctx.db.transaction = async (fn) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Simulated transient lock');
      }
      return origTx(fn);
    };
    const failedRes = await app.request(`/api/v1/admin/album-expiry/albums/${expAlb.id}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    ctx.db.transaction = origTx;
    assert.equal(failedRes.status, 500);

    const ovFailed = await (
      await app.request('/api/v1/admin/album-expiry/overview', { headers: { authorization: `Bearer ${adminJwt}` } })
    ).json() as { data: { cleanup_failed: number } };
    assert.equal(ovFailed.data.cleanup_failed >= 1, true);

    // Retry cleanup (TEST E + G)
    const retryRes = await app.request(`/api/v1/admin/album-expiry/albums/${expAlb.id}/retry`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(retryRes.status, 200);
    const retryJson = (await retryRes.json()) as {
      data: { already_deleted: boolean; drive_preserved: boolean; total_records_removed: number };
    };
    assert.equal(retryJson.data.already_deleted, false);
    assert.equal(retryJson.data.drive_preserved, true);
    assert.equal(retryJson.data.total_records_removed >= 5, true);

    // TEST E Assertions: Supabase DB & local cache wiped; Guest QR gone; Google Drive 100% untouched!
    assert.equal(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [expAlb.id]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM photo_assets WHERE event_id = $1`, [expAlb.id]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM upload_sessions WHERE event_id = $1`, [expAlb.id]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM processing_jobs WHERE event_id = $1`, [expAlb.id]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM face_index_records WHERE event_id = $1`, [expAlb.id]), undefined);
    assert.equal(await ctx.db.get(`SELECT id FROM event_access_tokens WHERE event_id = $1`, [expAlb.id]), undefined);
    assert.equal(fs.existsSync(localThumb), false);
    assert.equal((await app.request(`/api/public/albums/${shareTok}`)).status, 404);

    // Active album and Drive OAuth remain 100% intact
    assert.ok(await ctx.db.get(`SELECT id FROM events WHERE id = $1`, [actAlb.id]));
    assert.ok(await ctx.db.get(`SELECT id FROM google_drive_connections WHERE photographer_id = $1`, [phStandardId]));

    // ABSOLUTE GOOGLE DRIVE PROTECTION: 0 deletes, 0 trashes, all Drive folders & files preserved!
    assert.equal(driveDeleteCalls.length, 0);
    assert.equal(driveTrashCalls.length, 0);
    assert.ok(driveFolders.has(expAlb.drive_folder_id));
    for (const fid of [origDrvId, thumbDrvId, prevDrvId, largeDrvId]) {
      assert.ok(driveFiles.has(fid), `Drive object ${fid} must still exist`);
    }

    // Idempotent repeat deletion returns success safely
    const idemRes = await app.request(`/api/v1/admin/album-expiry/albums/${expAlb.id}/delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(idemRes.status, 200);
    assert.equal(((await idemRes.json()) as { data: { already_deleted: boolean } }).data.already_deleted, true);

    // History audit log verification
    const histRes = await app.request('/api/v1/admin/album-expiry/history', {
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      data: {
        items: Array<{
          event_id: string;
          album_name: string;
          plan_name: string;
          admin_email: string;
          status_label: string;
          drive_preserved: boolean;
        }>;
      };
    };
    const rec = histJson.data.items.find((h) => h.event_id === expAlb.id);
    assert.ok(rec);
    assert.equal(rec.album_name, 'Expired Reception');
    assert.equal(rec.plan_name, 'Standard');
    assert.equal(rec.admin_email, ctx.config.localAdminEmail);
    assert.equal(rec.status_label, 'Cleanup Completed');
    assert.equal(rec.drive_preserved, true);
  });
});
