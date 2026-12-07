import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';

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
});
