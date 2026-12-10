const TECHNICAL_PATTERNS = [
  /postgres|postgresql|supabase|database|sqlite|\bsql\b|relation\s+"|constraint|column\s+"[^"]+"\s+is of type|timestamp with time zone|invalid input syntax for type/i,
  /oauth|csrf|jwt|bearer|refresh[_\s]?token|access[_\s]?token|nonce/i,
  /\b(hono|sharp|prisma|zod|stack|exception|econnrefused|enotfound|etimedout)\b/i,
  /\[\s*\{\s*"code"\s*:/i,
  /\bhttps?:\/\/(127\.0\.0\.1|localhost)/i,
];

const FRIENDLY_RULES: Array<[RegExp, string]> = [
  [/abort/i, 'The request was cancelled.'],
  [/failed to fetch|networkerror|load failed|network request failed/i, 'Unable to connect right now. Please check your internet connection and try again.'],
  [/reconnect|revoked|expired.*google|google.*expired/i, 'Your Google Drive connection needs attention. Please reconnect your account.'],
  [/quota|storage.*full/i, 'Your Google Drive storage is full. Please free up space and try again.'],
  [/rate limit|too many/i, 'Too many requests right now. Please wait a moment and try again.'],
  [/upload chunk|chunk upload/i, "We couldn't upload this photo. Please try again."],
  [/invalid email or password|invalid credentials/i, 'Incorrect email or password.'],
  [/already exists|email_exists/i, 'An account with this email already exists.'],
  [/incorrect.*pin|invalid.*pin/i, 'Incorrect gallery PIN. Please try again.'],
  [/expired|no longer available/i, 'This link or session has expired.'],
];

/**
 * Normalizes backend/network errors into concise, customer-safe copy.
 */
export function toFriendlyErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
          ? (err as { message: string }).message
          : '';

  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  for (const [pattern, replacement] of FRIENDLY_RULES) {
    if (pattern.test(trimmed)) return replacement;
  }

  if (trimmed.length > 220 || trimmed.includes('\n') || TECHNICAL_PATTERNS.some((rx) => rx.test(trimmed))) {
    return fallback;
  }

  return trimmed;
}
