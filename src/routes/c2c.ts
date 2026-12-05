import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { authenticateBridgeDevice, C2cService } from '../services/c2c/c2c.service.ts';

const pairCodeSchema = z.object({
  device_name: z.string().min(1).max(80).default('Studio Bridge'),
});

const bridgePairSchema = z.object({
  pairing_code: z.string().min(4).max(32),
  device_name: z.string().min(1).max(80).optional(),
  lan_ip: z.string().max(64).optional(),
  ftp_port: z.number().int().min(21).max(65535).optional(),
  passive_port_range: z.string().max(32).optional(),
});

const createCameraSchema = z.object({
  model_id: z.string().min(1).max(80),
  event_id: z.string().uuid(),
  bridge_id: z.string().uuid().nullable().optional(),
  sub_event_label: z.string().max(120).nullable().optional(),
  destination_gallery: z.string().max(120).optional(),
  display_name: z.string().max(120).optional(),
  ftp_port: z.number().int().min(21).max(65535).optional(),
  passive_port_range: z.string().max(32).optional(),
});

const updateCameraSchema = z.object({
  event_id: z.string().uuid().optional(),
  sub_event_label: z.string().max(120).nullable().optional(),
  destination_gallery: z.string().max(120).optional(),
  display_name: z.string().min(1).max(120).optional(),
  status: z.enum(['waiting', 'connected', 'paused', 'error', 'disconnected']).optional(),
});

const heartbeatSchema = z.object({
  lan_ip: z.string().max(64).optional(),
  ftp_port: z.number().int().min(21).max(65535).optional(),
  passive_port_range: z.string().max(32).optional(),
});

const transferReportSchema = z.object({
  camera_profile_id: z.string().uuid(),
  client_transfer_id: z.string().min(1).max(160),
  original_filename: z.string().min(1).max(255),
  mime_type: z.string().min(1).max(120).default('application/octet-stream'),
  byte_size: z.number().int().nonnegative(),
  sha256_hash: z.string().regex(/^[0-9a-fA-F]{64}$/).nullable().optional(),
  status: z.enum(['receiving', 'received', 'processing', 'uploading', 'completed', 'failed', 'duplicate']),
  photo_asset_id: z.string().uuid().nullable().optional(),
  speed_kbps: z.number().int().nonnegative().nullable().optional(),
  attempts: z.number().int().nonnegative().optional(),
  error_code: z.string().max(80).nullable().optional(),
  error_message: z.string().max(500).nullable().optional(),
});

const testReportSchema = z.object({
  status: z.enum(['connected', 'waiting', 'failed', 'requires_attention']),
  message: z.string().min(1).max(400),
});

export function createC2cRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const c2c = new C2cService(appCtx);

  // Photographer-authenticated endpoints
  app.get('/overview', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const data = await c2c.getOverview(actor.photographerId);
    return c.json({ ok: true, data });
  });

  app.post('/bridges/pair-code', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = pairCodeSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const data = await c2c.createPairingCode(actor.photographerId, actor.profileId, parsed.data.device_name, getClientIp(c));
    return c.json({ ok: true, data }, 201);
  });

  app.post('/bridges/:bridgeId/revoke', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const revoked = await c2c.revokeBridge(actor.photographerId, actor.profileId, c.req.param('bridgeId'), getClientIp(c));
    if (!revoked) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Bridge not found' } }, 404);
    return c.json({ ok: true, data: { revoked: true } });
  });

  app.post('/cameras', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = createCameraSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const res = await c2c.createCameraProfile(
      actor.photographerId,
      actor.profileId,
      {
        modelId: parsed.data.model_id,
        eventId: parsed.data.event_id,
        bridgeId: parsed.data.bridge_id,
        subEventLabel: parsed.data.sub_event_label,
        destinationGallery: parsed.data.destination_gallery,
        displayName: parsed.data.display_name,
        ftpPort: parsed.data.ftp_port,
        passivePortRange: parsed.data.passive_port_range,
      },
      getClientIp(c),
    );
    if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
    return c.json({ ok: true, data: res.data }, 201);
  });

  app.post('/cameras/:cameraId/rotate-credentials', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const res = await c2c.rotateCameraCredentials(actor.photographerId, actor.profileId, c.req.param('cameraId'), getClientIp(c));
    if (!res) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Camera profile not found' } }, 404);
    return c.json({ ok: true, data: res });
  });

  app.patch('/cameras/:cameraId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = updateCameraSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const res = await c2c.updateCameraProfile(
      actor.photographerId,
      actor.profileId,
      c.req.param('cameraId'),
      {
        eventId: parsed.data.event_id,
        subEventLabel: parsed.data.sub_event_label,
        destinationGallery: parsed.data.destination_gallery,
        displayName: parsed.data.display_name,
        status: parsed.data.status,
      },
      getClientIp(c),
    );
    if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
    return c.json({ ok: true, data: { updated: true } });
  });

  app.delete('/cameras/:cameraId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const deleted = await c2c.deleteCameraProfile(actor.photographerId, actor.profileId, c.req.param('cameraId'), getClientIp(c));
    if (!deleted) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Camera profile not found' } }, 404);
    return c.json({ ok: true, data: { deleted: true } });
  });

  // Bridge-authenticated endpoints (rate-limited pairing + least-privilege device token)
  app.post('/bridge/pair', async (c) => {
    const rl = appCtx.rateLimiter.check(`c2c-pair:${getClientIp(c)}`, 15, 60_000);
    if (!rl.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many pairing attempts' } }, 429);
    }
    const parsed = bridgePairSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const res = await c2c.completePairing({
      pairingCode: parsed.data.pairing_code,
      deviceName: parsed.data.device_name,
      lanIp: parsed.data.lan_ip,
      ftpPort: parsed.data.ftp_port,
      passivePortRange: parsed.data.passive_port_range,
    });
    if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, 400);
    return c.json({ ok: true, data: res.data });
  });

  app.post('/bridge/heartbeat', async (c) => {
    const bridge = await authenticateBridgeDevice(c, appCtx);
    if (bridge instanceof Response) return bridge;
    const parsed = heartbeatSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const data = await c2c.bridgeHeartbeat(bridge, {
      lanIp: parsed.data.lan_ip,
      ftpPort: parsed.data.ftp_port,
      passivePortRange: parsed.data.passive_port_range,
    });
    return c.json({ ok: true, data });
  });

  app.post('/bridge/cameras/:cameraId/verify-test', async (c) => {
    const bridge = await authenticateBridgeDevice(c, appCtx);
    if (bridge instanceof Response) return bridge;
    const parsed = testReportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const now = new Date().toISOString();
    const mappedStatus = parsed.data.status === 'connected' ? 'connected' : parsed.data.status === 'failed' ? 'error' : 'waiting';
    await appCtx.db.run(
      `UPDATE c2c_camera_profiles
       SET status = $1,
           last_test_status = $2,
           last_test_message = $3,
           last_connected_at = CASE WHEN $2 = 'connected' THEN $4 ELSE last_connected_at END,
           updated_at = $4
       WHERE id = $5 AND photographer_id = $6`,
      [mappedStatus, parsed.data.status, parsed.data.message, now, c.req.param('cameraId'), bridge.photographerId],
    );
    return c.json({ ok: true, data: { recorded: true } });
  });

  app.post('/bridge/transfers', async (c) => {
    const bridge = await authenticateBridgeDevice(c, appCtx);
    if (bridge instanceof Response) return bridge;
    const parsed = transferReportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const res = await c2c.upsertTransferJob(bridge, {
      cameraProfileId: parsed.data.camera_profile_id,
      clientTransferId: parsed.data.client_transfer_id,
      originalFilename: parsed.data.original_filename,
      mimeType: parsed.data.mime_type,
      byteSize: parsed.data.byte_size,
      sha256Hash: parsed.data.sha256_hash,
      status: parsed.data.status,
      photoAssetId: parsed.data.photo_asset_id,
      speedKbps: parsed.data.speed_kbps,
      attempts: parsed.data.attempts,
      errorCode: parsed.data.error_code,
      errorMessage: parsed.data.error_message,
    });
    if (!res) return c.json({ ok: false, error: { code: 'CAMERA_NOT_FOUND', message: 'Camera profile not found' } }, 404);
    return c.json({ ok: true, data: res });
  });

  return app;
}
