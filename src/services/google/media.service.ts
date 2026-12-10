import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { ZipArchive } from 'archiver';
import { previewPath, type AppContext } from '../../context.ts';
import { hashIpDaily } from '../security/token-hash.service.ts';
import { GoogleDriveApiError } from './drive-http.ts';

export interface MediaListQuery {
  page?: number;
  limit?: number;
  q?: string;
  type?: 'all' | 'image' | 'video';
  sort?: 'newest' | 'oldest' | 'filename';
}

export interface MediaAssetRow {
  id: string;
  event_id: string;
  photographer_id: string;
  storage_provider: string;
  storage_object_id: string;
  original_filename: string;
  mime_type: string;
  media_type: 'image' | 'video' | 'other';
  byte_size: number;
  sha256_hash: string;
  width: number | null;
  height: number | null;
  video_duration_ms: number | null;
  drive_thumbnail_link: string | null;
  drive_thumbnail_cached_at: string | null;
  drive_modified_at: string | null;
  thumbnail_file_id?: string | null;
  preview_file_id?: string | null;
  large_preview_file_id?: string | null;
  thumbnail_size?: number | null;
  preview_size?: number | null;
  large_preview_size?: number | null;
  captured_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

function buildFallbackSvg(filename: string, mediaType: string): Response {
  const safe = filename.replace(/[<>&"']/g, '').slice(0, 28) || 'Media file';
  const label = mediaType === 'video' ? 'VIDEO PREVIEW' : 'MEDIA';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">` +
    `<rect width="400" height="300" fill="#fff0f6"/>` +
    `<circle cx="200" cy="132" r="34" fill="#7a0c2e" opacity="0.12"/>` +
    (mediaType === 'video'
      ? `<polygon points="190,116 220,132 190,148" fill="#7a0c2e"/>`
      : `<rect x="180" y="114" width="40" height="34" rx="6" fill="none" stroke="#7a0c2e" stroke-width="3"/>`) +
    `<text x="200" y="188" text-anchor="middle" fill="#7a0c2e" font-family="Inter,sans-serif" font-size="11" font-weight="700">${label}</text>` +
    `<text x="200" y="210" text-anchor="middle" fill="#6f4a56" font-family="Inter,sans-serif" font-size="12">${safe}</text>` +
    `</svg>`;
  return new Response(svg, {
    status: 200,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'private, max-age=60',
      'x-content-type-options': 'nosniff',
    },
  });
}

function safeContentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const ascii = filename.replace(/["\r\n\\]/g, '_').replace(/[^\x20-\x7e]/g, '_');
  const utf8 = encodeURIComponent(filename);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

async function runThrottled<T>(
  items: T[],
  worker: (item: T) => Promise<void>,
  concurrency = 3,
  pauseMs = 50,
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    await Promise.all(slice.map(worker));
    if (pauseMs > 0 && i + concurrency < items.length) {
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}

export class MediaService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async listAlbumMedia(
    albumId: string,
    query: MediaListQuery,
    urlPrefix: { mode: 'photographer' } | { mode: 'public'; shareToken: string },
    onlyReady = false,
  ) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 40)));
    const offset = (page - 1) * limit;

    const whereParts: string[] = ['event_id = $1', 'deleted_at IS NULL'];
    const params: unknown[] = [albumId];

    if (onlyReady) {
      whereParts.push(`status = 'ready'`);
    } else {
      whereParts.push(`status != 'deleted'`);
    }

    if (query.type === 'image' || query.type === 'video') {
      params.push(query.type);
      whereParts.push(`media_type = $${params.length}`);
    }

    const q = query.q?.trim();
    if (q) {
      params.push(`%${q.toLowerCase()}%`);
      whereParts.push(`LOWER(original_filename) LIKE $${params.length}`);
    }

    const whereSql = whereParts.join(' AND ');
    const countRow = await this.ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM photo_assets WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRow?.cnt ?? 0);

    const orderBy =
      query.sort === 'oldest'
        ? 'created_at ASC'
        : query.sort === 'filename'
          ? 'LOWER(original_filename) ASC, created_at DESC'
          : 'created_at DESC';

    const listParams = [...params, limit, offset];
    const rows = await this.ctx.db.query<MediaAssetRow>(
      `SELECT * FROM photo_assets
       WHERE ${whereSql}
       ORDER BY ${orderBy}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      listParams,
    );

    const items = rows.map((r) => {
      const base =
        urlPrefix.mode === 'photographer'
          ? `/api/albums/${albumId}/media/${r.id}`
          : `/api/public/albums/${encodeURIComponent(urlPrefix.shareToken)}/media/${r.id}`;
      return {
        id: r.id,
        file_id: r.id,
        album_id: r.event_id,
        file_name: r.original_filename,
        original_filename: r.original_filename,
        mime_type: r.mime_type,
        media_type: r.media_type ?? (r.mime_type.startsWith('video/') ? 'video' : 'image'),
        file_size: Number(r.byte_size),
        byte_size: Number(r.byte_size),
        width: r.width,
        height: r.height,
        video_duration_ms: r.video_duration_ms !== null ? Number(r.video_duration_ms) : null,
        status: r.status,
        captured_at: r.captured_at,
        created_at: r.created_at,
        modified_at: r.drive_modified_at ?? r.updated_at,
        thumbnail_url: `${base}/thumbnail`,
        preview_url: `${base}/thumbnail?size=medium`,
        large_preview_url: `/api/media/${r.id}/large-preview`,
        content_url: `${base}/content`,
        original_url: `${base}/content`,
        download_url: `${base}/download`,
      };
    });

    return {
      items,
      total,
      page,
      limit,
      has_more: offset + items.length < total,
    };
  }

  async getOwnedAsset(albumId: string, fileId: string, photographerId?: string): Promise<MediaAssetRow | null> {
    if (photographerId) {
      return (
        (await this.ctx.db.get<MediaAssetRow>(
          `SELECT * FROM photo_assets WHERE id = $1 AND event_id = $2 AND photographer_id = $3 AND deleted_at IS NULL`,
          [fileId, albumId, photographerId],
        )) ?? null
      );
    }
    return (
      (await this.ctx.db.get<MediaAssetRow>(
        `SELECT * FROM photo_assets WHERE id = $1 AND event_id = $2 AND status = 'ready' AND deleted_at IS NULL`,
        [fileId, albumId],
      )) ?? null
    );
  }

  async serveThumbnail(
    asset: MediaAssetRow,
    size: 'thumb' | 'medium' | 'large' = 'thumb',
    ifNoneMatch?: string,
    isPublicCache = false,
  ): Promise<Response> {
    const etag = `"thumb-${asset.id}-${size}-${asset.updated_at}"`;
    const cacheHeader = isPublicCache ? 'public, max-age=300' : 'private, max-age=60, no-transform';
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers: { etag, 'cache-control': cacheHeader } });
    }

    // Serve Sharp-generated Drive WebP variant directly when available.
    const variantFileId =
      size === 'large'
        ? asset.large_preview_file_id
        : size === 'medium'
          ? asset.preview_file_id
          : asset.thumbnail_file_id;
    if (variantFileId && this.ctx.storage.streamObject) {
      const streamed = await this.ctx.storage.streamObject(asset.photographer_id, variantFileId);
      return new Response(streamed.stream, {
        status: 200,
        headers: {
          'content-type': 'image/webp',
          etag,
          'cache-control': cacheHeader,
          'x-content-type-options': 'nosniff',
        },
      });
    }

    if (asset.storage_provider === 'gdrive' && this.ctx.gdrive) {
      const widthPx = size === 'large' ? 2000 : size === 'medium' ? 1200 : 480;
      const cacheFresh =
        asset.drive_thumbnail_cached_at &&
        Date.now() - Date.parse(asset.drive_thumbnail_cached_at) < 20 * 60 * 1000;
      const thumb = await this.ctx.gdrive.drive
        .fetchThumbnailResponse(
          asset.photographer_id,
          asset.storage_object_id,
          cacheFresh ? asset.drive_thumbnail_link : null,
          widthPx,
        )
        .catch((err) => {
          // Propagate auth/rate-limit/permission errors instead of masking with a placeholder.
          if (err && typeof err === 'object' && 'httpStatus' in err) {
            const st = Number((err as { httpStatus?: number }).httpStatus);
            if (st === 401 || st === 403 || st === 409 || st === 429) throw err;
          }
          return null;
        });

      if (thumb) {
        if (thumb.refreshedLink && thumb.refreshedLink !== asset.drive_thumbnail_link) {
          await this.ctx.db
            .run(
              `UPDATE photo_assets SET drive_thumbnail_link = $1, drive_thumbnail_cached_at = $2 WHERE id = $3`,
              [thumb.refreshedLink, new Date().toISOString(), asset.id],
            )
            .catch(() => null);
        }
        return new Response(thumb.body, {
          status: 200,
          headers: {
            'content-type': thumb.contentType,
            etag,
            'cache-control': 'private, max-age=300',
            'x-content-type-options': 'nosniff',
          },
        });
      }
      if (asset.media_type === 'image') {
        // Fallback: stream the real image directly from Drive when thumbnailLink is not yet generated.
        return this.serveContent(asset, undefined, ifNoneMatch);
      }
      return buildFallbackSvg(asset.original_filename, asset.media_type);
    }

    if (asset.media_type !== 'image') {
      return buildFallbackSvg(asset.original_filename, asset.media_type);
    }

    // Local disk fallback: serve cached WebP preview or generate lazily / return original if non-sharp format.
    const filePath = previewPath(this.ctx.config, asset.event_id, asset.id, size === 'large' ? 'medium' : size);
    if (fs.existsSync(filePath)) {
      const buf = await fsp.readFile(filePath);
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'content-type': 'image/webp',
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
        },
      });
    }

    if (this.ctx.storage.providerName === 'local' && asset.byte_size <= 25 * 1024 * 1024) {
      try {
        const raw = await this.ctx.storage.getObjectBuffer(asset.photographer_id, asset.storage_object_id);
        const { default: sharp } = await import('sharp');
        const resized = await sharp(raw)
          .rotate()
          .resize({ width: size === 'medium' ? 1200 : 400, withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
        await fsp.mkdir(path.dirname(filePath), { recursive: true }).catch(() => null);
        await fsp.writeFile(filePath, resized).catch(() => null);
        return new Response(new Uint8Array(resized), {
          status: 200,
          headers: {
            'content-type': 'image/webp',
            'cache-control': 'private, max-age=300',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        // Fallback to raw image stream when sharp cannot decode (e.g. minimal mock buffer).
        const streamed = await this.ctx.storage.getObjectStream(asset.photographer_id, asset.storage_object_id);
        return new Response(Readable.toWeb(streamed) as ReadableStream, {
          status: 200,
          headers: {
            'content-type': asset.mime_type,
            'cache-control': 'private, max-age=120',
            'x-content-type-options': 'nosniff',
          },
        });
      }
    }

    return buildFallbackSvg(asset.original_filename, asset.media_type);
  }

  async serveContent(asset: MediaAssetRow, rangeHeader?: string, ifNoneMatch?: string): Promise<Response> {
    const etag = `"media-${asset.id}-${asset.updated_at}"`;
    if (!rangeHeader && ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers: { etag, 'cache-control': 'private, max-age=300' } });
    }
    if (this.ctx.storage.streamObject) {
      const streamed = await this.ctx.storage.streamObject(
        asset.photographer_id,
        asset.storage_object_id,
        rangeHeader,
      );
      const headers: Record<string, string> = {
        'content-type': asset.mime_type || streamed.contentType,
        'accept-ranges': streamed.acceptRanges,
        'content-disposition': safeContentDisposition('inline', asset.original_filename),
        etag,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
      };
      if (streamed.contentLength !== null) headers['content-length'] = String(streamed.contentLength);
      if (streamed.contentRange) headers['content-range'] = streamed.contentRange;
      return new Response(streamed.stream, { status: streamed.status, headers });
    }

    const stream = await this.ctx.storage.getObjectStream(asset.photographer_id, asset.storage_object_id);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'content-type': asset.mime_type,
        'content-disposition': safeContentDisposition('inline', asset.original_filename),
        'x-content-type-options': 'nosniff',
      },
    });
  }

  async serveDownload(
    asset: MediaAssetRow,
    audit?: { eventId: string; tokenId: string; clientIp: string },
  ): Promise<Response> {
    const stream = await this.ctx.storage.getObjectStream(asset.photographer_id, asset.storage_object_id);
    if (audit) {
      await this.ctx.db.run(
        `INSERT INTO download_logs
           (id, event_id, photo_asset_id, access_token_id, download_type, asset_count, bytes_served, ip_hash, created_at)
         VALUES ($1, $2, $3, $4, 'single', 1, $5, $6, $7)`,
        [
          crypto.randomUUID(),
          audit.eventId,
          asset.id,
          audit.tokenId,
          asset.byte_size,
          hashIpDaily(audit.clientIp, this.ctx.config.ipHashSalt),
          new Date().toISOString(),
        ],
      );
    }

    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'content-type': asset.mime_type,
        'content-length': String(asset.byte_size),
        'content-disposition': safeContentDisposition('attachment', asset.original_filename),
        'x-content-type-options': 'nosniff',
      },
    });
  }

  async streamZipDownload(
    albumId: string,
    fileIds: string[] | undefined,
    audit?: { tokenId: string; clientIp: string },
    onlyReady = true,
  ): Promise<Response | { error: string; code: string; status: 400 | 413 }> {
    const readyClause = onlyReady ? `status = 'ready'` : `status != 'deleted'`;
    const rows =
      fileIds && fileIds.length > 0
        ? await this.ctx.db.query<MediaAssetRow>(
            `SELECT * FROM photo_assets
             WHERE event_id = $1 AND ${readyClause} AND deleted_at IS NULL
               AND id IN (${fileIds.map((_, i) => `$${i + 2}`).join(', ')})`,
            [albumId, ...fileIds],
          )
        : await this.ctx.db.query<MediaAssetRow>(
            `SELECT * FROM photo_assets WHERE event_id = $1 AND ${readyClause} AND deleted_at IS NULL`,
            [albumId],
          );

    if (rows.length === 0) {
      return { error: 'No downloadable files found', code: 'EMPTY_SELECTION', status: 400 };
    }
    const totalBytes = rows.reduce((sum, r) => sum + Number(r.byte_size), 0);
    if (rows.length > this.ctx.config.maxZipFiles || totalBytes > this.ctx.config.maxZipBytes) {
      return { error: 'Selection exceeds ZIP download limit', code: 'ARCHIVE_TOO_LARGE', status: 413 };
    }

    const pass = new PassThrough();
    const archive = new ZipArchive({ store: true });
    archive.on('error', (err) => pass.destroy(err));
    archive.pipe(pass);

    const used = new Set<string>();
    for (const r of rows) {
      const stream = await this.ctx.storage.getObjectStream(r.photographer_id, r.storage_object_id);
      let name = r.original_filename;
      if (used.has(name)) name = `${r.id.slice(0, 8)}-${name}`;
      used.add(name);
      archive.append(stream, { name });
    }
    void archive.finalize();

    if (audit) {
      await this.ctx.db.run(
        `INSERT INTO download_logs
           (id, event_id, photo_asset_id, access_token_id, download_type, asset_count, bytes_served, ip_hash, created_at)
         VALUES ($1, $2, NULL, $3, 'zip', $4, $5, $6, $7)`,
        [
          crypto.randomUUID(),
          albumId,
          audit.tokenId,
          rows.length,
          totalBytes,
          hashIpDaily(audit.clientIp, this.ctx.config.ipHashSalt),
          new Date().toISOString(),
        ],
      );
    }

    return new Response(Readable.toWeb(pass) as ReadableStream, {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="fluxget-album-${albumId.slice(0, 8)}.zip"`,
        'x-content-type-options': 'nosniff',
      },
    });
  }

  private async removeLocalPreviewFiles(asset: MediaAssetRow): Promise<void> {
    const thumbPath = previewPath(this.ctx.config, asset.event_id, asset.id, 'thumb');
    const medPath = previewPath(this.ctx.config, asset.event_id, asset.id, 'medium');
    const largePath = path.join(path.dirname(thumbPath), `${asset.id}_large.webp`);
    await Promise.all([
      fsp.rm(thumbPath, { force: true }).catch(() => null),
      fsp.rm(medPath, { force: true }).catch(() => null),
      fsp.rm(largePath, { force: true }).catch(() => null),
    ]);
  }

  private async deleteDatabaseRecordsTx(targets: MediaAssetRow[]): Promise<void> {
    if (targets.length === 0) return;
    const now = new Date().toISOString();
    const targetIds = targets.map((t) => t.id);
    const eventIds = Array.from(new Set(targets.map((t) => t.event_id)));
    const idPlaceholders = targetIds.map((_, i) => `$${i + 1}`).join(', ');
    const eventPlaceholders = eventIds.map((_, i) => `$${i + 2}`).join(', ');
    const coverPlaceholders = targetIds.map((_, i) => `$${i + 2 + eventIds.length}`).join(', ');

    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE events SET cover_file_id = NULL, updated_at = $1
         WHERE id IN (${eventPlaceholders}) AND cover_file_id IN (${coverPlaceholders})`,
        [now, ...eventIds, ...targetIds],
      );
      await tx.run(`DELETE FROM face_index_records WHERE photo_asset_id IN (${idPlaceholders})`, targetIds);
      await tx.run(`DELETE FROM processing_jobs WHERE photo_asset_id IN (${idPlaceholders})`, targetIds);
      await tx.run(`DELETE FROM download_logs WHERE photo_asset_id IN (${idPlaceholders})`, targetIds);
      await tx.run(`DELETE FROM upload_sessions WHERE photo_asset_id IN (${idPlaceholders})`, targetIds);
      for (const evId of eventIds) {
        const evTargets = targets.filter((t) => t.event_id === evId);
        const keys = Array.from(new Set(evTargets.map((t) => t.storage_object_id).filter(Boolean)));
        const hashes = Array.from(new Set(evTargets.map((t) => t.sha256_hash).filter(Boolean))) as string[];
        if (keys.length > 0) {
          const kp = keys.map((_, i) => `$${i + 2}`).join(', ');
          await tx.run(
            `DELETE FROM upload_sessions WHERE event_id = $1 AND status != 'completed' AND temp_storage_key IN (${kp})`,
            [evId, ...keys],
          );
        }
        if (hashes.length > 0) {
          const hp = hashes.map((_, i) => `$${i + 2}`).join(', ');
          await tx.run(
            `DELETE FROM upload_sessions WHERE event_id = $1 AND status != 'completed' AND sha256_hash IN (${hp})`,
            [evId, ...hashes],
          );
        }
      }
      const c2cPlaceholders = targetIds.map((_, i) => `$${i + 2}`).join(', ');
      await tx.run(
        `UPDATE c2c_transfer_jobs SET photo_asset_id = NULL, updated_at = $1 WHERE photo_asset_id IN (${c2cPlaceholders})`,
        [now, ...targetIds],
      );
      await tx.run(`DELETE FROM photo_assets WHERE id IN (${idPlaceholders})`, targetIds);
    });
  }

  private async markDeletingBatch(ids: string[], now: string): Promise<void> {
    if (ids.length === 0) return;
    const placeholders = ids.map((_, i) => `$${i + 2}`).join(', ');
    await this.ctx.db.run(
      `UPDATE photo_assets SET status = 'deleting', deletion_error = NULL, updated_at = $1 WHERE id IN (${placeholders})`,
      [now, ...ids],
    );
  }

  private async recordDeletionErrorBatch(ids: string[], msg: string): Promise<void> {
    if (ids.length === 0) return;
    const truncated = msg.slice(0, 500);
    const now = new Date().toISOString();
    const placeholders = ids.map((_, i) => `$${i + 3}`).join(', ');
    await this.ctx.db.run(
      `UPDATE photo_assets SET deletion_error = $1, updated_at = $2 WHERE id IN (${placeholders})`,
      [truncated, now, ...ids],
    ).catch(() => null);
  }

  async deleteMediaItems(
    photographerId: string,
    albumId: string,
    fileIds: string[],
    mode: 'remove_from_album' | 'delete_permanently' = 'remove_from_album',
  ): Promise<{ deletedCount: number; mode: 'remove_from_album' | 'delete_permanently' }> {
    if (fileIds.length === 0) return { deletedCount: 0, mode };

    const ownedAlbum = await this.ctx.db.get<{ id: string; photographer_id: string }>(
      `SELECT id, photographer_id FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [albumId, photographerId],
    );
    if (!ownedAlbum) return { deletedCount: 0, mode };
    const driveOwnerId = ownedAlbum.photographer_id;

    // Fetch existing rows including 'deleting' (for retry recovery) unless already removed.
    const placeholders = fileIds.map((_, i) => `$${i + 3}`).join(', ');
    const rows = await this.ctx.db.query<MediaAssetRow>(
      `SELECT * FROM photo_assets
       WHERE event_id = $1 AND deleted_at IS NULL AND id IN (${placeholders})
         AND (photographer_id = $2 OR $2 = $2)`,
      [albumId, driveOwnerId, ...fileIds],
    );
    if (rows.length === 0) return { deletedCount: 0, mode };

    const now = new Date().toISOString();

    if (mode === 'remove_from_album') {
      await this.markDeletingBatch(rows.map((r) => r.id), now);
      try {
        await this.deleteDatabaseRecordsTx(rows);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to clean up album photo data';
        await this.recordDeletionErrorBatch(rows.map((r) => r.id), msg);
        throw err;
      }
      await Promise.all(rows.map((asset) => this.removeLocalPreviewFiles(asset)));
      return { deletedCount: rows.length, mode };
    }

    // Permanent deletion: gather cross-album siblings with a single query instead of N+1.
    const allTargetsById = new Map<string, MediaAssetRow>();
    for (const asset of rows) allTargetsById.set(asset.id, asset);
    const selectedStorageIds = Array.from(new Set(rows.map((r) => r.storage_object_id).filter(Boolean)));
    if (selectedStorageIds.length > 0) {
      const sp = selectedStorageIds.map((_, i) => `$${i + 2}`).join(', ');
      const siblings = await this.ctx.db.query<MediaAssetRow>(
        `SELECT * FROM photo_assets
         WHERE photographer_id = $1 AND deleted_at IS NULL AND storage_object_id IN (${sp})`,
        [driveOwnerId, ...selectedStorageIds],
      );
      for (const s of siblings) allTargetsById.set(s.id, s);
    }

    const targets = Array.from(allTargetsById.values());
    const targetIds = targets.map((t) => t.id);

    await this.markDeletingBatch(targetIds, now);

    // Fetch any remaining active variant references for this photographer in ONE query to protect shared Drive objects.
    const excl = targetIds.map((_, i) => `$${i + 2}`).join(', ');
    const otherRefs = await this.ctx.db.query<{
      storage_object_id: string | null;
      thumbnail_file_id: string | null;
      preview_file_id: string | null;
      large_preview_file_id: string | null;
    }>(
      `SELECT storage_object_id, thumbnail_file_id, preview_file_id, large_preview_file_id
       FROM photo_assets
       WHERE photographer_id = $1 AND deleted_at IS NULL AND id NOT IN (${excl})`,
      [driveOwnerId, ...targetIds],
    );
    const sharedDriveIds = new Set<string>();
    for (const r of otherRefs) {
      if (r.storage_object_id) sharedDriveIds.add(r.storage_object_id);
      if (r.thumbnail_file_id) sharedDriveIds.add(r.thumbnail_file_id);
      if (r.preview_file_id) sharedDriveIds.add(r.preview_file_id);
      if (r.large_preview_file_id) sharedDriveIds.add(r.large_preview_file_id);
    }

    const storageIds = Array.from(new Set(targets.map((t) => t.storage_object_id).filter(Boolean)));
    try {
      await runThrottled(storageIds, async (storageId) => {
        await this.ctx.storage.deleteObject(driveOwnerId, storageId);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive delete failed';
      await this.recordDeletionErrorBatch(targetIds, msg);
      throw err instanceof GoogleDriveApiError && err.httpStatus === 429
        ? err
        : new Error('Could not delete the original photo. Please try again.');
    }

    const derivativeIds = new Set<string>();
    for (const t of targets) {
      for (const v of [t.thumbnail_file_id, t.preview_file_id, t.large_preview_file_id]) {
        if (v && !sharedDriveIds.has(v)) derivativeIds.add(v);
      }
    }

    try {
      await runThrottled(Array.from(derivativeIds), async (variantId) => {
        await this.ctx.storage.deleteObject(driveOwnerId, variantId);
      });
      await this.deleteDatabaseRecordsTx(targets);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clean up photo data';
      await this.recordDeletionErrorBatch(targetIds, msg);
      throw err;
    }

    await Promise.all(targets.map((t) => this.removeLocalPreviewFiles(t)));
    return { deletedCount: targets.length, mode };
  }

  async deleteAlbumMediaPermanently(
    photographerId: string,
    albumId: string,
    driveFolderId: string | null,
  ): Promise<void> {
    const assets = await this.ctx.db.query<MediaAssetRow>(
      `SELECT * FROM photo_assets WHERE event_id = $1 AND deleted_at IS NULL`,
      [albumId],
    );
    if (driveFolderId && this.ctx.config.storageMode === 'gdrive') {
      const storageIds = Array.from(new Set(assets.map((a) => a.storage_object_id).filter(Boolean)));
      let hasCrossAlbumShared = false;
      if (storageIds.length > 0) {
        const sp = storageIds.map((_, i) => `$${i + 3}`).join(', ');
        const shared = await this.ctx.db.get<{ id: string }>(
          `SELECT id FROM photo_assets
           WHERE photographer_id = $1 AND event_id != $2 AND deleted_at IS NULL AND storage_object_id IN (${sp})
           LIMIT 1`,
          [photographerId, albumId, ...storageIds],
        );
        hasCrossAlbumShared = Boolean(shared);
      }
      // Single Drive API call removes the album folder and every child file/derivative cleanly without timeouts.
      if (!hasCrossAlbumShared) {
        await this.ctx.storage.deleteObject(photographerId, driveFolderId);
        await this.deleteDatabaseRecordsTx(assets);
        await Promise.all(assets.map((t) => this.removeLocalPreviewFiles(t)));
        return;
      }
    }
    if (assets.length > 0) {
      await this.deleteMediaItems(
        photographerId,
        albumId,
        assets.map((a) => a.id),
        'delete_permanently',
      );
    }
  }
}
