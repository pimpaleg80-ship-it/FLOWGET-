import type {
  MediaQueryOptions,
  PaginatedMediaResponse,
  StudioMediaItem,
} from '../../shared/types/studio.ts';
import { DEMO_EVENTS, DEMO_PHOTOS_BY_EVENT } from '../data/demoStudioData.ts';

export interface PublicAlbumInfo {
  id: string;
  title: string;
  name: string;
  event_type: string;
  event_date: string;
  location: string;
  description: string;
  cover_thumbnail_url: string | null;
  access_mode: string;
  downloads_enabled: boolean;
  expires_at: string | null;
  image_count: number;
  video_count: number;
  total_bytes: number;
  face_search_enabled: boolean;
}

export interface PublicAlbumLookup {
  ok: boolean;
  status: number;
  errorCode?: string;
  errorMessage?: string;
  unlocked?: boolean;
  protection?: 'none' | 'pin' | 'otp';
  album?: PublicAlbumInfo;
}

export async function fetchPublicAlbum(shareToken: string): Promise<PublicAlbumLookup> {
  if (shareToken.startsWith('demo-')) {
    const ev = DEMO_EVENTS[0];
    const items = DEMO_PHOTOS_BY_EVENT[ev.id] ?? [];
    return {
      ok: true,
      status: 200,
      unlocked: true,
      protection: 'none',
      album: {
        id: ev.id,
        title: ev.name,
        name: ev.name,
        event_type: ev.event_type,
        event_date: ev.event_date,
        location: ev.location,
        description: ev.description,
        cover_thumbnail_url: items[0]?.thumbnail_url ?? null,
        access_mode: 'public',
        downloads_enabled: ev.downloads_enabled,
        expires_at: null,
        image_count: items.filter((i) => i.media_type === 'image').length,
        video_count: items.filter((i) => i.media_type === 'video').length,
        total_bytes: items.reduce((s, i) => s + i.byte_size, 0),
        face_search_enabled: false,
      },
    };
  }

  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}`, {
    credentials: 'same-origin',
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: { code?: string; message?: string };
    data?: {
      unlocked: boolean;
      protection: 'none' | 'pin' | 'otp';
      album: PublicAlbumInfo;
    };
  } | null;

  if (!res.ok || !json?.ok || !json.data) {
    return {
      ok: false,
      status: res.status,
      errorCode: json?.error?.code,
      errorMessage: json?.error?.message ?? 'This gallery link is unavailable.',
    };
  }
  return {
    ok: true,
    status: 200,
    unlocked: json.data.unlocked,
    protection: json.data.protection,
    album: json.data.album,
  };
}

export async function unlockPublicAlbumWithPin(
  shareToken: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/public/validate-share', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ token: shareToken, pin }),
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    data?: { status?: string };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.ok || json.data?.status !== 'authorized') {
    return { ok: false, error: json?.error?.message ?? 'Incorrect gallery PIN' };
  }
  return { ok: true };
}

export async function requestPublicAlbumOtp(
  shareToken: string,
  contact: string,
): Promise<{ ok: boolean; challengeId?: string; error?: string }> {
  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}/otp/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ contact }),
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    data?: { challenge_id?: string };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.ok || !json.data?.challenge_id) {
    return { ok: false, error: json?.error?.message ?? 'Could not request code' };
  }
  return { ok: true, challengeId: json.data.challenge_id };
}

export async function verifyPublicAlbumOtp(
  shareToken: string,
  challengeId: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}/otp/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ challenge_id: challengeId, code }),
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    data?: { status?: string };
    error?: { message?: string };
  } | null;
  if (!res.ok || !json?.ok || json.data?.status !== 'authorized') {
    return { ok: false, error: json?.error?.message ?? 'Invalid verification code' };
  }
  return { ok: true };
}

export async function listPublicMedia(
  shareToken: string,
  opts: MediaQueryOptions = {},
): Promise<PaginatedMediaResponse> {
  if (shareToken.startsWith('demo-')) {
    const ev = DEMO_EVENTS[0];
    let items: StudioMediaItem[] = structuredClone(DEMO_PHOTOS_BY_EVENT[ev.id] ?? []);
    if (opts.type && opts.type !== 'all') items = items.filter((m) => m.media_type === opts.type);
    if (opts.q?.trim()) {
      const q = opts.q.trim().toLowerCase();
      items = items.filter((m) => m.original_filename.toLowerCase().includes(q));
    }
    return { items, total: items.length, page: 1, limit: 40, has_more: false };
  }

  const params = new URLSearchParams();
  if (opts.page) params.set('page', String(opts.page));
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.type) params.set('type', opts.type);
  if (opts.sort) params.set('sort', opts.sort);

  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}/media?${params.toString()}`, {
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('Could not load gallery media');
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

export async function downloadPublicZip(
  shareToken: string,
  albumTitle: string,
  fileIds?: string[],
): Promise<void> {
  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}/downloads/zip`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(fileIds?.length ? { file_ids: fileIds } : {}),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(json?.error?.message ?? 'ZIP download unavailable');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${albumTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'album'}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function searchPublicSelfie(
  shareToken: string,
  selfieFile: File,
): Promise<{ disclaimer: string; matchedIds: string[] }> {
  const form = new FormData();
  form.append('consent_accepted', 'true');
  form.append('selfie', selfieFile);
  const res = await fetch(`/api/public/albums/${encodeURIComponent(shareToken)}/face-search`, {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: { message?: string };
    data?: {
      disclaimer: string;
      matches: Array<{ photo_id: string }>;
    };
  } | null;
  if (!res.ok || !json?.ok || !json.data) {
    throw new Error(json?.error?.message ?? 'Selfie search failed');
  }
  return {
    disclaimer: json.data.disclaimer,
    matchedIds: json.data.matches.map((m) => m.photo_id),
  };
}
