import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { SupabaseAuthProvider } from '../src/adapters/auth-supabase.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { drainAllJobs } from '../src/jobs/runner.ts';
import type { ExtractedFace, FaceCandidateInput, FaceMatchResult, FaceSearchProvider } from '../src/ports/face-search.ts';
import { decryptString, encryptString, hashSecret, sha256Hex, signJwt } from '../src/security/crypto.ts';

class StubPythonFaceProvider implements FaceSearchProvider {
  readonly providerName = 'python_local';
  async health() {
    return { ok: true, modelsReady: true };
  }
  async extractFaces(_buf: Buffer): Promise<ExtractedFace[]> {
    return [{ bbox: [10, 10, 80, 80], detScore: 0.99, embedding: [0.95, 0.05, 0.0] }];
  }
  async searchSelfie(
    _selfie: Buffer,
    candidates: FaceCandidateInput[],
    threshold: number,
  ): Promise<{ selfieFacesDetected: number; matches: FaceMatchResult[] }> {
    const matches = candidates
      .filter((c) => (c.embedding[0] ?? 0) >= threshold)
      .map((c) => ({ photo_asset_id: c.photo_asset_id, confidence: 0.96, bbox: c.bbox }));
    return { selfieFacesDetected: 1, matches };
  }
}

async function makeRealJpegBuffer(color: { r: number; g: number; b: number }): Promise<Buffer> {
  return sharp({
    create: { width: 120, height: 90, channels: 3, background: color },
  })
    .jpeg()
    .toBuffer();
}

describe('Flowget local-first backend end-to-end', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: Awaited<ReturnType<typeof createApp>>['ctx'];

  before(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'flowget-test-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      SQLITE_PATH: path.join(tmpDir, 'test.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
    });
    const created = await createApp(config, { faceProvider: new StubPythonFaceProvider() });
    app = created.app;
    ctx = created.ctx;
  });

  after(async () => {
    await ctx.db.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  async function jsonReq(method: string, urlPath: string, body?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it('runs complete Admin -> Photographer -> Resumable Upload -> QR/PIN/OTP -> Guest Download -> Face Search -> Safe Delete flow', async () => {
    // 0. Health check
    const healthRes = await app.request('/health');
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    // 1. Admin login
    const adminLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'admin@photoai.local',
      password: 'AdminChangeMe123!',
    });
    assert.equal(adminLogin.status, 200);
    const adminJwt = adminLogin.json.data.access_token as string;

    // 2. Admin invites two photographers
    const invA = await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'alice@studio.test', full_name: 'Alice Studio', password: 'AlicePassword1!' },
      adminJwt,
    );
    assert.equal(invA.status, 201);
    const aliceId = invA.json.data.photographer_id as string;

    const invB = await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'bob@studio.test', full_name: 'Bob Studio', password: 'BobPassword1!', activate_immediately: true },
      adminJwt,
    );
    assert.equal(invB.status, 201);

    // Non-admin cannot invite photographers
    const aliceLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'alice@studio.test',
      password: 'AlicePassword1!',
    });
    assert.equal(aliceLogin.status, 200);
    const aliceJwt = aliceLogin.json.data.access_token as string;

    const bobLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'bob@studio.test',
      password: 'BobPassword1!',
    });
    const bobJwt = bobLogin.json.data.access_token as string;

    const forbiddenInvite = await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'x@x.com', full_name: 'X' },
      aliceJwt,
    );
    assert.equal(forbiddenInvite.status, 403);

    // 3. Alice creates event with PIN mode
    const evRes = await jsonReq(
      'POST',
      '/api/v1/photographer/events',
      {
        name: 'Alice & Sam Wedding',
        event_type: 'wedding',
        event_date: '2026-12-15',
        location: 'Goa',
        access_mode: 'pin',
      },
      aliceJwt,
    );
    assert.equal(evRes.status, 201);
    const eventId = evRes.json.data.event.id as string;

    // IDOR check: Bob cannot access Alice's event
    const idorEvent = await jsonReq('GET', `/api/v1/photographer/events/${eventId}`, undefined, bobJwt);
    assert.equal(idorEvent.status, 404);

    // 4. Resumable chunked upload + interrupted upload progress check + duplicate + spoof rejection
    const jpgBuf = await makeRealJpegBuffer({ r: 200, g: 120, b: 80 });
    const jpgHash = sha256Hex(jpgBuf);
    const splitAt = Math.floor(jpgBuf.length / 2);

    const upInit = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'cam-001',
        filename: 'DSC_0001.jpg',
        mime_type: 'image/jpeg',
        byte_size: jpgBuf.length,
        sha256_hash: jpgHash,
      },
      aliceJwt,
    );
    assert.equal(upInit.status, 201);
    const sessionId = upInit.json.data.id as string;

    // Chunk 1
    const c1 = await app.request(`/api/v1/photographer/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${aliceJwt}`,
        'content-range': `bytes 0-${splitAt - 1}/${jpgBuf.length}`,
      },
      body: new Uint8Array(jpgBuf.subarray(0, splitAt)),
    });
    assert.equal(c1.status, 200);

    // Interrupted upload recovery check
    const statusCheck = await jsonReq('GET', `/api/v1/photographer/uploads/${sessionId}`, undefined, aliceJwt);
    assert.equal(statusCheck.json.data.session.uploaded_bytes, splitAt);

    // Chunk 2
    const c2 = await app.request(`/api/v1/photographer/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${aliceJwt}`,
        'content-range': `bytes ${splitAt}-${jpgBuf.length - 1}/${jpgBuf.length}`,
      },
      body: new Uint8Array(jpgBuf.subarray(splitAt)),
    });
    assert.equal(c2.status, 200);

    const comp = await jsonReq('POST', `/api/v1/photographer/uploads/${sessionId}/complete`, {}, aliceJwt);
    assert.equal(comp.status, 201);
    const photoId = comp.json.data.photo_asset_id as string;

    // Duplicate detection (same SHA-256 in same event)
    const dupRes = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'cam-002',
        filename: 'DSC_0001_copy.jpg',
        mime_type: 'image/jpeg',
        byte_size: jpgBuf.length,
        sha256_hash: jpgHash,
      },
      aliceJwt,
    );
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.json.error.code, 'DUPLICATE_PHOTO');

    // Spoofed magic bytes rejection (HTML pretending to be JPEG)
    const fakeBytes = Buffer.from('<html><script>alert(1)</script></html>');
    const spoofInit = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'bad-001',
        filename: 'xss.jpg',
        mime_type: 'image/jpeg',
        byte_size: fakeBytes.length,
        sha256_hash: sha256Hex(fakeBytes),
      },
      aliceJwt,
    );
    assert.equal(spoofInit.status, 201);
    const spoofSess = spoofInit.json.data.id as string;
    await app.request(`/api/v1/photographer/uploads/${spoofSess}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(fakeBytes),
    });
    const spoofComp = await jsonReq('POST', `/api/v1/photographer/uploads/${spoofSess}/complete`, {}, aliceJwt);
    assert.equal(spoofComp.status, 415);

    // Drain background jobs -> generates real WebP previews
    await drainAllJobs(ctx);
    const photosList = await jsonReq('GET', `/api/v1/photographer/events/${eventId}/photos`, undefined, aliceJwt);
    assert.equal(photosList.json.data.items.length, 1);
    assert.equal(photosList.json.data.items[0].status, 'ready');
    assert.equal(photosList.json.data.items[0].width, 120);

    // 5. Publish event & issue PIN-protected QR token
    const pubRes = await jsonReq('POST', `/api/v1/photographer/events/${eventId}/publish`, {}, aliceJwt);
    assert.equal(pubRes.status, 200);

    const qrRes = await jsonReq('POST', `/api/v1/photographer/events/${eventId}/qr`, { pin: '4321' }, aliceJwt);
    assert.equal(qrRes.status, 201);
    const qrToken = qrRes.json.data.token as string;

    // Guest validation: missing PIN -> pin_required; wrong PIN -> 401; right PIN -> JWT
    const valPrompt = await jsonReq('POST', '/api/v1/guest/qr/validate', { token: qrToken });
    assert.equal(valPrompt.json.data.status, 'pin_required');

    const badPin = await jsonReq('POST', '/api/v1/guest/qr/validate', { token: qrToken, pin: '0000' });
    assert.equal(badPin.status, 401);

    const goodPin = await jsonReq('POST', '/api/v1/guest/qr/validate', { token: qrToken, pin: '4321' });
    assert.equal(goodPin.status, 200);
    const guestJwt = goodPin.json.data.guest_session_jwt as string;

    // Guest fetches gallery, preview, single download, and ZIP archive
    const gallery = await jsonReq('GET', '/api/v1/guest/gallery', undefined, guestJwt);
    assert.equal(gallery.status, 200);
    assert.equal(gallery.json.data.photos.length, 1);
    assert.equal(gallery.json.data.face_search_enabled, false);
    assert.equal(JSON.stringify(gallery.json).includes('storage_object_id'), false);

    const previewRes = await app.request(`/api/v1/guest/gallery/photos/${photoId}/preview?size=thumb`, {
      headers: { authorization: `Bearer ${guestJwt}` },
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.headers.get('content-type'), 'image/webp');

    const dlRes = await app.request(`/api/v1/guest/gallery/photos/${photoId}/download`, {
      headers: { authorization: `Bearer ${guestJwt}` },
    });
    assert.equal(dlRes.status, 200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.deepEqual(dlBuf, jpgBuf);

    const zipRes = await app.request('/api/v1/guest/gallery/downloads/zip', {
      method: 'POST',
      headers: { authorization: `Bearer ${guestJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf[0], 0x50); // 'P'
    assert.equal(zipBuf[1], 0x4b); // 'K'

    // 6. Optional Face Search: disabled -> 403; enable -> index -> consent required -> match -> disable & purge
    const selfieFormNoConsent = new FormData();
    selfieFormNoConsent.append('selfie', new Blob([new Uint8Array(jpgBuf)], { type: 'image/jpeg' }), 'selfie.jpg');
    const fsDisabled = await app.request('/api/v1/guest/gallery/face-search', {
      method: 'POST',
      headers: { authorization: `Bearer ${guestJwt}` },
      body: selfieFormNoConsent,
    });
    assert.equal(fsDisabled.status, 403);

    const fsEnable = await jsonReq(
      'PUT',
      `/api/v1/photographer/events/${eventId}/face-search`,
      { enabled: true },
      aliceJwt,
    );
    assert.equal(fsEnable.status, 200);
    assert.equal(fsEnable.json.data.indexed_now, 1);
    assert.equal(fsEnable.json.data.queued_index_jobs, 0);
    await drainAllJobs(ctx);

    const fsNoConsent = await app.request('/api/v1/guest/gallery/face-search', {
      method: 'POST',
      headers: { authorization: `Bearer ${guestJwt}` },
      body: selfieFormNoConsent,
    });
    assert.equal(fsNoConsent.status, 400);

    const selfieForm = new FormData();
    selfieForm.append('consent_accepted', 'true');
    selfieForm.append('consent_version', 'v1');
    selfieForm.append('selfie', new Blob([new Uint8Array(jpgBuf)], { type: 'image/jpeg' }), 'selfie.jpg');
    const fsMatch = await app.request('/api/v1/guest/gallery/face-search', {
      method: 'POST',
      headers: { authorization: `Bearer ${guestJwt}` },
      body: selfieForm,
    });
    assert.equal(fsMatch.status, 200);
    const fsJson = await fsMatch.json();
    assert.equal(fsJson.data.matches.length, 1);
    assert.equal(fsJson.data.matches[0].photo_id, photoId);

    // Disable & purge face data
    await jsonReq(
      'PUT',
      `/api/v1/photographer/events/${eventId}/face-search`,
      { enabled: false, delete_existing: true },
      aliceJwt,
    );
    await drainAllJobs(ctx);
    const faceCount = await ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM face_index_records WHERE event_id = $1`,
      [eventId],
    );
    assert.equal(faceCount?.cnt, 0);

    // 7. QR Regeneration invalidates previous guest JWT immediately
    const regen = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/qr/regenerate`,
      { pin: '9999' },
      aliceJwt,
    );
    assert.equal(regen.status, 201);
    const staleGuest = await jsonReq('GET', '/api/v1/guest/gallery', undefined, guestJwt);
    assert.equal(staleGuest.status, 410);

    // 8. Admin suspends Alice -> Alice blocked immediately
    await jsonReq('PATCH', `/api/v1/admin/photographers/${aliceId}/status`, { status: 'suspended' }, adminJwt);
    const suspendedCall = await jsonReq('GET', '/api/v1/photographer/events', undefined, aliceJwt);
    assert.equal(suspendedCall.status, 403);

    // Reactivate Alice and delete event -> verifies full cleanup of files + previews
    await jsonReq('PATCH', `/api/v1/admin/photographers/${aliceId}/status`, { status: 'active' }, adminJwt);
    const delEv = await jsonReq('DELETE', `/api/v1/photographer/events/${eventId}`, undefined, aliceJwt);
    assert.equal(delEv.status, 200);
    await drainAllJobs(ctx);
    assert.equal(fs.existsSync(path.join(ctx.config.previewCacheDir, eventId)), false);
  });

  it('supports OTP access mode and AES-256-GCM token encryption roundtrip', async () => {
    const enc = encryptString('1//refresh-token-secret', ctx.config.encryptionKey);
    assert.notEqual(enc.includes('refresh-token-secret'), true);
    assert.equal(decryptString(enc, ctx.config.encryptionKey), '1//refresh-token-secret');

    const adminLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'admin@photoai.local',
      password: 'AdminChangeMe123!',
    });
    const adminJwt = adminLogin.json.data.access_token as string;
    const inv = await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'otp@studio.test', full_name: 'OTP Studio', password: 'OtpPassword1!', activate_immediately: true },
      adminJwt,
    );
    assert.equal(inv.status, 201);

    const phLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'otp@studio.test',
      password: 'OtpPassword1!',
    });
    const phJwt = phLogin.json.data.access_token as string;

    const ev = await jsonReq(
      'POST',
      '/api/v1/photographer/events',
      { name: 'Corporate Summit', event_type: 'corporate', event_date: '2026-12-20', access_mode: 'otp' },
      phJwt,
    );
    const eventId = ev.json.data.event.id as string;
    await jsonReq('POST', `/api/v1/photographer/events/${eventId}/publish`, {}, phJwt);
    const qr = await jsonReq('POST', `/api/v1/photographer/events/${eventId}/qr`, { require_otp: true }, phJwt);
    const rawToken = qr.json.data.token as string;

    const val = await jsonReq('POST', '/api/v1/guest/qr/validate', { token: rawToken });
    assert.equal(val.json.data.status, 'otp_required');

    // Insert a known OTP challenge directly into the DB (no dev_otp leakage)
    const knownCode = '123456';
    const knownCodeHash = hashSecret(knownCode);
    const challengeId = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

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
    });
    assert.equal(badVerify.status, 401);

    const goodVerify = await jsonReq('POST', '/api/v1/guest/qr/otp/verify', {
      challenge_id: challengeId,
      code: knownCode,
    });
    assert.equal(goodVerify.status, 200);
    assert.ok(goodVerify.json.data.guest_session_jwt);
  });

  it('verifies Supabase ES256 JWKS JWTs and handles Supabase Auth login/bootstrap', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pubJwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'test-kid', alg: 'ES256' };

    const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: 'test-kid' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(
      JSON.stringify({ sub: '99999999-9999-4999-8999-999999999999', email: 'supa@test.local', role: 'authenticated', exp: now + 300 }),
    ).toString('base64url');
    const sig = crypto
      .sign('sha256', Buffer.from(`${header}.${claims}`, 'utf8'), { key: privateKey, dsaEncoding: 'ieee-p1363' })
      .toString('base64url');
    const es256Jwt = `${header}.${claims}.${sig}`;

    const origFetch = globalThis.fetch;
    let adminAuthHeaderSeen: string | null = null;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const s = String(url);
      if (s.endsWith('/.well-known/jwks.json')) {
        return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
      }
      if (s.includes('/auth/v1/token?grant_type=password')) {
        return new Response(
          JSON.stringify({
            access_token: es256Jwt,
            refresh_token: 'supa-refresh-1',
            expires_in: 3600,
            user: { id: '99999999-9999-4999-8999-999999999999' },
          }),
          { status: 200 },
        );
      }
      if (s.includes('/auth/v1/token?grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({
            access_token: es256Jwt,
            refresh_token: 'supa-refresh-2',
            expires_in: 3600,
            user: { id: '99999999-9999-4999-8999-999999999999' },
          }),
          { status: 200 },
        );
      }
      if (s.endsWith('/auth/v1/admin/users')) {
        const hdrs = new Headers(init?.headers);
        adminAuthHeaderSeen = hdrs.get('Authorization');
        return new Response(JSON.stringify({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      const supaCfg = loadConfig({
        NODE_ENV: 'test',
        AUTH_MODE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_test_key',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key',
      });
      const provider = new SupabaseAuthProvider(ctx.db, supaCfg);
      const login = await provider.loginWithPassword('supa@test.local', 'Secret123!');
      assert.equal(login?.token, es256Jwt);
      assert.equal(login?.refreshToken, 'supa-refresh-1');

      const refreshed = await provider.refreshSession('supa-refresh-1');
      assert.equal(refreshed?.refreshToken, 'supa-refresh-2');

      const invited = await provider.invitePhotographer({
        email: 'supa-invite@test.local',
        fullName: 'Supa Invite',
        password: 'Password123!',
      });
      assert.equal(invited.profileId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
      assert.equal(adminAuthHeaderSeen, null);

      const verified = await provider.verifyBearerToken(es256Jwt);
      assert.deepEqual(verified, {
        profileId: '99999999-9999-4999-8999-999999999999',
        email: 'supa@test.local',
      });

      // Local signup -> login -> me -> logout gateway flow
      const signup = await jsonReq('POST', '/api/v1/auth/signup', {
        email: 'selfsignup@studio.test',
        password: 'SelfPassword123!',
        full_name: 'Self Studio',
      });
      assert.equal(signup.status, 201);
      assert.ok(signup.json.data.access_token);
      assert.ok(signup.json.data.photographer_id);

      const meRes = await jsonReq('GET', '/api/v1/auth/me', undefined, signup.json.data.access_token as string);
      assert.equal(meRes.status, 200);
      assert.equal(meRes.json.data.photographer.status, 'active');

      const logoutRes = await jsonReq('POST', '/api/v1/auth/logout', undefined, signup.json.data.access_token as string);
      assert.equal(logoutRes.status, 200);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('supports Supabase password recovery redirect_to query param, token_hash exchange, and password reset completion', async () => {
    const origFetch = globalThis.fetch;
    let seenRecoverUrl = '';
    let rateLimitMode = false;

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/auth/v1/recover')) {
        seenRecoverUrl = s;
        if (rateLimitMode) {
          return new Response(JSON.stringify({ msg: 'Email rate limit exceeded' }), { status: 429 });
        }
        return new Response('{}', { status: 200 });
      }
      if (s.endsWith('/auth/v1/verify')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { token_hash?: string; type?: string };
        if (body.type === 'recovery' && body.token_hash === 'valid-hash-123') {
          return new Response(
            JSON.stringify({ access_token: 'recovery-access-jwt', user: { id: 'u1', email: 'supa@test.local' } }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error_description: 'Token expired' }), { status: 400 });
      }
      if (s.endsWith('/auth/v1/user') && init?.method === 'PUT') {
        const hdrs = new Headers(init.headers);
        if (hdrs.get('Authorization') === 'Bearer recovery-access-jwt') {
          return new Response(JSON.stringify({ id: 'u1', email: 'supa@test.local' }), { status: 200 });
        }
        return new Response(JSON.stringify({ error_description: 'JWT expired' }), { status: 401 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      const supaCfg = loadConfig({
        NODE_ENV: 'test',
        AUTH_MODE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_test_key',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key',
      });
      const provider = new SupabaseAuthProvider(ctx.db, supaCfg);

      const okSend = await provider.requestPasswordReset('supa@test.local', 'https://flowget.vercel.app/login');
      assert.equal(okSend, undefined);
      assert.equal(
        new URL(seenRecoverUrl).searchParams.get('redirect_to'),
        'https://flowget.vercel.app/login',
      );

      rateLimitMode = true;
      const limited = await provider.requestPasswordReset('supa@test.local', 'https://flowget.vercel.app/login');
      assert.equal(limited && !limited.ok ? limited.status : 0, 429);

      const viaAccess = await provider.completePasswordReset({
        password: 'NewSupaPassword123!',
        accessToken: 'recovery-access-jwt',
      });
      assert.deepEqual(viaAccess, { ok: true, email: 'supa@test.local' });

      const viaHash = await provider.completePasswordReset({
        password: 'NewSupaPassword123!',
        tokenHash: 'valid-hash-123',
      });
      assert.deepEqual(viaHash, { ok: true, email: 'supa@test.local' });

      const badReset = await provider.completePasswordReset({
        password: 'NewSupaPassword123!',
        accessToken: 'expired-jwt',
      });
      assert.equal(badReset.ok, false);
      if (!badReset.ok) {
        assert.equal(badReset.status, 400);
        assert.equal(badReset.code, 'INVALID_RESET_TOKEN');
      }
    } finally {
      globalThis.fetch = origFetch;
    }

    // End-to-end HTTP route flow in local mode: forgot-password -> reset-password -> login with new password
    const forgotRes = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'selfsignup@studio.test', redirect_to: 'http://localhost/login' }),
    });
    assert.equal(forgotRes.status, 200);

    const profile = await ctx.db.get<{ id: string }>(
      `SELECT id FROM profiles WHERE email = $1`,
      ['selfsignup@studio.test'],
    );
    assert.ok(profile);

    const recoveryToken = signJwt(
      { sub: profile.id, email: 'selfsignup@studio.test', typ: 'recovery' },
      ctx.config.jwtSecret,
      300,
    );

    const badTokenRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'NewSelfPassword123!', access_token: 'invalid-recovery-token' }),
    });
    assert.equal(badTokenRes.status, 400);

    const resetRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'NewSelfPassword123!', access_token: recoveryToken }),
    });
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as { ok: boolean; data: { reset: boolean; email: string } };
    assert.equal(resetJson.ok, true);
    assert.equal(resetJson.data.reset, true);
    assert.equal(resetJson.data.email, 'selfsignup@studio.test');

    const oldPwLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'selfsignup@studio.test', password: 'SelfPassword123!' }),
    });
    assert.equal(oldPwLogin.status, 401);

    const newPwLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'selfsignup@studio.test', password: 'NewSelfPassword123!' }),
    });
    assert.equal(newPwLogin.status, 200);
  });
});
