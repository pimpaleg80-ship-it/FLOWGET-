import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startJobLoop } from './jobs/runner.ts';

const config = loadConfig();
const { ctx } = await createApp(config);
const stopJobs = startJobLoop(ctx, 750);

console.log(`[flowget-worker] running background job loop (db=${config.dbDriver}, storage=${config.storageMode})`);

async function shutdown(): Promise<void> {
  stopJobs();
  await ctx.db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
