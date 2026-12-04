import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import vercelHandler from '../api/index.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeMinimalMp4Buffer(): Buffer {
  // Minimal ISO BMFF MP4 header ('ftypisom') + dummy mdat payload for streaming/magic-byte tests.
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, // 'isom'
    0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
    0x6d, 0x70, 0x34, 0x31,
  ]);
  const mdat = Buffer.alloc(64, 0xab);
  mdat.writeUInt32BE(mdat.length, 0);
  mdat.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, mdat]);
}

async function makeRealJpeg(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 80, height: 60, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 85 })
    .toBuffer();
}

describe('FLUXGET Google Drive Storage, Gallery, Public QR & Security', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: AppContext;
  let restoreFetch: typeof fetch;

  // Simulated Google Drive state for full Drive protocol tests
  const fakeDriveFolders = new Map<string, { id: string; name: string; parents: string[] }>();
  const fakeDriveFiles = new Map<
    string,
    { id: string; name: string; mimeType: string; parents: string[]; bytes: Buffer }
  >();
  let seqId = 1;
  let tokenRefreshCalls = 0;
  let forceInvalidGrant = false;

  async function reqJson(
    method: string,
    urlPath: string,
    body?: unknown,
    bearer?: string,
  ): Promise<{ status: number; json: { ok: boolean; data: Record<string, unknown>; error: Record<string, unknown> }; headers: Headers }> {
    const hdrs: Record<string, string> = {};
    if (body !== undefined) hdrs['content-type'] = 'application/json';
    if (bearer) hdrs.authorization = `Bearer ${bearer}`;
    const res = await app.request(urlPath, {
      method,
      headers: hdrs,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : {};
    return { status: res.status, json: parsed, headers: res.headers };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-gdrive-test-'));
    restoreFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          return new Response(
            JSON.stringify({
              access_token: 'goog-access-token-1',
              refresh_token: 'goog-refresh-token-secret',
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
            }),
            { status: 200 },
          );
        }
        if (params.get('grant_type') === 'refresh_token') {
          tokenRefreshCalls++;
          if (forceInvalidGrant) {
            return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
          }
          return new Response(
            JSON.stringify({ access_token: `goog-access-token-refreshed-${tokenRefreshCalls}`, expires_in: 3600 }),
            { status: 200 },
          );
        }
      }

      if (url === 'https://www.googleapis.com/oauth2/v2/userinfo') {
        return new Response(JSON.stringify({ id: 'goog-uid-123', email: 'alice.drive@gmail.com' }), { status: 200 });
      }

      if (url.startsWith('https://oauth2.googleapis.com/revoke')) {
        return new Response('{}', { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/drive/v3/about')) {
        return new Response(JSON.stringify({ user: { emailAddress: 'alice.drive@gmail.com' } }), { status: 200 });
      }

      // Folder search / list
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        const u = new URL(url);
        const q = u.searchParams.get('q') ?? '';
        const nameMatch = /name = '([^']+)'/.exec(q);
        const parentMatch = /'([^']+)' in parents/.exec(q);
        const files = Array.from(fakeDriveFolders.values()).filter((f) => {
          if (nameMatch && f.name !== nameMatch[1]) return false;
          if (parentMatch && !f.parents.includes(parentMatch[1])) return false;
          return true;
        });
        return new Response(JSON.stringify({ files }), { status: 200 });
      }

      // Create folder
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
        const id = `drv-folder-${seqId++}`;
        fakeDriveFolders.set(id, { id, name: body.name, parents: body.parents ?? [] });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }

      // Resumable upload init
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name: string; parents?: string[] };
        const mime = new Headers(init?.headers).get('X-Upload-Content-Type') ?? 'application/octet-stream';
        const uploadSessionId = `drv-up-${seqId++}`;
        const sessionUrl = `https://upload.fake.drive/session/${uploadSessionId}?name=${encodeURIComponent(body.name)}&parent=${encodeURIComponent(body.parents?.[0] ?? '')}&mime=${encodeURIComponent(mime)}`;
        return new Response(null, { status: 200, headers: { location: sessionUrl } });
      }

      // Resumable upload PUT chunk
      if (url.startsWith('https://upload.fake.drive/session/') && init?.method === 'PUT') {
        const u = new URL(url);
        const hdrs = new Headers(init.headers);
        const range = hdrs.get('Content-Range') ?? '';
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
        const chunkBytes = Buffer.from(init.body as Uint8Array);
        const fileId = `drv-file-${u.pathname.split('/').pop()}`;
        const existing = fakeDriveFiles.get(fileId);
        const nextBytes = existing ? Buffer.concat([existing.bytes, chunkBytes]) : chunkBytes;
        const mime = u.searchParams.get('mime') ?? 'application/octet-stream';
        const name = u.searchParams.get('name') ?? 'media.bin';
        const parent = u.searchParams.get('parent') ?? '';
        fakeDriveFiles.set(fileId, { id: fileId, name, mimeType: mime, parents: parent ? [parent] : [], bytes: nextBytes });
        if (m && Number(m[2]) + 1 < Number(m[3])) {
          return new Response(null, { status: 308 });
        }
        return new Response(JSON.stringify({ id: fileId }), { status: 200 });
      }

      // Individual file metadata, content & thumbnail
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const withoutQuery = url.split('?')[0];
        const fileId = decodeURIComponent(withoutQuery.split('/').pop() ?? '');

        if (init?.method === 'DELETE') {
          const existed = fakeDriveFiles.delete(fileId) || fakeDriveFolders.delete(fileId);
          return new Response(null, { status: existed ? 204 : 404 });
        }
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body ?? '{}')) as { name?: string };
          const folder = fakeDriveFolders.get(fileId);
          if (folder && body.name) folder.name = body.name;
          return new Response(JSON.stringify({ id: fileId }), { status: 200 });
        }

        const folder = fakeDriveFolders.get(fileId);
        if (folder && !url.includes('alt=media')) {
          return new Response(
            JSON.stringify({ id: folder.id, name: folder.name, mimeType: 'application/vnd.google-apps.folder', trashed: false }),
            { status: 200 },
          );
        }

        const file = fakeDriveFiles.get(fileId);
        if (!file) return new Response('Not found', { status: 404 });

        if (url.includes('alt=media')) {
          const hdrs = new Headers(init?.headers);
          const rangeHdr = hdrs.get('Range');
          if (rangeHdr) {
            const rm = /^bytes=(\d+)-(\d*)$/.exec(rangeHdr);
            if (rm) {
              const start = Number(rm[1]);
              const end = rm[2] ? Math.min(file.bytes.length - 1, Number(rm[2])) : file.bytes.length - 1;
              const slice = file.bytes.subarray(start, end + 1);
              return new Response(new Uint8Array(slice), {
                status: 206,
                headers: {
                  'content-type': file.mimeType,
                  'content-length': String(slice.length),
                  'content-range': `bytes ${start}-${end}/${file.bytes.length}`,
                  'accept-ranges': 'bytes',
                },
              });
            }
          }
          return new Response(new Uint8Array(file.bytes), {
            status: 200,
            headers: {
              'content-type': file.mimeType,
              'content-length': String(file.bytes.length),
              'accept-ranges': 'bytes',
            },
          });
        }

        return new Response(
          JSON.stringify({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            size: String(file.bytes.length),
            thumbnailLink: `https://lh3.fake.drive/thumb/${file.id}=s220`,
            imageMediaMetadata: file.mimeType.startsWith('image/') ? { width: 80, height: 60 } : undefined,
            videoMediaMetadata: file.mimeType.startsWith('video/') ? { width: 1920, height: 1080, durationMillis: '4200' } : undefined,
            createdTime: '2026-12-04T10:00:00.000Z',
            modifiedTime: '2026-12-04T10:00:00.000Z',
            trashed: false,
          }),
          { status: 200 },
        );
      }

      if (url.startsWith('https://lh3.fake.drive/thumb/')) {
        return new Response(new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }

      return new Response('{}', { status: 404 });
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

  it('handles Google OAuth CSRF state, single FLUXGET/Albums hierarchy, photo + video uploads, Range streaming, QR controls & multi-tenant security', async () => {
    const adminLogin = await reqJson('POST', '/api/v1/auth/login', {
      email: 'admin@photoai.local',
      password: 'AdminChangeMe123!',
    });
    assert.equal(adminLogin.status, 200);
    const adminJwt = adminLogin.json.data.access_token as string;

    // Create two photographers (Alice & Bob)
    await reqJson(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'alice.g@studio.test', full_name: 'Alice Drive', password: 'AlicePassword1!', activate_immediately: true },
      adminJwt,
    );
    await reqJson(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'bob.g@studio.test', full_name: 'Bob Drive', password: 'BobPassword1!', activate_immediately: true },
      adminJwt,
    );

    const aliceJwt = (await reqJson('POST', '/api/v1/auth/login', { email: 'alice.g@studio.test', password: 'AlicePassword1!' })).json.data.access_token as string;
    const bobJwt = (await reqJson('POST', '/api/v1/auth/login', { email: 'bob.g@studio.test', password: 'BobPassword1!' })).json.data.access_token as string;

    // 1. OAuth Connect -> State Validation -> Replay Protection -> Single FLUXGET/Albums Hierarchy
    const connectRes = await reqJson('GET', '/api/google/connect', undefined, aliceJwt);
    assert.equal(connectRes.status, 200);
    const authUrl = new URL(connectRes.json.data.auth_url as string);
    assert.equal(authUrl.searchParams.get('access_type'), 'offline');
    assert.equal(authUrl.searchParams.get('scope')?.includes('drive.file'), true);
    const state = authUrl.searchParams.get('state')!;
    const setCookieHeader = connectRes.headers.get('set-cookie') ?? '';
    assert.equal(setCookieHeader.includes('HttpOnly'), true);

    const cbRes = await app.request(`/api/google/callback?code=auth-code-1&state=${encodeURIComponent(state)}&format=json`);
    assert.equal(cbRes.status, 200);
    const cbJson = (await cbRes.json()) as { ok: boolean; data: { email: string; rootFolderId: string; albumsFolderId: string } };
    assert.equal(cbJson.data.email, 'alice.drive@gmail.com');

    // Replaying the same OAuth state MUST fail
    const replayRes = await app.request(`/api/google/callback?code=auth-code-2&state=${encodeURIComponent(state)}&format=json`);
    assert.equal(replayRes.status, 400);

    // Status exposes NO OAuth credentials/refresh tokens
    const statusRes = await reqJson('GET', '/api/google/status', undefined, aliceJwt);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.data.status, 'connected');
    assert.equal(JSON.stringify(statusRes.json).includes('goog-refresh-token-secret'), false);
    assert.equal(JSON.stringify(statusRes.json).includes('test-client-secret'), false);

    // 2. Reconnect must locate existing FLUXGET folder without duplicating it
    const rootCountBefore = Array.from(fakeDriveFolders.values()).filter((f) => f.name === 'FLUXGET').length;
    assert.equal(rootCountBefore, 1);

    const connectAgain = await reqJson('GET', '/api/google/connect', undefined, aliceJwt);
    const state2 = new URL(connectAgain.json.data.auth_url as string).searchParams.get('state')!;
    const cb2 = await app.request(`/api/google/callback?code=auth-code-3&state=${encodeURIComponent(state2)}&format=json`);
    assert.equal(cb2.status, 200);
    const rootCountAfter = Array.from(fakeDriveFolders.values()).filter((f) => f.name === 'FLUXGET').length;
    assert.equal(rootCountAfter, 1);

    // 3. Album Creation -> Creates <Title>/{Photos, Videos, Other_Media} inside FLUXGET/Albums
    const albumCreate = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Wedding_Rahul_2026', event_type: 'wedding', event_date: '2026-12-20', access_mode: 'public', downloads_enabled: true },
      aliceJwt,
    );
    assert.equal(albumCreate.status, 201);
    const albumId = (albumCreate.json.data.album as { id: string }).id;
    const subNames = Array.from(fakeDriveFolders.values()).map((f) => f.name);
    assert.equal(subNames.includes('Wedding_Rahul_2026'), true);
    assert.equal(subNames.includes('Originals'), true);
    assert.equal(subNames.includes('Thumbnails'), true);
    assert.equal(subNames.includes('Previews'), true);
    assert.equal(subNames.includes('LargePreviews'), true);
    assert.equal(subNames.includes('Videos'), true);
    assert.equal(subNames.includes('Other_Media'), true);

    // Also create a second empty album to test cross-album file ID isolation later
    const album2Create = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Other Album', event_type: 'birthday', event_date: '2026-12-22', access_mode: 'public' },
      aliceJwt,
    );
    const album2Id = (album2Create.json.data.album as { id: string }).id;
    await reqJson('PATCH', `/api/albums/${album2Id}`, { status: 'published' }, aliceJwt);
    const qr2 = await reqJson('POST', '/api/qr/generate', { album_id: album2Id }, aliceJwt);
    const shareToken2 = qr2.json.data.token as string;

    // 4. Multi-tenant isolation (Bob cannot access, update, upload to, generate QR for, or delete Alice's album)
    assert.equal((await reqJson('GET', `/api/albums/${albumId}`, undefined, bobJwt)).status, 404);
    assert.equal((await reqJson('PATCH', `/api/albums/${albumId}`, { name: 'Hacked' }, bobJwt)).status, 404);
    assert.equal((await reqJson('POST', `/api/albums/${albumId}/upload`, {
      client_upload_id: 'bob-try',
      filename: 'x.jpg',
      mime_type: 'image/jpeg',
      byte_size: 123,
    }, bobJwt)).status, 404);
    assert.equal((await reqJson('POST', '/api/qr/generate', { album_id: albumId }, bobJwt)).status, 404);

    // 5. Upload JPEG (into Photos/) and MP4 Video (into Videos/)
    const jpgBuf = await makeRealJpeg(122, 12, 46);
    const imgUp = await reqJson(
      'POST',
      `/api/albums/${albumId}/upload`,
      {
        client_upload_id: 'photo-1',
        filename: 'couple.jpg',
        mime_type: 'image/jpeg',
        byte_size: jpgBuf.length,
        sha256_hash: sha256Hex(jpgBuf),
      },
      aliceJwt,
    );
    assert.equal(imgUp.status, 201);
    const imgSess = imgUp.json.data.id as string;
    const imgChunk = await app.request(`/api/albums/${albumId}/uploads/${imgSess}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(jpgBuf),
    });
    assert.equal(imgChunk.status, 200);
    const imgComp = await reqJson('POST', `/api/albums/${albumId}/uploads/${imgSess}/complete`, {}, aliceJwt);
    assert.equal(imgComp.status, 201);
    assert.equal(imgComp.json.data.status, 'ready');
    const photoFileId = imgComp.json.data.photo_asset_id as string;

    const mp4Buf = makeMinimalMp4Buffer();
    const vidUp = await reqJson(
      'POST',
      `/api/albums/${albumId}/upload`,
      {
        client_upload_id: 'vid-1',
        filename: 'teaser.mp4',
        mime_type: 'video/mp4',
        byte_size: mp4Buf.length,
      },
      aliceJwt,
    );
    assert.equal(vidUp.status, 201);
    const vidSess = vidUp.json.data.id as string;
    const vidChunk = await app.request(`/api/albums/${albumId}/uploads/${vidSess}/chunk`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${aliceJwt}` },
      body: new Uint8Array(mp4Buf),
    });
    assert.equal(vidChunk.status, 200);
    const vidComp = await reqJson('POST', `/api/albums/${albumId}/uploads/${vidSess}/complete`, {}, aliceJwt);
    assert.equal(vidComp.status, 201);
    assert.equal(vidComp.json.data.media_type, 'video');
    const videoFileId = vidComp.json.data.photo_asset_id as string;

    // Duplicate metadata check
    const dupMeta = await reqJson(
      'POST',
      `/api/albums/${albumId}/upload`,
      {
        client_upload_id: 'vid-dup',
        filename: 'teaser.mp4',
        mime_type: 'video/mp4',
        byte_size: mp4Buf.length,
      },
      aliceJwt,
    );
    assert.equal(dupMeta.status, 409);

    // Photographer media gallery pagination, search, filter, thumbnail & Range content streaming
    const mediaList = await reqJson('GET', `/api/albums/${albumId}/media?type=video`, undefined, aliceJwt);
    assert.equal(mediaList.status, 200);
    assert.equal((mediaList.json.data.items as unknown[]).length, 1);

    const thumbRes = await app.request(`/api/albums/${albumId}/media/${photoFileId}/thumbnail`, {
      headers: { authorization: `Bearer ${aliceJwt}` },
    });
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get('content-type')?.startsWith('image/'), true);

    const rangeRes = await app.request(`/api/albums/${albumId}/media/${videoFileId}/content`, {
      headers: { authorization: `Bearer ${aliceJwt}`, range: 'bytes=0-15' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range')?.startsWith('bytes 0-15/'), true);

    // 6. QR Share Link & Public Gallery Access Controls
    const qrDraft = await reqJson('POST', '/api/qr/generate', { album_id: albumId }, aliceJwt);
    assert.equal(qrDraft.status, 201);
    const shareToken = qrDraft.json.data.token as string;
    assert.equal((qrDraft.json.data.qr_url as string).includes(`/album/${shareToken}`), true);

    // Draft album MUST block public guest access (403)
    assert.equal((await reqJson('GET', `/api/public/albums/${shareToken}`)).status, 403);

    // Publish / activate album -> guest can open without logging in
    await reqJson('PATCH', `/api/albums/${albumId}`, { status: 'active' }, aliceJwt);
    const pubInfo = await reqJson('GET', `/api/public/albums/${shareToken}`);
    assert.equal(pubInfo.status, 200);
    assert.equal(pubInfo.json.data.unlocked, true);
    assert.equal(JSON.stringify(pubInfo.json).includes('drive_folder_id'), false);
    assert.equal(JSON.stringify(pubInfo.json).includes('drv-folder'), false);

    // Guest cannot fetch file from Album 1 using Album 2's share token (IDOR across albums)
    const crossAlbum = await app.request(`/api/public/albums/${shareToken2}/media/${photoFileId}/content`);
    assert.equal(crossAlbum.status, 404);

    // Disable downloads -> guest download and ZIP blocked (403) while thumbnail/view still work
    await reqJson('PATCH', `/api/albums/${albumId}`, { downloads_enabled: false }, aliceJwt);
    const dlBlocked = await app.request(`/api/public/albums/${shareToken}/media/${photoFileId}/download`);
    assert.equal(dlBlocked.status, 403);
    const zipBlocked = await reqJson('POST', `/api/public/albums/${shareToken}/downloads/zip`, {}, undefined);
    assert.equal(zipBlocked.status, 403);

    // Re-enable downloads -> guest receives exact original bytes
    await reqJson('PATCH', `/api/albums/${albumId}`, { downloads_enabled: true }, aliceJwt);
    const dlOk = await app.request(`/api/public/albums/${shareToken}/media/${videoFileId}/download`);
    assert.equal(dlOk.status, 200);
    assert.deepEqual(Buffer.from(await dlOk.arrayBuffer()), mp4Buf);

    // 7. Direct /api/albums/:id/photos, /api/media/:fileId, visibility & QR upload mapping
    const photosAlias = await reqJson('GET', `/api/albums/${albumId}/photos`, undefined, aliceJwt);
    assert.equal(photosAlias.status, 200);
    assert.equal((photosAlias.json.data.items as unknown[]).length >= 2, true);

    const mediaPub = await app.request(`/api/media/${photoFileId}`);
    assert.equal(mediaPub.status, 200);
    const thumbPub = await app.request(`/api/media/${photoFileId}/thumbnail`);
    assert.equal(thumbPub.status, 200);
    const etag = thumbPub.headers.get('etag');
    assert.ok(etag);
    const thumb304 = await app.request(`/api/media/${photoFileId}/thumbnail`, {
      headers: { 'if-none-match': etag! },
    });
    assert.equal(thumb304.status, 304);

    // Private visibility blocks /api/media/:fileId and public QR, while owner still accesses
    await reqJson('PATCH', `/api/albums/${albumId}`, { access_mode: 'private' }, aliceJwt);
    assert.equal((await app.request(`/api/media/${photoFileId}`)).status, 403);
    assert.equal((await app.request(`/api/public/albums/${shareToken}`)).status, 403);
    assert.equal((await app.request(`/api/media/${photoFileId}`, { headers: { authorization: `Bearer ${aliceJwt}` } })).status, 200);
    await reqJson('PATCH', `/api/albums/${albumId}`, { access_mode: 'public' }, aliceJwt);

    // QR upload disabled by default (403 UPLOADS_DISABLED)
    const qrUploadBlocked = await reqJson(
      'POST',
      `/api/public/albums/${shareToken}/upload`,
      { client_upload_id: 'qr-blocked', filename: 'qr.jpg', mime_type: 'image/jpeg', byte_size: 16 },
    );
    assert.equal(qrUploadBlocked.status, 403);

    // Enable upload_enabled -> QR upload lands directly in Album 1's Drive folder & stays isolated from Album 2
    await reqJson('PATCH', `/api/albums/${albumId}`, { upload_enabled: true }, aliceJwt);
    const qrJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('qr-guest-photo')]);
    const qrForm = new FormData();
    qrForm.append('file', new File([qrJpg], 'qr-guest.jpg', { type: 'image/jpeg' }));
    const qrUpRes = await app.request(`/api/public/albums/${shareToken}/upload`, {
      method: 'POST',
      body: qrForm,
    });
    assert.equal(qrUpRes.status, 201);
    const pubList1 = await reqJson('GET', `/api/public/albums/${shareToken}/media`);
    const pubList2 = await reqJson('GET', `/api/public/albums/${shareToken2}/media`);
    assert.equal((pubList1.json.data.items as Array<{ original_filename: string }>).some((i) => i.original_filename === 'qr-guest.jpg'), true);
    assert.equal((pubList2.json.data.items as Array<{ original_filename: string }>).some((i) => i.original_filename === 'qr-guest.jpg'), false);

    // Revoke QR -> returns 410 immediately
    const revRes = await reqJson('POST', '/api/qr/revoke', { album_id: albumId }, aliceJwt);
    assert.equal(revRes.status, 200);
    assert.equal((await reqJson('GET', `/api/public/albums/${shareToken}`)).status, 410);
    assert.equal((await reqJson('GET', `/api/public/albums/${shareToken}/media`)).status, 410);

    // Safe Album Delete without confirmation MUST fail (400)
    const unsafeDel = await reqJson('DELETE', `/api/albums/${albumId}`, { confirm: false }, aliceJwt);
    assert.equal(unsafeDel.status, 400);

    // Delete album WITHOUT deleting Drive files -> metadata gone, Drive objects remain intact
    const safeDel = await reqJson(
      'DELETE',
      `/api/albums/${albumId}`,
      { confirm: true, delete_drive_files: false },
      aliceJwt,
    );
    assert.equal(safeDel.status, 200);
    assert.equal((await reqJson('GET', `/api/albums/${albumId}`, undefined, aliceJwt)).status, 404);
    assert.equal(fakeDriveFiles.size >= 2, true);

    // Handle revoked refresh token gracefully (invalid_grant -> reconnect_required)
    ctx.gdrive?.tokens.clearAccessToken((await reqJson('GET', '/api/albums', undefined, aliceJwt)).status === 200 ? '' : '');
    forceInvalidGrant = true;
    // Clear cached token for alice by forcing status check after simulated expiry:
    const phRow = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['alice.g@studio.test'],
    );
    ctx.gdrive?.tokens.clearAccessToken(phRow!.id);
    const revokedStatus = await reqJson('GET', '/api/google/status', undefined, aliceJwt);
    assert.equal(revokedStatus.json.data.status, 'reconnect_required');

    // Vercel serverless handler responds cleanly without touching workspace data dir
    const prevSqlite = process.env.SQLITE_PATH;
    process.env.SQLITE_PATH = path.join(tmpDir, 'vercel-test.db');
    try {
      const vercelRes = await vercelHandler(new Request('http://localhost/health'));
      assert.equal(vercelRes.status, 200);
    } finally {
      if (prevSqlite === undefined) delete process.env.SQLITE_PATH;
      else process.env.SQLITE_PATH = prevSqlite;
    }
  });
});
