import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateAdmin, authenticateSuperAdmin } from '../middleware/auth.ts';
import { CouponsService } from '../services/billing/coupons.service.ts';
import { InvoiceService } from '../services/billing/invoice.service.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';
import { AdminAlbumExpiryService } from '../services/admin/album-expiry.service.ts';
import { ReconciliationService } from '../services/payments/reconciliation.service.ts';
import {
  buildUpiPaymentUri,
  PERSONAL_UPI_BANK_WARNING,
  renderQrDataUrl,
  UpiPaymentService,
} from '../services/payments/upi.service.ts';
import { sanitizeUserErrorMessage, validationErrorResponse } from './http-errors.ts';

function handleErr(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json(
      { ok: false, error: { code: err.code, message: err.message } },
      err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503,
    );
  }
  throw err;
}

const upiSettingsSchema = z.object({
  upi_id: z.string().max(256).optional(),
  payee_name: z.string().min(1).max(80).optional(),
  business_name: z.string().min(1).max(120).optional(),
  business_address: z.string().max(250).optional(),
  tax_label: z.string().max(120).optional(),
  payment_instructions: z.string().max(600).optional(),
  payments_enabled: z.boolean().optional(),
  bank_terms_acknowledged: z.boolean().optional(),
});

const createPlanSchema = z.object({
  slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(80),
  description: z.string().max(400).optional(),
  billing_period: z.enum(['day', 'month', 'year']),
  duration_days: z.number().int().min(1).max(3650),
  price_paise: z.number().int().min(0).max(50_000_000),
  event_limit: z.number().int().min(1).max(10_000),
  storage_limit_bytes: z.number().int().min(1_048_576),
  media_limit: z.number().int().min(1).max(10_000_000),
  is_active: z.boolean().optional(),
});

const assignPlanSchema = z.object({
  plan_id: z.string().min(1),
  reason: z.string().max(300).optional(),
});

const activatePlanSchema = z.object({
  plan_id: z.string().min(1),
  amount_inr: z.number().min(0),
  payment_method: z.enum(['UPI', 'Bank Transfer', 'Cash', 'Other']),
  transaction_ref: z.string().max(120).optional(),
  payment_date: z.string().min(4).max(40),
  admin_note: z.string().max(400).optional(),
  override_reason: z.string().max(300).optional(),
  request_id: z.string().uuid().optional(),
  mode: z.enum(['payment_received', 'verify_and_activate']),
});

const customerStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().max(300).optional(),
});

const updatePlanSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  price_paise: z.number().int().min(0).optional(),
  duration_days: z.number().int().positive().max(3650).optional(),
  event_limit: z.number().int().positive().max(10000).optional(),
  storage_limit_bytes: z.number().int().positive().optional(),
  media_limit: z.number().int().positive().optional(),
  trial_days: z.number().int().min(0).max(90).optional(),
  is_active: z.boolean().optional(),
  features: z.array(z.string().min(1).max(120)).optional(),
});

const couponSchema = z.object({
  code: z.string().min(3).max(32),
  description: z.string().max(200).optional(),
  discount_type: z.enum(['percent', 'fixed_paise']),
  discount_value: z.number().int().positive(),
  max_discount_paise: z.number().int().positive().nullable().optional(),
  plan_id: z.string().uuid().nullable().optional(),
  max_redemptions: z.number().int().positive().nullable().optional(),
  per_customer_limit: z.number().int().positive().optional(),
  expires_at: z.string().datetime().nullable().optional(),
  is_active: z.boolean().optional(),
});

const approvePaymentSchema = z.object({
  bank_transaction_id: z.string().uuid().optional(),
  bank_reference: z.string().min(4).max(80).optional(),
  note: z.string().max(300).optional(),
});

const rejectPaymentSchema = z.object({
  reason: z.string().min(2).max(300),
});

const manualBankSchema = z.object({
  bank_reference: z.string().min(4).max(80),
  utr: z.string().min(6).max(32).optional(),
  amount_paise: z.number().int().positive(),
  txn_date: z.string().min(8).max(32),
  payer_name: z.string().max(120).optional(),
  payer_vpa: z.string().max(120).optional(),
  narration: z.string().max(300).optional(),
});

const csvPreviewSchema = z.object({
  csv_text: z.string().min(5),
  mapping: z
    .object({
      reference: z.string().optional(),
      utr: z.string().optional(),
      amount: z.string().optional(),
      date: z.string().optional(),
      payer_name: z.string().optional(),
      payer_vpa: z.string().optional(),
      narration: z.string().optional(),
    })
    .optional(),
});

const csvImportSchema = z.object({
  filename: z.string().min(1).max(160),
  csv_text: z.string().min(5),
  mapping: z.object({
    reference: z.string().min(1),
    utr: z.string().optional(),
    amount: z.string().min(1),
    date: z.string().min(1),
    payer_name: z.string().optional(),
    payer_vpa: z.string().optional(),
    narration: z.string().optional(),
  }),
});

const deleteExpiredAlbumSchema = z.object({
  confirm: z.literal(true),
  override_active: z.boolean().optional(),
  override_reason: z.string().max(300).optional(),
  retry_job_id: z.string().uuid().optional(),
});

export function attachAdminSaasRoutes(app: Hono, appCtx: AppContext): void {
  const plans = new PlansService(appCtx);
  const coupons = new CouponsService(appCtx);
  const upi = new UpiPaymentService(appCtx);
  const invoices = new InvoiceService(appCtx);
  const recon = new ReconciliationService(appCtx);
  const albumExpiry = new AdminAlbumExpiryService(appCtx);

  app.get('/overview', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const soonIso = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const nowIso = new Date().toISOString();
    const [
      customersRow,
      activeCustomersRow,
      activeSubRow,
      trialSubRow,
      expiredSubRow,
      miniSubRow,
      standardSubRow,
      premiumSubRow,
      expiringSoonRow,
      eventsRow,
      mediaRow,
      pendingPayRow,
      verifiedPayRow,
      pendingRefundRow,
      recentAudit,
    ] = await Promise.all([
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM photographers`),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM photographers WHERE status = 'active'`),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE status = 'ACTIVE'`),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE status = 'TRIAL'`),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE status = 'EXPIRED'`),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.status = 'ACTIVE' AND pl.slug = 'mini-monthly'`,
      ),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.status = 'ACTIVE' AND pl.slug = 'standard-monthly'`,
      ),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.status = 'ACTIVE' AND pl.slug = 'premium-monthly'`,
      ),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM subscriptions WHERE status IN ('ACTIVE', 'TRIAL') AND current_period_end > $1 AND current_period_end <= $2`,
        [nowIso, soonIso],
      ),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM events WHERE deleted_at IS NULL`),
      appCtx.db.get<{ cnt: number; bytes: number }>(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS bytes FROM photo_assets WHERE deleted_at IS NULL`,
      ),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM payment_requests WHERE status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')`,
      ),
      appCtx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM payment_requests WHERE status IN ('VERIFIED', 'PAID', 'REFUND_PENDING', 'REFUNDED')`,
      ),
      appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM refunds WHERE status = 'REFUND_PENDING'`),
      appCtx.db.query(
        `SELECT al.*, pr.email AS actor_email
         FROM audit_logs al
         LEFT JOIN profiles pr ON pr.id = al.actor_profile_id
         ORDER BY al.created_at DESC LIMIT 12`,
      ),
    ]);

    return c.json({
      ok: true,
      data: {
        registered_customers: Number(customersRow?.cnt ?? 0),
        total_active_customers: Number(activeCustomersRow?.cnt ?? 0),
        active_subscriptions: Number(activeSubRow?.cnt ?? 0),
        active_trials: Number(trialSubRow?.cnt ?? 0),
        expired_subscriptions: Number(expiredSubRow?.cnt ?? 0),
        mini_subscribers: Number(miniSubRow?.cnt ?? 0),
        standard_subscribers: Number(standardSubRow?.cnt ?? 0),
        premium_subscribers: Number(premiumSubRow?.cnt ?? 0),
        expiring_soon: Number(expiringSoonRow?.cnt ?? 0),
        total_events: Number(eventsRow?.cnt ?? 0),
        total_photographs: Number(mediaRow?.cnt ?? 0),
        total_storage_bytes: Number(mediaRow?.bytes ?? 0),
        pending_payment_verifications: Number(pendingPayRow?.cnt ?? 0),
        pending_plan_requests: Number(pendingPayRow?.cnt ?? 0),
        verified_payments: Number(verifiedPayRow?.cnt ?? 0),
        refunds_pending: Number(pendingRefundRow?.cnt ?? 0),
        recent_activities: recentAudit,
      },
    });
  });

  app.get('/revenue', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    // Strictly count ONLY verified/paid live payment_requests (NEVER pending, rejected, unverified, or demo_transactions).
    const [grossRow, refundedRow, pendingRow, rejectedRow, subsByStatus, activePlansRows, monthlyRows, byPlanRows, trialsTotal, trialConverted] =
      await Promise.all([
        appCtx.db.get<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(expected_amount_paise), 0) AS total, COUNT(*) AS cnt
           FROM payment_requests WHERE status IN ('PAID', 'VERIFIED', 'REFUND_PENDING', 'REFUNDED')`,
        ),
        appCtx.db.get<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(amount_paise), 0) AS total, COUNT(*) AS cnt FROM refunds WHERE status = 'REFUNDED'`,
        ),
        appCtx.db.get<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(expected_amount_paise), 0) AS total, COUNT(*) AS cnt
           FROM payment_requests WHERE status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')`,
        ),
        appCtx.db.get<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(expected_amount_paise), 0) AS total, COUNT(*) AS cnt
           FROM payment_requests WHERE status = 'REJECTED'`,
        ),
        appCtx.db.query<{ status: string; cnt: number }>(`SELECT status, COUNT(*) AS cnt FROM subscriptions GROUP BY status`),
        appCtx.db.query<{ billing_period: string; price_paise: number }>(
          `SELECT pl.billing_period, pl.price_paise
           FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id
           WHERE s.status = 'ACTIVE' AND pl.price_paise > 0`,
        ),
        appCtx.db.query<{ month: string; gross_paise: number; count: number }>(
          `SELECT SUBSTR(CAST(paid_at AS TEXT), 1, 7) AS month, COALESCE(SUM(expected_amount_paise), 0) AS gross_paise, COUNT(*) AS count
           FROM payment_requests
           WHERE status IN ('PAID', 'REFUND_PENDING', 'REFUNDED') AND paid_at IS NOT NULL
           GROUP BY SUBSTR(CAST(paid_at AS TEXT), 1, 7)
           ORDER BY month DESC LIMIT 12`,
        ),
        appCtx.db.query<{ plan_id: string; plan_name: string; gross_paise: number; count: number }>(
          `SELECT pl.id AS plan_id, pl.name AS plan_name, COALESCE(SUM(pr.expected_amount_paise), 0) AS gross_paise, COUNT(*) AS count
           FROM payment_requests pr
           JOIN plans pl ON pl.id = pr.plan_id
           WHERE pr.status IN ('PAID', 'REFUND_PENDING', 'REFUNDED')
           GROUP BY pl.id, pl.name
           ORDER BY gross_paise DESC`,
        ),
        appCtx.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE is_trial = $1`, [
          appCtx.db.dialect === 'postgres' ? true : 1,
        ]),
        appCtx.db.get<{ cnt: number }>(
          `SELECT COUNT(DISTINCT photographer_id) AS cnt
           FROM payment_requests
           WHERE status IN ('PAID', 'REFUND_PENDING', 'REFUNDED')
             AND photographer_id IN (SELECT photographer_id FROM subscriptions WHERE is_trial = $1)`,
          [appCtx.db.dialect === 'postgres' ? true : 1],
        ),
      ]);

    const grossPaise = Number(grossRow?.total ?? 0);
    const refundedPaise = Number(refundedRow?.total ?? 0);
    const netPaise = Math.max(0, grossPaise - refundedPaise);

    // Estimated recurring revenue derived only from ACTIVE paid recurring plans (clearly separate from collected cash)
    let estimatedMrrPaise = 0;
    for (const s of activePlansRows) {
      if (s.billing_period === 'month') estimatedMrrPaise += Number(s.price_paise);
      else if (s.billing_period === 'year') estimatedMrrPaise += Math.round(Number(s.price_paise) / 12);
    }

    const statusCounts: Record<string, number> = {};
    for (const r of subsByStatus) statusCounts[r.status] = Number(r.cnt);
    const totalTrials = Number(trialsTotal?.cnt ?? 0);
    const convertedTrials = Number(trialConverted?.cnt ?? 0);

    return c.json({
      ok: true,
      data: {
        collected: {
          gross_verified_revenue_paise: grossPaise,
          completed_refunds_paise: refundedPaise,
          net_collected_revenue_paise: netPaise,
          verified_payments_count: Number(grossRow?.cnt ?? 0),
          note: 'Includes ONLY bank-verified paid live transactions; excludes pending, rejected, and DEMO transactions.',
        },
        recurring_estimate: {
          estimated_mrr_paise: estimatedMrrPaise,
          estimated_arr_paise: estimatedMrrPaise * 12,
          note: 'Projected from currently ACTIVE monthly/yearly subscriptions (manual renewals only).',
        },
        pipeline: {
          pending_verification_paise: Number(pendingRow?.total ?? 0),
          pending_verification_count: Number(pendingRow?.cnt ?? 0),
          rejected_paise: Number(rejectedRow?.total ?? 0),
          rejected_count: Number(rejectedRow?.cnt ?? 0),
        },
        subscriptions: {
          active: statusCounts.ACTIVE ?? 0,
          trial: statusCounts.TRIAL ?? 0,
          expired: statusCounts.EXPIRED ?? 0,
          cancelled: statusCounts.CANCELLED ?? 0,
          suspended: statusCounts.SUSPENDED ?? 0,
          trial_conversions: convertedTrials,
          trial_conversion_rate: totalTrials > 0 ? Number((convertedTrials / totalTrials).toFixed(4)) : 0,
        },
        revenue_by_plan: byPlanRows,
        revenue_by_month: monthlyRows,
      },
    });
  });

  app.get('/plans', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    return c.json({ ok: true, data: { items: await plans.listPlans(true) } });
  });

  app.post('/plans', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = createPlanSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const created = await plans.createPlan(parsed.data);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.plan.create',
        resourceType: 'plan',
        resourceId: created.id,
        metadata: { slug: created.slug, price_paise: created.price_paise },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { plan: created } }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.patch('/plans/:planId', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = updatePlanSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    const updated = await plans.updatePlan(c.req.param('planId'), parsed.data);
    if (!updated) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Plan not found' } }, 404);
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: 'admin.plan.update',
      resourceType: 'plan',
      resourceId: updated.id,
      metadata: parsed.data as Record<string, unknown>,
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { plan: updated } });
  });

  app.get('/subscriptions', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)));
    const items = await appCtx.db.query(
      `SELECT s.*, pl.name AS plan_name, pl.slug AS plan_slug, pl.price_paise, ph.display_name, pr.email
       FROM subscriptions s
       JOIN plans pl ON pl.id = s.plan_id
       JOIN photographers ph ON ph.id = s.photographer_id
       JOIN profiles pr ON pr.id = ph.profile_id
       ORDER BY s.created_at DESC LIMIT $1`,
      [limit],
    );
    return c.json({ ok: true, data: { items } });
  });

  app.get('/customers', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const filter = (c.req.query('filter') ?? 'all').trim().toLowerCase();
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)));
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0));

    const where = q
      ? `WHERE LOWER(pr.email) LIKE $1 OR LOWER(ph.display_name) LIKE $1 OR LOWER(COALESCE(pr.full_name, '')) LIKE $1`
      : '';
    const params = q ? [`%${q}%`] : [];
    const rows = await appCtx.db.query<Record<string, unknown>>(
      `SELECT ph.id, ph.profile_id, pr.email, pr.full_name, ph.display_name, ph.status, ph.created_at, ph.updated_at,
              gdc.status AS drive_status, gdc.google_account_email,
              (SELECT COUNT(*) FROM events e WHERE e.photographer_id = ph.id AND e.deleted_at IS NULL) AS event_count,
              (SELECT COUNT(*) FROM photo_assets pa WHERE pa.photographer_id = ph.id AND pa.deleted_at IS NULL) AS photo_count,
              (SELECT COALESCE(SUM(pa.byte_size), 0) FROM photo_assets pa WHERE pa.photographer_id = ph.id AND pa.deleted_at IS NULL) AS storage_bytes,
              (SELECT s.status FROM subscriptions s WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS subscription_status,
              (SELECT s.is_trial FROM subscriptions s WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS is_trial,
              (SELECT s.trial_ends_at FROM subscriptions s WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS trial_ends_at,
              (SELECT s.current_period_end FROM subscriptions s WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS current_period_end,
              (SELECT pl.name FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS plan_name,
              (SELECT pl.slug FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id WHERE s.photographer_id = ph.id ORDER BY CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1) AS plan_slug,
              (SELECT prq.status FROM payment_requests prq WHERE prq.photographer_id = ph.id AND prq.status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW') ORDER BY prq.created_at DESC LIMIT 1) AS pending_request_status
       FROM photographers ph
       JOIN profiles pr ON pr.id = ph.profile_id
       LEFT JOIN google_drive_connections gdc ON gdc.photographer_id = ph.id
       ${where}
       ORDER BY ph.created_at DESC`,
      params,
    );

    const nowMs = Date.now();
    const soonMs = nowMs + 5 * 86_400_000;
    const filtered = rows.filter((r) => {
      const subSt = String(r.subscription_status ?? '');
      const slug = String(r.plan_slug ?? '');
      const isTrial = Boolean(r.is_trial);
      const endMs = r.current_period_end ? Date.parse(String(r.current_period_end)) : NaN;
      if (filter === 'trial_active') return subSt === 'TRIAL' && (!Number.isFinite(endMs) || endMs > nowMs);
      if (filter === 'trial_expired') return (subSt === 'EXPIRED' && isTrial) || (subSt === 'TRIAL' && Number.isFinite(endMs) && endMs <= nowMs);
      if (filter === 'mini') return slug === 'mini-monthly' && subSt === 'ACTIVE';
      if (filter === 'standard') return slug === 'standard-monthly' && subSt === 'ACTIVE';
      if (filter === 'premium') return slug === 'premium-monthly' && subSt === 'ACTIVE';
      if (filter === 'payment_pending') return Boolean(r.pending_request_status);
      if (filter === 'expiring_soon') return (subSt === 'ACTIVE' || subSt === 'TRIAL') && Number.isFinite(endMs) && endMs > nowMs && endMs <= soonMs;
      if (filter === 'inactive') return String(r.status) !== 'active' || subSt === 'EXPIRED' || subSt === 'CANCELLED';
      return true;
    });

    return c.json({
      ok: true,
      data: {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
      },
    });
  });

  app.get('/customers/:photographerId', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const phId = c.req.param('photographerId');
    const customer = await appCtx.db.get(
      `SELECT ph.*, pr.email, pr.full_name, gdc.status AS drive_status, gdc.google_account_email
       FROM photographers ph
       JOIN profiles pr ON pr.id = ph.profile_id
       LEFT JOIN google_drive_connections gdc ON gdc.photographer_id = ph.id
       WHERE ph.id = $1`,
      [phId],
    );
    if (!customer) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } }, 404);
    const [entitlement, paymentHistory, invoiceList, activity] = await Promise.all([
      plans.getEntitlement(phId),
      upi.listCustomerPayments(phId),
      invoices.listCustomerInvoices(phId),
      appCtx.db.query(`SELECT * FROM audit_logs WHERE resource_id = $1 ORDER BY created_at DESC LIMIT 20`, [phId]),
    ]);
    return c.json({
      ok: true,
      data: { customer, entitlement, payments: paymentHistory, invoices: invoiceList, activity },
    });
  });

  app.post('/customers/:photographerId/plan', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = assignPlanSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const entitlement = await plans.assignPlanToPhotographer({
        photographerId: c.req.param('photographerId'),
        planId: parsed.data.plan_id,
        actorProfileId: actor.profileId,
        reason: parsed.data.reason,
      });
      let invoice = null;
      if (entitlement.plan && !entitlement.plan.is_trial && entitlement.subscription) {
        invoice = await invoices.issueInvoiceForGrant({
          photographerId: c.req.param('photographerId'),
          subscriptionId: entitlement.subscription.id,
          planName: entitlement.plan.name,
          planSlug: entitlement.plan.slug,
          retentionDays: entitlement.album_retention_days,
          amountPaise: entitlement.plan.price_paise,
          billingPeriodStart: entitlement.subscription.current_period_start,
          billingPeriodEnd: entitlement.subscription.current_period_end,
          actorProfileId: actor.profileId,
        });
      }
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.customer.plan.assign',
        resourceType: 'photographer',
        resourceId: c.req.param('photographerId'),
        metadata: { plan_id: parsed.data.plan_id, invoice_id: invoice?.id ?? null },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { entitlement, invoice } });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/customers/:photographerId/activate-plan', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = activatePlanSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Please complete all required payment details.' } }, 400);
    }

    const phId = c.req.param('photographerId');
    const customer = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM photographers WHERE id = $1`,
      [phId],
    );
    if (!customer) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } }, 404);
    }

    const plan = await plans.getPlanById(parsed.data.plan_id);
    if (!plan || plan.is_trial) {
      return c.json({ ok: false, error: { code: 'PLAN_NOT_FOUND', message: 'Please select Mini, Standard, or Premium.' } }, 404);
    }

    const amountPaise = Math.round(parsed.data.amount_inr * 100);
    if (amountPaise !== plan.price_paise && !parsed.data.override_reason?.trim()) {
      return c.json(
        {
          ok: false,
          error: {
            code: 'AMOUNT_MISMATCH',
            message: `Expected ₹${(plan.price_paise / 100).toFixed(0)} for ${plan.name}. Provide an override reason to use a custom amount.`,
          },
        },
        400,
      );
    }

    const now = new Date().toISOString();
    const noteSummary = [
      `Method: ${parsed.data.payment_method}`,
      parsed.data.transaction_ref ? `Ref: ${parsed.data.transaction_ref}` : null,
      `Date: ${parsed.data.payment_date}`,
      parsed.data.override_reason ? `Override: ${parsed.data.override_reason}` : null,
      parsed.data.admin_note ? parsed.data.admin_note : null,
    ]
      .filter(Boolean)
      .join(' | ');

    let paymentId = parsed.data.request_id ?? '';
    let subscriptionResult: { subscriptionId: string; periodStart: string; periodEnd: string } | null = null;

    await appCtx.db.transaction(async (tx) => {
      const targetStatus = parsed.data.mode === 'verify_and_activate' ? 'VERIFIED' : 'UNDER_REVIEW';
      if (paymentId) {
        const existingReq = await tx.get<{ id: string }>(
          `SELECT id FROM payment_requests WHERE id = $1 AND photographer_id = $2`,
          [paymentId, phId],
        );
        if (!existingReq) paymentId = '';
      }

      if (paymentId) {
        await tx.run(
          `UPDATE payment_requests
           SET plan_id = $1, expected_amount_paise = $2, status = $3, submitted_utr = COALESCE($4, submitted_utr),
               payer_note = $5, verified_by = $6, verified_at = $7, updated_at = $8
           WHERE id = $9`,
          [
            plan.id,
            amountPaise,
            targetStatus,
            parsed.data.transaction_ref?.trim() || null,
            noteSummary,
            parsed.data.mode === 'verify_and_activate' ? actor.profileId : null,
            parsed.data.mode === 'verify_and_activate' ? now : null,
            now,
            paymentId,
          ],
        );
      } else {
        paymentId = crypto.randomUUID();
        const payRef = `MAN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const reqExpiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
        await tx.run(
          `INSERT INTO payment_requests
             (id, payment_ref, photographer_id, plan_id, request_type, base_amount_paise, discount_paise,
              expected_amount_paise, currency, payee_upi_id, payee_name, upi_uri, status, submitted_utr, payer_note,
              verified_by, verified_at, expires_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'upgrade', $5, 0, $5, 'INR', $6, 'FLUXGET Manual', 'manual://admin', $7, $8, $9, $10, $11, $12, $13, $13)`,
          [
            paymentId,
            payRef,
            phId,
            plan.id,
            amountPaise,
            parsed.data.payment_method,
            targetStatus,
            parsed.data.transaction_ref?.trim() || null,
            noteSummary,
            parsed.data.mode === 'verify_and_activate' ? actor.profileId : null,
            parsed.data.mode === 'verify_and_activate' ? now : null,
            reqExpiresAt,
            now,
          ],
        );
      }

      if (parsed.data.mode === 'verify_and_activate') {
        subscriptionResult = await plans.activateOrExtendPaidTx(tx, {
          photographerId: phId,
          plan,
          actorProfileId: actor.profileId,
          reason: noteSummary || `Verified ${parsed.data.payment_method} payment`,
          isUpgradeOrChange: true,
        });
        await tx.run(
          `UPDATE payment_requests SET subscription_id = $1, updated_at = $2 WHERE id = $3`,
          [subscriptionResult.subscriptionId, now, paymentId],
        );
        // Mark any other pending request for this customer as cancelled so no stale pending items remain
        await tx.run(
          `UPDATE payment_requests SET status = 'CANCELLED', updated_at = $1
           WHERE photographer_id = $2 AND id != $3 AND status = 'PENDING_PAYMENT'`,
          [now, phId, paymentId],
        );
      }
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: parsed.data.mode === 'verify_and_activate' ? 'admin.payment.verify_and_activate' : 'admin.payment.received',
      resourceType: 'photographer',
      resourceId: phId,
      metadata: { plan_slug: plan.slug, amount_paise: amountPaise, payment_id: paymentId },
      ip: getClientIp(c),
    });

    const entitlement = await plans.getEntitlement(phId);
    let invoice = null;
    if (parsed.data.mode === 'verify_and_activate' && entitlement.subscription && entitlement.plan) {
      invoice = await invoices.issueInvoiceForGrant({
        photographerId: phId,
        paymentRequestId: paymentId,
        subscriptionId: entitlement.subscription.id,
        planName: entitlement.plan.name,
        planSlug: entitlement.plan.slug,
        retentionDays: entitlement.album_retention_days,
        amountPaise,
        billingPeriodStart: entitlement.subscription.current_period_start,
        billingPeriodEnd: entitlement.subscription.current_period_end,
        paymentReference: parsed.data.transaction_ref?.trim() || undefined,
        paymentMethod: parsed.data.payment_method,
        actorProfileId: actor.profileId,
      });
    }
    return c.json({
      ok: true,
      data: {
        activated: parsed.data.mode === 'verify_and_activate',
        payment_id: paymentId,
        subscription: subscriptionResult,
        entitlement,
        invoice,
      },
    });
  });

  app.post('/customers/:photographerId/status', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = customerStatusSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid status' } }, 400);
    }
    const phId = c.req.param('photographerId');
    const row = await appCtx.db.get<{ id: string; profile_id: string }>(
      `SELECT id, profile_id FROM photographers WHERE id = $1`,
      [phId],
    );
    if (!row) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } }, 404);
    if (row.profile_id === actor.profileId) {
      return c.json({ ok: false, error: { code: 'FORBIDDEN', message: 'You cannot suspend your own account' } }, 403);
    }
    const now = new Date().toISOString();
    await appCtx.db.run(
      `UPDATE photographers SET status = $1, suspended_at = $2, updated_at = $3 WHERE id = $4`,
      [parsed.data.status, parsed.data.status === 'suspended' ? now : null, now, phId],
    );
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: parsed.data.status === 'suspended' ? 'admin.customer.suspend' : 'admin.customer.restore',
      resourceType: 'photographer',
      resourceId: phId,
      metadata: { reason: parsed.data.reason ?? '' },
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { photographer_id: phId, status: parsed.data.status } });
  });

  app.post('/customers/:photographerId/cancel', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const phId = c.req.param('photographerId');
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    try {
      await plans.cancelSubscription(phId, actor.profileId, body.reason?.trim() || 'Cancelled by admin');
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.subscription.cancel',
        resourceType: 'photographer',
        resourceId: phId,
        ip: getClientIp(c),
      });
      const entitlement = await plans.getEntitlement(phId);
      return c.json({ ok: true, data: { entitlement } });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.delete('/customers/:photographerId', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const phId = c.req.param('photographerId');
    const row = await appCtx.db.get<{ id: string; profile_id: string; email: string; role: string }>(
      `SELECT ph.id, ph.profile_id, pr.email, pr.role
       FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id
       WHERE ph.id = $1`,
      [phId],
    );
    if (!row) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
    if (row.role === 'admin' || row.profile_id === actor.profileId) {
      return c.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Admin accounts cannot be deleted here' } }, 403);
    }
    try {
      await appCtx.auth.deleteUser?.(row.profile_id);
      await appCtx.db.run(`DELETE FROM profiles WHERE id = $1`, [row.profile_id]);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.customer.delete',
        resourceType: 'photographer',
        resourceId: phId,
        metadata: { email: row.email },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { deleted: true, photographer_id: phId } });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/storage', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await appCtx.db.query(
      `SELECT ph.id, ph.display_name, pr.email, gdc.status AS drive_status, gdc.google_account_email,
              COUNT(pa.id) AS media_count, COALESCE(SUM(pa.byte_size), 0) AS storage_bytes
       FROM photographers ph
       JOIN profiles pr ON pr.id = ph.profile_id
       LEFT JOIN google_drive_connections gdc ON gdc.photographer_id = ph.id
       LEFT JOIN photo_assets pa ON pa.photographer_id = ph.id AND pa.deleted_at IS NULL
       GROUP BY ph.id, ph.display_name, pr.email, gdc.status, gdc.google_account_email
       ORDER BY storage_bytes DESC LIMIT 100`,
    );
    return c.json({ ok: true, data: { items } });
  });

  app.get('/coupons', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    return c.json({ ok: true, data: { items: await coupons.listCoupons() } });
  });

  app.post('/coupons', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = couponSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const created = await coupons.createCoupon(parsed.data);
      return c.json({ ok: true, data: { coupon: created } }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.patch('/coupons/:couponId', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const body = (await c.req.json().catch(() => null)) as { is_active?: boolean } | null;
    if (typeof body?.is_active !== 'boolean') {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'is_active boolean required' } }, 400);
    }
    const updated = await coupons.toggleCoupon(c.req.param('couponId'), body.is_active);
    if (!updated) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Coupon not found' } }, 404);
    return c.json({ ok: true, data: { coupon: updated } });
  });

  app.get('/payments', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const status = c.req.query('status');
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)));
    const items = await appCtx.db.query(
      `SELECT pr.*, pl.name AS plan_name, ph.display_name AS customer_name, u.email AS customer_email,
              inv.id AS invoice_id, inv.invoice_number
       FROM payment_requests pr
       LEFT JOIN plans pl ON pl.id = pr.plan_id
       LEFT JOIN photographers ph ON ph.id = pr.photographer_id
       LEFT JOIN profiles u ON u.id = ph.profile_id
       LEFT JOIN invoices inv ON inv.payment_request_id = pr.id
       ${status ? 'WHERE pr.status = $1' : ''}
       ORDER BY pr.created_at DESC LIMIT ${status ? '$2' : '$1'}`,
      status ? [status, limit] : [limit],
    );
    return c.json({ ok: true, data: { items } });
  });

  app.get('/payments/:paymentId/evidence', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const row = await appCtx.db.get<{ evidence_path: string | null; evidence_filename: string | null }>(
      `SELECT evidence_path, evidence_filename FROM payment_requests WHERE id = $1`,
      [c.req.param('paymentId')],
    );
    if (!row?.evidence_path) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'No uploaded evidence' } }, 404);
    }
    const data = await fs.readFile(row.evidence_path).catch(() => null);
    if (!data) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Evidence file missing' } }, 404);
    const mime = row.evidence_path.endsWith('.png')
      ? 'image/png'
      : row.evidence_path.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': mime, 'cache-control': 'no-store' },
    });
  });

  app.post('/payments/:paymentId/approve', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = approvePaymentSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const res = await recon.approvePaymentAndActivate(actor.profileId, c.req.param('paymentId'), parsed.data);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.payment.approve',
        resourceType: 'payment_request',
        resourceId: res.payment_id,
        metadata: { subscription_id: res.subscription_id, invoice_id: res.invoice_id },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: res });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/payments/:paymentId/reject', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = rejectPaymentSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const res = await recon.rejectPayment(actor.profileId, c.req.param('paymentId'), parsed.data.reason);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.payment.reject',
        resourceType: 'payment_request',
        resourceId: res.payment_id,
        metadata: { reason: res.rejection_reason },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: res });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/reconciliation/transactions', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await recon.listBankTransactions(c.req.query('status'));
    const batches = await appCtx.db.query(`SELECT * FROM bank_import_batches ORDER BY created_at DESC LIMIT 20`);
    return c.json({ ok: true, data: { items, batches } });
  });

  app.post('/reconciliation/manual', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = manualBankSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const txn = await recon.addManualTransaction(actor.profileId, parsed.data);
      return c.json({ ok: true, data: { transaction: txn } }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/reconciliation/csv/preview', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = csvPreviewSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const preview = await recon.previewCsv(parsed.data.csv_text, parsed.data.mapping);
      return c.json({ ok: true, data: preview });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/reconciliation/csv/import', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = csvImportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const result = await recon.importCsvBatch(
        actor.profileId,
        parsed.data.filename,
        parsed.data.csv_text,
        parsed.data.mapping,
      );
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.reconciliation.csv_import',
        resourceType: 'bank_import_batch',
        resourceId: result.batch_id,
        metadata: result,
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: result }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/invoices', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await invoices.listAllInvoices();
    return c.json({ ok: true, data: { items } });
  });

  app.post('/invoices/manual', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const schema = z.object({
      photographer_id: z.string().min(1),
      plan_name: z.string().min(1).max(80),
      description: z.string().max(200).optional(),
      duration_label: z.string().max(60).optional(),
      amount_inr: z.number().min(0).max(1_000_000),
      discount_inr: z.number().min(0).max(1_000_000).optional(),
      status: z.enum(['PAID', 'PENDING']).default('PAID'),
      due_date: z.string().max(40).optional(),
      customer_address: z.string().max(200).optional(),
      payment_reference: z.string().max(80).optional(),
      upi_id: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Please fill in all required invoice fields.' } }, 400);
    }
    try {
      const dueIso = parsed.data.due_date ? new Date(parsed.data.due_date).toISOString() : undefined;
      const invoice = await invoices.issueManualInvoice({
        photographerId: parsed.data.photographer_id,
        planName: parsed.data.plan_name,
        description: parsed.data.description,
        durationLabel: parsed.data.duration_label,
        amountPaise: Math.round(parsed.data.amount_inr * 100),
        discountPaise: parsed.data.discount_inr ? Math.round(parsed.data.discount_inr * 100) : 0,
        status: parsed.data.status,
        billingPeriodEnd: dueIso,
        customerAddress: parsed.data.customer_address,
        paymentReference: parsed.data.payment_reference,
        upiIdOverride: parsed.data.upi_id,
        actorProfileId: actor.profileId,
      });
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.invoice.manual_create',
        resourceType: 'invoice',
        resourceId: invoice.id,
        metadata: { invoice_number: invoice.invoice_number, amount_paise: invoice.amount_paise },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { invoice } }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/invoices/:invoiceId/pdf', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const inv = await invoices.getInvoiceById(c.req.param('invoiceId'));
    if (!inv) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice not found' } }, 404);
    const bytes = await invoices.renderInvoicePdf(inv);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${inv.invoice_number}.pdf"`,
        'cache-control': 'no-store',
      },
    });
  });

  app.delete('/invoices/:invoiceId', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const invoiceId = c.req.param('invoiceId');
    const result = await invoices.deleteInvoice(invoiceId);
    if (!result.deleted) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice not found' } }, 404);
    }
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: 'admin.invoice.delete',
      resourceType: 'invoice',
      resourceId: invoiceId,
      metadata: { invoice_number: result.invoice_number ?? null },
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { deleted: true, id: invoiceId } });
  });

  app.get('/refunds', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await appCtx.db.query(
      `SELECT r.*, pr.payment_ref, ph.display_name AS customer_name, u.email AS customer_email
       FROM refunds r
       LEFT JOIN payment_requests pr ON pr.id = r.payment_request_id
       LEFT JOIN photographers ph ON ph.id = r.photographer_id
       LEFT JOIN profiles u ON u.id = ph.profile_id
       ORDER BY r.created_at DESC LIMIT 100`,
    );
    return c.json({ ok: true, data: { items } });
  });

  app.post('/refunds', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const body = (await c.req.json().catch(() => null)) as { payment_request_id?: string; reason?: string } | null;
    if (!body?.payment_request_id || !body?.reason?.trim()) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'payment_request_id and reason required' } }, 400);
    }
    try {
      const refund = await invoices.requestRefund(actor.profileId, 'admin', {
        payment_request_id: body.payment_request_id,
        reason: body.reason,
      });
      return c.json({ ok: true, data: { refund } }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/refunds/:refundId/confirm', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const body = (await c.req.json().catch(() => null)) as { bank_transfer_ref?: string; refund_date?: string } | null;
    if (!body?.bank_transfer_ref || !body?.refund_date) {
      return c.json(
        { ok: false, error: { code: 'VALIDATION_ERROR', message: 'bank_transfer_ref and refund_date required' } },
        400,
      );
    }
    try {
      const refund = await invoices.confirmRefund(actor.profileId, c.req.param('refundId'), {
        bank_transfer_ref: body.bank_transfer_ref,
        refund_date: body.refund_date,
      });
      return c.json({ ok: true, data: { refund } });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  // Personal UPI Configuration: STRICTLY Superadmin-only
  app.get('/payment-settings', async (c) => {
    const actor = await authenticateSuperAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const settings = await upi.getSettings();
    let previewQr: string | null = null;
    let previewUri: string | null = null;
    if (settings.upi_id) {
      previewUri = buildUpiPaymentUri({
        upiId: settings.upi_id,
        payeeName: settings.payee_name,
        amountPaise: 79900,
        transactionRef: `TEST${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        note: 'FLUXGET_TEST_LINK',
      });
      previewQr = await renderQrDataUrl(previewUri);
    }
    return c.json({
      ok: true,
      data: {
        settings: {
          ...settings,
          payments_enabled: Boolean(settings.payments_enabled),
          bank_terms_acknowledged: Boolean(settings.bank_terms_acknowledged),
        },
        bank_warning: PERSONAL_UPI_BANK_WARNING,
        preview_uri: previewUri,
        preview_qr_data_url: previewQr,
      },
    });
  });

  app.put('/payment-settings', async (c) => {
    const actor = await authenticateSuperAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = upiSettingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return validationErrorResponse(c, parsed.error);
    try {
      const updated = await upi.updateSettings(actor.profileId, parsed.data);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'superadmin',
        action: 'admin.payment_settings.update',
        resourceType: 'upi_payment_settings',
        resourceId: 'default',
        metadata: {
          payments_enabled: Boolean(updated.payments_enabled),
          bank_terms_acknowledged: Boolean(updated.bank_terms_acknowledged),
        },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { settings: updated, bank_warning: PERSONAL_UPI_BANK_WARNING } });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/audit-logs', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)));
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0));
    const [adminLogs, paymentLogs] = await Promise.all([
      appCtx.db.query(
        `SELECT al.*, pr.email AS actor_email FROM audit_logs al LEFT JOIN profiles pr ON pr.id = al.actor_profile_id ORDER BY al.created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
      appCtx.db.query(
        `SELECT pal.*, pr.email AS actor_email FROM payment_audit_logs pal LEFT JOIN profiles pr ON pr.id = pal.actor_profile_id ORDER BY pal.created_at DESC LIMIT $1`,
        [limit],
      ),
    ]);
    return c.json({ ok: true, data: { admin_logs: adminLogs, payment_logs: paymentLogs } });
  });

  // ---------------------------------------------------------------------------
  // Admin Album Expiry & Manual FluxGet-Only Cleanup Management
  // ---------------------------------------------------------------------------
  app.get('/album-expiry/overview', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const summary = await albumExpiry.getOverview();
    return c.json({ ok: true, data: summary });
  });

  app.get('/album-expiry/albums', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const tabParam = c.req.query('tab');
    const tab =
      tabParam === 'active' || tabParam === 'expiring_soon' || tabParam === 'expired' || tabParam === 'all'
        ? tabParam
        : 'all';
    const data = await albumExpiry.listAlbums({
      tab,
      plan: c.req.query('plan'),
      status: c.req.query('status'),
      photographer_id: c.req.query('photographer_id'),
      date_from: c.req.query('date_from'),
      date_to: c.req.query('date_to'),
      q: c.req.query('q'),
      sort: c.req.query('sort'),
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 20),
    });
    return c.json({ ok: true, data });
  });

  app.get('/album-expiry/history', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const data = await albumExpiry.listHistory({
      q: c.req.query('q'),
      status: c.req.query('status'),
      plan: c.req.query('plan'),
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 20),
    });
    return c.json({ ok: true, data });
  });

  const handleManualAlbumDelete = async (c: Context, jobIdOverride?: string) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = deleteExpiredAlbumSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Explicit confirmation is required' } }, 400);
    }
    const albumId = c.req.param('albumId') ?? '';
    try {
      const res = await albumExpiry.deleteAlbumFromFluxget({
        albumId,
        adminProfileId: actor.profileId,
        adminEmail: actor.email,
        overrideActive: parsed.data.override_active,
        overrideReason: parsed.data.override_reason,
        retryJobId: jobIdOverride ?? parsed.data.retry_job_id,
      });
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'admin',
        action: 'admin.album.manual_cleanup',
        resourceType: 'event',
        resourceId: albumId,
        metadata: {
          already_deleted: res.already_deleted,
          total_records_removed: res.total_records_removed,
          drive_preserved: true,
          preserved_drive_folder_id: res.preserved_drive_folder_id ?? null,
          override_active: Boolean(parsed.data.override_active),
        },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: res });
    } catch (err) {
      if (err instanceof EntitlementError) return handleErr(c, err);
      console.error('[admin-saas] manual album cleanup failed:', err);
      const msg = sanitizeUserErrorMessage(err, 'Unable to complete album cleanup. Please try again.');
      return c.json({ ok: false, error: { code: 'CLEANUP_FAILED', message: msg } }, 500);
    }
  };

  app.post('/album-expiry/albums/:albumId/delete', (c) => handleManualAlbumDelete(c));
  app.post('/album-expiry/albums/:albumId/retry', (c) => handleManualAlbumDelete(c));
}
