import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { EntitlementError } from '../services/billing/plans.service.ts';
import { renderQrDataUrl, renderQrSvg, UpiPaymentService } from '../services/payments/upi.service.ts';

function handleErr(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503);
  }
  throw err;
}

const createPaymentSchema = z.object({
  plan_id: z.string().min(1),
  coupon_code: z.string().max(32).optional(),
  request_type: z.enum(['new', 'renewal', 'upgrade']).optional(),
});

const submitUtrSchema = z.object({
  utr: z.string().min(8).max(32),
  payer_note: z.string().max(300).optional(),
  evidence_filename: z.string().max(120).optional(),
  evidence_base64: z.string().max(3_200_000).optional(),
});

export function createPaymentRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const upi = new UpiPaymentService(appCtx);

  app.get('/settings/status', async (c) => {
    const status = await upi.getPublicCollectionStatus();
    return c.json({ ok: true, data: status });
  });

  app.get('/', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await upi.listCustomerPayments(actor.photographerId);
    return c.json({ ok: true, data: { items } });
  });

  app.post('/requests', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = createPaymentSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    try {
      const payment = await upi.createPaymentRequest(actor.photographerId, actor.profileId, parsed.data);
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'payments.upi.request_create',
        resourceType: 'payment_request',
        resourceId: payment?.id ?? '',
        metadata: { plan_id: parsed.data.plan_id },
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: payment }, 201);
    } catch (err) {
      return handleErr(c, err);
    }
  });

  app.get('/:paymentId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const payment = await upi.getCustomerPayment(actor.photographerId, c.req.param('paymentId'));
    if (!payment) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Payment request not found' } }, 404);
    return c.json({ ok: true, data: payment });
  });

  app.get('/:paymentId/qr', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const payment = await upi.getCustomerPayment(actor.photographerId, c.req.param('paymentId'));
    if (!payment) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Payment request not found' } }, 404);
    const fmt = c.req.query('format');
    if (fmt === 'svg') {
      const svg = await renderQrSvg(payment.upi_uri);
      return new Response(svg, {
        headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    const dataUrl = await renderQrDataUrl(payment.upi_uri);
    return c.json({ ok: true, data: { upi_uri: payment.upi_uri, qr_data_url: dataUrl } });
  });

  app.post('/:paymentId/submit-utr', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = submitUtrSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    try {
      const updated = await upi.submitUtrEvidence(actor.photographerId, actor.profileId, c.req.param('paymentId'), parsed.data);
      return c.json({ ok: true, data: updated });
    } catch (err) {
      return handleErr(c, err);
    }
  });

  return app;
}
