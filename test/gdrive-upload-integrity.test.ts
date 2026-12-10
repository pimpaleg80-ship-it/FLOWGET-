import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { drainAllJobs } from '../src/jobs/runner.ts';

describe('Google Drive upload integrity: real SHA-256 verification', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: Awaited<ReturnType<typeof createApp>>['ctx'];
  let aliceJwt: string;
  let eventId: string;

  async function jsonReq(method: string, urlPath: string, body?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  async function makeJpegBuffer(color: { r: number; g: number; b: number }): Promise<Buffer> {
    return sharp({
      create: { width: 120, height: 90, channels: 3, background: color },
    })
      .jpeg()
      .toBuffer();
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-gdrive-int-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'gdrive-int.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-gdi-32-bytes!!',
      JWT_SECRET: 'test-jwt-secret-gdi-32-bytes!!!',
      ADMIN_EMAIL: 'admin-gdi@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });
    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    // Bootstrap admin + photographer
    const adminLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: cfg.localAdminEmail,
      password: cfg.localAdminPassword,
    });
    assert.equal(adminLogin.status, 200);
    const adminJwt = adminLogin.json.data.access_token as string;

    await jsonReq(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'gdi@studio.test', full_name: 'GDI Studio', password: 'GdiPassword1!', activate_immediately: true },
      adminJwt,
    );

    const phLogin = await jsonReq('POST', '/api/v1/auth/login', {
      email: 'gdi@studio.test',
      password: 'GdiPassword1!',
    });
    assert.equal(phLogin.status, 200);
    aliceJwt = phLogin.json.data.access_token as string;

    const ev = await jsonReq(
      'POST',
      '/api/v1/photographer/events',
      { name: 'GDI Integrity', event_type: 'wedding', event_date: '2026-12-20' },
      aliceJwt,
    );
    assert.equal(ev.status, 201);
    eventId = ev.json.data.event.id as string;
  });

  after(async () => {
    await ctx.db.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('computes and stores real SHA-256 when client provides none', async () => {
    const buf = await makeJpegBuffer({ r: 10, g: 20, b: 30 });
    const expectedHash = crypto.createHash('sha256').update(buf).digest('hex');

    const init = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'no-hash-001',
        filename: 'nohash.jpg',
        mime_type: 'image/jpeg',
        byte_size: buf.length,
      },
      aliceJwt,
    );
    assert.equal(init.status, 201);
    const sessionId = init.json.data.id as string;

    const chunk = await app.request(`/api/v1/photographer/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(buf),
    });
    assert.equal(chunk.status, 200);

    const comp = await jsonReq('POST', `/api/v1/photographer/uploads/${sessionId}/complete`, {}, aliceJwt);
    assert.equal(comp.status, 201);
    const photoId = comp.json.data.photo_asset_id as string;

    const asset = await ctx.db.get<{ sha256_hash: string }>(
      `SELECT sha256_hash FROM photo_assets WHERE id = $1`,
      [photoId],
    );
    assert.ok(asset, 'asset should exist');
    assert.equal(asset.sha256_hash, expectedHash, 'stored SHA-256 should match real content hash');
    assert.notEqual(asset.sha256_hash, buf.toString(), 'hash should not be a synthetic filename-based value');
  });

  it('verifies client-provided SHA-256 and accepts matching hash', async () => {
    const buf = await makeJpegBuffer({ r: 100, g: 150, b: 200 });
    const hash = crypto.createHash('sha256').update(buf).digest('hex');

    const init = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'hash-ok-001',
        filename: 'hashok.jpg',
        mime_type: 'image/jpeg',
        byte_size: buf.length,
        sha256_hash: hash,
      },
      aliceJwt,
    );
    assert.equal(init.status, 201);
    const sessionId = init.json.data.id as string;

    const chunk = await app.request(`/api/v1/photographer/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(buf),
    });
    assert.equal(chunk.status, 200);

    const comp = await jsonReq('POST', `/api/v1/photographer/uploads/${sessionId}/complete`, {}, aliceJwt);
    assert.equal(comp.status, 201);
    assert.equal(comp.json.data.photo_asset_id.length > 0, true);
  });

  it('rejects upload when client SHA-256 does not match actual content', async () => {
    const buf = await makeJpegBuffer({ r: 255, g: 0, b: 0 });
    const wrongHash = '0000000000000000000000000000000000000000000000000000000000000000';

    const init = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'hash-bad-001',
        filename: 'hashbad.jpg',
        mime_type: 'image/jpeg',
        byte_size: buf.length,
        sha256_hash: wrongHash,
      },
      aliceJwt,
    );
    assert.equal(init.status, 201);
    const sessionId = init.json.data.id as string;

    const chunk = await app.request(`/api/v1/photographer/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(buf),
    });
    assert.equal(chunk.status, 200);

    const comp = await jsonReq('POST', `/api/v1/photographer/uploads/${sessionId}/complete`, {}, aliceJwt);
    assert.equal(comp.status, 400);
    assert.equal(comp.json.error.code, 'CHECKSUM_MISMATCH');
  });

  it('detects duplicate files by real SHA-256', async () => {
    const buf = await makeJpegBuffer({ r: 50, g: 100, b: 150 });
    const hash = crypto.createHash('sha256').update(buf).digest('hex');

    // First upload
    const init1 = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'dup-001',
        filename: 'first.jpg',
        mime_type: 'image/jpeg',
        byte_size: buf.length,
        sha256_hash: hash,
      },
      aliceJwt,
    );
    assert.equal(init1.status, 201);
    const sessionId1 = init1.json.data.id as string;
    await app.request(`/api/v1/photographer/uploads/${sessionId1}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(buf),
    });
    const comp1 = await jsonReq('POST', `/api/v1/photographer/uploads/${sessionId1}/complete`, {}, aliceJwt);
    assert.equal(comp1.status, 201);
    const firstPhotoId = comp1.json.data.photo_asset_id as string;

    // Second upload with same SHA-256 but different filename
    const init2 = await jsonReq(
      'POST',
      `/api/v1/photographer/events/${eventId}/uploads`,
      {
        client_upload_id: 'dup-002',
        filename: 'renamed.jpg',
        mime_type: 'image/jpeg',
        byte_size: buf.length,
        sha256_hash: hash,
      },
      aliceJwt,
    );
    assert.equal(init2.status, 409);
    assert.equal(init2.json.error.code, 'DUPLICATE_PHOTO');
    assert.equal(init2.json.existing_photo_id, firstPhotoId);
  });
});
