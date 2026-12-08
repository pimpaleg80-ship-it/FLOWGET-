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
import { GoogleDriveApiError } from '../src/services/google/drive-http.ts';

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function makeRealJpeg(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 120, height: 90, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 88 })
    .toBuffer();
}

describe('FLUXGET Automatic Google Drive Album Folders & Upload Destination', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: AppContext;
  let restoreFetch: typeof fetch;

  const DRIVE_ROOT_ID = 'MY_DRIVE_ROOT_ID';
  const fakeFolders = new Map<string, { id: string; name: string; parents: string[]; trashed?: boolean }>();
  const fakeFiles = new Map<string, { id: string; name: string; mimeType: string; parents: string[]; bytes: Buffer }>();
  const initParentsLog: Array<{ name: string; parents: string[] }> = [];
  let seqId = 1;
  let forceFolderCreateError = false;

  function isFolderTrashed(folderId: string): boolean {
    const f = fakeFolders.get(folderId);
    if (!f) return true;
    if (f.trashed) return true;
    return f.parents.some((p) => p !== DRIVE_ROOT_ID && isFolderTrashed(p));
  }

  async function reqJson(method: string, urlPath: string, body?: unknown, bearer?: string) {
    const hdrs: Record<string, string> = {};
    if (body !== undefined) hdrs['content-type'] = 'application/json';
    if (bearer) hdrs.authorization = `Bearer ${bearer}`;
    const res = await app.request(urlPath, {
      method,
      headers: hdrs,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-drive-folders-'));
    restoreFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          return new Response(
            JSON.stringify({
              access_token: 'drive-acc-token-1',
              refresh_token: 'drive-ref-token-1',
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ access_token: 'drive-acc-token-2', expires_in: 3600 }), { status: 200 });
      }

      if (url === 'https://www.googleapis.com/oauth2/v2/userinfo') {
        return new Response(JSON.stringify({ id: 'g-uid-99', email: 'studio@gmail.com' }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/about')) {
        return new Response(JSON.stringify({ user: { emailAddress: 'studio@gmail.com' } }), { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/drive/v3/files/root')) {
        return new Response(JSON.stringify({ id: DRIVE_ROOT_ID }), { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        const u = new URL(url);
        const q = u.searchParams.get('q') ?? '';
        const nameMatch = /name = '([^']+)'/.exec(q);
        const parentMatch = /'([^']+)' in parents/.exec(q);
        const matches = Array.from(fakeFolders.values()).filter((f) => {
          if (isFolderTrashed(f.id)) return false;
          if (nameMatch && f.name !== nameMatch[1]) return false;
          if (parentMatch && !f.parents.includes(parentMatch[1])) return false;
          return true;
        });
        return new Response(JSON.stringify({ files: matches }), { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && init?.method === 'POST') {
        if (forceFolderCreateError) {
          return new Response(JSON.stringify({ error: { message: 'Temporary Drive error' } }), { status: 500 });
        }
        const body = JSON.parse(String(init.body ?? '{}')) as { name: string; parents?: string[] };
        const parents = body.parents && body.parents.length > 0 ? body.parents : [DRIVE_ROOT_ID];
        if (parents.some((p) => p !== DRIVE_ROOT_ID && isFolderTrashed(p))) {
          return new Response(JSON.stringify({ error: { message: 'Parent not found' } }), { status: 404 });
        }
        const id = `drv-folder-${seqId++}`;
        fakeFolders.set(id, { id, name: body.name, parents });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name: string; parents?: string[] };
        const parents = body.parents ?? [];
        initParentsLog.push({ name: body.name, parents });
        const target = parents[0];
        if (target && isFolderTrashed(target)) {
          return new Response(JSON.stringify({ error: { message: 'Parent folder not found' } }), { status: 404 });
        }
        const mime = new Headers(init?.headers).get('X-Upload-Content-Type') ?? 'application/octet-stream';
        const uploadSessionId = `drv-up-${seqId++}`;
        const sessionUrl = `https://upload.fake.drive/s/${uploadSessionId}?name=${encodeURIComponent(body.name)}&parent=${encodeURIComponent(target ?? '')}&mime=${encodeURIComponent(mime)}`;
        return new Response(null, { status: 200, headers: { location: sessionUrl } });
      }

      if (url.startsWith('https://upload.fake.drive/s/') && init?.method === 'PUT') {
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
          name: u.searchParams.get('name') ?? 'media.bin',
          mimeType: u.searchParams.get('mime') ?? 'application/octet-stream',
          parents: parent ? [parent] : [DRIVE_ROOT_ID],
          bytes: nextBytes,
        });
        if (m && Number(m[2]) + 1 < Number(m[3])) {
          return new Response(null, { status: 308 });
        }
        return new Response(JSON.stringify({ id: fileId }), { status: 200 });
      }

      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const fileId = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
        if (init?.method === 'PATCH') {
          const u = new URL(url);
          const addParents = (u.searchParams.get('addParents') ?? '').split(',').filter(Boolean);
          const removeParents = new Set((u.searchParams.get('removeParents') ?? '').split(',').filter(Boolean));
          const body = JSON.parse(String(init.body ?? '{}')) as { name?: string; trashed?: boolean };
          const folder = fakeFolders.get(fileId);
          if (folder) {
            if (body.name) folder.name = body.name;
            if (body.trashed !== undefined) folder.trashed = body.trashed;
            return new Response(JSON.stringify({ id: fileId }), { status: 200 });
          }
          const file = fakeFiles.get(fileId);
          if (!file) return new Response('Not found', { status: 404 });
          if (addParents.length > 0 || removeParents.size > 0) {
            const kept = file.parents.filter((p) => !removeParents.has(p));
            file.parents = Array.from(new Set([...kept, ...addParents]));
          }
          return new Response(JSON.stringify({ id: fileId, parents: file.parents }), { status: 200 });
        }

        const folder = fakeFolders.get(fileId);
        if (folder && !url.includes('alt=media')) {
          return new Response(
            JSON.stringify({
              id: folder.id,
              name: folder.name,
              mimeType: 'application/vnd.google-apps.folder',
              trashed: isFolderTrashed(folder.id),
              capabilities: { canAddChildren: true },
            }),
            { status: 200 },
          );
        }

        const file = fakeFiles.get(fileId);
        if (!file) return new Response('Not found', { status: 404 });

        if (url.includes('alt=media')) {
          return new Response(new Uint8Array(file.bytes), {
            status: 200,
            headers: { 'content-type': file.mimeType, 'content-length': String(file.bytes.length) },
          });
        }
        return new Response(
          JSON.stringify({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            size: String(file.bytes.length),
            parents: file.parents,
            imageMediaMetadata: { width: 120, height: 90 },
            createdTime: '2026-12-08T10:00:00.000Z',
            modifiedTime: '2026-12-08T10:00:00.000Z',
            trashed: false,
          }),
          { status: 200 },
        );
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

  it('creates exact Drive folders per album, places all originals & Sharp derivatives inside them, preserves across rename/retry, and migrates legacy root files', async () => {
    const adminLogin = await reqJson('POST', '/api/v1/auth/login', {
      email: ctx.config.localAdminEmail,
      password: ctx.config.localAdminPassword,
    });
    const adminJwt = (adminLogin.json.data as { access_token: string }).access_token;

    const inv = await reqJson(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'drive.fix@studio.test', full_name: 'Drive Fix Studio', password: 'Password123!', activate_immediately: true },
      adminJwt,
    );
    const photographerId = (inv.json.data as { photographer_id: string }).photographer_id;
    const jwt = (
      (await reqJson('POST', '/api/v1/auth/login', { email: 'drive.fix@studio.test', password: 'Password123!' })).json
        .data as { access_token: string }
    ).access_token;

    // 0. Create an older album BEFORE Google Drive is connected + seed an unambiguous root photo + a shared root photo
    const legacyRes = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Legacy Album', event_type: 'wedding', event_date: '2026-12-01' },
      jwt,
    );
    assert.equal(legacyRes.status, 201);
    const legacyAlbumId = ((legacyRes.json.data as { album: { id: string; drive_folder_id: string | null } }).album).id;
    assert.equal((legacyRes.json.data as { album: { drive_folder_id: string | null } }).album.drive_folder_id, null);

    // Upload BEFORE connecting Drive MUST fail with recoverable 409 (never uploading to Drive root)
    const preConnectUp = await reqJson(
      'POST',
      `/api/albums/${legacyAlbumId}/upload`,
      { client_upload_id: 'pre-conn', filename: 'x.jpg', mime_type: 'image/jpeg', byte_size: 200 },
      jwt,
    );
    assert.equal(preConnectUp.status, 409);

    const legacyImgBytes = await makeRealJpeg(10, 20, 30);
    fakeFiles.set('LEGACY_ROOT_SINGLE', {
      id: 'LEGACY_ROOT_SINGLE',
      name: 'old-root.jpg',
      mimeType: 'image/jpeg',
      parents: [DRIVE_ROOT_ID],
      bytes: legacyImgBytes,
    });
    fakeFiles.set('LEGACY_SHARED_ROOT', {
      id: 'LEGACY_SHARED_ROOT',
      name: 'shared.jpg',
      mimeType: 'image/jpeg',
      parents: [DRIVE_ROOT_ID],
      bytes: legacyImgBytes,
    });
    const otherAlbumPre = (
      (await reqJson('POST', '/api/albums/create', { name: 'Shared Holder', event_type: 'wedding', event_date: '2026-12-02' }, jwt))
        .json.data as { album: { id: string } }
    ).album.id;
    const seedNow = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO photo_assets
         (id, event_id, photographer_id, storage_provider, storage_object_id, original_filename, mime_type, media_type, byte_size, sha256_hash, status, created_at, updated_at)
       VALUES ('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa1', $1, $2, 'gdrive', 'LEGACY_ROOT_SINGLE', 'old-root.jpg', 'image/jpeg', 'image', $3, 'h-single', 'ready', $4, $4),
              ('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa2', $1, $2, 'gdrive', 'LEGACY_SHARED_ROOT', 'shared.jpg', 'image/jpeg', 'image', $3, 'h-shared-1', 'ready', $4, $4),
              ('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa3', $5, $2, 'gdrive', 'LEGACY_SHARED_ROOT', 'shared.jpg', 'image/jpeg', 'image', $3, 'h-shared-2', 'ready', $4, $4)`,
      [legacyAlbumId, photographerId, legacyImgBytes.length, seedNow, otherAlbumPre],
    );

    // Connect Google Drive -> auto-creates folders for pre-existing albums & safely moves unambiguous root files
    const connStart = await reqJson('GET', '/api/google/connect', undefined, jwt);
    const state = new URL((connStart.json.data as { auth_url: string }).auth_url).searchParams.get('state')!;
    const cbRes = await app.request(`/api/google/callback?code=auth-1&state=${encodeURIComponent(state)}&format=json`);
    assert.equal(cbRes.status, 200);

    const legacyDbRow = await ctx.db.get<{ drive_folder_id: string | null; storage_folder_id: string | null; photos_folder_id: string | null }>(
      `SELECT drive_folder_id, storage_folder_id, photos_folder_id FROM events WHERE id = $1`,
      [legacyAlbumId],
    );
    assert.ok(legacyDbRow?.drive_folder_id);
    assert.equal(legacyDbRow.drive_folder_id, legacyDbRow.storage_folder_id);
    assert.deepEqual(fakeFiles.get('LEGACY_ROOT_SINGLE')?.parents, [legacyDbRow.photos_folder_id!]);
    assert.deepEqual(fakeFiles.get('LEGACY_SHARED_ROOT')?.parents, [DRIVE_ROOT_ID]); // Uncertain/shared -> NOT moved

    // Reject 'root' in verify folder and direct initResumableUpload calls
    const verifyRoot = await reqJson('POST', '/api/google/folders/verify', { folder_id: 'root' }, jwt);
    assert.equal(verifyRoot.status, 400);
    await assert.rejects(
      () =>
        ctx.gdrive!.drive.initResumableUpload({
          photographerId,
          folderId: 'root',
          filename: 'bad.jpg',
          mimeType: 'image/jpeg',
          totalBytes: 100,
        }),
      (err: unknown) => err instanceof GoogleDriveApiError && err.code === 'ALBUM_DRIVE_FOLDER_MISSING',
    );

    // 1-2. Create album named "Wedding 2026" -> exact Drive folder name created & stored in DB
    const weddingCreate = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Wedding 2026', event_type: 'wedding', event_date: '2026-12-20', access_mode: 'public', upload_enabled: true },
      jwt,
    );
    assert.equal(weddingCreate.status, 201);
    const weddingAlbum = (weddingCreate.json.data as { album: { id: string; drive_folder_id: string | null; qr_url: string } }).album;
    assert.ok(weddingAlbum.drive_folder_id);
    const weddingFolder = fakeFolders.get(weddingAlbum.drive_folder_id!);
    assert.equal(weddingFolder?.name, 'Wedding 2026');

    const weddingDb = await ctx.db.get<{
      drive_folder_id: string;
      storage_folder_id: string;
      photos_folder_id: string;
      thumbnail_folder_id: string;
      preview_folder_id: string;
      large_preview_folder_id: string;
    }>(
      `SELECT drive_folder_id, storage_folder_id, photos_folder_id, thumbnail_folder_id, preview_folder_id, large_preview_folder_id
       FROM events WHERE id = $1`,
      [weddingAlbum.id],
    );
    assert.equal(weddingDb?.drive_folder_id, weddingAlbum.drive_folder_id);
    assert.equal(weddingDb?.storage_folder_id, weddingAlbum.drive_folder_id);

    // If Drive folder creation fails on a connected account, return recoverable error instead of silent folderless album
    forceFolderCreateError = true;
    const failedCreate = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Should Fail Album', event_type: 'wedding', event_date: '2026-12-21' },
      jwt,
    );
    assert.equal(failedCreate.status >= 500, true);
    assert.equal(Array.from(fakeFolders.values()).some((f) => f.name === 'Should Fail Album'), false);
    forceFolderCreateError = false;

    // 3-6. Upload single + multiple images -> verify parents & Sharp derivatives inside Wedding 2026 folder
    const uploadChunkedPhoto = async (albumId: string, name: string, color: [number, number, number], clientUploadId: string) => {
      const buf = await makeRealJpeg(color[0], color[1], color[2]);
      const init = await reqJson(
        'POST',
        `/api/albums/${albumId}/upload`,
        { client_upload_id: clientUploadId, filename: name, mime_type: 'image/jpeg', byte_size: buf.length, sha256_hash: sha256Hex(buf) },
        jwt,
      );
      assert.equal(init.status, 201);
      const sessId = (init.json.data as { id: string }).id;
      const mid = Math.floor(buf.length / 2);
      const c1 = await app.request(`/api/albums/${albumId}/uploads/${sessId}/chunk`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${jwt}`, 'content-range': `bytes 0-${mid - 1}/${buf.length}` },
        body: new Uint8Array(buf.subarray(0, mid)),
      });
      assert.equal(c1.status, 200);
      const c2 = await app.request(`/api/albums/${albumId}/uploads/${sessId}/chunk`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${jwt}`, 'content-range': `bytes ${mid}-${buf.length - 1}/${buf.length}` },
        body: new Uint8Array(buf.subarray(mid)),
      });
      assert.equal(c2.status, 200);
      const comp = await reqJson('POST', `/api/albums/${albumId}/uploads/${sessId}/complete`, {}, jwt);
      assert.equal(comp.status, 201);
      return (comp.json.data as { photo_asset_id: string }).photo_asset_id;
    };

    const p1 = await uploadChunkedPhoto(weddingAlbum.id, 'shot-1.jpg', [200, 100, 80], 'w-up-1');
    const p2 = await uploadChunkedPhoto(weddingAlbum.id, 'shot-2.jpg', [100, 200, 80], 'w-up-2');
    const p3Buf = await makeRealJpeg(80, 100, 200);
    const mpForm = new FormData();
    mpForm.append('file', new File([new Uint8Array(p3Buf)], 'shot-3.jpg', { type: 'image/jpeg' }));
    const mpRes = await app.request(`/api/albums/${weddingAlbum.id}/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}` },
      body: mpForm,
    });
    assert.equal(mpRes.status, 201);
    const p3 = ((await mpRes.json()) as { data: { photo_asset_id: string } }).data.photo_asset_id;

    for (const pid of [p1, p2, p3]) {
      const row = await ctx.db.get<{
        storage_object_id: string;
        drive_folder_id: string;
        thumbnail_file_id: string;
        preview_file_id: string;
        large_preview_file_id: string;
      }>(
        `SELECT storage_object_id, drive_folder_id, thumbnail_file_id, preview_file_id, large_preview_file_id
         FROM photo_assets WHERE id = $1`,
        [pid],
      );
      assert.equal(row?.drive_folder_id, weddingDb!.photos_folder_id);
      assert.deepEqual(fakeFiles.get(row!.storage_object_id)?.parents, [weddingDb!.photos_folder_id]);
      assert.deepEqual(fakeFiles.get(row!.thumbnail_file_id)?.parents, [weddingDb!.thumbnail_folder_id]);
      assert.deepEqual(fakeFiles.get(row!.preview_file_id)?.parents, [weddingDb!.preview_folder_id]);
      assert.deepEqual(fakeFiles.get(row!.large_preview_file_id)?.parents, [weddingDb!.large_preview_folder_id]);
    }
    assert.equal(initParentsLog.every((e) => e.parents.length === 1 && e.parents[0] !== DRIVE_ROOT_ID), true);

    // 7. Create another album -> uploads go into its own folder
    const birthdayCreate = await reqJson(
      'POST',
      '/api/albums/create',
      { name: 'Birthday Party', event_type: 'birthday', event_date: '2026-12-22' },
      jwt,
    );
    const birthdayAlbum = (birthdayCreate.json.data as { album: { id: string; drive_folder_id: string } }).album;
    assert.notEqual(birthdayAlbum.drive_folder_id, weddingAlbum.drive_folder_id);
    assert.equal(fakeFolders.get(birthdayAlbum.drive_folder_id)?.name, 'Birthday Party');
    const bp1 = await uploadChunkedPhoto(birthdayAlbum.id, 'cake.jpg', [220, 180, 90], 'b-up-1');
    const bpRow = await ctx.db.get<{ storage_object_id: string; drive_folder_id: string }>(
      `SELECT storage_object_id, drive_folder_id FROM photo_assets WHERE id = $1`,
      [bp1],
    );
    const birthdayDb = await ctx.db.get<{ photos_folder_id: string }>(`SELECT photos_folder_id FROM events WHERE id = $1`, [birthdayAlbum.id]);
    assert.equal(bpRow?.drive_folder_id, birthdayDb?.photos_folder_id);
    assert.deepEqual(fakeFiles.get(bpRow!.storage_object_id)?.parents, [birthdayDb!.photos_folder_id]);

    // 8. Edit album name -> existing folder association stays valid & new uploads still target the same folder
    const renameRes = await reqJson('PATCH', `/api/albums/${weddingAlbum.id}`, { name: 'Wedding 2026 Reception' }, jwt);
    assert.equal(renameRes.status, 200);
    const renamedAlbum = (renameRes.json.data as { album: { drive_folder_id: string } }).album;
    assert.equal(renamedAlbum.drive_folder_id, weddingAlbum.drive_folder_id);
    assert.equal(fakeFolders.get(weddingAlbum.drive_folder_id!)?.name, 'Wedding 2026 Reception');

    const folderCountBeforeRetry = fakeFolders.size;
    const pAfterRename = await uploadChunkedPhoto(weddingAlbum.id, 'after-rename.jpg', [50, 90, 150], 'w-up-after-rename');
    const pAfterRow = await ctx.db.get<{ storage_object_id: string }>(`SELECT storage_object_id FROM photo_assets WHERE id = $1`, [pAfterRename]);
    assert.deepEqual(fakeFiles.get(pAfterRow!.storage_object_id)?.parents, [weddingDb!.photos_folder_id]);
    assert.equal(fakeFolders.size, folderCountBeforeRetry);

    // 9. Retrying same upload (interrupted session reuse + duplicate check) creates zero duplicate folders or files
    const retryBuf = await makeRealJpeg(140, 140, 20);
    const rInit1 = await reqJson(
      'POST',
      `/api/albums/${weddingAlbum.id}/upload`,
      { client_upload_id: 'retry-idem-1', filename: 'retry.jpg', mime_type: 'image/jpeg', byte_size: retryBuf.length, sha256_hash: sha256Hex(retryBuf) },
      jwt,
    );
    const rInit2 = await reqJson(
      'POST',
      `/api/albums/${weddingAlbum.id}/upload`,
      { client_upload_id: 'retry-idem-1', filename: 'retry.jpg', mime_type: 'image/jpeg', byte_size: retryBuf.length, sha256_hash: sha256Hex(retryBuf) },
      jwt,
    );
    assert.equal((rInit1.json.data as { id: string }).id, (rInit2.json.data as { id: string }).id);

    // 10. Concurrent uploads to an existing folderless album create exactly ONE Drive folder (no duplicate folders)
    const noFolderId = (
      (await reqJson('POST', '/api/albums/create', { name: 'Concurrent Test', event_type: 'wedding', event_date: '2026-12-23' }, jwt))
        .json.data as { album: { id: string } }
    ).album.id;
    const initialFolderId = (await ctx.db.get<{ drive_folder_id: string }>(`SELECT drive_folder_id FROM events WHERE id = $1`, [noFolderId]))!.drive_folder_id;
    fakeFolders.delete(initialFolderId);
    await ctx.db.run(
      `UPDATE events SET storage_folder_id = NULL, drive_folder_id = NULL, photos_folder_id = NULL, videos_folder_id = NULL, other_media_folder_id = NULL, thumbnail_folder_id = NULL, preview_folder_id = NULL, large_preview_folder_id = NULL WHERE id = $1`,
      [noFolderId],
    );
    const cBuf = await makeRealJpeg(33, 66, 99);
    const concurrentReqs = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        reqJson(
          'POST',
          `/api/albums/${noFolderId}/upload`,
          { client_upload_id: `conc-${n}`, filename: `c${n}.jpg`, mime_type: 'image/jpeg', byte_size: cBuf.length },
          jwt,
        ),
      ),
    );
    for (const cr of concurrentReqs) assert.equal(cr.status, 201);
    const concurrentFolders = Array.from(fakeFolders.values()).filter((f) => f.name === 'Concurrent Test');
    assert.equal(concurrentFolders.length, 1);

    // Stale/trashed album folder heals automatically on next upload without landing in root
    fakeFolders.get(concurrentFolders[0].id)!.trashed = true;
    const healBuf = await makeRealJpeg(77, 177, 77);
    const healInit = await reqJson(
      'POST',
      `/api/albums/${noFolderId}/upload`,
      { client_upload_id: 'heal-1', filename: 'healed.jpg', mime_type: 'image/jpeg', byte_size: healBuf.length },
      jwt,
    );
    assert.equal(healInit.status, 201);
    const healedAlbumDb = await ctx.db.get<{ drive_folder_id: string }>(`SELECT drive_folder_id FROM events WHERE id = $1`, [noFolderId]);
    assert.ok(healedAlbumDb?.drive_folder_id);
    assert.notEqual(healedAlbumDb?.drive_folder_id, concurrentFolders[0].id);

    // 11. Co-photographer (event_members) upload uses album owner's Drive folder cleanly
    await reqJson(
      'POST',
      '/api/v1/admin/photographers/invite',
      { email: 'co.drive@studio.test', full_name: 'Co Photographer', password: 'Password123!', activate_immediately: true },
      adminJwt,
    );
    await reqJson('POST', `/api/albums/${weddingAlbum.id}/members`, { email: 'co.drive@studio.test' }, jwt);
    const coJwt = (
      (await reqJson('POST', '/api/v1/auth/login', { email: 'co.drive@studio.test', password: 'Password123!' })).json
        .data as { access_token: string }
    ).access_token;
    const coBuf = await makeRealJpeg(12, 99, 200);
    const coForm = new FormData();
    coForm.append('file', new File([new Uint8Array(coBuf)], 'co-shot.jpg', { type: 'image/jpeg' }));
    const coUp = await app.request(`/api/albums/${weddingAlbum.id}/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${coJwt}` },
      body: coForm,
    });
    assert.equal(coUp.status, 201);
    const coAssetId = ((await coUp.json()) as { data: { photo_asset_id: string } }).data.photo_asset_id;
    const coAssetRow = await ctx.db.get<{ storage_object_id: string; drive_folder_id: string }>(
      `SELECT storage_object_id, drive_folder_id FROM photo_assets WHERE id = $1`,
      [coAssetId],
    );
    assert.equal(coAssetRow?.drive_folder_id, weddingDb!.photos_folder_id);
    assert.deepEqual(fakeFiles.get(coAssetRow!.storage_object_id)?.parents, [weddingDb!.photos_folder_id]);
  });
});
