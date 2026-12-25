import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

// Set serverless defaults BEFORE lazily importing the Express app (ESM hoists static imports).
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
if (!process.env.DATABASE_PATH) {
  process.env.DATABASE_PATH = '/tmp/twiggy.db';
}
if (!process.env.DATASET_DIR) {
  process.env.DATASET_DIR = path.join(process.cwd(), 'data', 'dataset', 'twiggy_genie_v1');
}

type AppHandler = (req: IncomingMessage, res: ServerResponse) => void;
let cachedApp: AppHandler | null = null;

async function loadApp(): Promise<AppHandler> {
  if (cachedApp) return cachedApp;
  const dbMod = await import('../src/server/db.js');
  await dbMod.initDb();
  const mod = await import('../src/server/index.js');
  cachedApp = mod.createApp() as unknown as AppHandler;
  return cachedApp;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await loadApp();
    return app(req, res);
  } catch (err) {
    console.error('[vercel handler boot error]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: 'SERVERLESS_INIT_ERROR',
          message: err instanceof Error ? err.message : 'Failed to initialize Twiggy Genie backend.',
        })
      );
    }
  }
}
