import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { hashSecret, sha256Hex } from '../src/security/crypto.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

describe('OTP Security: no leakage in logs or responses', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: Awaited<ReturnType<typeof createApp>>['ctx'];
  let rawToken: string;
  let eventId: string;
  let csrfToken: string | null = null;
  let guestCookie: string | null = null;

  // Simple cookie store for the test client (Hono app.request doesn't auto-handle cookies).
  const cookieStore = new Map<string, string>();

  function storeCookies(res: Response): void {
    const setCookie = res.headers.get('set-cookie');
    if (!setCookie) return;
    for (const part of setCookie.split(',')) {
      const kv = part.split(';')[0].trim();
      const eqIdx = kv.indexOf('=');
      if (eqIdx > 0) {
        const name = kv.slice(0, eqIdx);
        const value = kv.slice(eqIdx + 1);
        cookieStore.set(name, value);
        if (name === 'fg_csrf') csrfToken = value;
        if (name === 'fg_guest_session') guestCookie = value;
      }
    }
  }

  function getCookieHeader(): string {
    const cookies = Array.from(cookieStore.entries()).map(([k, v]) => `${k}=${v}`);
    return cookies.length > 0 ? cookies.join('; ') : '';
  }

  async function jsonReq(
    method: string,
    urlPath: string,
    body?: unknown,
    token?: string,
    includeCsrf = false,
  ) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (getCookieHeader()) headers.cookie = getCookieHeader();
    if (includeCsrf && csrfToken) headers['x-csrf-token'] = csrfToken;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const res = await app.request(urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    storeCookies(res);
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // non-JSON
    }
    return { status: res.status, json, text, res };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-otp-sec-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'otp.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-otp-32-bytes!!',
      JWT_SECRET: 'test-jwt-secret-otp-32-bytes!!!',
      ADMIN_EMAIL: 'admin-otp@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    // Bootstrap admin via local auto-seed (no admin exists yet)
    const adminLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: cfg.localAdminEmail,
      password: cfg.localAdminPassword,
    });
    assert.equal(adminLogin.status, 200);
    const adminJwt = (adminLogin.json as { data: { access_token: string } }).data.access_token;

    // Invite + activate a photographer
    await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'otp-user@fluxget.test', full_name: 'OTP User', password: 'OtpUserPassword1!', activate_immediately: true },
      adminJwt,
    );

    const phLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'otp-user@fluxget.test',
      password: 'OtpUserPassword1!',
    });
    assert.equal(phLogin.status, 200);

    // Create + publish an OTP-protected event
    const ev = await jsonReq(
      'POST',
      '/api/v1/photographer/events',
      { name: 'OTP Event', event_type: 'corporate', event_date: '2026-12-20', access_mode: 'otp' },
      undefined, // cookie auth via session cookie
      true, // include CSRF token
    );
    assert.equal(ev.status, 201);
    eventId = (ev.json as { data: { event: { id: string } } }).data.event.id;
    await jsonReq('POST', `/api/v1/photographer/events/${eventId}/publish`, {}, undefined, true);
    const qr = await jsonReq('POST', `/api/v1/photographer/events/${eventId}/qr`, { require_otp: true }, undefined, true);
    assert.ok(qr.status === 200 || qr.status === 201);
    rawToken = (qr.json as { data: { token: string } }).data.token;
  });

  after(() => {
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('OTP validate response never contains dev_otp', async () => {
    const val = await jsonReq('POST', '/api/v1/guest/qr/validate', { token: rawToken });
    assert.equal(val.status, 200);
    const data = val.json.data as { status?: string; dev_otp?: string } | undefined;
    assert.equal(data?.status, 'otp_required');
    assert.equal(data?.dev_otp, undefined);
    assert.equal(val.text.includes('dev_otp'), false);
    assert.equal(val.text.includes('code='), false);
  });

  it('OTP request response never contains dev_otp or the actual code', async () => {
    // The OTP request endpoint should never return the actual code, even in test mode.
    const otpReq = await jsonReq('POST', '/api/v1/guest/qr/otp/request', {
      token: rawToken,
      contact: 'guest@corp.test',
    }, undefined, true); // cookie auth + CSRF
    assert.equal(otpReq.status, 200);
    const data = otpReq.json.data as { dev_otp?: string; challenge_id?: string; expires_at?: string } | undefined;
    assert.equal(data?.dev_otp, undefined);
    assert.equal(otpReq.text.includes('dev_otp'), false);
    assert.equal(otpReq.text.includes('code='), false);
    // challenge_id and expires_at should be present
    assert.ok(data?.challenge_id);
    assert.ok(data?.expires_at);
  });

  it('OTP verification works with a known code inserted directly into the DB', async () => {
    const knownCode = '654321';
    const knownCodeHash = hashSecret(knownCode);
    const challengeId = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    // Need the access_token id for the token we created above
    const tokenRow = await ctx.db.get<{ id: string }>(
      `SELECT id FROM event_access_tokens WHERE event_id = $1`,
      [eventId],
    );
    assert.ok(tokenRow);

    await ctx.db.run(
      `INSERT INTO guest_otp_challenges (id, access_token_id, contact_hash, otp_hash, attempts, expires_at, created_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6)`,
      [challengeId, tokenRow.id, sha256Hex('guest@corp.test'), knownCodeHash, expiresAt, now],
    );

    const badVerify = await jsonReq('POST', '/api/v1/guest/qr/otp/verify', {
      challenge_id: challengeId,
      code: '000000',
    }, undefined, true); // cookie auth + CSRF
    assert.equal(badVerify.status, 401);

    const goodVerify = await jsonReq('POST', '/api/v1/guest/qr/otp/verify', {
      challenge_id: challengeId,
      code: knownCode,
    }, undefined, true); // cookie auth + CSRF
    assert.equal(goodVerify.status, 200);
    const verifyData = goodVerify.json.data as { guest_session_jwt?: string } | undefined;
    assert.ok(verifyData?.guest_session_jwt);
  });

  it('auto-mints fg_csrf cookie on GET /auth/me when missing from existing cookie sessions and allows /auth/refresh', async () => {
    cookieStore.clear();
    csrfToken = null;
    const loginRes = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'otp-user@fluxget.test',
      password: 'OtpUserPassword1!',
    });
    assert.equal(loginRes.status, 200);
    assert.ok(cookieStore.get('fg_session'));
    assert.ok(cookieStore.get('fg_csrf'));

    cookieStore.delete('fg_csrf');
    csrfToken = null;

    // GET /auth/me restores fg_csrf cookie seamlessly
    const meRes = await jsonReq('GET', '/api/v1/auth/me');
    assert.equal(meRes.status, 200);
    assert.ok(cookieStore.get('fg_csrf'), 'Expected GET /auth/me to restore fg_csrf cookie');
    assert.ok(csrfToken);

    // State-changing call using cookie session + restored fg_csrf now succeeds instead of failing 403
    const createRes = await jsonReq('POST', '/api/albums', {
      name: 'CSRF Heal Album',
      event_type: 'portrait',
      event_date: '2026-12-21',
    }, undefined, true);
    assert.equal(createRes.status, 201);
  });
});
