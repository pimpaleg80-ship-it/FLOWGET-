import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { CouponsService } from '../services/billing/coupons.service.ts';
import { InvoiceService } from '../services/billing/invoice.service.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';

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
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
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
