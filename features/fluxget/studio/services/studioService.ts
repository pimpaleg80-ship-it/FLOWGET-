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

const CHUNK_SIZE = 3 * 1024 * 1024; // 3 MiB (12 * 256 KiB Drive multiple & under 4.5 MB Vercel limit)
const HASH_THRESHOLD_BYTES = 25 * 1024 * 1024;

function headers(token?: string): Record<string, string> {
  return token && token !== 'cookie-session' ? { authorization: `Bearer ${token}` } : {};
}

async function computeSha256Hex(file: File): Promise<string | undefined> {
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
  return json?.error?.message ?? fallback;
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
  const res = await fetch(`/api/albums/${albumId}`, {
    method: 'DELETE',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ confirm: true, delete_drive_files: deleteDriveFiles }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Delete album failed'));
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

  const initJson = (await initRes.json()) as { data?: { id: string; uploaded_bytes: number } };
  if (!initJson.data?.id) throw new Error('Missing upload session ID');

  const sessionId = initJson.data.id;
  let offset = Number(initJson.data.uploaded_bytes || 0);
  if (offset > 0) onProgress(offset, file.size);

  while (offset < file.size) {
    if (signal?.aborted) {
      await fetch(`/api/albums/${albumId}/uploads/${sessionId}`, {
        method: 'DELETE',
        headers: headers(session.token),
        credentials: 'same-origin',
      }).catch(() => null);
      throw new DOMException('Cancelled', 'AbortError');
    }
    const end = Math.min(file.size, offset + CHUNK_SIZE);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();
    const chunkRes = await fetch(`/api/albums/${albumId}/uploads/${sessionId}/chunk`, {
      method: 'PUT',
      headers: {
        ...headers(session.token),
        'content-range': `bytes ${offset}-${end - 1}/${file.size}`,
      },
      credentials: 'same-origin',
      signal,
      body: sliceBuf,
    });
    if (!chunkRes.ok) {
      throw new Error(await parseErrorMessage(chunkRes, 'Chunk upload failed'));
    }
    offset = end;
    onProgress(offset, file.size);
  }

  const compRes = await fetch(`/api/albums/${albumId}/uploads/${sessionId}/complete`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    signal,
    body: '{}',
  });
  if (!compRes.ok) throw new Error(await parseErrorMessage(compRes, 'Upload verification failed'));
  return 'uploaded';
}

export async function deleteStudioMediaBatch(
  session: StudioSession,
  albumId: string,
  fileIds: string[],
  mode: 'remove_from_album' | 'delete_permanently' = 'remove_from_album',
): Promise<void> {
  if (fileIds.length === 0) return;

  const res = await fetch(`/api/albums/${albumId}/media/batch-delete`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ file_ids: fileIds, mode }),
  });
  if (!res.ok) {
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
  if (!res.ok || !json?.data) throw new Error(json?.error?.message ?? 'QR generation failed');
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
