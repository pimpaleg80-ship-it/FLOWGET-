import type {
  GuestExperienceDesign,
  MediaQueryOptions,
  PaginatedMediaResponse,
} from '../../shared/types/studio.ts';
import { uploadResumableFile, type PreparedUploadSession } from './studioService.ts';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';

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
  upload_enabled?: boolean;
  expires_at: string | null;
  image_count: number;
  video_count: number;
  total_bytes: number;
  face_search_enabled: boolean;
  guest_design?: GuestExperienceDesign;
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
      errorMessage: toFriendlyErrorMessage(json?.error?.message, 'This gallery link is unavailable.'),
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
    return { ok: false, error: toFriendlyErrorMessage(json?.error?.message, 'Incorrect gallery PIN') };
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
    return { ok: false, error: toFriendlyErrorMessage(json?.error?.message, 'Could not send verification code') };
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
    return { ok: false, error: toFriendlyErrorMessage(json?.error?.message, 'Invalid verification code') };
  }
  return { ok: true };
}

export async function listPublicMedia(
  shareToken: string,
  opts: MediaQueryOptions = {},
): Promise<PaginatedMediaResponse> {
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
    throw new Error(toFriendlyErrorMessage(json?.error?.message, 'Download is unavailable right now. Please try again.'));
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
): Promise<{ disclaimer: string; matchedIds: string[]; selfieFacesDetected?: number }> {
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
      selfie_faces_detected?: number;
      matches: Array<{ photo_id: string }>;
    };
  } | null;
  if (!res.ok || !json?.ok || !json.data) {
    throw new Error(toFriendlyErrorMessage(json?.error?.message, 'Could not complete selfie search. Please try again.'));
  }
  return {
    disclaimer: json.data.disclaimer,
    matchedIds: json.data.matches.map((m) => m.photo_id),
    selfieFacesDetected: json.data.selfie_faces_detected,
  };
}

export async function uploadPublicMedia(
  shareToken: string,
  file: File,
  onProgress: (uploadedBytes: number, totalBytes: number) => void,
): Promise<'uploaded' | 'duplicate'> {
  const clientUploadId = `qr-${file.name}-${file.size}-${file.lastModified}`;
  const encTok = encodeURIComponent(shareToken);
  const initRes = await fetch(`/api/public/albums/${encTok}/upload`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      client_upload_id: clientUploadId,
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      byte_size: file.size,
    }),
  });
  if (initRes.status === 409) return 'duplicate';
  if (!initRes.ok) {
    const errJson = (await initRes.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(toFriendlyErrorMessage(errJson?.error?.message, 'We could not start uploading this photo. Please try again.'));
  }
  const initJson = (await initRes.json()) as { data?: PreparedUploadSession };
  if (!initJson.data?.id) throw new Error('We could not start uploading this photo. Please try again.');

  const sessionId = initJson.data.id;
  const res = await uploadResumableFile({
    file,
    session: initJson.data,
    chunkEndpoint: `/api/public/albums/${encTok}/uploads/${sessionId}/chunk`,
    completeEndpoint: `/api/public/albums/${encTok}/uploads/${sessionId}/complete`,
    onProgress: (uploaded, total) => onProgress(uploaded, total),
  });
  return res.outcome;
}
