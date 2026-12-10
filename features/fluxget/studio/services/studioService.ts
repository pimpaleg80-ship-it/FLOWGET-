import type {
  CreateEventInput,
  MediaQueryOptions,
  PaginatedMediaResponse,
  StudioDriveStatus,
  StudioEvent,
  StudioMediaItem,
  StudioSession,
  UpdateEventInput,
} from '../../shared/types/studio.ts';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';
import { csrfHeaders, ensureCsrfToken } from '../../shared/utils/csrf.ts';

const PROXY_CHUNK_SIZE = 3 * 1024 * 1024; // 3 MiB (12 * 256 KiB Drive multiple & under 4.5 MB Vercel limit)
export const DEFAULT_DIRECT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB (32 * 256 KiB Drive multiple)
const HASH_THRESHOLD_BYTES = 16 * 1024 * 1024;

function headers(token?: string): Record<string, string> {
  const h: Record<string, string> = token && token !== 'cookie-session' ? { authorization: `Bearer ${token}` } : {};
  // When using cookie auth (no Bearer token), include CSRF token for state-changing request protection.
  if (!h.authorization) {
    Object.assign(h, csrfHeaders());
  }
  return h;
}

export async function computeSha256Hex(file: File): Promise<string | undefined> {
  if (file.size > HASH_THRESHOLD_BYTES || !window.crypto?.subtle) {
    return undefined;
  }
  const buf = await file.arrayBuffer();
  const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return toFriendlyErrorMessage(json?.error?.message, fallback);
}

export async function fetchDriveStatus(session: StudioSession, verifyRemote = true): Promise<StudioDriveStatus> {
  const res = await fetch(`/api/google/status?verify=${verifyRemote ? 'true' : 'false'}`, {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) {
    return { configured: false, mode: 'gdrive', status: 'disconnected' };
  }
  const json = (await res.json()) as { data?: StudioDriveStatus };
  return (
    json.data ?? {
      configured: false,
      mode: 'gdrive',
      status: 'disconnected',
    }
  );
}

export async function startGoogleDriveConnect(session: StudioSession): Promise<string> {
  const res = await fetch('/api/google/connect?return_to=/studio', {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    data?: { auth_url?: string };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data?.auth_url) {
    throw new Error(json?.error?.message ?? 'Could not initiate Google Drive connection');
  }
  return json.data.auth_url;
}

export async function disconnectGoogleDrive(session: StudioSession): Promise<void> {
  const res = await fetch('/api/google/disconnect', {
    method: 'POST',
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to disconnect Google Drive'));
}

export async function listDriveFolders(
  session: StudioSession,
  parentId?: string,
): Promise<Array<{ id: string; name: string; modifiedTime?: string }>> {
  const qs = parentId ? `?parent_id=${encodeURIComponent(parentId)}` : '';
  const res = await fetch(`/api/google/folders${qs}`, {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Could not load Drive folders'));
  const json = (await res.json()) as { data?: { items?: Array<{ id: string; name: string; modifiedTime?: string }> } };
  return json.data?.items ?? [];
}

export async function verifyDriveFolder(session: StudioSession, folderInput: string): Promise<{ id: string; name: string }> {
  const res = await fetch('/api/google/folders/verify', {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ folder_id: folderInput }),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { folder?: { id: string; name: string } };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data?.folder) {
    throw new Error(json?.error?.message ?? 'Could not verify Drive folder');
  }
  return json.data.folder;
}

export async function listStudioEvents(session: StudioSession): Promise<StudioEvent[]> {
  const res = await fetch('/api/albums', {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to load albums'));
  const json = (await res.json()) as { data?: { items?: StudioEvent[] } };
  return json.data?.items ?? [];
}

export async function createStudioEvent(
  session: StudioSession,
  input: CreateEventInput,
): Promise<StudioEvent> {
  const res = await fetch('/api/albums/create', {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(input),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { album?: StudioEvent };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data?.album) {
    throw new Error(json?.error?.message ?? 'Create album failed');
  }
  return json.data.album;
}

export async function updateStudioEvent(
  session: StudioSession,
  albumId: string,
  patch: UpdateEventInput,
): Promise<StudioEvent> {
  const res = await fetch(`/api/albums/${albumId}`, {
    method: 'PATCH',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(patch),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { album?: StudioEvent };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data?.album) {
    throw new Error(json?.error?.message ?? 'Update album failed');
  }
  return json.data.album;
}

export async function updateAlbumGuestDesign(
  session: StudioSession,
  albumId: string,
  design: import('../../shared/types/studio.ts').GuestExperienceDesign,
): Promise<StudioEvent> {
  const res = await fetch(`/api/albums/${albumId}/guest-design`, {
    method: 'PATCH',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(design),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { album?: StudioEvent };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data?.album) {
    throw new Error(json?.error?.message ?? 'Could not save guest experience design.');
  }
  return json.data.album;
}

export async function publishStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  const res = await fetch(`/api/albums/${albumId}/publish`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: '{}',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Publish failed'));
}

export async function archiveStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  const res = await fetch(`/api/albums/${albumId}/archive`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: '{}',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Archive failed'));
}

export async function restoreStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  const res = await fetch(`/api/albums/${albumId}/restore`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: '{}',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Restore failed'));
}

export async function deleteStudioEvent(
  session: StudioSession,
  albumId: string,
  deleteDriveFiles = false,
): Promise<void> {
  if (!session.token || session.token === 'cookie-session') {
    await ensureCsrfToken();
  }
  const res = await fetch(`/api/albums/${albumId}/delete`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ confirm: true, delete_drive_files: deleteDriveFiles }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Could not delete album. Please try again.'));
}

export async function listEventMedia(
  session: StudioSession,
  albumId: string,
  opts: MediaQueryOptions = {},
): Promise<PaginatedMediaResponse> {
  const params = new URLSearchParams();
  if (opts.page) params.set('page', String(opts.page));
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.type) params.set('type', opts.type);
  if (opts.sort) params.set('sort', opts.sort);

  const res = await fetch(`/api/albums/${albumId}/media?${params.toString()}`, {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to load album media'));
  const json = (await res.json()) as { data?: PaginatedMediaResponse };
  return (
    json.data ?? {
      items: [],
      total: 0,
      page: 1,
      limit: opts.limit ?? 40,
      has_more: false,
    }
  );
}

export async function listEventPhotos(session: StudioSession, albumId: string): Promise<StudioMediaItem[]> {
  const res = await listEventMedia(session, albumId, { page: 1, limit: 100 });
  return res.items;
}

export interface PreparedUploadSession {
  id: string;
  uploaded_bytes: number;
  expected_bytes: number;
  status: string;
  upload_mode?: 'direct' | 'proxy';
  direct_upload_url?: string;
}

export interface BatchInitItemResult {
  client_upload_id: string;
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  data?: PreparedUploadSession;
}

export async function batchInitStudioUploads(
  session: StudioSession,
  albumId: string,
  files: Array<{
    client_upload_id: string;
    filename: string;
    mime_type: string;
    byte_size: number;
    sha256_hash?: string;
  }>,
): Promise<BatchInitItemResult[]> {
  const res = await fetch(`/api/albums/${albumId}/uploads/batch-init`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ files }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Batch upload initialization failed'));
  const json = (await res.json()) as { data?: { items?: BatchInitItemResult[] } };
  return json.data?.items ?? [];
}

export async function processAlbumPendingUploads(
  session: StudioSession,
  albumId: string,
  limit = 6,
  concurrency = 2,
): Promise<{ processed: number; succeeded: number; failed: number; remaining: number; ready_ids: string[]; failed_ids: string[] }> {
  const res = await fetch(`/api/albums/${albumId}/uploads/process-batch`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ limit, concurrency }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Preview processing failed'));
  const json = (await res.json()) as {
    data?: { processed: number; succeeded: number; failed: number; remaining: number; ready_ids: string[]; failed_ids: string[] };
  };
  return json.data ?? { processed: 0, succeeded: 0, failed: 0, remaining: 0, ready_ids: [], failed_ids: [] };
}

function parseDriveRangeOffset(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /^bytes=0-(\d+)$/.exec(rangeHeader.trim());
  return match ? Number(match[1]) + 1 : null;
}

async function putChunkWithRetry(
  url: string,
  init: RequestInit,
  retries = 2,
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status < 500) {
        return res;
      }
      if (attempt === retries) return res;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastErr = err;
      if (attempt === retries) throw err;
    }
    await new Promise((r) => setTimeout(r, 450 * 2 ** attempt));
  }
  throw lastErr ?? new Error("We couldn't upload this photo. Please try again.");
}

export async function uploadResumableFile(opts: {
  file: File;
  session: PreparedUploadSession;
  chunkEndpoint: string;
  completeEndpoint: string;
  cancelEndpoint?: string;
  authHeaders?: Record<string, string>;
  directChunkSize?: number;
  deferProcessing?: boolean;
  onProgress: (uploadedBytes: number, totalBytes: number, deltaBytes: number) => void;
  signal?: AbortSignal;
  shouldCancelOnAbort?: () => boolean;
}): Promise<{ outcome: 'uploaded' | 'duplicate'; photoAssetId?: string; processing?: boolean }> {
  const { file, session } = opts;
  const authHdrs = opts.authHeaders ?? {};
  let mode: 'direct' | 'proxy' =
    session.upload_mode === 'direct' && session.direct_upload_url ? 'direct' : 'proxy';
  let offset = Number(session.uploaded_bytes || 0);
  let directFileId: string | undefined;

  if (mode === 'direct' && session.direct_upload_url && offset > 0 && offset < file.size) {
    // Recover authoritative byte offset from Google Drive before resuming after a pause or network glitch.
    try {
      const statusRes = await fetch(session.direct_upload_url, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes */${file.size}` },
        signal: opts.signal,
      });
      if (statusRes.status === 200 || statusRes.status === 201) {
        const doneJson = (await statusRes.json().catch(() => null)) as { id?: string } | null;
        directFileId = doneJson?.id;
        offset = file.size;
      } else if (statusRes.status === 308) {
        offset = parseDriveRangeOffset(statusRes.headers.get('range')) ?? 0;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Leave offset to fall back cleanly if needed.
    }
  }

  if (offset > 0) opts.onProgress(offset, file.size, 0);

  while (offset < file.size) {
    if (opts.signal?.aborted) {
      if (opts.shouldCancelOnAbort?.() && opts.cancelEndpoint) {
        await fetch(opts.cancelEndpoint, { method: 'DELETE', headers: authHdrs, credentials: 'same-origin' }).catch(() => null);
      }
      throw new DOMException('Aborted', 'AbortError');
    }

    const chunkSize = mode === 'direct' ? (opts.directChunkSize ?? DEFAULT_DIRECT_CHUNK_SIZE) : PROXY_CHUNK_SIZE;
    const end = Math.min(file.size, offset + chunkSize);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();

    if (mode === 'direct' && session.direct_upload_url) {
      try {
        const directRes = await putChunkWithRetry(session.direct_upload_url, {
          method: 'PUT',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'Content-Range': `bytes ${offset}-${end - 1}/${file.size}`,
          },
          body: sliceBuf,
          signal: opts.signal,
        });

        if (directRes.status === 200 || directRes.status === 201) {
          const driveJson = (await directRes.json().catch(() => null)) as { id?: string } | null;
          directFileId = driveJson?.id;
          const delta = file.size - offset;
          offset = file.size;
          opts.onProgress(offset, file.size, delta);
          break;
        }
        if (directRes.status === 308) {
          const ack = parseDriveRangeOffset(directRes.headers.get('range')) ?? end;
          const delta = Math.max(0, ack - offset);
          offset = ack;
          opts.onProgress(offset, file.size, delta);
          continue;
        }
        if (offset === 0 && (directRes.status === 403 || directRes.status === 0)) {
          mode = 'proxy';
          continue;
        }
        throw new Error(`Direct Drive upload failed (${directRes.status})`);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (opts.shouldCancelOnAbort?.() && opts.cancelEndpoint) {
            await fetch(opts.cancelEndpoint, { method: 'DELETE', headers: authHdrs, credentials: 'same-origin' }).catch(() => null);
          }
          throw err;
        }
        // Automatic proxy fallback when browser CORS/network blocks direct Google Drive PUT at chunk 0.
        if (offset === 0) {
          mode = 'proxy';
          continue;
        }
        throw err;
      }
    }

    const chunkRes = await putChunkWithRetry(opts.chunkEndpoint, {
      method: 'PUT',
      headers: {
        ...authHdrs,
        'content-range': `bytes ${offset}-${end - 1}/${file.size}`,
      },
      credentials: 'same-origin',
      signal: opts.signal,
      body: sliceBuf,
    });
    if (chunkRes.status === 409) {
      const conflict = (await chunkRes.json().catch(() => null)) as { expected_offset?: number } | null;
      if (typeof conflict?.expected_offset === 'number') {
        const delta = Math.max(0, conflict.expected_offset - offset);
        offset = conflict.expected_offset;
        opts.onProgress(offset, file.size, delta);
        continue;
      }
    }
    if (!chunkRes.ok) {
      throw new Error(await parseErrorMessage(chunkRes, "We couldn't upload this photo. Please try again."));
    }
    const delta = end - offset;
    offset = end;
    opts.onProgress(offset, file.size, delta);
  }

  const compRes = await fetch(opts.completeEndpoint, {
    method: 'POST',
    headers: { ...authHdrs, 'content-type': 'application/json' },
    credentials: 'same-origin',
    signal: opts.signal,
    body: JSON.stringify({
      ...(directFileId ? { storage_object_id: directFileId } : {}),
      ...(opts.deferProcessing ? { defer_processing: true } : {}),
    }),
  });
  if (!compRes.ok) throw new Error(await parseErrorMessage(compRes, 'Upload verification failed'));
  const compJson = (await compRes.json().catch(() => null)) as {
    data?: { photo_asset_id?: string; status?: string };
  } | null;
  return {
    outcome: 'uploaded',
    photoAssetId: compJson?.data?.photo_asset_id,
    processing: compJson?.data?.status === 'processing',
  };
}

export async function uploadStudioMediaPrepared(
  session: StudioSession,
  albumId: string,
  file: File,
  prepared: PreparedUploadSession,
  onProgress: (uploadedBytes: number, totalBytes: number, deltaBytes: number) => void,
  opts?: {
    signal?: AbortSignal;
    directChunkSize?: number;
    deferProcessing?: boolean;
    shouldCancelOnAbort?: () => boolean;
  },
) {
  return uploadResumableFile({
    file,
    session: prepared,
    chunkEndpoint: `/api/albums/${albumId}/uploads/${prepared.id}/chunk`,
    completeEndpoint: `/api/albums/${albumId}/uploads/${prepared.id}/complete`,
    cancelEndpoint: `/api/albums/${albumId}/uploads/${prepared.id}`,
    authHeaders: headers(session.token),
    directChunkSize: opts?.directChunkSize,
    deferProcessing: opts?.deferProcessing,
    signal: opts?.signal,
    shouldCancelOnAbort: opts?.shouldCancelOnAbort,
    onProgress,
  });
}

export async function uploadStudioMedia(
  session: StudioSession,
  albumId: string,
  file: File,
  onProgress: (uploadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<'uploaded' | 'duplicate'> {
  const sha = await computeSha256Hex(file);
  const clientUploadId = `${file.name}-${file.size}-${sha ? sha.slice(0, 12) : String(file.lastModified)}`;
  const initRes = await fetch(`/api/albums/${albumId}/upload`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    signal,
    body: JSON.stringify({
      client_upload_id: clientUploadId,
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      byte_size: file.size,
      ...(sha ? { sha256_hash: sha } : {}),
    }),
  });
  if (initRes.status === 409) return 'duplicate';
  if (!initRes.ok) throw new Error(await parseErrorMessage(initRes, 'Upload initialization failed'));

  const initJson = (await initRes.json()) as { data?: PreparedUploadSession };
  if (!initJson.data?.id) throw new Error('Missing upload session ID');

  const res = await uploadStudioMediaPrepared(
    session,
    albumId,
    file,
    initJson.data,
    (uploaded, total) => onProgress(uploaded, total),
    { signal, shouldCancelOnAbort: () => true },
  );
  return res.outcome;
}

export async function deleteStudioMediaBatch(
  session: StudioSession,
  albumId: string,
  fileIds: string[],
  mode: 'remove_from_album' | 'delete_permanently' = 'remove_from_album',
): Promise<void> {
  if (fileIds.length === 0) return;
  if (!session.token || session.token === 'cookie-session') {
    await ensureCsrfToken();
  }
  // Chunk bulk deletes into groups of 20 so Drive write quotas and serverless timeouts never fail whole-gallery selections.
  const chunkSize = mode === 'delete_permanently' ? 20 : 100;
  for (let i = 0; i < fileIds.length; i += chunkSize) {
    const batch = fileIds.slice(i, i + chunkSize);
    let attempt = 0;
    while (true) {
      const res = await fetch(`/api/albums/${albumId}/media/batch-delete`, {
        method: 'POST',
        headers: { ...headers(session.token), 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ file_ids: batch, mode }),
      });
      if (res.ok) break;
      if (res.status === 429 && attempt < 2) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw new Error(
        await parseErrorMessage(
          res,
          mode === 'delete_permanently'
            ? 'Could not permanently delete the photo. Please try again.'
            : 'Could not remove the photo from this album. Please try again.',
        ),
      );
    }
  }
}

export async function downloadStudioZip(
  session: StudioSession,
  albumId: string,
  albumTitle: string,
  fileIds?: string[],
): Promise<void> {
  const res = await fetch(`/api/albums/${albumId}/media/batch-download`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(fileIds?.length ? { file_ids: fileIds } : {}),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'ZIP export failed'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${albumTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'album'}-media.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function generateEventQr(
  session: StudioSession,
  albumId: string,
  options: { pin?: string; expires_at?: string; regenerate?: boolean } = {},
): Promise<{ qr_url: string; token_prefix: string }> {
  const suffix = options.regenerate ? 'qr/regenerate' : 'qr';
  const res = await fetch(`/api/albums/${albumId}/${suffix}`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      ...(options.pin ? { pin: options.pin } : {}),
      ...(options.expires_at ? { expires_at: options.expires_at } : {}),
    }),
  });
  const json = (await res.json().catch(() => null)) as {
    data?: { qr_url: string; token_prefix: string };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.data) {
    throw new Error(toFriendlyErrorMessage(json?.error?.message, 'Could not generate QR link right now.'));
  }
  return json.data;
}

export async function revokeEventQr(session: StudioSession, albumId: string): Promise<void> {
  const res = await fetch(`/api/albums/${albumId}/qr`, {
    method: 'DELETE',
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Revoke QR failed'));
}

export async function toggleEventFaceSearch(
  session: StudioSession,
  albumId: string,
  enabled: boolean,
): Promise<void> {
  const res = await fetch(`/api/v1/photographer/events/${albumId}/face-search`, {
    method: 'PUT',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ enabled, delete_existing: !enabled }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Face search update failed'));
}

export interface CleanupJobSummary {
  id: string;
  event_id: string;
  event_name: string;
  drive_retention_action: 'keep' | 'trash';
  trashed_count: number;
  status: string;
  last_error: string | null;
  created_at: string;
  completed_at: string | null;
}

export async function fetchCleanupJobs(session: StudioSession): Promise<CleanupJobSummary[]> {
  const res = await fetch('/api/albums/cleanup-status', {
    headers: headers(session.token),
    credentials: 'same-origin',
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as { data?: { items?: CleanupJobSummary[] } } | null;
  return json?.data?.items ?? [];
}
