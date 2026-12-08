import { Hono } from 'hono';
import type { AppContext } from '../context.ts';
import { timingSafeEqualString } from '../security/crypto.ts';
import { EventCleanupService } from '../services/albums/event-cleanup.service.ts';
import { ImageJobService } from '../services/images/image-job.service.ts';

function authorizeCron(authHeader: string | undefined): { ok: true } | { ok: false; status: 401 | 503; code: string; message: string } {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return { ok: false, status: 503, code: 'CRON_NOT_CONFIGURED', message: 'Cron secret not configured' };
  }
  if (!timingSafeEqualString(authHeader ?? '', `Bearer ${secret}`)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' };
  }
  return { ok: true };
}

export function createCronRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.get('/process-images', async (c) => {
    const check = authorizeCron(c.req.header('authorization'));
    if (!check.ok) {
      return c.json({ ok: false, error: { code: check.code, message: check.message } }, check.status);
    }

    const result = await new ImageJobService(appCtx).processPendingBatch(4, 2);
    return c.json({ ok: true, data: result });
  });

  app.get('/cleanup-expired-events', async (c) => {
    const check = authorizeCron(c.req.header('authorization'));
    if (!check.ok) {
      return c.json({ ok: false, error: { code: check.code, message: check.message } }, check.status);
    }

    // Enforce guest access expiry automatically; keep album deletion manual inside Admin Panel.
    const result = await new EventCleanupService(appCtx).enforceExpiryAccessOnly();
    return c.json({ ok: true, data: result });
  });

  return app;
}
