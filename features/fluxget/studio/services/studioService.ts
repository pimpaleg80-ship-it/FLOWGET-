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
import { DEMO_EVENTS, DEMO_PHOTOS_BY_EVENT } from '../data/demoStudioData.ts';

let demoEvents: StudioEvent[] = structuredClone(DEMO_EVENTS);
const demoPhotos: Record<string, StudioMediaItem[]> = structuredClone(DEMO_PHOTOS_BY_EVENT);

const CHUNK_SIZE = 1024 * 1024; // 1 MiB (4 * 256 KiB Drive multiple & well within 4.5 MB Vercel limit)
const HASH_THRESHOLD_BYTES = 25 * 1024 * 1024;

function headers(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {};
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
  if (session.mode === 'demo') {
    return {
      configured: true,
      mode: 'demo',
      status: 'connected',
      email: 'demo@fluxget.studio',
      root_folder_id: 'demo-root',
      albums_folder_id: 'demo-albums',
    };
  }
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
  if (session.mode === 'demo') {
    throw new Error('Sign in with a real photographer account to connect Google Drive.');
  }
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
  if (session.mode === 'demo') return;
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
  if (session.mode === 'demo') return [];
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
  if (session.mode === 'demo') return structuredClone(demoEvents);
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
  if (session.mode === 'demo') {
    const created: StudioEvent = {
      id: `demo-ev-${Date.now()}`,
      name: input.name,
      title: input.name,
      event_type: input.event_type,
      event_date: input.event_date,
      location: input.location ?? '',
      description: input.description ?? '',
      access_mode: input.access_mode,
      downloads_enabled: input.downloads_enabled ?? true,
      expires_at: input.expires_at ?? null,
      status: 'draft',
      image_count: 0,
      video_count: 0,
      photo_count: 0,
      total_bytes: 0,
      face_search_enabled: false,
      share_status: 'none',
      qr_url: null,
      qr_prefix: null,
    };
    demoEvents = [created, ...demoEvents];
    demoPhotos[created.id] = [];
    return structuredClone(created);
  }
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
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) => {
      if (e.id !== albumId) return e;
      return {
        ...e,
        ...patch,
        location: patch.location === null ? '' : (patch.location ?? e.location),
        description: patch.description === null ? '' : (patch.description ?? e.description),
        name: patch.name ?? e.name,
        title: patch.name ?? e.title,
      };
    });
    const found = demoEvents.find((e) => e.id === albumId);
    if (!found) throw new Error('Album not found');
    return structuredClone(found);
  }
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

export async function publishStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) => (e.id === albumId ? { ...e, status: 'published' } : e));
    return;
  }
  const res = await fetch(`/api/albums/${albumId}/publish`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: '{}',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Publish failed'));
}

export async function archiveStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) => (e.id === albumId ? { ...e, status: 'archived' } : e));
    return;
  }
  const res = await fetch(`/api/albums/${albumId}/archive`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: '{}',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Archive failed'));
}

export async function restoreStudioEvent(session: StudioSession, albumId: string): Promise<void> {
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) => (e.id === albumId ? { ...e, status: 'active' } : e));
    return;
  }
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
  if (session.mode === 'demo') {
    demoEvents = demoEvents.filter((e) => e.id !== albumId);
    delete demoPhotos[albumId];
    return;
  }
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
  if (session.mode === 'demo') {
    let items = structuredClone(demoPhotos[albumId] ?? []);
    if (opts.type && opts.type !== 'all') {
      items = items.filter((m) => m.media_type === opts.type);
    }
    if (opts.q?.trim()) {
      const q = opts.q.trim().toLowerCase();
      items = items.filter((m) => m.original_filename.toLowerCase().includes(q));
    }
    if (opts.sort === 'oldest') {
      items.sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
    } else if (opts.sort === 'filename') {
      items.sort((a, b) => a.original_filename.localeCompare(b.original_filename));
    }
    const page = opts.page ?? 1;
    const limit = opts.limit ?? 40;
    const slice = items.slice((page - 1) * limit, page * limit);
    return { items: slice, total: items.length, page, limit, has_more: page * limit < items.length };
  }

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
  if (session.mode === 'demo') {
    const existing = demoPhotos[albumId] ?? [];
    if (existing.some((p) => p.original_filename === file.name && p.byte_size === file.size)) {
      return 'duplicate';
    }
    onProgress(Math.round(file.size * 0.45), file.size);
    await new Promise((r) => window.setTimeout(r, 120));
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = URL.createObjectURL(file);
    onProgress(file.size, file.size);
    const isVideo = file.type.startsWith('video/');
    const id = `dp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextItem: StudioMediaItem = {
      id,
      original_filename: file.name,
      mime_type: file.type || (isVideo ? 'video/mp4' : 'image/jpeg'),
      media_type: isVideo ? 'video' : 'image',
      byte_size: file.size,
      width: null,
      height: null,
      video_duration_ms: null,
      status: 'ready',
      created_at: new Date().toISOString(),
      preview_url: url,
      thumbnail_url: url,
      content_url: url,
      download_url: url,
    };
    demoPhotos[albumId] = [nextItem, ...existing];
    demoEvents = demoEvents.map((e) =>
      e.id === albumId
        ? {
            ...e,
            photo_count: demoPhotos[albumId].length,
            image_count: demoPhotos[albumId].filter((m) => m.media_type === 'image').length,
            video_count: demoPhotos[albumId].filter((m) => m.media_type === 'video').length,
            total_bytes: demoPhotos[albumId].reduce((sum, m) => sum + m.byte_size, 0),
          }
        : e,
    );
    return 'uploaded';
  }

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
): Promise<void> {
  if (fileIds.length === 0) return;
  if (session.mode === 'demo') {
    const idSet = new Set(fileIds);
    const list = demoPhotos[albumId] ?? [];
    for (const item of list) {
      if (idSet.has(item.id) && item.preview_url.startsWith('blob:')) {
        URL.revokeObjectURL(item.preview_url);
      }
    }
    const remaining = list.filter((p) => !idSet.has(p.id));
    demoPhotos[albumId] = remaining;
    demoEvents = demoEvents.map((e) =>
      e.id === albumId
        ? {
            ...e,
            photo_count: remaining.length,
            image_count: remaining.filter((m) => m.media_type === 'image').length,
            video_count: remaining.filter((m) => m.media_type === 'video').length,
            total_bytes: remaining.reduce((s, m) => s + m.byte_size, 0),
          }
        : e,
    );
    return;
  }

  const res = await fetch(`/api/albums/${albumId}/media/batch-delete`, {
    method: 'POST',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ file_ids: fileIds }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Delete failed'));
}

export async function downloadStudioZip(
  session: StudioSession,
  albumId: string,
  albumTitle: string,
  fileIds?: string[],
): Promise<void> {
  if (session.mode === 'demo') {
    throw new Error('Batch ZIP download streams directly from Google Drive in live accounts.');
  }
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
  if (session.mode === 'demo') {
    const token = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    const qr_url = `${window.location.origin}/album/demo-${token}`;
    const qr_prefix = `demo-${token.slice(0, 4)}`;
    demoEvents = demoEvents.map((e) =>
      e.id === albumId
        ? { ...e, qr_url, qr_prefix, share_status: 'active', qr_expires_at: options.expires_at ?? null }
        : e,
    );
    return { qr_url, token_prefix: qr_prefix };
  }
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
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) =>
      e.id === albumId ? { ...e, qr_url: null, qr_prefix: null, share_status: 'revoked' } : e,
    );
    return;
  }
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
  if (session.mode === 'demo') {
    demoEvents = demoEvents.map((e) => (e.id === albumId ? { ...e, face_search_enabled: enabled } : e));
    return;
  }
  const res = await fetch(`/api/v1/photographer/events/${albumId}/face-search`, {
    method: 'PUT',
    headers: { ...headers(session.token), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ enabled, delete_existing: !enabled }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Face search update failed'));
}
