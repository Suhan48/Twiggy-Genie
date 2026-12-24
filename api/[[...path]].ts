import path from 'node:path';

// Serverless (Vercel) bootstrap for the Twiggy Genie Express app.
// The function filesystem is read-only except /tmp, so the SQLite database lives
// in /tmp and is re-created + re-seeded on each cold start.
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.DATABASE_PATH = process.env.DATABASE_PATH || '/tmp/twiggy.db';
process.env.DATASET_DIR =
  process.env.DATASET_DIR || path.join(process.cwd(), 'data', 'dataset', 'twiggy_genie_v1');

type ExpressApp = (req: unknown, res: unknown) => void;

let appPromise: Promise<ExpressApp> | null = null;

async function loadApp(): Promise<ExpressApp> {
  // Dynamic import so the env overrides above are set before config.ts evaluates process.env.
  const mod = await import('../src/server/index.js');
  return mod.createApp() as ExpressApp;
}

export default async function handler(req: unknown, res: unknown): Promise<void> {
  if (!appPromise) appPromise = loadApp();
  const app = await appPromise;
  await (app as (r: unknown, s: unknown) => Promise<void> | void)(req, res);
}
