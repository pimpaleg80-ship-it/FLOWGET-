import type { Context } from 'hono';
import type { z } from 'zod';

const FIELD_LABELS: Record<string, string> = {
  email: 'email address',
  password: 'password',
  full_name: 'full name',
  display_name: 'studio name',
  name: 'name',
  pin: 'PIN',
  code: 'verification code',
  contact: 'contact details',
  folder_id: 'Google Drive folder',
  event_id: 'album',
  album_id: 'album',
  plan_id: 'plan',
  utr: 'payment reference',
};

const TECHNICAL_PATTERN =
  /column\s+"[^"]+"\s+is of type|timestamp with time zone|invalid input syntax for type|\b(postgres|postgresql|supabase|sql|select\s+|insert\s+|update\s+|delete\s+|syntaxerror|typeerror|referenceerror|econnrefused|etimedout|stack|trace|oauth|jwt|csrf|nonce|refresh_token|access_token|service_role|google_client|storage_mode)\b/i;

export function formatValidationError(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return 'Please check your input and try again.';

  const key = String(first.path[first.path.length - 1] ?? '').toLowerCase();
  const label = FIELD_LABELS[key] ?? 'input';

  if (key === 'email') return 'Please enter a valid email address.';
  if (key === 'password' && first.code === 'too_small') {
    return 'Password must be at least 8 characters.';
  }
  if (key === 'pin') return 'Please enter a 4 to 12 digit PIN.';
  if (key === 'code') return 'Please enter the 6-digit verification code.';

  if (first.code === 'too_small') return `Please enter a valid ${label}.`;
  if (first.code === 'too_big') return `The ${label} is too long. Please shorten it and try again.`;
  if (first.code === 'invalid_format' || first.code === 'invalid_value') {
    return `Please provide a valid ${label}.`;
  }

  return 'Please check the highlighted details and try again.';
}

export function validationErrorResponse(c: Context, error: z.ZodError) {
  return c.json(
    {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: formatValidationError(error),
      },
    },
    400,
  );
}

export function sanitizeUserErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 220 || trimmed.includes('\n') || TECHNICAL_PATTERN.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}
