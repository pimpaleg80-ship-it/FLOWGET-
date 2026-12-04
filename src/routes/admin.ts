import crypto from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getClientIp, writeAuditLog } from '../context.ts';
import { authenticateAdmin } from '../middleware/auth.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';
import { attachAdminSaasRoutes } from './admin-saas.ts';

const inviteSchema = z.object({
  email: z.string().email(),
  full_name: z.string().min(1).max(120),
  display_name: z.string().min(1).max(120).optional(),
  password: z.string().min(8).max(128).optional(),
  activate_immediately: z.boolean().optional(),
  plan_id: z.string().min(1).optional(),
});

const statusSchema = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().max(500).optional(),
});

const revokeSchema = z.object({
  reason: z.string().min(1).max(500),
  revoke_drive_tokens: z.boolean().optional(),
});

const transferOwnerSchema = z.object({
  target_photographer_id: z.string().uuid(),
  reason: z.string().min(1).max(500),
});

export function createAdminRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.post('/photographers/invite', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = inviteSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const email = parsed.data.email.toLowerCase();
    const exists = await appCtx.db.get<{ id: string }>(`SELECT id FROM profiles WHERE email = $1`, [email]);
    if (exists) {
      return c.json({ ok: false, error: { code: 'EMAIL_EXISTS', message: 'Email already registered' } }, 409);
    }

    let invited: { profileId: string; temporaryPassword?: string };
    try {
      invited = await appCtx.auth.invitePhotographer({
        email,
        fullName: parsed.data.full_name,
        password: parsed.data.password,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create user account';
      const isDup = /already|exists|registered/i.test(msg);
      return c.json(
        { ok: false, error: { code: isDup ? 'EMAIL_EXISTS' : 'USER_CREATE_FAILED', message: isDup ? 'Email already registered' : 'Could not create user account' } },
        isDup ? 409 : 400,
      );
    }

    const photographerId = crypto.randomUUID();
    const status = parsed.data.activate_immediately ? 'active' : 'invited';
    const now = new Date().toISOString();

    await appCtx.db.run(
      `INSERT INTO photographers
         (id, profile_id, display_name, status, storage_mode, invited_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        photographerId,
        invited.profileId,
        parsed.data.display_name ?? parsed.data.full_name,
        status,
        appCtx.config.storageMode === 'gdrive' ? 'gdrive_personal' : 'local',
        actor.profileId,
        now,
        now,
      ],
    );

    if (parsed.data.plan_id) {
      try {
        await new PlansService(appCtx).assignPlanToPhotographer({
          photographerId,
          planId: parsed.data.plan_id,
          actorProfileId: actor.profileId,
          reason: 'Initial plan assigned on account creation',
        });
      } catch (err) {
        if (err instanceof EntitlementError) {
          return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 404 | 409);
        }
        throw err;
      }
    }

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: 'admin.photographer.invite',
      resourceType: 'photographer',
      resourceId: photographerId,
      metadata: { email, status },
      ip: getClientIp(c),
    });

    return c.json(
      {
        ok: true,
        data: {
          photographer_id: photographerId,
          profile_id: invited.profileId,
          email,
          status,
          ...(invited.temporaryPassword ? { temporary_password: invited.temporaryPassword } : {}),
        },
      },
      201,
    );
  });

  app.get('/photographers', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const status = c.req.query('status');
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 50)));
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0));

    const where = status ? `WHERE ph.status = $1` : '';
    const params = status ? [status, limit, offset] : [limit, offset];
    const limitPlaceholder = status ? '$2' : '$1';
    const offsetPlaceholder = status ? '$3' : '$2';

    const rows = await appCtx.db.query(
      `SELECT ph.id, ph.profile_id, pr.email, pr.full_name, ph.display_name, ph.status, ph.storage_mode,
              ph.suspended_at, ph.revoked_at, ph.created_at,
              (SELECT COUNT(*) FROM events e WHERE e.photographer_id = ph.id AND e.deleted_at IS NULL) AS event_count,
              (SELECT COUNT(*) FROM photo_assets pa WHERE pa.photographer_id = ph.id AND pa.deleted_at IS NULL) AS photo_count
       FROM photographers ph
       JOIN profiles pr ON pr.id = ph.profile_id
       ${where}
       ORDER BY ph.created_at DESC
       LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      params,
    );

    return c.json({ ok: true, data: { items: rows, limit, offset } });
  });

  app.patch('/photographers/:photographerId/status', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = statusSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const ph = await appCtx.db.get<{ id: string; profile_id: string; status: string }>(
      `SELECT id, profile_id, status FROM photographers WHERE id = $1`,
      [c.req.param('photographerId')],
    );
    if (!ph) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Photographer not found' } }, 404);
    if (ph.status === 'revoked') {
      return c.json(
        { ok: false, error: { code: 'INVALID_TRANSITION', message: 'Revoked accounts cannot be reactivated here' } },
        400,
      );
    }

    const now = new Date().toISOString();
    const suspendedAt = parsed.data.status === 'suspended' ? now : null;
    await appCtx.db.run(
      `UPDATE photographers SET status = $1, suspended_at = $2, updated_at = $3 WHERE id = $4`,
      [parsed.data.status, suspendedAt, now, ph.id],
    );
    await appCtx.auth.setUserSuspended(ph.profile_id, parsed.data.status === 'suspended');

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: `admin.photographer.${parsed.data.status}`,
      resourceType: 'photographer',
      resourceId: ph.id,
      metadata: { reason: parsed.data.reason ?? null },
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { id: ph.id, status: parsed.data.status, updated_at: now } });
  });

  app.post('/photographers/:photographerId/revoke', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = revokeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const ph = await appCtx.db.get<{ id: string; profile_id: string }>(
      `SELECT id, profile_id FROM photographers WHERE id = $1`,
      [c.req.param('photographerId')],
    );
    if (!ph) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Photographer not found' } }, 404);

    const now = new Date().toISOString();
    await appCtx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE photographers SET status = 'revoked', revoked_at = $1, updated_at = $1 WHERE id = $2`,
        [now, ph.id],
      );
      await tx.run(
        `UPDATE event_access_tokens
         SET revoked_at = COALESCE(revoked_at, $1)
         WHERE event_id IN (SELECT id FROM events WHERE photographer_id = $2)`,
        [now, ph.id],
      );
    });

    if (parsed.data.revoke_drive_tokens !== false && appCtx.gdrive) {
      await appCtx.gdrive.disconnect(ph.id);
    }
    await appCtx.auth.setUserSuspended(ph.profile_id, true);

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: 'admin.photographer.revoke',
      resourceType: 'photographer',
      resourceId: ph.id,
      metadata: { reason: parsed.data.reason },
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { id: ph.id, status: 'revoked', revoked_at: now } });
  });

  app.patch('/events/:eventId/owner', async (c) => {
    const actor = await authenticateAdmin(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = transferOwnerSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const event = await appCtx.db.get<{ id: string; photographer_id: string }>(
      `SELECT id, photographer_id FROM events WHERE id = $1 AND deleted_at IS NULL`,
      [c.req.param('eventId')],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);

    const target = await appCtx.db.get<{ id: string; status: string }>(
      `SELECT id, status FROM photographers WHERE id = $1`,
      [parsed.data.target_photographer_id],
    );
    if (!target || target.status !== 'active') {
      return c.json(
        { ok: false, error: { code: 'TARGET_NOT_ACTIVE', message: 'Target photographer is missing or inactive' } },
        409,
      );
    }

    const now = new Date().toISOString();
    await appCtx.db.transaction(async (tx) => {
      await tx.run(`UPDATE events SET photographer_id = $1, updated_at = $2 WHERE id = $3`, [
        target.id,
        now,
        event.id,
      ]);
      await tx.run(`UPDATE photo_assets SET photographer_id = $1, updated_at = $2 WHERE event_id = $3`, [
        target.id,
        now,
        event.id,
      ]);
      await tx.run(
        `UPDATE processing_jobs SET photographer_id = $1, updated_at = $2 WHERE event_id = $3 AND status IN ('queued', 'running')`,
        [target.id, now, event.id],
      );
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'admin',
      action: 'admin.event.transfer_owner',
      resourceType: 'event',
      resourceId: event.id,
      metadata: {
        from_photographer_id: event.photographer_id,
        to_photographer_id: target.id,
        reason: parsed.data.reason,
      },
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { event_id: event.id, photographer_id: target.id } });
  });

  attachAdminSaasRoutes(app, appCtx);

  return app;
}
