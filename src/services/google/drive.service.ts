import type { Readable } from 'node:stream';
import { Readable as NodeReadable } from 'node:stream';
import type { DbClient } from '../../db/types.ts';
import { classifyDriveHttpError, fetchWithDriveBackoff, GoogleDriveApiError } from './drive-http.ts';
import type { GoogleTokenService } from './token.service.ts';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveAlbumFolders {
  folderId: string;
  photosFolderId: string;
  videosFolderId: string;
  otherMediaFolderId: string;
  thumbnailFolderId: string;
  previewFolderId: string;
  largePreviewFolderId: string;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  parents?: string[];
  width: number | null;
  height: number | null;
  durationMillis: number | null;
  thumbnailLink: string | null;
  createdTime: string | null;
  modifiedTime: string | null;
  trashed: boolean;
}

export interface DriveStreamResult {
  status: number;
  body: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | null;
  contentRange: string | null;
  acceptRanges: string;
}

function sanitizeDriveFolderName(raw: string): string {
  // Preserve spaces so Drive folder names match FluxGet album titles cleanly.
  const cleaned = raw.trim().replace(/[/\\<>:"|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 120) || 'Untitled Album';
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class GoogleDriveService {
  private db: DbClient;
  private tokens: GoogleTokenService;

  constructor(db: DbClient, tokens: GoogleTokenService) {
    this.db = db;
    this.tokens = tokens;
  }

  async getAboutInfo(photographerId: string): Promise<{ email: string | null; storageQuota?: Record<string, string> }> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/about?fields=user(emailAddress,permissionId),storageQuota`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'about.get');
    }
    const body = (await res.json()) as {
      user?: { emailAddress?: string };
      storageQuota?: Record<string, string>;
    };
    return { email: body.user?.emailAddress ?? null, storageQuota: body.storageQuota };
  }

  async findFolderByNameWithToken(accessToken: string, name: string, parentId?: string): Promise<string | null> {
    const parentClause = parentId ? ` and '${escapeDriveQueryValue(parentId)}' in parents` : '';
    const q = `name = '${escapeDriveQueryValue(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false${parentClause}`;
    const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
    const res = await fetchWithDriveBackoff(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { files?: Array<{ id: string }> };
    return data.files?.[0]?.id ?? null;
  }

  async createFolderWithToken(accessToken: string, name: string, parentId?: string): Promise<string> {
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: FOLDER_MIME,
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    });
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'createFolder');
    }
    const created = (await res.json()) as { id: string };
    return created.id;
  }

  async findOrCreateFolderWithToken(accessToken: string, name: string, parentId?: string): Promise<string> {
    const existing = await this.findFolderByNameWithToken(accessToken, name, parentId);
    if (existing) return existing;
    return this.createFolderWithToken(accessToken, name, parentId);
  }

  async folderExists(accessToken: string, folderId: string): Promise<boolean> {
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,trashed`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { id?: string; trashed?: boolean };
    return Boolean(data.id) && !data.trashed;
  }

  async ensureRootHierarchyWithToken(
    accessToken: string,
    existingRootId?: string | null,
    existingAlbumsId?: string | null,
  ): Promise<{ rootFolderId: string; albumsFolderId: string }> {
    let rootFolderId = existingRootId ?? null;
    if (rootFolderId && !(await this.folderExists(accessToken, rootFolderId))) {
      rootFolderId = null;
    }
    if (!rootFolderId) {
      rootFolderId = await this.findOrCreateFolderWithToken(accessToken, 'FLUXGET');
    }

    let albumsFolderId = existingAlbumsId ?? null;
    if (albumsFolderId && !(await this.folderExists(accessToken, albumsFolderId))) {
      albumsFolderId = null;
    }
    if (!albumsFolderId) {
      albumsFolderId = await this.findOrCreateFolderWithToken(accessToken, 'Albums', rootFolderId);
    }

    return { rootFolderId, albumsFolderId };
  }

  async ensurePhotographerReady(photographerId: string): Promise<{ rootFolderId: string; albumsFolderId: string }> {
    const conn = await this.db.get<{ root_folder_id: string | null; albums_folder_id: string | null; status: string }>(
      `SELECT root_folder_id, albums_folder_id, status FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );
    if (!conn || conn.status === 'disconnected') {
      throw new GoogleDriveApiError('DRIVE_NOT_CONNECTED', 'Google Drive is not connected.', 409);
    }
    if (conn.root_folder_id && conn.albums_folder_id) {
      return { rootFolderId: conn.root_folder_id, albumsFolderId: conn.albums_folder_id };
    }

    const token = await this.tokens.getAccessToken(photographerId);
    const { rootFolderId, albumsFolderId } = await this.ensureRootHierarchyWithToken(
      token,
      conn.root_folder_id,
      conn.albums_folder_id,
    );
    await this.db.run(
      `UPDATE google_drive_connections
       SET root_folder_id = $1, albums_folder_id = $2, updated_at = $3
       WHERE photographer_id = $4`,
      [rootFolderId, albumsFolderId, new Date().toISOString(), photographerId],
    );
    return { rootFolderId, albumsFolderId };
  }

  async ensureAlbumFolders(photographerId: string, _albumId: string, albumTitle: string): Promise<DriveAlbumFolders> {
    let { albumsFolderId } = await this.ensurePhotographerReady(photographerId);
    const token = await this.tokens.getAccessToken(photographerId);
    const folderName = sanitizeDriveFolderName(albumTitle);

    let folderId: string;
    try {
      folderId = await this.createFolderWithToken(token, folderName, albumsFolderId);
    } catch (err) {
      // Heal stale/trashed root hierarchy if Drive returns 404 for the cached Albums parent.
      if (err instanceof GoogleDriveApiError && err.code === 'DRIVE_FILE_NOT_FOUND') {
        const rebuilt = await this.ensureRootHierarchyWithToken(token, null, null);
        await this.db.run(
          `UPDATE google_drive_connections
           SET root_folder_id = $1, albums_folder_id = $2, updated_at = $3
           WHERE photographer_id = $4`,
          [rebuilt.rootFolderId, rebuilt.albumsFolderId, new Date().toISOString(), photographerId],
        );
        albumsFolderId = rebuilt.albumsFolderId;
        folderId = await this.createFolderWithToken(token, folderName, albumsFolderId);
      } else {
        throw err;
      }
    }

    const [photosFolderId, videosFolderId, otherMediaFolderId, thumbnailFolderId, previewFolderId, largePreviewFolderId] = await Promise.all([
      this.findOrCreateFolderWithToken(token, 'Originals', folderId),
      this.findOrCreateFolderWithToken(token, 'Videos', folderId),
      this.findOrCreateFolderWithToken(token, 'Other_Media', folderId),
      this.findOrCreateFolderWithToken(token, 'Thumbnails', folderId),
      this.findOrCreateFolderWithToken(token, 'Previews', folderId),
      this.findOrCreateFolderWithToken(token, 'LargePreviews', folderId),
    ]);
    return { folderId, photosFolderId, videosFolderId, otherMediaFolderId, thumbnailFolderId, previewFolderId, largePreviewFolderId };
  }

  async ensureVariantFolders(
    photographerId: string,
    albumFolderId: string,
  ): Promise<{ thumbnailFolderId: string; previewFolderId: string; largePreviewFolderId: string }> {
    const token = await this.tokens.getAccessToken(photographerId);
    const [thumbnailFolderId, previewFolderId, largePreviewFolderId] = await Promise.all([
      this.findOrCreateFolderWithToken(token, 'Thumbnails', albumFolderId),
      this.findOrCreateFolderWithToken(token, 'Previews', albumFolderId),
      this.findOrCreateFolderWithToken(token, 'LargePreviews', albumFolderId),
    ]);
    return { thumbnailFolderId, previewFolderId, largePreviewFolderId };
  }

  async uploadBufferMultipart(input: {
    photographerId: string;
    folderId: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<string> {
    const folderId = input.folderId?.trim();
    if (!folderId || folderId.toLowerCase() === 'root') {
      throw new GoogleDriveApiError(
        'ALBUM_DRIVE_FOLDER_MISSING',
        'Album Google Drive folder ID is missing. Refusing to upload to Drive root.',
        409,
      );
    }
    const token = await this.tokens.getAccessToken(input.photographerId);
    const boundary = `fluxget-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const metaPart = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify({ name: input.filename, parents: [folderId] }) +
        `\r\n--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`,
      'utf8',
    );
    const tailPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const multipartBody = Buffer.concat([metaPart, input.buffer, tailPart]);

    const res = await fetchWithDriveBackoff(`${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length),
      },
      body: new Uint8Array(multipartBody),
    });
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'uploadBufferMultipart');
    }
    const file = (await res.json()) as { id?: string };
    if (!file.id) {
      throw new GoogleDriveApiError(
        'DRIVE_UPLOAD_INCOMPLETE',
        'We could not finish saving your photo to Google Drive. Please try again.',
        502,
      );
    }
    return file.id;
  }

  async uploadBufferResumable(input: {
    photographerId: string;
    folderId: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
    preferMultipart?: boolean;
  }): Promise<string> {
    const allowMultipart =
      (input.preferMultipart ?? process.env.NODE_ENV !== 'test') && input.buffer.length <= 5 * 1024 * 1024;
    if (allowMultipart) {
      return this.uploadBufferMultipart(input);
    }
    const { sessionUri } = await this.initResumableUpload({
      photographerId: input.photographerId,
      folderId: input.folderId,
      filename: input.filename,
      mimeType: input.mimeType,
      totalBytes: input.buffer.length,
    });
    const res = await this.uploadChunk({
      sessionUri,
      chunk: input.buffer,
      startByte: 0,
      endByte: input.buffer.length - 1,
      totalBytes: input.buffer.length,
      mimeType: input.mimeType,
    });
    if (!res.completed || !res.storageObjectId) {
      throw new GoogleDriveApiError(
        'DRIVE_UPLOAD_INCOMPLETE',
        'We could not save the processed photo preview. Please try again.',
        502,
      );
    }
    return res.storageObjectId;
  }

  async verifyExistingFolder(photographerId: string, folderId: string): Promise<{ id: string; name: string }> {
    const trimmed = folderId.trim();
    if (!trimmed || trimmed.toLowerCase() === 'root') {
      throw new GoogleDriveApiError('INVALID_DRIVE_FOLDER', 'Cannot select Google Drive root directly as an album folder.', 400);
    }
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(trimmed)}?fields=id,name,mimeType,trashed,capabilities(canAddChildren)`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'verifyFolder');
    }
    const meta = (await res.json()) as {
      id: string;
      name: string;
      mimeType: string;
      trashed?: boolean;
      capabilities?: { canAddChildren?: boolean };
    };
    if (meta.trashed || meta.mimeType !== FOLDER_MIME) {
      throw new GoogleDriveApiError('INVALID_DRIVE_FOLDER', 'Selected Google Drive item is not an active folder.', 400);
    }
    if (meta.capabilities?.canAddChildren === false) {
      throw new GoogleDriveApiError('DRIVE_PERMISSION_DENIED', 'Your Google Drive account cannot upload into that folder.', 403);
    }
    return { id: meta.id, name: meta.name };
  }

  async listAuthorizedFolders(photographerId: string, parentId?: string): Promise<Array<{ id: string; name: string; modifiedTime?: string }>> {
    const token = await this.tokens.getAccessToken(photographerId);
    const parentClause = parentId ? ` and '${escapeDriveQueryValue(parentId)}' in parents` : '';
    const q = `mimeType = '${FOLDER_MIME}' and trashed = false${parentClause}`;
    const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=50`;
    const res = await fetchWithDriveBackoff(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'listFolders');
    }
    const data = (await res.json()) as { files?: Array<{ id: string; name: string; modifiedTime?: string }> };
    return data.files ?? [];
  }

  async initResumableUpload(input: {
    photographerId: string;
    folderId: string;
    filename: string;
    mimeType: string;
    totalBytes: number;
    origin?: string;
    skipRootCheck?: boolean;
  }): Promise<{ sessionUri: string; tempKey: string }> {
    const folderId = input.folderId?.trim();
    if (!folderId || folderId.toLowerCase() === 'root') {
      throw new GoogleDriveApiError(
        'ALBUM_DRIVE_FOLDER_MISSING',
        'Album Google Drive folder ID is missing. Refusing to upload to Drive root.',
        409,
      );
    }
    if (!input.skipRootCheck) {
      const conn = await this.db.get<{ root_folder_id: string | null; albums_folder_id: string | null }>(
        `SELECT root_folder_id, albums_folder_id FROM google_drive_connections WHERE photographer_id = $1`,
        [input.photographerId],
      );
      if (conn && (folderId === conn.root_folder_id || folderId === conn.albums_folder_id)) {
        throw new GoogleDriveApiError(
          'INVALID_UPLOAD_DESTINATION',
          'Refusing to upload media directly into the FLUXGET root directory.',
          409,
        );
      }
    }

    const token = await this.tokens.getAccessToken(input.photographerId);
    const reqHeaders: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': input.mimeType,
      'X-Upload-Content-Length': String(input.totalBytes),
    };
    if (input.origin) {
      // Setting Origin on init binds Drive CORS headers for direct browser PUT chunks to the sessionUri.
      reqHeaders.Origin = input.origin;
    }
    const res = await fetchWithDriveBackoff(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`, {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({
        name: input.filename,
        parents: [folderId],
      }),
    });
    const sessionUri = res.headers.get('location');
    if (!res.ok || !sessionUri) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'initResumableUpload');
    }
    return { sessionUri, tempKey: '' };
  }

  async uploadChunk(input: {
    sessionUri: string;
    chunk: Buffer;
    startByte: number;
    endByte: number;
    totalBytes: number;
    mimeType: string;
  }): Promise<{ completed: boolean; uploadedBytes: number; storageObjectId?: string }> {
    const res = await fetchWithDriveBackoff(input.sessionUri, {
      method: 'PUT',
      headers: {
        'Content-Length': String(input.chunk.length),
        'Content-Range': `bytes ${input.startByte}-${input.endByte}/${input.totalBytes}`,
        'Content-Type': input.mimeType,
      },
      body: new Uint8Array(input.chunk),
    });

    if (res.status === 308) {
      const rangeHdr = res.headers.get('range');
      const m = rangeHdr ? /^bytes=0-(\d+)$/.exec(rangeHdr.trim()) : null;
      const acknowledged = m ? Number(m[1]) + 1 : input.endByte + 1;
      return { completed: false, uploadedBytes: acknowledged };
    }
    if (res.status === 200 || res.status === 201) {
      const file = (await res.json()) as { id: string };
      return { completed: true, uploadedBytes: input.endByte + 1, storageObjectId: file.id };
    }
    throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'uploadChunk');
  }

  async getFileMetadata(photographerId: string, driveFileId: string): Promise<DriveFileMeta> {
    const token = await this.tokens.getAccessToken(photographerId);
    const fields =
      'id,name,mimeType,size,parents,thumbnailLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis),createdTime,modifiedTime,trashed';
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=${encodeURIComponent(fields)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'getFileMetadata');
    }
    const f = (await res.json()) as {
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      parents?: string[];
      thumbnailLink?: string;
      imageMediaMetadata?: { width?: number; height?: number };
      videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string };
      createdTime?: string;
      modifiedTime?: string;
      trashed?: boolean;
    };
    const width = f.imageMediaMetadata?.width ?? f.videoMediaMetadata?.width ?? null;
    const height = f.imageMediaMetadata?.height ?? f.videoMediaMetadata?.height ?? null;
    const durationMillis = f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : null;
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size ? Number(f.size) : null,
      parents: Array.isArray(f.parents) ? f.parents : undefined,
      width,
      height,
      durationMillis,
      thumbnailLink: f.thumbnailLink ?? null,
      createdTime: f.createdTime ?? null,
      modifiedTime: f.modifiedTime ?? null,
      trashed: Boolean(f.trashed),
    };
  }

  async fetchFileHeadBytes(photographerId: string, driveFileId: string, maxBytes = 64): Promise<Buffer> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}`, Range: `bytes=0-${maxBytes - 1}` } },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'fetchFileHeadBytes');
    }
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const parts: Buffer[] = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const needed = Math.min(value.byteLength, maxBytes - total);
        parts.push(Buffer.from(value.subarray(0, needed)));
        total += needed;
      }
    } finally {
      await reader.cancel().catch(() => null);
    }
    return Buffer.concat(parts);
  }

  async getObjectBuffer(photographerId: string, driveFileId: string): Promise<Buffer> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'getObjectBuffer');
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async getObjectStream(photographerId: string, driveFileId: string): Promise<Readable> {
    const streamed = await this.streamFileContent(photographerId, driveFileId);
    return NodeReadable.fromWeb(streamed.body as never);
  }

  async streamFileContent(photographerId: string, driveFileId: string, rangeHeader?: string): Promise<DriveStreamResult> {
    const token = await this.tokens.getAccessToken(photographerId);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`, {
      headers,
    });
    if (!res.ok || !res.body) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'streamFileContent');
    }
    const lenStr = res.headers.get('content-length');
    return {
      status: res.status,
      body: res.body,
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      contentLength: lenStr ? Number(lenStr) : null,
      contentRange: res.headers.get('content-range'),
      acceptRanges: res.headers.get('accept-ranges') ?? 'bytes',
    };
  }

  async fetchThumbnailResponse(
    photographerId: string,
    driveFileId: string,
    cachedLink?: string | null,
    widthPx = 640,
  ): Promise<{ body: ReadableStream<Uint8Array>; contentType: string; refreshedLink: string } | null> {
    const token = await this.tokens.getAccessToken(photographerId);
    let link = cachedLink ?? null;
    if (link) {
      const sized = link.replace(/=s\d+(-[a-z]+)?$/i, `=s${widthPx}`);
      const res = await fetchWithDriveBackoff(sized, { headers: { Authorization: `Bearer ${token}` } }, 1);
      if (res.ok && res.body) {
        return {
          body: res.body,
          contentType: res.headers.get('content-type') ?? 'image/jpeg',
          refreshedLink: link,
        };
      }
    }

    const meta = await this.getFileMetadata(photographerId, driveFileId);
    if (!meta.thumbnailLink) return null;
    link = meta.thumbnailLink;
    const sized = link.replace(/=s\d+(-[a-z]+)?$/i, `=s${widthPx}`);
    const thumbRes = await fetchWithDriveBackoff(sized, { headers: { Authorization: `Bearer ${token}` } }, 2);
    if (!thumbRes.ok || !thumbRes.body) return null;
    return {
      body: thumbRes.body,
      contentType: thumbRes.headers.get('content-type') ?? 'image/jpeg',
      refreshedLink: link,
    };
  }

  async getRootFolderId(photographerId: string): Promise<string | null> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/root?fields=id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { id?: string } | null;
    return data?.id ?? null;
  }

  async moveFileToFolder(
    photographerId: string,
    driveFileId: string,
    targetFolderId: string,
    currentParents: string[] = [],
  ): Promise<void> {
    const target = targetFolderId.trim();
    if (!target || target.toLowerCase() === 'root') {
      throw new GoogleDriveApiError(
        'INVALID_DRIVE_FOLDER',
        'Unable to organize this file in Google Drive. Please check your album folder.',
        400,
      );
    }
    const token = await this.tokens.getAccessToken(photographerId);
    const removeList = currentParents.filter((p) => p && p !== target);
    const params = new URLSearchParams({ addParents: target, fields: 'id,parents' });
    if (removeList.length > 0) params.set('removeParents', removeList.join(','));
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'moveFileToFolder');
    }
  }

  async renameFile(photographerId: string, driveFileId: string, name: string): Promise<void> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=id`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: sanitizeDriveFolderName(name) }),
    });
    if (!res.ok && res.status !== 404) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'renameFile');
    }
  }

  async trashFile(photographerId: string, driveFileId: string): Promise<'trashed' | 'missing'> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=id,trashed`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      },
    );
    if (res.status === 404) return 'missing';
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'trashFile');
    }
    return 'trashed';
  }

  async deleteFile(photographerId: string, driveFileId: string): Promise<void> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok && res.status !== 404) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'deleteFile');
    }
  }
}
