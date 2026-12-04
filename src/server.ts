import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startJobLoop } from './jobs/runner.ts';

const config = loadConfig();
const { app, ctx } = await createApp(config);
const stopJobs = startJobLoop(ctx, config.dbDriver === 'postgres' ? 5000 : 1000);

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `[flowget-backend] listening on http://localhost:${info.port} ` +
      `(auth=${config.authMode}, db=${config.dbDriver}, storage=${config.storageMode})`,
  );
});

async function shutdown(): Promise<void> {
  stopJobs();
  server.close();
  await ctx.db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
