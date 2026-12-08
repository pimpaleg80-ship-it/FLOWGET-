import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';

export type AdminSectionId =
  | 'overview'
  | 'revenue'
  | 'payments'
  | 'payment-reconciliation'
  | 'subscriptions'
  | 'plans'
  | 'customers'
  | 'album-expiry'
  | 'storage'
  | 'coupons'
  | 'invoices'
  | 'refunds'
  | 'payment-settings'
  | 'audit-logs';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
    },
    credentials: 'include',
  });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(toFriendlyErrorMessage(json?.error?.message, 'Unable to complete this admin action. Please try again.'));
  }
  return json.data as T;
}

export const saasAdminApi = {
  getOverview: () => req<Record<string, unknown>>('/api/v1/admin/overview'),
  getRevenue: () => req<Record<string, unknown>>('/api/v1/admin/revenue'),
  getPayments: (status?: string) =>
    req<{ items: Array<Record<string, unknown>> }>(`/api/v1/admin/payments${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  approvePayment: (paymentId: string, body: { bank_transaction_id?: string; bank_reference?: string; note?: string }) =>
    req(`/api/v1/admin/payments/${encodeURIComponent(paymentId)}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  rejectPayment: (paymentId: string, reason: string) =>
    req(`/api/v1/admin/payments/${encodeURIComponent(paymentId)}/reject`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    }),
  getReconciliation: () => req<{ items: Array<Record<string, unknown>>; batches: Array<Record<string, unknown>> }>('/api/v1/admin/reconciliation/transactions'),
  addManualTxn: (body: {
    bank_reference: string;
    utr?: string;
    amount_paise: number;
    txn_date: string;
    payer_name?: string;
    narration?: string;
  }) =>
    req('/api/v1/admin/reconciliation/manual', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  previewCsv: (csv_text: string) =>
    req<{ headers: string[]; mapping: Record<string, string>; total_rows: number; preview_rows: Array<Record<string, unknown>> }>(
      '/api/v1/admin/reconciliation/csv/preview',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv_text }) },
    ),
  importCsv: (filename: string, csv_text: string, mapping: Record<string, string>) =>
    req('/api/v1/admin/reconciliation/csv/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename, csv_text, mapping }),
    }),
  getSubscriptions: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/subscriptions'),
  getPlans: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/plans'),
  createPlan: (body: {
    slug: string;
    name: string;
    description?: string;
    billing_period: 'day' | 'month' | 'year';
    duration_days: number;
    price_paise: number;
    event_limit: number;
    storage_limit_bytes: number;
    media_limit: number;
    is_active?: boolean;
  }) =>
    req<{ plan: Record<string, unknown> }>('/api/v1/admin/plans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updatePlan: (planId: string, patch: Record<string, unknown>) =>
    req(`/api/v1/admin/plans/${encodeURIComponent(planId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  getCustomers: (q = '', filter = 'all', limit = 50, offset = 0) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (filter && filter !== 'all') params.set('filter', filter);
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    return req<{ items: Array<Record<string, unknown>>; total?: number }>(`/api/v1/admin/customers?${params.toString()}`);
  },
  createUser: (body: {
    email: string;
    full_name: string;
    password: string;
    activate_immediately?: boolean;
    plan_id?: string;
  }) =>
    req<{ photographer_id: string; email: string }>('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, activate_immediately: body.activate_immediately ?? true }),
    }),
  assignCustomerPlan: (photographerId: string, plan_id: string, reason?: string) =>
    req(`/api/v1/admin/customers/${encodeURIComponent(photographerId)}/plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id, reason }),
    }),
  activateCustomerPlan: (
    photographerId: string,
    body: {
      plan_id: string;
      amount_inr: number;
      payment_method: 'UPI' | 'Bank Transfer' | 'Cash' | 'Other';
      transaction_ref?: string;
      payment_date: string;
      admin_note?: string;
      override_reason?: string;
      request_id?: string;
      mode: 'payment_received' | 'verify_and_activate';
    },
  ) =>
    req(`/api/v1/admin/customers/${encodeURIComponent(photographerId)}/activate-plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  cancelCustomerSubscription: (photographerId: string, reason?: string) =>
    req(`/api/v1/admin/customers/${encodeURIComponent(photographerId)}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    }),
  getCustomerDetail: (id: string) => req<Record<string, unknown>>(`/api/v1/admin/customers/${encodeURIComponent(id)}`),
  setCustomerStatus: (id: string, status: 'active' | 'suspended', reason?: string) =>
    req(`/api/v1/admin/customers/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status, reason }),
    }),
  deleteCustomer: (id: string) =>
    req(`/api/v1/admin/customers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getStorage: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/storage'),
  getCoupons: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/coupons'),
  createCoupon: (body: Record<string, unknown>) =>
    req('/api/v1/admin/coupons', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  toggleCoupon: (id: string, is_active: boolean) =>
    req(`/api/v1/admin/coupons/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active }),
    }),
  getInvoices: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/invoices'),
  createManualInvoice: (body: {
    photographer_id: string;
    plan_name: string;
    description?: string;
    duration_label?: string;
    amount_inr: number;
    discount_inr?: number;
    status: 'PAID' | 'PENDING';
    due_date?: string;
    customer_address?: string;
    payment_reference?: string;
    upi_id?: string;
  }) =>
    req<{ invoice: Record<string, unknown> }>('/api/v1/admin/invoices/manual', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  downloadInvoicePdf: async (invoiceId: string, invoiceNumber: string) => {
    const res = await fetch(`/api/v1/admin/invoices/${encodeURIComponent(invoiceId)}/pdf`, {
      credentials: 'include',
    });
    if (!res.ok) throw new Error('Invoice download failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoiceNumber}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  },
  deleteInvoice: (invoiceId: string) =>
    req<{ deleted: boolean; id: string }>(`/api/v1/admin/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'DELETE',
    }),
  getRefunds: () => req<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/refunds'),
  createRefund: (payment_request_id: string, reason: string) =>
    req('/api/v1/admin/refunds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payment_request_id, reason }),
    }),
  confirmRefund: (refundId: string, bank_transfer_ref: string, refund_date: string) =>
    req(`/api/v1/admin/refunds/${encodeURIComponent(refundId)}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bank_transfer_ref, refund_date }),
    }),
  getPaymentSettings: () => req<Record<string, unknown>>('/api/v1/admin/payment-settings'),
  updatePaymentSettings: (body: Record<string, unknown>) =>
    req<Record<string, unknown>>('/api/v1/admin/payment-settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  getAuditLogs: () => req<{ admin_logs: Array<Record<string, unknown>>; payment_logs: Array<Record<string, unknown>> }>('/api/v1/admin/audit-logs'),
  getAlbumExpiryOverview: () =>
    req<{
      total_active: number;
      expiring_soon: number;
      expired_albums: number;
      awaiting_cleanup: number;
      cleaned_completed: number;
      cleanup_failed: number;
    }>('/api/v1/admin/album-expiry/overview'),
  getAlbumExpiryAlbums: (params: {
    tab?: string;
    plan?: string;
    status?: string;
    photographer_id?: string;
    date_from?: string;
    date_to?: string;
    q?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    if (params.tab) qs.set('tab', params.tab);
    return req<{
      items: Array<AlbumExpiryItem>;
      total: number;
      page: number;
      limit: number;
      total_pages: number;
      photographers: Array<{ id: string; display_name: string; email: string }>;
    }>(`/api/v1/admin/album-expiry/albums?${qs.toString()}`);
  },
  getAlbumExpiryHistory: (params: { q?: string; status?: string; plan?: string; page?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    return req<{
      items: Array<CleanupHistoryItem>;
      total: number;
      page: number;
      limit: number;
      total_pages: number;
    }>(`/api/v1/admin/album-expiry/history?${qs.toString()}`);
  },
  deleteAlbumFromFluxget: (
    albumId: string,
    body: { confirm: true; override_active?: boolean; override_reason?: string; retry_job_id?: string },
  ) =>
    req<{
      already_deleted: boolean;
      album_id: string;
      album_name?: string;
      total_records_removed: number;
      drive_preserved: boolean;
    }>(`/api/v1/admin/album-expiry/albums/${encodeURIComponent(albumId)}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  retryAlbumCleanup: (albumId: string, retry_job_id?: string) =>
    req<{ already_deleted: boolean; total_records_removed: number; drive_preserved: boolean }>(
      `/api/v1/admin/album-expiry/albums/${encodeURIComponent(albumId)}/retry`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true, ...(retry_job_id ? { retry_job_id } : {}) }),
      },
    ),
};

export interface AlbumExpiryItem {
  id: string;
  name: string;
  photographer_id: string;
  photographer_name: string;
  photographer_email: string;
  plan_slug: string | null;
  plan_name: string;
  retention_days: number;
  created_at: string;
  published_at: string | null;
  expiry_at: string;
  days_remaining: number;
  days_overdue: number;
  is_expired: boolean;
  photo_count: number;
  total_bytes: number;
  status: string;
  cleanup_status: string;
  expiry_status: 'active' | 'expiring_soon' | 'expired' | 'cleanup_in_progress' | 'cleanup_completed' | 'cleanup_failed';
  expiry_status_label: string;
  has_drive_folder: boolean;
  last_cleanup_error: string | null;
  failed_job_id: string | null;
}

export interface CleanupHistoryItem {
  id: string;
  event_id: string;
  album_name: string;
  photographer_id: string;
  photographer_name: string;
  photographer_email: string;
  plan_name: string;
  plan_slug: string | null;
  retention_days: number;
  expiry_at: string | null;
  cleanup_date: string;
  admin_email: string | null;
  status: string;
  status_label: string;
  total_records_removed: number;
  drive_preserved: boolean;
  has_drive_folder: boolean;
  last_error: string | null;
  can_retry: boolean;
  override_reason: string | null;
}
