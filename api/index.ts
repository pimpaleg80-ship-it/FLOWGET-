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

export default async function vercelHandler(req: Request): Promise<Response> {
  const fn = await getHandler();
  return fn(req);
}
