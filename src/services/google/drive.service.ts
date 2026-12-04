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
  const cleaned = raw.trim().replace(/[/\\<>:"|?*]/g, '_').replace(/\s+/g, '_');
  return cleaned.slice(0, 96) || 'Untitled_Album';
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

  async ensureAlbumFolders(photographerId: string, albumId: string, albumTitle: string): Promise<DriveAlbumFolders> {
    const { albumsFolderId } = await this.ensurePhotographerReady(photographerId);
    const token = await this.tokens.getAccessToken(photographerId);

    const existing = await this.findFolderByNameWithToken(token, sanitizeDriveFolderName(albumTitle), albumsFolderId);
    const folderName = existing ? `album_${albumId.slice(0, 8)}_${sanitizeDriveFolderName(albumTitle)}` : sanitizeDriveFolderName(albumTitle);
    const folderId = await this.createFolderWithToken(token, folderName, albumsFolderId);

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

  async uploadBufferResumable(input: {
    photographerId: string;
    folderId: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<string> {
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
      throw new GoogleDriveApiError('DRIVE_UPLOAD_INCOMPLETE', 'Drive derivative upload did not complete', 502);
    }
    return res.storageObjectId;
  }

  async verifyExistingFolder(photographerId: string, folderId: string): Promise<{ id: string; name: string }> {
    const token = await this.tokens.getAccessToken(photographerId);
    const res = await fetchWithDriveBackoff(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw classifyDriveHttpError(res.status, await res.text().catch(() => ''), 'verifyFolder');
    }
    const meta = (await res.json()) as { id: string; name: string; mimeType: string; trashed?: boolean };
    if (meta.trashed || meta.mimeType !== FOLDER_MIME) {
      throw new GoogleDriveApiError('INVALID_DRIVE_FOLDER', 'Selected Google Drive item is not an active folder.', 400);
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
  }): Promise<{ sessionUri: string; tempKey: string }> {
    const token = await this.tokens.getAccessToken(input.photographerId);
    const res = await fetchWithDriveBackoff(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': input.mimeType,
        'X-Upload-Content-Length': String(input.totalBytes),
      },
      body: JSON.stringify({
        name: input.filename,
        parents: [input.folderId],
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
      return { completed: false, uploadedBytes: input.endByte + 1 };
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
      'id,name,mimeType,size,thumbnailLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis),createdTime,modifiedTime,trashed';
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
