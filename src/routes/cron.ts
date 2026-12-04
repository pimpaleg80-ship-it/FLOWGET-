import { Hono } from 'hono';
import type { AppContext } from '../context.ts';
import { ImageJobService } from '../services/images/image-job.service.ts';

export function createCronRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.get('/process-images', async (c) => {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) {
      return c.json({ ok: false, error: { code: 'CRON_NOT_CONFIGURED', message: 'Cron secret not configured' } }, 503);
    }
    const auth = c.req.header('authorization') ?? '';
    if (auth !== `Bearer ${secret}`) {
      return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
    }

    const result = await new ImageJobService(appCtx).processPendingBatch(4, 2);
    return c.json({ ok: true, data: result });
  });

  return app;
}
