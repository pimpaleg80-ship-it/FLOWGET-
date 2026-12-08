import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { CouponsService } from '../services/billing/coupons.service.ts';
import { InvoiceService } from '../services/billing/invoice.service.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';
import { validationErrorResponse } from './http-errors.ts';

function handleErr(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503);
  }
  throw err;
}

const validateCouponSchema = z.object({
  code: z.string().min(2).max(32),
  plan_id: z.string().min(1),
});

const planRequestSchema = z.object({
  plan_id: z.string().min(1).max(80),
  note: z.string().max(300).optional(),
});

export function createBillingRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const plans = new PlansService(appCtx);
  const coupons = new CouponsService(appCtx);
  const invoices = new InvoiceService(appCtx);

  app.get('/plans', async (c) => {
    const items = await plans.listPlans(false);
    return c.json({ ok: true, data: { items } });
  });

  app.get('/subscription', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const entitlement = await plans.getEntitlement(actor.photographerId);
    return c.json({ ok: true, data: entitlement });
  });

  app.post('/trial/start', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    try {
      const sub = await plans.startTrial(actor.photographerId, actor.profileId);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'billing.trial.start',
        resourceType: 'subscription',
        resourceId: sub?.subscription.id ?? actor.photographerId,
        ip: getClientIp(c),
      });
      const entitlement = await plans.getEntitlement(actor.photographerId);
      return c.json({ ok: true, data: entitlement }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/plan-requests', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = planRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Please select a valid plan.' } }, 400);
    }
    const plan = await plans.getPlanById(parsed.data.plan_id);
    if (!plan || !plan.is_active || plan.is_trial) {
      return c.json({ ok: false, error: { code: 'PLAN_NOT_FOUND', message: 'Selected plan is unavailable.' } }, 404);
    }
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const requestId = crypto.randomUUID();
    const paymentRef = `REQ-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    await appCtx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE payment_requests SET status = 'CANCELLED', updated_at = $1
         WHERE photographer_id = $2 AND status = 'PENDING_PAYMENT'`,
        [now, actor.photographerId],
      );
      await tx.run(
        `INSERT INTO payment_requests
           (id, payment_ref, photographer_id, plan_id, request_type, base_amount_paise, discount_paise,
            expected_amount_paise, currency, payee_upi_id, payee_name, upi_uri, status, payer_note, expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'upgrade', $5, 0, $5, 'INR', 'manual-whatsapp', 'FLUXGET Manual', 'manual://whatsapp', 'PENDING_PAYMENT', $6, $7, $8, $8)`,
        [requestId, paymentRef, actor.photographerId, plan.id, plan.price_paise, parsed.data.note?.trim() || null, expiresAt, now],
      );
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'billing.plan_request.create',
      resourceType: 'payment_request',
      resourceId: requestId,
      metadata: { plan_slug: plan.slug, amount_paise: plan.price_paise },
      ip: getClientIp(c),
    });

    const entitlement = await plans.getEntitlement(actor.photographerId);
    return c.json({ ok: true, data: { request_id: requestId, payment_ref: paymentRef, entitlement } }, 201);
  });

  app.post('/cancel', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    try {
      await plans.cancelSubscription(actor.photographerId, actor.profileId, body.reason?.trim() || 'Cancelled by photographer');
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'billing.subscription.cancel',
        resourceType: 'photographer',
        resourceId: actor.photographerId,
        ip: getClientIp(c),
      });
      const entitlement = await plans.getEntitlement(actor.photographerId);
      return c.json({ ok: true, data: entitlement });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.post('/coupons/validate', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = validateCouponSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    try {
      const plan = await plans.getPlanById(parsed.data.plan_id);
      if (!plan || plan.price_paise <= 0) {
        return c.json({ ok: false, error: { code: 'INVALID_PLAN', message: 'Coupon requires a paid plan' } }, 400);
      }
      const res = await coupons.validateForPlan({
        code: parsed.data.code,
        planId: plan.id,
        baseAmountPaise: plan.price_paise,
        photographerId: actor.photographerId,
      });
      return c.json({
        ok: true,
        data: {
          code: res.coupon.code,
          discount_paise: res.discountPaise,
          final_amount_paise: res.finalAmountPaise,
          final_amount_inr: Number((res.finalAmountPaise / 100).toFixed(2)),
        },
      });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/invoices', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await invoices.listCustomerInvoices(actor.photographerId);
    return c.json({ ok: true, data: { items } });
  });

  app.get('/invoices/:invoiceId/pdf', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const inv = await invoices.getInvoiceById(c.req.param('invoiceId'));
    if (!inv || inv.photographer_id !== actor.photographerId) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice not found' } }, 404);
    }
    const bytes = await invoices.renderInvoicePdf(inv);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${inv.invoice_number}.pdf"`,
        'cache-control': 'no-store',
      },
    });
  });

  return app;
}
