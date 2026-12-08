import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';

/**
 * Extract faces via the Python face_service and persist embeddings for a single photo asset.
 * Returns the number of detected faces stored in face_index_records.
 */
export async function indexSinglePhotoFaces(
  appCtx: AppContext,
  input: { eventId: string; photoAssetId: string; photographerId: string },
): Promise<number> {
  const setting = await appCtx.db.get<{ enabled: number | boolean }>(
    `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
    [input.eventId],
  );
  if (!setting || !Boolean(setting.enabled)) return 0;

  const asset = await appCtx.db.get<{ storage_object_id: string; deleted_at: string | null }>(
    `SELECT storage_object_id, deleted_at FROM photo_assets WHERE id = $1`,
    [input.photoAssetId],
  );
  if (!asset || asset.deleted_at) return 0;

  const buf = await appCtx.storage.getObjectBuffer(input.photographerId, asset.storage_object_id);
  const faces = await appCtx.face.extractFaces(buf, `${input.photoAssetId}.jpg`);

  await appCtx.db.run(`DELETE FROM face_index_records WHERE photo_asset_id = $1`, [input.photoAssetId]);
  const now = new Date().toISOString();
  for (const face of faces) {
    await appCtx.db.run(
      `INSERT INTO face_index_records
         (id, event_id, photo_asset_id, provider, embedding_json, bbox_json, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7)`,
      [
        crypto.randomUUID(),
        input.eventId,
        input.photoAssetId,
        appCtx.face.providerName,
        JSON.stringify(face.embedding),
        JSON.stringify(face.bbox),
        now,
      ],
    );
  }

  // Mark queued/missing face_index job succeeded so 0-face photos aren't re-scanned repeatedly.
  const existingJob = await appCtx.db.get<{ id: string }>(
    `SELECT id FROM processing_jobs WHERE photo_asset_id = $1 AND job_type = 'face_index' LIMIT 1`,
    [input.photoAssetId],
  );
  if (existingJob) {
    await appCtx.db.run(
      `UPDATE processing_jobs SET status = 'succeeded', updated_at = $1 WHERE photo_asset_id = $2 AND job_type = 'face_index'`,
      [now, input.photoAssetId],
    );
  } else {
    await appCtx.db.run(
      `INSERT INTO processing_jobs
         (id, event_id, photo_asset_id, photographer_id, job_type, status, attempts, max_attempts, run_after, payload_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'face_index', 'succeeded', 1, 5, $5, '{}', $5, $5)`,
      [crypto.randomUUID(), input.eventId, input.photoAssetId, input.photographerId, now],
    );
  }

  return faces.length;
}

/**
 * Lazily indexes up to `limit` unindexed image assets in an event via Python face_service.
 */
export async function indexEventUnindexedPhotos(
  appCtx: AppContext,
  eventId: string,
  limit = 10,
): Promise<number> {
  const setting = await appCtx.db.get<{ enabled: number | boolean }>(
    `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
    [eventId],
  );
  if (!setting || !Boolean(setting.enabled)) return 0;

  const pending = await appCtx.db.query<{ id: string; photographer_id: string }>(
    `SELECT pa.id, pa.photographer_id
     FROM photo_assets pa
     WHERE pa.event_id = $1
       AND pa.media_type = 'image'
       AND pa.status = 'ready'
       AND pa.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM face_index_records fir WHERE fir.photo_asset_id = pa.id)
       AND NOT EXISTS (
         SELECT 1 FROM processing_jobs pj
         WHERE pj.photo_asset_id = pa.id AND pj.job_type = 'face_index' AND pj.status = 'succeeded'
       )
     ORDER BY pa.created_at DESC
     LIMIT $2`,
    [eventId, limit],
  );

  let indexedCount = 0;
  for (const row of pending) {
    try {
      await indexSinglePhotoFaces(appCtx, {
        eventId,
        photoAssetId: row.id,
        photographerId: row.photographer_id,
      });
      indexedCount += 1;
    } catch {
      // Keep scanning remaining photos even if one Drive/decode fails
    }
  }
  return indexedCount;
}
