import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import type { AppConfig } from './config.ts';
import type { DbClient } from './db/types.ts';
import type { AuthProvider } from './ports/auth.ts';
import type { FaceSearchProvider } from './ports/face-search.ts';
import type { StorageProvider } from './ports/storage.ts';
import { GoogleDriveStorage } from './adapters/storage-gdrive.ts';
import { hashIpDaily } from './security/crypto.ts';
import { SlidingRateLimiter } from './security/rate-limit.ts';

export interface AppContext {
  config: AppConfig;
  db: DbClient;
  auth: AuthProvider;
  storage: StorageProvider;
  gdrive: GoogleDriveStorage | null;
  face: FaceSearchProvider;
  rateLimiter: SlidingRateLimiter;
}

export function ensureRuntimeDirs(config: AppConfig): void {
  fs.mkdirSync(config.localStorageDir, { recursive: true });
  fs.mkdirSync(config.previewCacheDir, { recursive: true });
  fs.mkdirSync(config.tempZipDir, { recursive: true });
}

export function getClientIp(c: Context): string {
  // Prefer trusted Vercel edge / proxy headers over client-controlled X-Forwarded-For left entries.
  const vercelFwd = c.req.header('x-vercel-forwarded-for');
  if (vercelFwd) {
    const ip = vercelFwd.split(',')[0]?.trim();
    if (ip) return ip;
  }
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp;

  const fwd = c.req.header('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return '127.0.0.1';
}

export function previewPath(config: AppConfig, eventId: string, photoId: string, size: 'thumb' | 'medium'): string {
  return path.join(config.previewCacheDir, eventId, `${photoId}_${size}.webp`);
}

export async function writeAuditLog(
  appCtx: AppContext,
  input: {
    actorProfileId?: string | null;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId: string;
    metadata?: Record<string, unknown>;
    ip?: string;
  },
): Promise<void> {
  await appCtx.db.run(
    `INSERT INTO audit_logs (id, actor_profile_id, actor_role, action, resource_type, resource_id, metadata_json, ip_hash, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      crypto.randomUUID(),
      input.actorProfileId ?? null,
      input.actorRole,
      input.action,
      input.resourceType,
      input.resourceId,
      JSON.stringify(input.metadata ?? {}),
      input.ip ? hashIpDaily(input.ip, appCtx.config.ipHashSalt) : null,
      new Date().toISOString(),
    ],
  );
}

export async function enqueueJob(
  db: DbClient,
  input: {
    eventId?: string | null;
    photoAssetId?: string | null;
    photographerId?: string | null;
    jobType:
      | 'extract_metadata'
      | 'generate_preview'
      | 'face_index'
      | 'zip_export'
      | 'delete_asset'
      | 'delete_event_cleanup'
      | 'purge_face_index';
    payload?: Record<string, unknown>;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO processing_jobs
       (id, event_id, photo_asset_id, photographer_id, job_type, status, attempts, max_attempts, run_after, payload_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'queued', 0, 5, $6, $7, $8, $9)`,
    [
      id,
      input.eventId ?? null,
      input.photoAssetId ?? null,
      input.photographerId ?? null,
      input.jobType,
      now,
      JSON.stringify(input.payload ?? {}),
      now,
      now,
    ],
  );
  return id;
}
