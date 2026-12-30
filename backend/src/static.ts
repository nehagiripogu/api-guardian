import express, { type Express } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { logger } from './lib/logger';

/**
 * Serves the built frontend from the API process (production single-container deployments):
 * hashed files under /assets are cached for a year, everything else that is not /api gets
 * index.html (no-cache) so client-side routes like /projects/123 load on refresh.
 */
export function serveFrontend(app: Express, dir: string) {
  const root = resolve(dir);
  const index = resolve(root, 'index.html');
  if (!existsSync(index)) {
    logger.warn({ root }, 'FRONTEND_DIST_DIR has no index.html; the website is not served');
    return;
  }
  app.use('/assets', express.static(resolve(root, 'assets'), { immutable: true, maxAge: '1y' }));
  // A missing hashed file (stale tab after a deploy) is a 404, not index.html served as JavaScript.
  app.use('/assets', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
  });
  app.use(express.static(root, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    // `root` keeps the dotfile check to the file name, so a dist folder under e.g. /home/x/.apps still works.
    res.sendFile('index.html', { root });
  });
}
