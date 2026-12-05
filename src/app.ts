import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { LocalAuthProvider } from './adapters/auth-local.ts';
import { SupabaseAuthProvider } from './adapters/auth-supabase.ts';
import { PythonFaceSearchClient } from './adapters/face-python.ts';
import { GoogleDriveStorage } from './adapters/storage-gdrive.ts';
import { LocalDiskStorage } from './adapters/storage-local.ts';
import type { AppConfig } from './config.ts';
import { ensureRuntimeDirs, type AppContext } from './context.ts';
import { createDb } from './db/index.ts';
import type { FaceSearchProvider } from './ports/face-search.ts';
import type { StorageProvider } from './ports/storage.ts';
import { createAdminRoutes } from './routes/admin.ts';
import { createAlbumRoutes } from './routes/albums.ts';
import { createAuthRoutes } from './routes/auth.ts';
import { createBillingRoutes } from './routes/billing.ts';
import { createC2cRoutes } from './routes/c2c.ts';
import { createCronRoutes } from './routes/cron.ts';
import { createGoogleRoutes } from './routes/google.ts';
import { createGuestRoutes } from './routes/guest.ts';
import { createInternalRoutes } from './routes/internal.ts';
import { createMediaRoutes } from './routes/media.ts';
import { createPaymentRoutes } from './routes/payments.ts';
import { createPhotographerRoutes } from './routes/photographer.ts';
import { createPublicAlbumRoutes } from './routes/public-albums.ts';
import { createQrRoutes } from './routes/qr.ts';
import { PlansService } from './services/billing/plans.service.ts';
import { SlidingRateLimiter } from './security/rate-limit.ts';

export interface CreateAppOptions {
  faceProvider?: FaceSearchProvider;
  storageProvider?: StorageProvider;
}

export async function createApp(
  config: AppConfig,
  options: CreateAppOptions = {},
): Promise<{ app: Hono; ctx: AppContext }> {
  ensureRuntimeDirs(config);
  const db = await createDb(config);

  const auth =
    config.authMode === 'supabase'
      ? new SupabaseAuthProvider(db, config)
      : new LocalAuthProvider(db, config);

  if (auth.ensureBootstrapAdmin && (auth instanceof LocalAuthProvider || config.nodeEnv !== 'test')) {
    await auth.ensureBootstrapAdmin();
  }

  let gdrive: GoogleDriveStorage | null = null;
  let storage: StorageProvider;
  if (options.storageProvider) {
    storage = options.storageProvider;
  } else if (
    config.storageMode === 'gdrive' ||
    Boolean(config.googleClientId && config.googleClientSecret && config.nodeEnv !== 'test')
  ) {
    gdrive = new GoogleDriveStorage(db, config);
    storage = gdrive;
  } else {
    storage = new LocalDiskStorage(config.localStorageDir);
  }

  const face = options.faceProvider ?? new PythonFaceSearchClient(config.faceServiceUrl);

  const ctx: AppContext = {
    config,
    db,
    auth,
    storage,
    gdrive,
    face,
    rateLimiter: new SlidingRateLimiter(),
  };

  const app = new Hono();

  app.onError((err, c) => {
    console.error('[HTTP ERROR]', err);
    const message = config.nodeEnv === 'production' ? 'Internal server error' : err.message;
    return c.json({ ok: false, error: { code: 'INTERNAL_ERROR', message } }, 500);
  });

  app.get('/health', async (c) => {
    const faceHealth = await ctx.face.health();
    return c.json({
      ok: true,
      mode: {
        auth: ctx.config.authMode,
        db: ctx.config.dbDriver,
        storage: ctx.storage.providerName,
      },
      face_service: faceHealth,
    });
  });

  app.route('/api/google', createGoogleRoutes(ctx));
  app.route('/api/albums', createAlbumRoutes(ctx));
  app.route('/api/media', createMediaRoutes(ctx));
  app.route('/api/internal', createInternalRoutes(ctx));
  app.route('/api/cron', createCronRoutes(ctx));
  app.route('/api/qr', createQrRoutes(ctx));
  app.route('/api/public', createPublicAlbumRoutes(ctx));

  app.route('/api/v1/auth', createAuthRoutes(ctx));
  app.route('/api/v1/admin', createAdminRoutes(ctx));
  app.route('/api/v1/photographer', createPhotographerRoutes(ctx));
  app.route('/api/v1/guest', createGuestRoutes(ctx));
  app.route('/api/v1/billing', createBillingRoutes(ctx));
  app.route('/api/v1/c2c', createC2cRoutes(ctx));
  app.route('/api/v1/payments', createPaymentRoutes(ctx));
  app.get('/api/v1/plans', async (c) => {
    const items = await new PlansService(ctx).listPlans(false);
    return c.json({ ok: true, data: { items } });
  });

  // Serve built React SPA assets + public files when dist/ exists (after vite build).
  const distDir = path.resolve('dist');
  const distIndex = path.join(distDir, 'index.html');
  const spaMime: Record<string, string> = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.json': 'application/json',
  };
  const serveDistAsset = (reqPath: string): Response | null => {
    const rel = reqPath.replace(/^\/+/, '');
    const resolved = path.resolve(distDir, rel);
    if (!resolved.startsWith(distDir + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return null;
    }
    const ext = path.extname(resolved).toLowerCase();
    return new Response(fs.readFileSync(resolved), {
      headers: { 'content-type': spaMime[ext] ?? 'application/octet-stream' },
    });
  };
  app.get('/assets/*', (c) => serveDistAsset(c.req.path) ?? c.notFound());
  app.get('/images/*', (c) => serveDistAsset(c.req.path) ?? c.notFound());
  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/') || c.req.path === '/health') {
      return c.notFound();
    }
    if (!fs.existsSync(distIndex)) {
      return c.text('Frontend build not found. Run `npm run dev` (Vite on :5173) or `npm run build`.', 404);
    }
    return c.html(fs.readFileSync(distIndex, 'utf8'));
  });

  return { app, ctx };
}
