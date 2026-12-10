export class GoogleDriveApiError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 502) {
    super(message);
    this.name = 'GoogleDriveApiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithDriveBackoff(url: string, init: RequestInit, retries = 4): Promise<Response> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 429 && res.status !== 403 && res.status < 500) {
      return res;
    }
    if (res.status === 403) {
      const text = await res.clone().text().catch(() => '');
      if (text.includes('storageQuotaExceeded')) {
        throw new GoogleDriveApiError(
          'DRIVE_QUOTA_EXCEEDED',
          'Google Drive storage quota is full. Free up space in Google Drive and retry.',
          507,
        );
      }
      const isRateLimit =
        text.includes('RateLimitExceeded') ||
        text.includes('userRateLimitExceeded') ||
        text.includes('rateLimitExceeded');
      if (!isRateLimit) return res;
    }
    if (attempt === retries) {
      if (res.status === 429) {
        throw new GoogleDriveApiError(
          'DRIVE_RATE_LIMITED',
          'Google Drive rate limit reached. Please try again in a moment.',
          429,
        );
      }
      return res;
    }
    const retryAfterSec = Number(res.headers.get('retry-after') ?? '');
    const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 0;
    const baseMs = Math.min(6_000, Math.max(retryAfterMs, 400 * 2 ** attempt));
    const jitter = Math.floor(Math.random() * 250);
    await sleep(baseMs + jitter);
  }
  throw new GoogleDriveApiError('DRIVE_UNREACHABLE', 'Google Drive request failed after retries', 502);
}

export function classifyDriveHttpError(status: number, bodyText: string, action: string): GoogleDriveApiError {
  if (status === 401) {
    return new GoogleDriveApiError('RECONNECT_REQUIRED', 'Google Drive session expired. Please reconnect.', 401);
  }
  if (status === 404) {
    return new GoogleDriveApiError('DRIVE_FILE_NOT_FOUND', 'File or folder no longer exists in Google Drive.', 404);
  }
  if (status === 429) {
    return new GoogleDriveApiError('DRIVE_RATE_LIMITED', 'Google Drive rate limit exceeded.', 429);
  }
  if (status === 403 && bodyText.includes('storageQuotaExceeded')) {
    return new GoogleDriveApiError('DRIVE_QUOTA_EXCEEDED', 'Google Drive storage quota exceeded.', 507);
  }
  if (status === 403) {
    return new GoogleDriveApiError(
      'DRIVE_PERMISSION_DENIED',
      'Your Google Drive account does not have permission for this action. Please reconnect and try again.',
      403,
    );
  }
  console.error(`[google/drive] ${action} failed with HTTP ${status}`);
  return new GoogleDriveApiError(
    'DRIVE_API_ERROR',
    'Unable to reach Google Drive right now. Please try again in a moment.',
    502,
  );
}
