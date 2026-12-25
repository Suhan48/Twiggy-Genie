import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

// Vercel serverless entrypoint for Twiggy Genie.
// SQLite lives in /tmp (writable) on Vercel; dataset JSON is bundled via includeFiles.
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
if (!process.env.DATABASE_PATH) {
  process.env.DATABASE_PATH = '/tmp/twiggy.db';
}
if (!process.env.DATASET_DIR) {
  process.env.DATASET_DIR = path.join(process.cwd(), 'data', 'dataset', 'twiggy_genie_v1');
}

import { createApp } from '../src/server/index.js';

const app = createApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  app(req, res);
}
