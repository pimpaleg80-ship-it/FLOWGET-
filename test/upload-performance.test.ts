import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { sha256Hex } from '../src/services/security/token-hash.service.ts';

describe('FLUXGET Direct Upload, Batch Init & Deferred Sharp Processing', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let origFetch: typeof globalThis.fetch;
  let jwt: string;
  let otherJwt: string;
  let albumId: string;

  const initOriginsSeen: string[] = [];
  const fakeFolders = new Map<string, { id: string; name: string; parents: string[] }>();
  const fakeFiles = new Map<
    string,
    { id: string; name: string; mimeType: string; parents: string[]; bytes: Buffer }
  >();
  let seq = 1;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-up-perf-'));
    origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({ access_token: 'secret-access-token', refresh_token: 'secret-refresh-token', expires_in: 3600 }),
          { status: 200 },
        );
      }
      if (url === 'https://www.googleapis.com/oauth2/v2/userinfo') {
        return new Response(JSON.stringify({ id: 'uid-perf', email: 'perf@gmail.com' }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/about')) {
        return new Response(JSON.stringify({ user: { emailAddress: 'perf@gmail.com' } }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/root')) {
        return new Response(JSON.stringify({ id: 'drv-root-1' }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        const u = new URL(url);
        const q = u.searchParams.get('q') ?? '';
        const nameMatch = /name = '([^']+)'/.exec(q);
        const parentMatch = /'([^']+)' in parents/.exec(q);
        const matches = Array.from(fakeFolders.values()).filter(
          (f) => (!nameMatch || f.name === nameMatch[1]) && (!parentMatch || f.parents.includes(parentMatch[1])),
        );
        return new Response(JSON.stringify({ files: matches }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; parents?: string[] };
        const id = `drv-folder-${seq++}`;
        fakeFolders.set(id, { id, name: body.name, parents: body.parents ?? ['drv-root-1'] });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable') && init?.method === 'POST') {
        const hdrs = new Headers(init.headers);
        const origin = hdrs.get('Origin');
        if (origin) initOriginsSeen.push(origin);
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; parents?: string[] };
        const mime = hdrs.get('X-Upload-Content-Type') ?? 'application/octet-stream';
        const uploadSessionId = `drv-s-${seq++}`;
        const sessionUrl = `https://upload.fake.drive/direct/${uploadSessionId}?name=${encodeURIComponent(body.name)}&parent=${encodeURIComponent(body.parents?.[0] ?? '')}&mime=${encodeURIComponent(mime)}`;
        return new Response(null, { status: 200, headers: { location: sessionUrl } });
      }
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart') && init?.method === 'POST') {
        const rawBody = Buffer.from(init.body as Uint8Array);
        const text = rawBody.toString('utf8');
        const id = `drv-mp-${seq++}`;
        const nameMatch = /"name"\s*:\s*"([^"]+)"/.exec(text);
        const parentMatch = /"parents"\s*:\s*\["([^"]+)"\]/.exec(text);
        fakeFiles.set(id, {
          id,
          name: nameMatch?.[1] ?? 'variant.webp',
          mimeType: 'image/webp',
          parents: parentMatch?.[1] ? [parentMatch[1]] : ['drv-root-1'],
          bytes: rawBody,
        });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.startsWith('https://upload.fake.drive/direct/') && init?.method === 'PUT') {
        const u = new URL(url);
        const range = new Headers(init.headers).get('Content-Range') ?? '';
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
        const chunkBytes = Buffer.from(init.body as Uint8Array);
        const fileId = `drv-file-${u.pathname.split('/').pop()}`;
        const prev = fakeFiles.get(fileId);
        const nextBytes = prev ? Buffer.concat([prev.bytes, chunkBytes]) : chunkBytes;
        const parent = u.searchParams.get('parent') ?? '';
        fakeFiles.set(fileId, {
          id: fileId,
          name: u.searchParams.get('name') ?? 'photo.jpg',
          mimeType: u.searchParams.get('mime') ?? 'image/jpeg',
          parents: parent ? [parent] : ['drv-root-1'],
          bytes: nextBytes,
        });
        if (m && Number(m[2]) + 1 < Number(m[3])) {
          return new Response(null, { status: 308, headers: { range: `bytes=0-${m[2]}` } });
        }
        return new Response(JSON.stringify({ id: fileId, size: String(nextBytes.length) }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const fileId = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
        const file = fakeFiles.get(fileId);
        if (!file) return new Response('Not found', { status: 404 });
        if (url.includes('alt=media')) {
          const range = new Headers(init?.headers).get('Range');
          if (range?.startsWith('bytes=')) {
            const [s, e] = range.slice(6).split('-').map(Number);
            return new Response(new Uint8Array(file.bytes.subarray(s, (e ?? s + 63) + 1)), { status: 206 });
          }
          return new Response(new Uint8Array(file.bytes), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            size: String(file.bytes.length),
            parents: file.parents,
            imageMediaMetadata: { width: 800, height: 600 },
            modifiedTime: new Date().toISOString(),
            trashed: false,
          }),
          { status: 200 },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'gdrive',
      SQLITE_PATH: path.join(tmpDir, 'test.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:4000/api/google/callback',
      ENCRYPTION_KEY: 'test-encryption-key-perf-32-bytes!',
      JWT_SECRET: 'test-jwt-secret-perf-32-bytes!!',
      ADMIN_EMAIL: 'admin-perf@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    const adminLogin = await (
      await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
      })
    ).json() as { data: { access_token: string } };

    for (const [email, name] of [
      ['perf-owner@fluxget.test', 'Perf Studio'],
      ['perf-other@fluxget.test', 'Other Studio'],
    ]) {
      await app.request('/api/v1/admin/photographers/invite', {
        method: 'POST',
        headers: { authorization: `Bearer ${adminLogin.data.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ email, full_name: name, password: 'Password123!', activate_immediately: true }),
      });
    }

    jwt = ((await (
      await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'perf-owner@fluxget.test', password: 'Password123!' }),
      })
    ).json()) as { data: { access_token: string } }).data.access_token;

    otherJwt = ((await (
      await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'perf-other@fluxget.test', password: 'Password123!' }),
      })
    ).json()) as { data: { access_token: string } }).data.access_token;

    const ph = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['perf-owner@fluxget.test'],
    );
    await ctx.gdrive!.account.completeConnection(ph!.id, 'auth-code');

    const aRes = await (
      await app.request('/api/albums', {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Fast Shoot', event_date: '2026-12-12' }),
      })
    ).json() as { data: { album: { id: string } } };
    albumId = aRes.data.album.id;
  });

  after(async () => {
    globalThis.fetch = origFetch;
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('batch-inits, forwards Origin for CORS, completes direct uploads securely without leaking tokens, and processes previews in batch', async () => {
    const photos = await Promise.all(
      Array.from({ length: 6 }, async (_, idx) => {
        const buf = await sharp({
          create: { width: 800, height: 600, channels: 3, background: { r: 30 * (idx + 1), g: 80, b: 140 } },
        })
          .jpeg({ quality: 85 })
          .toBuffer();
        return {
          client_upload_id: `fast-${idx}`,
          filename: `IMG_${idx}.jpg`,
          mime_type: 'image/jpeg',
          byte_size: buf.length,
          sha256_hash: sha256Hex(buf),
          buf,
        };
      }),
    );

    const initRes = await app.request(`/api/albums/${albumId}/uploads/batch-init`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${jwt}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        files: photos.map(({ buf: _b, ...meta }) => meta),
      }),
    });
    assert.equal(initRes.status, 200);
    const rawText = await initRes.text();
    // Never leak Google OAuth access or refresh tokens to frontend
    assert.equal(rawText.includes('secret-access-token'), false);
    assert.equal(rawText.includes('secret-refresh-token'), false);
    assert.equal(initOriginsSeen.includes('http://localhost:3000'), true);

    const initJson = JSON.parse(rawText) as {
      data: {
        items: Array<{
          client_upload_id: string;
          ok: boolean;
          data?: { id: string; upload_mode: string; direct_upload_url?: string };
        }>;
      };
    };
    assert.equal(initJson.data.items.length, 6);

    const photoIds: string[] = [];
    for (let i = 0; i < photos.length; i++) {
      const s = initJson.data.items[i];
      assert.equal(s.ok, true);
      assert.equal(s.data?.upload_mode, 'direct');
      assert.ok(s.data?.direct_upload_url);

      // Direct chunked upload simulating 2 chunks with HTTP 308 response
      const buf = photos[i].buf;
      const mid = Math.floor(buf.length / 2);
      const p1 = await globalThis.fetch(s.data!.direct_upload_url!, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg', 'content-range': `bytes 0-${mid - 1}/${buf.length}` },
        body: new Uint8Array(buf.subarray(0, mid)),
      });
      assert.equal(p1.status, 308);
      const p2 = await globalThis.fetch(s.data!.direct_upload_url!, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg', 'content-range': `bytes ${mid}-${buf.length - 1}/${buf.length}` },
        body: new Uint8Array(buf.subarray(mid)),
      });
      assert.equal(p2.status, 200);
      const driveObj = (await p2.json()) as { id: string };

      const compRes = await app.request(`/api/albums/${albumId}/uploads/${s.data!.id}/complete`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ storage_object_id: driveObj.id, defer_processing: true }),
      });
      assert.equal(compRes.status, 202);
      const compJson = (await compRes.json()) as { data: { photo_asset_id: string; status: string } };
      // Never mark an image ready until Sharp derivatives are finished
      assert.equal(compJson.data.status, 'processing');
      photoIds.push(compJson.data.photo_asset_id);
    }

    // Trigger batch Sharp derivative processing
    const procRes = await app.request(`/api/albums/${albumId}/uploads/process-batch`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 10, concurrency: 2 }),
    });
    assert.equal(procRes.status, 200);
    const procJson = (await procRes.json()) as {
      data: { succeeded: number; remaining: number; ready_ids: string[] };
    };
    assert.equal(procJson.data.succeeded, 6);
    assert.equal(procJson.data.remaining, 0);
    assert.equal(procJson.data.ready_ids.length, 6);

    for (const pid of photoIds) {
      const row = await ctx.db.get<{
        status: string;
        thumbnail_file_id: string | null;
        preview_file_id: string | null;
        large_preview_file_id: string | null;
      }>(
        `SELECT status, thumbnail_file_id, preview_file_id, large_preview_file_id FROM photo_assets WHERE id = $1`,
        [pid],
      );
      assert.equal(row?.status, 'ready');
      assert.ok(row?.thumbnail_file_id);
      assert.ok(row?.preview_file_id);
      assert.ok(row?.large_preview_file_id);
    }
  });

  it('rejects non-owner batch-init and blocks direct completion pointing to unauthorized Drive files', async () => {
    const otherInit = await app.request(`/api/albums/${albumId}/uploads/batch-init`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        files: [{ client_upload_id: 'x', filename: 'x.jpg', mime_type: 'image/jpeg', byte_size: 2048 }],
      }),
    });
    assert.equal(otherInit.status, 404);

    // Seed a Drive file belonging to another folder
    const outsideId = 'drv-outside-evil-99';
    const jpgBuf = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 90, g: 20, b: 20 } } })
      .jpeg()
      .toBuffer();
    fakeFiles.set(outsideId, {
      id: outsideId,
      name: 'evil.jpg',
      mimeType: 'image/jpeg',
      parents: ['some-other-folder'],
      bytes: jpgBuf,
    });

    const ownerInit = await app.request(`/api/albums/${albumId}/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        client_upload_id: 'tamper-test',
        filename: 'tamper.jpg',
        mime_type: 'image/jpeg',
        byte_size: jpgBuf.length,
      }),
    });
    assert.equal(ownerInit.status, 201);
    const sessId = ((await ownerInit.json()) as { data: { id: string } }).data.id;

    const spoofComp = await app.request(`/api/albums/${albumId}/uploads/${sessId}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ storage_object_id: outsideId }),
    });
    assert.equal(spoofComp.status, 403);
  });
});
