import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { encryptCredential } from '../src/services/security/encryption.service.ts';
import { sha256Hex } from '../src/services/security/token-hash.service.ts';

describe('FLUXGET QR URL Stability & Backward Compatibility', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ownerToken: string;
  let ownerPhotographerId: string;
  let ownerProfileId: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-qr-stab-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'qr.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-for-qr-32-bytes!!',
      JWT_SECRET: 'test-jwt-secret-qr-32-bytes!!!!',
      ADMIN_EMAIL: 'admin-qr@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
    });
    const adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'qr-owner@fluxget.test',
        full_name: 'QR Studio',
        password: 'Password123!',
        activate_immediately: true,
      }),
    });

    ownerToken = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'qr-owner@fluxget.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    const phRow = await ctx.db.get<{ id: string; profile_id: string }>(
      `SELECT ph.id, ph.profile_id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['qr-owner@fluxget.test'],
    );
    assert.ok(phRow);
    ownerPhotographerId = phRow.id;
    ownerProfileId = phRow.profile_id;
  });

  after(async () => {
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('keeps QR URL and public destination identical across 100+ album edits, cover changes, and photo add/remove', async () => {
    const createRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Initial Title',
        event_type: 'wedding',
        event_date: '2026-12-15',
        description: 'Initial desc',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdAlbum = ((await createRes.json()) as {
      data: { album: { id: string; qr_url: string | null; share_status: string } };
    }).data.album;

    assert.equal(createdAlbum.share_status, 'active');
    assert.ok(createdAlbum.qr_url && createdAlbum.qr_url.startsWith('https://flowget.vercel.app/album/'));
    const originalQrUrl = createdAlbum.qr_url;
    const originalToken = originalQrUrl.split('/').pop()!;

    // Seed 2 photos to test cover changes and add/remove
    const now = new Date().toISOString();
    const photo1 = crypto.randomUUID();
    const photo2 = crypto.randomUUID();
    for (const [idx, pid] of [photo1, photo2].entries()) {
      await ctx.db.run(
        `INSERT INTO photo_assets
           (id, event_id, photographer_id, storage_provider, storage_object_id, original_filename, mime_type, media_type, byte_size, sha256_hash, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'local', $4, $5, 'image/jpeg', 'image', 1024, $6, 'ready', $7, $7)`,
        [
          pid,
          createdAlbum.id,
          ownerPhotographerId,
          `obj-${pid}`,
          `img-${idx}.jpg`,
          crypto.createHash('sha256').update(pid).digest('hex'),
          now,
        ],
      );
    }

    // Activate album
    await app.request(`/api/albums/${createdAlbum.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });

    // Repeat editing 100 times across title, description, cover, downloads, date, location
    for (let i = 1; i <= 100; i += 1) {
      const patchRes = await app.request(`/api/albums/${createdAlbum.id}`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `Edited Title #${i}`,
          description: `Edited description iteration ${i}`,
          location: `Venue ${i}`,
          event_date: '2026-12-20',
          cover_file_id: i % 2 === 0 ? photo1 : photo2,
          downloads_enabled: i % 2 === 0,
          upload_enabled: i % 3 === 0,
        }),
      });
      assert.equal(patchRes.status, 200);
      const updated = ((await patchRes.json()) as { data: { album: { qr_url: string | null } } }).data.album;
      assert.equal(updated.qr_url, originalQrUrl, `QR URL changed on edit #${i}`);
    }

    // Remove a photo -> QR URL must still match
    const delRes = await app.request(`/api/albums/${createdAlbum.id}/media/batch-delete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ file_ids: [photo2], mode: 'remove_from_album' }),
    });
    assert.equal(delRes.status, 200);

    // Calling /api/qr/generate or /api/albums/:id/qr again must preserve the exact same URL
    const qrAgain1 = await app.request('/api/qr/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ album_id: createdAlbum.id }),
    });
    assert.equal(qrAgain1.status, 201);
    assert.equal(((await qrAgain1.json()) as { data: { qr_url: string } }).data.qr_url, originalQrUrl);

    const qrAgain2 = await app.request(`/api/albums/${createdAlbum.id}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(qrAgain2.status, 201);
    assert.equal(((await qrAgain2.json()) as { data: { qr_url: string } }).data.qr_url, originalQrUrl);

    // Download SVG & PNG QR endpoints must work
    const svgRes = await app.request(`/api/albums/${createdAlbum.id}/qr/svg`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(svgRes.status, 200);

    // Original public URL still opens the album with latest edited title
    const pubRes = await app.request(`/api/public/albums/${originalToken}`);
    assert.equal(pubRes.status, 200);
    const pubJson = (await pubRes.json()) as { data: { album: { title: string } } };
    assert.equal(pubJson.data.album.title, 'Edited Title #100');
  });

  it('preserves pre-existing album QR links and printed QR codes across edits', async () => {
    const legacyAlbumId = crypto.randomUUID();
    const legacyToken = 'legacy_printed_qr_token_1234567890';
    const now = new Date().toISOString();

    await ctx.db.run(
      `INSERT INTO events (id, photographer_id, name, event_type, event_date, access_mode, status, downloads_enabled, retention_days, created_at, updated_at)
       VALUES ($1, $2, 'Legacy Printed Album', 'wedding', '2026-10-01', 'public', 'active', 1, 365, $3, $3)`,
      [legacyAlbumId, ownerPhotographerId, now],
    );

    await ctx.db.run(
      `INSERT INTO event_access_tokens (id, event_id, token_hash, token_prefix, encrypted_token, require_otp, token_version, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, 0, 1, $6, $7)`,
      [
        crypto.randomUUID(),
        legacyAlbumId,
        sha256Hex(legacyToken),
        legacyToken.slice(0, 8),
        encryptCredential(legacyToken, ctx.config.encryptionKey),
        ownerProfileId,
        now,
      ],
    );

    const beforeGet = await app.request(`/api/albums/${legacyAlbumId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(beforeGet.status, 200);
    const beforeQr = ((await beforeGet.json()) as { data: { album: { qr_url: string } } }).data.album.qr_url;
    assert.equal(beforeQr, `https://flowget.vercel.app/album/${legacyToken}`);

    // Edit the legacy album
    const editRes = await app.request(`/api/albums/${legacyAlbumId}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Legacy Album Renamed', description: 'Updated after print' }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(((await editRes.json()) as { data: { album: { qr_url: string } } }).data.album.qr_url, beforeQr);

    // Printed QR link still opens the renamed album
    const pubRes = await app.request(`/api/public/albums/${legacyToken}`);
    assert.equal(pubRes.status, 200);
    const pubData = (await pubRes.json()) as { data: { album: { title: string } } };
    assert.equal(pubData.data.album.title, 'Legacy Album Renamed');
  });
});
