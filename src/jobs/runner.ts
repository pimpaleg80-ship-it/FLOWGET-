import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { enqueueJob, previewPath, type AppContext } from '../context.ts';

interface JobRow {
  id: string;
  event_id: string | null;
  photo_asset_id: string | null;
  photographer_id: string | null;
  job_type: string;
  attempts: number;
  max_attempts: number;
  payload_json: string | Record<string, unknown>;
}

function parseJsonValue<T>(raw: string | T): T {
  return typeof raw === 'string' ? (JSON.parse(raw) as T) : raw;
}

const WORKER_ID = `worker-${process.pid}`;

async function claimNextJob(appCtx: AppContext): Promise<JobRow | null> {
  const now = new Date().toISOString();
  const staleLease = new Date(Date.now() - 5 * 60 * 1000).toISOString();

  if (appCtx.db.dialect === 'postgres') {
    const claimed = await appCtx.db.get<JobRow>(
      `UPDATE processing_jobs
       SET status = 'running', locked_at = $1, locked_by = $2, updated_at = $1
       WHERE id = (
         SELECT id FROM processing_jobs
         WHERE (status = 'queued' AND run_after <= $1)
            OR (status = 'running' AND locked_at <= $3)
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id, event_id, photo_asset_id, photographer_id, job_type, attempts, max_attempts, payload_json::text AS payload_json`,
      [now, WORKER_ID, staleLease],
    );
    return claimed ?? null;
  }

  return appCtx.db.transaction(async (tx) => {
    const next = await tx.get<JobRow>(
      `SELECT id, event_id, photo_asset_id, photographer_id, job_type, attempts, max_attempts, payload_json
       FROM processing_jobs
       WHERE (status = 'queued' AND run_after <= $1)
          OR (status = 'running' AND locked_at <= $2)
       ORDER BY created_at ASC
       LIMIT 1`,
      [now, staleLease],
    );
    if (!next) return null;
    await tx.run(
      `UPDATE processing_jobs SET status = 'running', locked_at = $1, locked_by = $2, updated_at = $1 WHERE id = $3`,
      [now, WORKER_ID, next.id],
    );
    return next;
  });
}

async function handleGeneratePreviewAndMetadata(appCtx: AppContext, job: JobRow): Promise<void> {
  if (!job.photo_asset_id || !job.event_id || !job.photographer_id) return;
  const asset = await appCtx.db.get<{
    id: string;
    storage_object_id: string;
    media_type: string;
    deleted_at: string | null;
  }>(
    `SELECT id, storage_object_id, media_type, deleted_at FROM photo_assets WHERE id = $1`,
    [job.photo_asset_id],
  );
  if (!asset || asset.deleted_at) return;
  if (asset.media_type !== 'image') {
    await appCtx.db.run(
      `UPDATE photo_assets SET status = 'ready', updated_at = $1 WHERE id = $2 AND deleted_at IS NULL`,
      [new Date().toISOString(), asset.id],
    );
    return;
  }

  const { default: sharp } = await import('sharp');
  const buffer = await appCtx.storage.getObjectBuffer(job.photographer_id, asset.storage_object_id);
  const meta = await sharp(buffer).rotate().metadata();

  const thumbOut = previewPath(appCtx.config, job.event_id, asset.id, 'thumb');
  const medOut = previewPath(appCtx.config, job.event_id, asset.id, 'medium');
  await fsp.mkdir(path.dirname(thumbOut), { recursive: true });

  await sharp(buffer)
    .rotate()
    .resize({ width: 400, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(thumbOut);

  await sharp(buffer)
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .webp({ quality: 85 })
    .toFile(medOut);

  const now = new Date().toISOString();
  await appCtx.db.run(
    `UPDATE photo_assets
     SET width = $1, height = $2, preview_object_id = $3, status = 'ready', updated_at = $4
     WHERE id = $5 AND deleted_at IS NULL`,
    [meta.width ?? null, meta.height ?? null, `${job.event_id}/${asset.id}`, now, asset.id],
  );

  // If face search is already enabled for this event, queue async face indexing.
  const fsSetting = await appCtx.db.get<{ enabled: number | boolean }>(
    `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
    [job.event_id],
  );
  if (fsSetting && Boolean(fsSetting.enabled)) {
    await enqueueJob(appCtx.db, {
      eventId: job.event_id,
      photoAssetId: asset.id,
      photographerId: job.photographer_id,
      jobType: 'face_index',
    });
  }
}

async function handleFaceIndex(appCtx: AppContext, job: JobRow): Promise<void> {
  if (!job.photo_asset_id || !job.event_id || !job.photographer_id) return;
  const setting = await appCtx.db.get<{ enabled: number | boolean }>(
    `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
    [job.event_id],
  );
  if (!setting || !Boolean(setting.enabled)) return;

  const asset = await appCtx.db.get<{ storage_object_id: string; deleted_at: string | null }>(
    `SELECT storage_object_id, deleted_at FROM photo_assets WHERE id = $1`,
    [job.photo_asset_id],
  );
  if (!asset || asset.deleted_at) return;

  const buf = await appCtx.storage.getObjectBuffer(job.photographer_id, asset.storage_object_id);
  const faces = await appCtx.face.extractFaces(buf, `${job.photo_asset_id}.jpg`);

  await appCtx.db.run(`DELETE FROM face_index_records WHERE photo_asset_id = $1`, [job.photo_asset_id]);
  const now = new Date().toISOString();
  for (const face of faces) {
    await appCtx.db.run(
      `INSERT INTO face_index_records
         (id, event_id, photo_asset_id, provider, embedding_json, bbox_json, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7)`,
      [
        crypto.randomUUID(),
        job.event_id,
        job.photo_asset_id,
        appCtx.face.providerName,
        JSON.stringify(face.embedding),
        JSON.stringify(face.bbox),
        now,
      ],
    );
  }
}

async function handleZipExport(appCtx: AppContext, job: JobRow): Promise<Record<string, unknown>> {
  const payload = parseJsonValue<{ photoIds: string[]; accessTokenId: string; ipHash: string }>(
    job.payload_json as string,
  );
  if (!job.event_id) throw new Error('Missing event_id on zip_export');

  const placeholders = payload.photoIds.map((_, i) => `$${i + 2}`).join(', ');
  const rows = await appCtx.db.query<{
    id: string;
    photographer_id: string;
    storage_object_id: string;
    original_filename: string;
  }>(
    `SELECT id, photographer_id, storage_object_id, original_filename
     FROM photo_assets
     WHERE event_id = $1 AND status = 'ready' AND deleted_at IS NULL AND id IN (${placeholders})`,
    [job.event_id, ...payload.photoIds],
  );

  await fsp.mkdir(appCtx.config.tempZipDir, { recursive: true });
  const zipPath = path.join(appCtx.config.tempZipDir, `${job.id}.zip`);
  const out = fs.createWriteStream(zipPath);
  const archive = new ZipArchive({ store: true });
  archive.pipe(out);

  const usedNames = new Set<string>();
  for (const row of rows) {
    const stream = await appCtx.storage.getObjectStream(row.photographer_id, row.storage_object_id);
    let name = row.original_filename;
    if (usedNames.has(name)) {
      name = `${row.id.slice(0, 8)}-${name}`;
    }
    usedNames.add(name);
    archive.append(stream, { name });
  }

  await archive.finalize();
  await new Promise<void>((resolve, reject) => {
    out.on('close', () => resolve());
    out.on('error', reject);
  });

  const stat = await fsp.stat(zipPath);
  await appCtx.db.run(
    `INSERT INTO download_logs (id, event_id, photo_asset_id, access_token_id, download_type, asset_count, bytes_served, ip_hash, created_at)
     VALUES ($1, $2, NULL, $3, 'zip', $4, $5, $6, $7)`,
    [
      crypto.randomUUID(),
      job.event_id,
      payload.accessTokenId,
      rows.length,
      stat.size,
      payload.ipHash,
      new Date().toISOString(),
    ],
  );
  return { zipPath, bytes: stat.size, count: rows.length };
}

async function deleteAssetArtifacts(appCtx: AppContext, asset: {
  id: string;
  event_id: string;
  photographer_id: string;
  storage_object_id: string;
}): Promise<void> {
  await appCtx.storage.deleteObject(asset.photographer_id, asset.storage_object_id);
  await fsp.rm(previewPath(appCtx.config, asset.event_id, asset.id, 'thumb'), { force: true });
  await fsp.rm(previewPath(appCtx.config, asset.event_id, asset.id, 'medium'), { force: true });
  await appCtx.db.run(`DELETE FROM face_index_records WHERE photo_asset_id = $1`, [asset.id]);
  const now = new Date().toISOString();
  await appCtx.db.run(
    `UPDATE photo_assets SET status = 'deleted', deleted_at = COALESCE(deleted_at, $1), deletion_error = NULL, updated_at = $1 WHERE id = $2`,
    [now, asset.id],
  );
}

async function handleDeleteAsset(appCtx: AppContext, job: JobRow): Promise<void> {
  if (!job.photo_asset_id) return;
  const asset = await appCtx.db.get<{
    id: string;
    event_id: string;
    photographer_id: string;
    storage_object_id: string;
  }>(
    `SELECT id, event_id, photographer_id, storage_object_id FROM photo_assets WHERE id = $1`,
    [job.photo_asset_id],
  );
  if (!asset) return;
  await deleteAssetArtifacts(appCtx, asset);
}

async function handleDeleteEventCleanup(appCtx: AppContext, job: JobRow): Promise<void> {
  if (!job.event_id) return;
  const assets = await appCtx.db.query<{
    id: string;
    event_id: string;
    photographer_id: string;
    storage_object_id: string;
  }>(
    `SELECT id, event_id, photographer_id, storage_object_id
     FROM photo_assets WHERE event_id = $1 AND status != 'deleted'`,
    [job.event_id],
  );
  for (const asset of assets) {
    await deleteAssetArtifacts(appCtx, asset);
  }
  await fsp.rm(path.join(appCtx.config.previewCacheDir, job.event_id), { recursive: true, force: true });
  await appCtx.db.run(`DELETE FROM face_index_records WHERE event_id = $1`, [job.event_id]);
  const now = new Date().toISOString();
  await appCtx.db.run(
    `UPDATE face_search_settings SET enabled = $1, purged_at = $2, updated_at = $2 WHERE event_id = $3`,
    [appCtx.db.dialect === 'postgres' ? false : 0, now, job.event_id],
  );
  await appCtx.db.run(
    `UPDATE events SET deleted_at = COALESCE(deleted_at, $1), updated_at = $1 WHERE id = $2`,
    [now, job.event_id],
  );
}

async function handlePurgeFaceIndex(appCtx: AppContext, job: JobRow): Promise<void> {
  if (!job.event_id) return;
  await appCtx.db.run(`DELETE FROM face_index_records WHERE event_id = $1`, [job.event_id]);
  const now = new Date().toISOString();
  await appCtx.db.run(
    `UPDATE face_search_settings SET purged_at = $1, updated_at = $1 WHERE event_id = $2`,
    [now, job.event_id],
  );
}

export async function runNextJobOnce(appCtx: AppContext): Promise<boolean> {
  const job = await claimNextJob(appCtx);
  if (!job) return false;

  try {
    let result: Record<string, unknown> | null = null;
    if (job.job_type === 'generate_preview' || job.job_type === 'extract_metadata') {
      await handleGeneratePreviewAndMetadata(appCtx, job);
    } else if (job.job_type === 'face_index') {
      await handleFaceIndex(appCtx, job);
    } else if (job.job_type === 'zip_export') {
      result = await handleZipExport(appCtx, job);
    } else if (job.job_type === 'delete_asset') {
      await handleDeleteAsset(appCtx, job);
    } else if (job.job_type === 'delete_event_cleanup') {
      await handleDeleteEventCleanup(appCtx, job);
    } else if (job.job_type === 'purge_face_index') {
      await handlePurgeFaceIndex(appCtx, job);
    }

    await appCtx.db.run(
      `UPDATE processing_jobs SET status = 'succeeded', result_json = $1, last_error = NULL, updated_at = $2 WHERE id = $3`,
      [result ? JSON.stringify(result) : null, new Date().toISOString(), job.id],
    );
  } catch (err) {
    const attempts = job.attempts + 1;
    const isDead = attempts >= job.max_attempts;
    const backoffSec = Math.min(1800, 15 * 2 ** attempts);
    const nextRun = new Date(Date.now() + backoffSec * 1000).toISOString();
    const message = err instanceof Error ? err.message : String(err);

    await appCtx.db.run(
      `UPDATE processing_jobs
       SET status = $1, attempts = $2, run_after = $3, last_error = $4, locked_at = NULL, locked_by = NULL, updated_at = $5
       WHERE id = $6`,
      [isDead ? 'dead_letter' : 'queued', attempts, nextRun, message, new Date().toISOString(), job.id],
    );
  }
  return true;
}

export async function drainAllJobs(appCtx: AppContext, maxJobs = 100): Promise<number> {
  let processed = 0;
  while (processed < maxJobs) {
    const ran = await runNextJobOnce(appCtx);
    if (!ran) break;
    processed++;
  }
  return processed;
}

export function startJobLoop(appCtx: AppContext, intervalMs = 1000): () => void {
  let stopped = false;
  let running = false;
  const timer = setInterval(async () => {
    if (stopped || running) return;
    running = true;
    try {
      await drainAllJobs(appCtx, 10);
    } finally {
      running = false;
    }
  }, intervalMs);

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
