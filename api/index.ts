import { handle } from 'hono/vercel';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

let handlerPromise: Promise<(req: Request) => Promise<Response> | Response> | null = null;

async function getHandler() {
  if (!handlerPromise) {
    handlerPromise = createApp(loadConfig()).then(({ app }) => handle(app));
  }
  return handlerPromise;
}

async function vercelHandler(req: Request): Promise<Response> {
  const fn = await getHandler();
  return fn(req);
}

// Expose `.fetch` so Vercel's Node Lambda runtime dispatches Web Request/Response
// while direct callers can still invoke `vercelHandler(req)` as a function.
vercelHandler.fetch = vercelHandler;

export default vercelHandler;
