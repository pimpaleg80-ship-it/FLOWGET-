import crypto from 'node:crypto';
import type { Context } from 'hono';
import { getCameraById } from '../../../features/fluxget/camera-to-cloud/data/cameraRegistry.ts';
import { writeAuditLog, type AppContext } from '../../context.ts';
import { randomToken, sha256Hex } from '../security/token-hash.service.ts';

export function hashFtpPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyFtpPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface BridgeActor {
  bridgeId: string;
  photographerId: string;
  deviceName: string;
}

export async function authenticateBridgeDevice(c: Context, appCtx: AppContext): Promise<BridgeActor | Response> {
  const rawHeader = c.req.header('x-c2c-bridge-token') ?? c.req.header('authorization') ?? '';
  const token = rawHeader.toLowerCase().startsWith('bearer ') ? rawHeader.slice(7).trim() : rawHeader.trim();
  if (!token || !token.startsWith('c2c_')) {
    return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing or invalid bridge device token' } }, 401);
  }

  const tokenHash = sha256Hex(token);
  const row = await appCtx.db.get<{
    id: string;
    photographer_id: string;
    device_name: string;
    status: string;
    revoked_at: string | null;
  }>(
    `SELECT b.id, b.photographer_id, b.device_name, b.status, b.revoked_at
     FROM c2c_bridges b
     JOIN photographers p ON p.id = b.photographer_id
     WHERE b.device_token_hash = $1 AND b.revoked_at IS NULL AND p.status = 'active'`,
    [tokenHash],
  );

  if (!row || row.status === 'revoked' || row.revoked_at) {
    return c.json({ ok: false, error: { code: 'BRIDGE_REVOKED', message: 'Camera Bridge credential revoked or invalid' } }, 401);
  }

  return {
    bridgeId: row.id,
    photographerId: row.photographer_id,
    deviceName: row.device_name,
  };
}

export async function authenticateBridgeForAlbum(
  c: Context,
  appCtx: AppContext,
  albumId: string,
): Promise<{ photographerId: string; bridgeId: string; cameraProfileId: string } | Response> {
  const bridge = await authenticateBridgeDevice(c, appCtx);
  if (bridge instanceof Response) return bridge;

  const cameraId = c.req.header('x-c2c-camera-id')?.trim();
  if (!cameraId) {
    return c.json({ ok: false, error: { code: 'CAMERA_ID_REQUIRED', message: 'X-C2C-Camera-Id header required' } }, 400);
  }

  const cam = await appCtx.db.get<{
    id: string;
    event_id: string;
    status: string;
  }>(
    `SELECT cp.id, cp.event_id, cp.status
     FROM c2c_camera_profiles cp
     JOIN events e ON e.id = cp.event_id
     WHERE cp.id = $1 AND cp.photographer_id = $2 AND e.deleted_at IS NULL`,
    [cameraId, bridge.photographerId],
  );

  if (!cam) {
    return c.json({ ok: false, error: { code: 'CAMERA_NOT_FOUND', message: 'Camera profile not found or event deleted' } }, 404);
  }
  if (cam.event_id !== albumId) {
    return c.json(
      { ok: false, error: { code: 'EVENT_SCOPE_MISMATCH', message: 'Camera is not assigned to this album' } },
      403,
    );
  }
  if (cam.status === 'paused' || cam.status === 'disconnected') {
    return c.json(
      { ok: false, error: { code: 'CAMERA_PAUSED', message: `Camera uploads are currently ${cam.status}` } },
      409,
    );
  }

  return {
    photographerId: bridge.photographerId,
    bridgeId: bridge.bridgeId,
    cameraProfileId: cam.id,
  };
}

export class C2cService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async assertOwnedEvent(photographerId: string, eventId: string): Promise<{ id: string; name: string } | null> {
    const row = await this.ctx.db.get<{ id: string; name: string }>(
      `SELECT e.id, e.name
       FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [eventId, photographerId],
    );
    return row ?? null;
  }

  async getOverview(photographerId: string) {
    const [bridges, cameras, transfers] = await Promise.all([
      this.ctx.db.query(
        `SELECT id, device_name, device_token_prefix, lan_ip, ftp_port, passive_port_range, status, last_seen_at, created_at, updated_at
         FROM c2c_bridges
         WHERE photographer_id = $1 AND revoked_at IS NULL
         ORDER BY created_at DESC`,
        [photographerId],
      ),
      this.ctx.db.query(
        `SELECT cp.id, cp.bridge_id, cp.event_id, e.name AS event_name, cp.sub_event_label, cp.destination_gallery,
                cp.brand, cp.model_id, cp.model_name, cp.display_name, cp.ftp_username, cp.ftp_port, cp.passive_port_range,
                cp.status, cp.last_test_status, cp.last_test_message, cp.last_connected_at, cp.last_transfer_at,
                cp.created_at, cp.updated_at
         FROM c2c_camera_profiles cp
         JOIN events e ON e.id = cp.event_id
         WHERE cp.photographer_id = $1 AND e.deleted_at IS NULL
         ORDER BY cp.created_at DESC`,
        [photographerId],
      ),
      this.ctx.db.query<{
        id: string;
        camera_profile_id: string;
        event_id: string;
        sub_event_label: string | null;
        photo_asset_id: string | null;
        client_transfer_id: string;
        original_filename: string;
        mime_type: string;
        byte_size: number;
        status: string;
        speed_kbps: number | null;
        attempts: number;
        error_code: string | null;
        error_message: string | null;
        created_at: string;
        updated_at: string;
        completed_at: string | null;
      }>(
        `SELECT id, camera_profile_id, event_id, sub_event_label, photo_asset_id, client_transfer_id, original_filename, mime_type,
                byte_size, status, speed_kbps, attempts, error_code, error_message, created_at, updated_at, completed_at
         FROM c2c_transfer_jobs
         WHERE photographer_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [photographerId],
      ),
    ]);

    let uploaded = 0;
    let pending = 0;
    let failed = 0;
    for (const t of transfers) {
      if (t.status === 'completed' || t.status === 'duplicate') uploaded++;
      else if (t.status === 'failed') failed++;
      else pending++;
    }

    return {
      bridges,
      cameras,
      transfers,
      stats: {
        total_received: transfers.length,
        uploaded,
        pending,
        failed,
      },
    };
  }

  async createPairingCode(photographerId: string, actorProfileId: string, deviceName: string, ip?: string) {
    const id = crypto.randomUUID();
    const code = `C2C-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const codeHash = sha256Hex(code);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await this.ctx.db.run(
      `INSERT INTO c2c_bridges
         (id, photographer_id, device_name, pairing_code_hash, pairing_expires_at, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'pending_pair', $6, $6)`,
      [id, photographerId, deviceName.trim() || 'Studio Bridge', codeHash, expiresAt, now],
    );

    await writeAuditLog(this.ctx, {
      actorProfileId,
      actorRole: 'photographer',
      action: 'c2c.bridge.pairing_code_created',
      resourceType: 'c2c_bridge',
      resourceId: id,
      ip,
    });

    return { bridge_id: id, pairing_code: code, expires_at: expiresAt };
  }

  async completePairing(input: {
    pairingCode: string;
    deviceName?: string;
    lanIp?: string;
    ftpPort?: number;
    passivePortRange?: string;
  }) {
    const codeHash = sha256Hex(input.pairingCode.trim().toUpperCase());
    const bridge = await this.ctx.db.get<{
      id: string;
      photographer_id: string;
      pairing_expires_at: string | null;
      status: string;
    }>(
      `SELECT id, photographer_id, pairing_expires_at, status
       FROM c2c_bridges
       WHERE pairing_code_hash = $1 AND revoked_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [codeHash],
    );

    if (!bridge || bridge.status !== 'pending_pair') {
      return { ok: false as const, code: 'INVALID_PAIRING_CODE', message: 'Invalid or already used pairing code' };
    }
    if (!bridge.pairing_expires_at || Date.parse(bridge.pairing_expires_at) < Date.now()) {
      return { ok: false as const, code: 'PAIRING_EXPIRED', message: 'Pairing code expired. Generate a new one in FLUXGET.' };
    }

    const rawToken = `c2c_${randomToken(28)}`;
    const tokenHash = sha256Hex(rawToken);
    const tokenPrefix = rawToken.slice(0, 10);
    const now = new Date().toISOString();

    await this.ctx.db.run(
      `UPDATE c2c_bridges
       SET device_name = COALESCE($1, device_name),
           pairing_code_hash = NULL,
           pairing_expires_at = NULL,
           device_token_hash = $2,
           device_token_prefix = $3,
           lan_ip = COALESCE($4, lan_ip),
           ftp_port = COALESCE($5, ftp_port),
           passive_port_range = COALESCE($6, passive_port_range),
           status = 'online',
           last_seen_at = $7,
           updated_at = $7
       WHERE id = $8`,
      [
        input.deviceName?.trim() || null,
        tokenHash,
        tokenPrefix,
        input.lanIp ?? null,
        input.ftpPort ?? null,
        input.passivePortRange ?? null,
        now,
        bridge.id,
      ],
    );

    return {
      ok: true as const,
      data: {
        bridge_id: bridge.id,
        photographer_id: bridge.photographer_id,
        device_token: rawToken,
        device_token_prefix: tokenPrefix,
      },
    };
  }

  async revokeBridge(photographerId: string, actorProfileId: string, bridgeId: string, ip?: string) {
    const now = new Date().toISOString();
    const res = await this.ctx.db.run(
      `UPDATE c2c_bridges
       SET status = 'revoked', revoked_at = $1, device_token_hash = NULL, updated_at = $1
       WHERE id = $2 AND photographer_id = $3 AND revoked_at IS NULL`,
      [now, bridgeId, photographerId],
    );
    if (res.changes > 0) {
      await writeAuditLog(this.ctx, {
        actorProfileId,
        actorRole: 'photographer',
        action: 'c2c.bridge.revoked',
        resourceType: 'c2c_bridge',
        resourceId: bridgeId,
        ip,
      });
    }
    return res.changes > 0;
  }

  async createCameraProfile(
    photographerId: string,
    actorProfileId: string,
    input: {
      modelId: string;
      eventId: string;
      bridgeId?: string | null;
      subEventLabel?: string | null;
      destinationGallery?: string;
      displayName?: string;
      ftpPort?: number;
      passivePortRange?: string;
    },
    ip?: string,
  ) {
    const spec = getCameraById(input.modelId);
    if (!spec) {
      return { ok: false as const, status: 400 as const, code: 'UNKNOWN_CAMERA_MODEL', message: 'Unsupported camera model' };
    }
    const event = await this.assertOwnedEvent(photographerId, input.eventId);
    if (!event) {
      return { ok: false as const, status: 404 as const, code: 'EVENT_NOT_FOUND', message: 'Event not found or access denied' };
    }

    const id = crypto.randomUUID();
    const ftpUsername = `cam_${crypto.randomBytes(4).toString('hex')}`;
    const ftpPassword = crypto.randomBytes(9).toString('base64url');
    const ftpPasswordHash = hashFtpPassword(ftpPassword);
    const now = new Date().toISOString();
    const displayName = input.displayName?.trim() || `${spec.brand} ${spec.modelName}`;

    await this.ctx.db.run(
      `INSERT INTO c2c_camera_profiles
         (id, photographer_id, bridge_id, event_id, sub_event_label, destination_gallery, brand, model_id, model_name,
          display_name, ftp_username, ftp_password_hash, ftp_port, passive_port_range, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'waiting', $15, $15)`,
      [
        id,
        photographerId,
        input.bridgeId ?? null,
        event.id,
        input.subEventLabel?.trim() || null,
        input.destinationGallery?.trim() || 'Main Gallery',
        spec.brand,
        spec.id,
        spec.modelName,
        displayName,
        ftpUsername,
        ftpPasswordHash,
        input.ftpPort ?? 2121,
        input.passivePortRange ?? '50000-50050',
        now,
      ],
    );

    await writeAuditLog(this.ctx, {
      actorProfileId,
      actorRole: 'photographer',
      action: 'c2c.camera.created',
      resourceType: 'c2c_camera',
      resourceId: id,
      metadata: { brand: spec.brand, model_id: spec.id, event_id: event.id },
      ip,
    });

    return {
      ok: true as const,
      data: {
        camera: {
          id,
          event_id: event.id,
          event_name: event.name,
          sub_event_label: input.subEventLabel?.trim() || null,
          destination_gallery: input.destinationGallery?.trim() || 'Main Gallery',
          brand: spec.brand,
          model_id: spec.id,
          model_name: spec.modelName,
          display_name: displayName,
          ftp_username: ftpUsername,
          ftp_port: input.ftpPort ?? 2121,
          passive_port_range: input.passivePortRange ?? '50000-50050',
          status: 'waiting',
        },
        // Returned once so the photographer can enter it on the camera; only scrypt hash is stored.
        ftp_password: ftpPassword,
      },
    };
  }

  async rotateCameraCredentials(photographerId: string, actorProfileId: string, cameraId: string, ip?: string) {
    const newPassword = crypto.randomBytes(9).toString('base64url');
    const hash = hashFtpPassword(newPassword);
    const now = new Date().toISOString();
    const res = await this.ctx.db.run(
      `UPDATE c2c_camera_profiles
       SET ftp_password_hash = $1, updated_at = $2
       WHERE id = $3 AND photographer_id = $4`,
      [hash, now, cameraId, photographerId],
    );
    if (res.changes === 0) return null;
    await writeAuditLog(this.ctx, {
      actorProfileId,
      actorRole: 'photographer',
      action: 'c2c.camera.credentials_rotated',
      resourceType: 'c2c_camera',
      resourceId: cameraId,
      ip,
    });
    return { ftp_password: newPassword };
  }

  async updateCameraProfile(
    photographerId: string,
    actorProfileId: string,
    cameraId: string,
    patch: {
      eventId?: string;
      subEventLabel?: string | null;
      destinationGallery?: string;
      displayName?: string;
      status?: 'waiting' | 'connected' | 'paused' | 'error' | 'disconnected';
    },
    ip?: string,
  ) {
    if (patch.eventId) {
      const owned = await this.assertOwnedEvent(photographerId, patch.eventId);
      if (!owned) return { ok: false as const, status: 404 as const, code: 'EVENT_NOT_FOUND', message: 'Target event not found' };
    }
    const existing = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM c2c_camera_profiles WHERE id = $1 AND photographer_id = $2`,
      [cameraId, photographerId],
    );
    if (!existing) return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Camera profile not found' };

    const now = new Date().toISOString();
    await this.ctx.db.run(
      `UPDATE c2c_camera_profiles
       SET event_id = COALESCE($1, event_id),
           sub_event_label = CASE WHEN $2 IS NOT NULL THEN $3 ELSE sub_event_label END,
           destination_gallery = COALESCE($4, destination_gallery),
           display_name = COALESCE($5, display_name),
           status = COALESCE($6, status),
           updated_at = $7
       WHERE id = $8 AND photographer_id = $9`,
      [
        patch.eventId ?? null,
        patch.subEventLabel !== undefined ? 'set' : null,
        patch.subEventLabel ?? null,
        patch.destinationGallery ?? null,
        patch.displayName?.trim() || null,
        patch.status ?? null,
        now,
        cameraId,
        photographerId,
      ],
    );

    if (patch.status === 'disconnected') {
      await writeAuditLog(this.ctx, {
        actorProfileId,
        actorRole: 'photographer',
        action: 'c2c.camera.disconnected',
        resourceType: 'c2c_camera',
        resourceId: cameraId,
        ip,
      });
    }
    return { ok: true as const };
  }

  async deleteCameraProfile(photographerId: string, actorProfileId: string, cameraId: string, ip?: string) {
    const res = await this.ctx.db.run(
      `DELETE FROM c2c_camera_profiles WHERE id = $1 AND photographer_id = $2`,
      [cameraId, photographerId],
    );
    if (res.changes > 0) {
      await writeAuditLog(this.ctx, {
        actorProfileId,
        actorRole: 'photographer',
        action: 'c2c.camera.removed',
        resourceType: 'c2c_camera',
        resourceId: cameraId,
        ip,
      });
    }
    return res.changes > 0;
  }

  async bridgeHeartbeat(
    bridge: BridgeActor,
    input: { lanIp?: string; ftpPort?: number; passivePortRange?: string },
  ) {
    const now = new Date().toISOString();
    await this.ctx.db.run(
      `UPDATE c2c_bridges
       SET lan_ip = COALESCE($1, lan_ip),
           ftp_port = COALESCE($2, ftp_port),
           passive_port_range = COALESCE($3, passive_port_range),
           status = 'online',
           last_seen_at = $4,
           updated_at = $4
       WHERE id = $5`,
      [input.lanIp ?? null, input.ftpPort ?? null, input.passivePortRange ?? null, now, bridge.bridgeId],
    );

    const cameras = await this.ctx.db.query<{
      id: string;
      event_id: string;
      event_name: string;
      sub_event_label: string | null;
      destination_gallery: string;
      brand: string;
      model_id: string;
      model_name: string;
      display_name: string;
      ftp_username: string;
      ftp_password_hash: string;
      ftp_port: number;
      passive_port_range: string;
      status: string;
    }>(
      `SELECT cp.id, cp.event_id, e.name AS event_name, cp.sub_event_label, cp.destination_gallery,
              cp.brand, cp.model_id, cp.model_name, cp.display_name, cp.ftp_username, cp.ftp_password_hash,
              cp.ftp_port, cp.passive_port_range, cp.status
       FROM c2c_camera_profiles cp
       JOIN events e ON e.id = cp.event_id
       WHERE cp.photographer_id = $1 AND e.deleted_at IS NULL AND cp.status != 'disconnected'`,
      [bridge.photographerId],
    );

    return { bridge_id: bridge.bridgeId, cameras };
  }

  async upsertTransferJob(
    bridge: BridgeActor,
    input: {
      cameraProfileId: string;
      clientTransferId: string;
      originalFilename: string;
      mimeType: string;
      byteSize: number;
      sha256Hash?: string | null;
      status: 'receiving' | 'received' | 'processing' | 'uploading' | 'completed' | 'failed' | 'duplicate';
      photoAssetId?: string | null;
      speedKbps?: number | null;
      attempts?: number;
      errorCode?: string | null;
      errorMessage?: string | null;
    },
  ) {
    const cam = await this.ctx.db.get<{ id: string; event_id: string; sub_event_label: string | null }>(
      `SELECT id, event_id, sub_event_label FROM c2c_camera_profiles WHERE id = $1 AND photographer_id = $2`,
      [input.cameraProfileId, bridge.photographerId],
    );
    if (!cam) return null;

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const completedAt = input.status === 'completed' || input.status === 'duplicate' ? now : null;

    await this.ctx.db.run(
      `INSERT INTO c2c_transfer_jobs
         (id, photographer_id, bridge_id, camera_profile_id, event_id, sub_event_label, photo_asset_id,
          client_transfer_id, original_filename, mime_type, byte_size, sha256_hash, status, speed_kbps,
          attempts, error_code, error_message, created_at, updated_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18, $19)
       ON CONFLICT (camera_profile_id, client_transfer_id) DO UPDATE SET
         status = EXCLUDED.status,
         photo_asset_id = COALESCE(EXCLUDED.photo_asset_id, c2c_transfer_jobs.photo_asset_id),
         sha256_hash = COALESCE(EXCLUDED.sha256_hash, c2c_transfer_jobs.sha256_hash),
         speed_kbps = COALESCE(EXCLUDED.speed_kbps, c2c_transfer_jobs.speed_kbps),
         attempts = COALESCE(EXCLUDED.attempts, c2c_transfer_jobs.attempts),
         error_code = EXCLUDED.error_code,
         error_message = EXCLUDED.error_message,
         updated_at = EXCLUDED.updated_at,
         completed_at = COALESCE(EXCLUDED.completed_at, c2c_transfer_jobs.completed_at)`,
      [
        id,
        bridge.photographerId,
        bridge.bridgeId,
        cam.id,
        cam.event_id,
        cam.sub_event_label,
        input.photoAssetId ?? null,
        input.clientTransferId,
        input.originalFilename,
        input.mimeType,
        input.byteSize,
        input.sha256Hash ?? null,
        input.status,
        input.speedKbps ?? null,
        input.attempts ?? 0,
        input.errorCode ?? null,
        input.errorMessage ?? null,
        now,
        completedAt,
      ],
    );

    if (input.status === 'completed' || input.status === 'receiving' || input.status === 'uploading') {
      await this.ctx.db.run(
        `UPDATE c2c_camera_profiles
         SET status = CASE WHEN status = 'waiting' THEN 'connected' ELSE status END,
             last_connected_at = COALESCE(last_connected_at, $1),
             last_transfer_at = CASE WHEN $2 = 'completed' THEN $1 ELSE last_transfer_at END,
             updated_at = $1
         WHERE id = $3`,
        [now, input.status, cam.id],
      );
    }

    return { ok: true };
  }
}
