import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { ImageJobService } from '../src/services/images/image-job.service.ts';
import { processImageWithSharp } from '../src/services/images/sharp-processor.service.ts';
import type { AppContext } from '../src/context.ts';

describe('FLUXGET Sharp Engine & Durable Image Job Queue', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-sharp-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'test.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      PREVIEW_CACHE_DIR: path.join(tmpDir, 'previews'),
      TEMP_ZIP_DIR: path.join(tmpDir, 'zips'),
    });
    const built = await createApp(cfg);
    app = built.app;
    ctx = built.ctx;
  });

  after(async () => {
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('processes JPEG, PNG (with alpha), and WebP with EXIF orientation and generates 3 bounded WebP variants', async () => {
    // 1. JPEG 2400x1600 with EXIF orientation=6 (90deg CW -> effective 1600x2400)
    const jpegBuf = await sharp({
      create: { width: 2400, height: 1600, channels: 3, background: { r: 122, g: 12, b: 46 } },
    })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 90 })
      .toBuffer();

    const jpegOut = await processImageWithSharp(jpegBuf, '11111111-1111-4111-8111-111111111111', 'Portrait Wedding.jpg');
    assert.equal(jpegOut.originalWidth, 1600);
    assert.equal(jpegOut.originalHeight, 2400);
    assert.equal(jpegOut.thumbnail.height, 400);
    assert.equal(jpegOut.preview.height, 1200);
    assert.equal(jpegOut.largePreview.height, 2000);
    assert.equal(jpegOut.thumbnail.filename.endsWith('_thumb_400.webp'), true);

    // 2. PNG 800x600 with alpha transparency (must not upscale beyond 800x600)
    const pngBuf = await sharp({
      create: { width: 800, height: 600, channels: 4, background: { r: 255, g: 224, b: 102, alpha: 0.5 } },
    })
      .png()
      .toBuffer();
    const pngOut = await processImageWithSharp(pngBuf, '22222222-2222-4222-8222-222222222222', 'Logo Overlay.png');
    assert.equal(pngOut.thumbnail.width, 400);
    assert.equal(pngOut.preview.width, 800); // withoutEnlargement preserves 800px
    assert.equal(pngOut.largePreview.width, 800);

    // 3. WebP 1500x1000
    const webpBuf = await sharp({
      create: { width: 1500, height: 1000, channels: 3, background: { r: 30, g: 40, b: 90 } },
    })
      .webp({ quality: 85 })
      .toBuffer();
    const webpOut = await processImageWithSharp(webpBuf, '33333333-3333-4333-8333-333333333333', 'Stage.webp');
    assert.equal(webpOut.thumbnail.width, 400);
    assert.equal(webpOut.preview.width, 1200);
    assert.equal(webpOut.largePreview.width, 1500);
  });

  it('recovers stale processing jobs and retries failed jobs via /api/internal/images/process and /retry', async () => {
    const login = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ctx.config.localAdminEmail, password: ctx.config.localAdminPassword }),
    });
    assert.equal(login.status, 200);
    const adminJwt = ((await login.json()) as { data: { access_token: string } }).data.access_token;

    // Insert a stale 'running' job (locked 10 minutes ago) with no photo_asset_id (will skip & succeed cleanly)
    const staleJobId = '44444444-4444-4444-8444-444444444444';
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await ctx.db.run(
      `INSERT INTO processing_jobs (id, job_type, status, attempts, max_attempts, run_after, locked_at, locked_by, created_at, updated_at)
       VALUES ($1, 'generate_preview', 'running', 1, 5, $2, $2, 'dead-worker', $2, $2)`,
      [staleJobId, tenMinAgo],
    );

    const procRes = await app.request('/api/internal/images/process', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 5, concurrency: 2 }),
    });
    assert.equal(procRes.status, 200);
    const procJson = (await procRes.json()) as { data: { processed: number; succeeded: number } };
    assert.equal(procJson.data.processed >= 1, true);
    assert.equal(procJson.data.succeeded >= 1, true);

    const row = await ctx.db.get<{ status: string }>(`SELECT status FROM processing_jobs WHERE id = $1`, [staleJobId]);
    assert.equal(row?.status, 'succeeded');

    // Verify retry endpoint requires auth and handles failed job recovery
    const unauth = await app.request('/api/internal/images/retry', { method: 'POST' });
    assert.equal(unauth.status, 401);

    const failJobId = '55555555-5555-4555-8555-555555555555';
    await ctx.db.run(
      `INSERT INTO processing_jobs (id, job_type, status, attempts, max_attempts, run_after, created_at, updated_at)
       VALUES ($1, 'generate_preview', 'failed', 1, 5, $2, $2, $2)`,
      [failJobId, tenMinAgo],
    );
    const retryRes = await app.request('/api/internal/images/retry', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(retryRes.status, 200);
    const retriedRow = await ctx.db.get<{ status: string }>(`SELECT status FROM processing_jobs WHERE id = $1`, [failJobId]);
    assert.equal(retriedRow?.status, 'succeeded');

    // Silence unused import warning
    assert.ok(ImageJobService);
  });
});
