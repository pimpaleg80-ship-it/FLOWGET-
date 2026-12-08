import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { authenticateAdmin } from '../middleware/auth.ts';
import { timingSafeEqualString } from '../security/crypto.ts';
import { ImageJobService } from '../services/images/image-job.service.ts';

const processSchema = z.object({
  limit: z.number().int().min(1).max(20).default(4),
  concurrency: z.number().int().min(1).max(4).default(2),
});

const retrySchema = z.object({
  photo_id: z.string().uuid().optional(),
});

async function authorizeInternal(c: Context, appCtx: AppContext): Promise<boolean> {
  const cronSecret = (process.env.CRON_SECRET || process.env.INTERNAL_JOB_SECRET || '').trim();
  const header = c.req.header('authorization') ?? '';
  if (cronSecret && timingSafeEqualString(header, `Bearer ${cronSecret}`)) {
    return true;
  }
  const admin = await authenticateAdmin(c, appCtx);
  return !(admin instanceof Response);
}

export function createInternalRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.post('/images/process', async (c) => {
    if (!(await authorizeInternal(c, appCtx))) {
      return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
    }
    const parsed = processSchema.safeParse(await c.req.json().catch(() => ({})));
    const { limit, concurrency } = parsed.success ? parsed.data : { limit: 4, concurrency: 2 };
    const result = await new ImageJobService(appCtx).processPendingBatch(limit, concurrency);
    return c.json({ ok: true, data: result });
  });

  app.post('/images/retry', async (c) => {
    if (!(await authorizeInternal(c, appCtx))) {
      return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
    }
    const parsed = retrySchema.safeParse(await c.req.json().catch(() => ({})));
    const now = new Date().toISOString();
    if (parsed.success && parsed.data.photo_id) {
      await appCtx.db.run(
        `UPDATE processing_jobs
         SET status = 'queued', run_after = $1, locked_at = NULL, locked_by = NULL, updated_at = $1
         WHERE photo_asset_id = $2 AND job_type = 'generate_preview' AND status IN ('failed', 'running')`,
        [now, parsed.data.photo_id],
      );
    } else {
      await appCtx.db.run(
        `UPDATE processing_jobs
         SET status = 'queued', run_after = $1, locked_at = NULL, locked_by = NULL, updated_at = $1
         WHERE job_type = 'generate_preview' AND status = 'failed'`,
        [now],
      );
    }
    const result = await new ImageJobService(appCtx).processPendingBatch(4, 2);
    return c.json({ ok: true, data: result });
  });

  return app;
}
