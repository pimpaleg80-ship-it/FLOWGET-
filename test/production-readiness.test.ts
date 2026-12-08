import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

describe('Production-readiness & sanitization guards', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-prod-ready-'));

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function buildProdConfig() {
    return loadConfig({
      NODE_ENV: 'production',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      JWT_SECRET: 'prod-ready-jwt-secret-value-at-least-32-chars!!',
      GUEST_JWT_SECRET: 'prod-ready-guest-jwt-secret-value-32-chars!!',
      TOKEN_ENCRYPTION_KEY: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
      BOOTSTRAP_ADMIN_SECRET: '',
      IP_HASH_SALT: 'prod-ready-ip-hash-salt-32-chars!!',
      LOCAL_ADMIN_PASSWORD: 'ProdStrongAdminPassword!987',
      APP_BASE_URL: 'https://flowget.vercel.app',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      SQLITE_PATH: path.join(tmpDir, 'prod.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
    });
  }

  it('disables dev/config disclosure endpoints in production and hides internal stack metadata from /health', async () => {
    const { app, ctx } = await createApp(buildProdConfig());
    try {
      const healthRes = await app.request('/health');
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(health.ok, true);
      assert.equal('mode' in health, false);
      assert.equal('face_service' in health, false);

      const configRes = await app.request('/api/v1/auth/config');
      assert.equal(configRes.status, 404);

      const bootstrapRes = await app.request('/api/v1/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com', password: 'StrongPassword123!' }),
      });
      assert.equal(bootstrapRes.status, 403);
    } finally {
      await ctx.db.close();
    }
  });

  it('sanitizes validation errors without leaking raw Zod schemas or technical jargon', async () => {
    const { app, ctx } = await createApp(buildProdConfig());
    try {
      const res = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: '' }),
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { ok: boolean; error: { code: string; message: string } };
      assert.equal(body.ok, false);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
      assert.doesNotMatch(body.error.message, /\[\s*\{/);
      assert.doesNotMatch(body.error.message, /invalid_format|too_small|PostgreSQL|Supabase/i);
      assert.match(body.error.message, /email/i);
    } finally {
      await ctx.db.close();
    }
  });

  it('does not leak env var names or OAuth internals on Drive endpoints when Drive is unconfigured', async () => {
    const { app, ctx } = await createApp(buildProdConfig());
    try {
      const signupRes = await app.request('/api/v1/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'studio-owner@example.com',
          password: 'StudioStrongPassword!123',
          full_name: 'Studio Owner',
        }),
      });
      assert.equal(signupRes.status, 201);
      const signupBody = (await signupRes.json()) as { data: { access_token: string } };

      const connectRes = await app.request('/api/google/connect', {
        headers: { authorization: `Bearer ${signupBody.data.access_token}` },
      });
      assert.equal(connectRes.status, 503);
      const connectBody = (await connectRes.json()) as { error: { message: string } };
      assert.doesNotMatch(connectBody.error.message, /GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|OAUTH/i);

      const badCbRes = await app.request('/api/google/callback?code=bad&state=bad');
      assert.equal(badCbRes.status, 400);
      const badCbBody = (await badCbRes.json()) as { error: { message: string } };
      assert.doesNotMatch(badCbBody.error.message, /OAuth|state parameter|CSRF/i);
    } finally {
      await ctx.db.close();
    }
  });
});
