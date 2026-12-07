import type { StudioSession } from '../../shared/types/studio.ts';

export interface SaasPlan {
  id: string;
  slug: string;
  name: string;
  description: string;
  billing_period: 'trial' | 'day' | 'month' | 'year';
  duration_days: number;
  price_paise: number;
  price_inr: number;
  currency: string;
  event_limit: number;
  storage_limit_bytes: number;
  media_limit: number;
  features: string[];
  is_trial: boolean;
  trial_days: number;
}

export interface StudioEntitlement {
  subscription: {
    id: string;
    plan_id: string;
    status: string;
    is_trial: boolean;
    started_at: string;
    current_period_start: string;
    current_period_end: string;
    trial_ends_at: string | null;
    cancelled_at: string | null;
  } | null;
  plan: SaasPlan | null;
  plan_key?: 'free_trial' | 'mini' | 'standard' | 'premium' | null;
  album_retention_days?: number;
  pending_request?: {
    id: string;
    plan_id: string;
    plan_name: string | null;
    plan_slug: string | null;
    expected_amount_paise: number;
    status: string;
    created_at: string;
  } | null;
  usage: {
    events_total: number;
    events_active: number;
    media_count: number;
    storage_bytes: number;
  };
  can_create_event: boolean;
  can_upload: boolean;
  block_reason: string | null;
  history: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    to_plan_name?: string | null;
    reason: string | null;
    created_at: string;
  }>;
}

export interface UpiPaymentDetails {
  id: string;
  payment_ref: string;
  plan_id: string;
  request_type: string;
  base_amount_paise: number;
  discount_paise: number;
  expected_amount_paise: number;
  amount_inr: number;
  base_amount_inr: number;
  discount_inr: number;
  currency: string;
  payee_upi_id: string;
  payee_name: string;
  upi_uri: string;
  status: string;
  submitted_utr: string | null;
  payer_note: string | null;
  rejection_reason: string | null;
  expires_at: string;
  created_at: string;
  plan: SaasPlan | null;
  payment_instructions: string;
  qr_data_url: string;
  invoice_id: string | null;
  invoice_number: string | null;
}

export interface EventMemberDto {
  id: string;
  photographer_id: string;
  role: string;
  display_name: string;
  email: string;
  created_at: string;
}

function authHeaders(session?: StudioSession | null): Record<string, string> {
  return session?.token && session.token !== 'cookie-session'
    ? { authorization: `Bearer ${session.token}` }
    : {};
}

async function readJson<T>(res: Response, fallback: string): Promise<T> {
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error?.message ?? fallback);
  }
  return json.data as T;
}

export async function fetchPublicPlans(): Promise<SaasPlan[]> {
  const res = await fetch('/api/v1/plans');
  const data = await readJson<{ items: SaasPlan[] }>(res, 'Failed to load plans');
  return data.items;
}

export function broadcastSubscriptionSync(): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('fluxget-subscription-sync');
      ch.postMessage({ type: 'updated', at: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore unsupported browser environments
  }
}

export async function fetchEntitlement(session: StudioSession): Promise<StudioEntitlement | null> {
  const res = await fetch('/api/v1/billing/subscription', {
    headers: authHeaders(session),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: StudioEntitlement } | null;
  return json?.ok ? (json.data ?? null) : null;
}

export async function startFreeTrial(session: StudioSession): Promise<StudioEntitlement> {
  const res = await fetch('/api/v1/billing/trial/start', {
    method: 'POST',
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  return readJson<StudioEntitlement>(res, 'Could not start free trial');
}

export async function submitPlanRequest(
  session: StudioSession,
  planId: string,
  note?: string,
): Promise<StudioEntitlement> {
  const res = await fetch('/api/v1/billing/plan-requests', {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ plan_id: planId, note }),
  });
  const data = await readJson<{ entitlement: StudioEntitlement }>(
    res,
    'Could not submit plan request. Please try again.',
  );
  return data.entitlement;
}

export async function cancelCurrentSubscription(session: StudioSession): Promise<StudioEntitlement> {
  const res = await fetch('/api/v1/billing/cancel', {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ reason: 'Cancelled from studio' }),
  });
  return readJson<StudioEntitlement>(res, 'Could not cancel subscription');
}

export async function validateCoupon(session: StudioSession, code: string, planId: string) {
  const res = await fetch('/api/v1/billing/coupons/validate', {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ code, plan_id: planId }),
  });
  return readJson<{ code: string; discount_paise: number; final_amount_paise: number; final_amount_inr: number }>(
    res,
    'Coupon invalid',
  );
}

export async function createUpiPaymentRequest(
  session: StudioSession,
  input: { plan_id: string; coupon_code?: string; request_type?: 'new' | 'renewal' | 'upgrade' },
): Promise<UpiPaymentDetails> {
  const res = await fetch('/api/v1/payments/requests', {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(input),
  });
  return readJson<UpiPaymentDetails>(res, 'Failed to create UPI payment request');
}

export async function fetchUpiPayment(session: StudioSession, paymentId: string): Promise<UpiPaymentDetails> {
  const res = await fetch(`/api/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  return readJson<UpiPaymentDetails>(res, 'Failed to load payment');
}

export async function listMyPayments(session: StudioSession) {
  const res = await fetch('/api/v1/payments', {
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  const data = await readJson<{ items: UpiPaymentDetails[] }>(res, 'Failed to load payment history');
  return data.items;
}

export async function submitPaymentUtr(
  session: StudioSession,
  paymentId: string,
  input: { utr: string; payer_note?: string; evidence_filename?: string; evidence_base64?: string },
): Promise<UpiPaymentDetails> {
  const res = await fetch(`/api/v1/payments/${encodeURIComponent(paymentId)}/submit-utr`, {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(input),
  });
  return readJson<UpiPaymentDetails>(res, 'UTR submission failed');
}

export async function downloadCustomerInvoicePdf(session: StudioSession, invoiceId: string, filename: string) {
  const res = await fetch(`/api/v1/billing/invoices/${encodeURIComponent(invoiceId)}/pdf`, {
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('Invoice download failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function fetchEventMembers(session: StudioSession, eventId: string): Promise<EventMemberDto[]> {
  const res = await fetch(`/api/albums/${encodeURIComponent(eventId)}/members`, {
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: { items?: EventMemberDto[] } } | null;
  return json?.data?.items ?? [];
}

export async function addEventMember(session: StudioSession, eventId: string, email: string) {
  const res = await fetch(`/api/albums/${encodeURIComponent(eventId)}/members`, {
    method: 'POST',
    headers: { ...authHeaders(session), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ email }),
  });
  return readJson(res, 'Could not add co-photographer');
}

export async function removeEventMember(session: StudioSession, eventId: string, memberPhotographerId: string) {
  const res = await fetch(`/api/albums/${encodeURIComponent(eventId)}/members/${encodeURIComponent(memberPhotographerId)}`, {
    method: 'DELETE',
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  return readJson(res, 'Could not remove co-photographer');
}

export async function retryMediaAsset(session: StudioSession, eventId: string, photoId: string) {
  const res = await fetch(`/api/albums/${encodeURIComponent(eventId)}/media/${encodeURIComponent(photoId)}/retry`, {
    method: 'POST',
    headers: authHeaders(session),
    credentials: 'same-origin',
  });
  return readJson(res, 'Could not retry media asset');
}
