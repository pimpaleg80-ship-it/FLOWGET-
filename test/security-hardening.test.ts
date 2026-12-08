import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { timingSafeEqualString } from '../src/security/crypto.ts';

describe('FLUXGET Production Security Hardening', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let custAToken: string;
  let custBToken: string;
  let albumAId: string;
  let draftShareToken: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-sec-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'sec.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-sec-32-bytes!!!!',
      JWT_SECRET: 'test-jwt-secret-sec-32-bytes!!!!!!',
      ADMIN_EMAIL: 'admin-sec@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    const sA = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'cust-a@fluxget.test', password: 'Password123!', full_name: 'Customer A' }),
    });
    custAToken = ((await sA.json()) as { data: { access_token: string } }).data.access_token;

    const sB = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'cust-b@fluxget.test', password: 'Password123!', full_name: 'Customer B' }),
    });
    custBToken = ((await sB.json()) as { data: { access_token: string } }).data.access_token;

    // Clear auto-started 1-album trial so test fixtures can create multiple albums under Customer A.
    await ctx.db.run('DELETE FROM subscriptions');

    const albRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Private Album A', event_type: 'wedding', event_date: '2026-12-25', access_mode: 'private' }),
    });
    albumAId = ((await albRes.json()) as { data: { album: { id: string } } }).data.album.id;

    const qrRes = await app.request(`/api/albums/${albumAId}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ regenerate: false }),
    });
    draftShareToken = ((await qrRes.json()) as { data: { qr_url: string } }).data.qr_url.split('/').pop() || '';
  });

  after(() => {
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('sets security headers, private no-store caching, and blocks untrusted cross-origin requests', async () => {
    const blockedOrigin = await app.request('/api/v1/billing/subscription', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(blockedOrigin.status, 403);

    const allowedRes = await app.request('/api/v1/billing/subscription', {
      headers: {
        Origin: 'https://flowget.vercel.app',
        authorization: `Bearer ${custAToken}`,
      },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(allowedRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(allowedRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(allowedRes.headers.get('cache-control'), 'no-store, private');
  });

  it('enforces multi-tenant isolation and hides private/unpublished QR albums', async () => {
    const crossRead = await app.request(`/api/albums/${albumAId}`, {
      headers: { authorization: `Bearer ${custBToken}` },
    });
    assert.ok(crossRead.status === 403 || crossRead.status === 404);

    const crossDelete = await app.request(`/api/albums/${albumAId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${custBToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.ok(crossDelete.status === 403 || crossDelete.status === 404);

    // Private/unpublished album share token must not expose photos or metadata to guests
    const privPub = await app.request(`/api/public/albums/${draftShareToken}`);
    assert.ok(privPub.status === 403 || privPub.status === 404);
  });

  it('rejects arbitrary *.vercel.app CORS origins and allows explicit ALLOWED_ORIGINS', async () => {
    const evilVercel = await app.request('/api/v1/billing/subscription', {
      headers: { Origin: 'https://evil-attacker.vercel.app' },
    });
    assert.equal(evilVercel.status, 403);

    const cfg2 = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'sec-cors.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ALLOWED_ORIGINS: 'https://partner-studio.example.com',
    });
    const created2 = await createApp(cfg2);
    try {
      const okOrigin = await created2.app.request('/health', {
        headers: { Origin: 'https://partner-studio.example.com' },
      });
      assert.equal(okOrigin.status, 200);
      assert.equal(okOrigin.headers.get('access-control-allow-origin'), 'https://partner-studio.example.com');
      assert.equal(okOrigin.headers.get('access-control-allow-credentials'), 'true');
      assert.equal(okOrigin.headers.get('vary'), 'Origin');
    } finally {
      created2.ctx.db.close();
    }
  });

  it('locks down /api/v1/auth/bootstrap-admin and validates production startup secrets', async () => {
    assert.throws(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        JWT_SECRET: 'prod-jwt-secret-32bytes-minimum-len!!',
        GUEST_JWT_SECRET: 'prod-guest-secret-32bytes-minimum!!',
        APP_ENCRYPTION_KEY: '1111111111111111111111111111111111111111111111111111111111111111',
        IP_HASH_SALT: 'dev-local-ip-hash-salt',
      }),
    );
    assert.throws(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_MODE: 'local',
        JWT_SECRET: 'prod-jwt-secret-32bytes-minimum-len!!',
        GUEST_JWT_SECRET: 'prod-guest-secret-32bytes-minimum!!',
        APP_ENCRYPTION_KEY: '1111111111111111111111111111111111111111111111111111111111111111',
        IP_HASH_SALT: 'prod-ip-hash-salt-unique-value',
        LOCAL_ADMIN_PASSWORD: 'AdminChangeMe123!',
      }),
    );

    const prodCfgNoSecret = loadConfig({
      NODE_ENV: 'production',
      AUTH_MODE: 'supabase',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'sec-prod.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      JWT_SECRET: 'prod-jwt-secret-32bytes-minimum-len!!',
      GUEST_JWT_SECRET: 'prod-guest-secret-32bytes-minimum!!',
      APP_ENCRYPTION_KEY: '1111111111111111111111111111111111111111111111111111111111111111',
      IP_HASH_SALT: 'prod-ip-hash-salt-unique-value',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
      BOOTSTRAP_ADMIN_SECRET: '',
    });
    const prodApp1 = await createApp(prodCfgNoSecret);
    try {
      const resDisabled = await prodApp1.app.request('/api/v1/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'root@fluxget.test', password: 'StrongPassword123!' }),
      });
      assert.equal(resDisabled.status, 403);
    } finally {
      prodApp1.ctx.db.close();
    }

    const secretCfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'sec-boot.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      BOOTSTRAP_ADMIN_SECRET: 'boot-secret-xyz',
    });
    const secretApp = await createApp(secretCfg);
    try {
      const badBoot = await secretApp.app.request('/api/v1/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bootstrap-secret': 'wrong-secret' },
        body: JSON.stringify({ email: 'root@fluxget.test', password: 'StrongPassword123!' }),
      });
      assert.equal(badBoot.status, 401);
    } finally {
      secretApp.ctx.db.close();
    }
  });

  it('prevents cross-album upload session chunk and complete IDOR for same photographer', async () => {
    const pubA = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Public Album One', event_type: 'wedding', event_date: '2026-12-26', access_mode: 'public' }),
    });
    const id1 = ((await pubA.json()) as { data: { album: { id: string } } }).data.album.id;
    await app.request(`/api/albums/${id1}/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}` },
    });
    const qr1 = await app.request(`/api/albums/${id1}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ regenerate: false }),
    });
    const tok1 = ((await qr1.json()) as { data: { qr_url: string } }).data.qr_url.split('/').pop() || '';

    const pubB = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Public Album Two', event_type: 'wedding', event_date: '2026-12-27', access_mode: 'public' }),
    });
    const id2 = ((await pubB.json()) as { data: { album: { id: string } } }).data.album.id;
    await app.request(`/api/albums/${id2}/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}` },
    });
    const qr2 = await app.request(`/api/albums/${id2}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ regenerate: false }),
    });
    const tok2 = ((await qr2.json()) as { data: { qr_url: string } }).data.qr_url.split('/').pop() || '';

    await ctx.db.run(`UPDATE events SET upload_enabled = 1 WHERE id IN ($1, $2)`, [id1, id2]);

    const init1 = await app.request(`/api/public/albums/${tok1}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_upload_id: 'idor-test-1',
        filename: 'test.jpg',
        mime_type: 'image/jpeg',
        byte_size: 4,
      }),
    });
    assert.equal(init1.status, 201);
    const sessionId1 = ((await init1.json()) as { data: { id: string } }).data.id;

    // Cross-album chunk and complete using Album Two's token against Album One's session must return 404
    const crossChunk = await app.request(`/api/public/albums/${tok2}/uploads/${sessionId1}/chunk`, {
      method: 'PUT',
      headers: { 'content-range': 'bytes 0-3/4' },
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    });
    assert.equal(crossChunk.status, 404);

    const crossComplete = await app.request(`/api/public/albums/${tok2}/uploads/${sessionId1}/complete`, {
      method: 'POST',
    });
    assert.equal(crossComplete.status, 404);
  });

  it('rejects guest ?session= query token fallback and uses constant-time cron verification', async () => {
    const pub = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Guest Session Album', event_type: 'wedding', event_date: '2026-12-28', access_mode: 'public' }),
    });
    const aid = ((await pub.json()) as { data: { album: { id: string } } }).data.album.id;
    await app.request(`/api/albums/${aid}/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}` },
    });
    const qr = await app.request(`/api/albums/${aid}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${custAToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ regenerate: false }),
    });
    const shareToken = ((await qr.json()) as { data: { qr_url: string } }).data.qr_url.split('/').pop() || '';

    const val = await app.request('/api/v1/guest/qr/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: shareToken }),
    });
    assert.equal(val.status, 200);
    const guestJwt = ((await val.json()) as { data: { guest_session_jwt: string } }).data.guest_session_jwt;

    const queryAttempt = await app.request(`/api/v1/guest/gallery?session=${encodeURIComponent(guestJwt)}`);
    assert.equal(queryAttempt.status, 401);

    const cookieAttempt = await app.request('/api/v1/guest/gallery', {
      headers: { Cookie: `fg_guest_session=${guestJwt}` },
    });
    assert.equal(cookieAttempt.status, 200);

    assert.equal(timingSafeEqualString('abc123', 'abc123'), true);
    assert.equal(timingSafeEqualString('abc123', 'abc124'), false);
    assert.equal(timingSafeEqualString('abc', 'abcd'), false);

    const prevCron = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = 'cron-hardening-secret';
      const badCron = await app.request('/api/cron/process-images', {
        headers: { authorization: 'Bearer wrong-cron-secret' },
      });
      assert.equal(badCron.status, 401);
      const okCron = await app.request('/api/cron/process-images', {
        headers: { authorization: 'Bearer cron-hardening-secret' },
      });
      assert.equal(okCron.status, 200);
    } finally {
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
  });
});
