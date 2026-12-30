import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/lib/config';

describe('serving the built frontend (FRONTEND_DIST_DIR)', () => {
  let dir: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ag-dist-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
    writeFileSync(join(dir, 'theme-init.js'), '/* theme */');
    config.FRONTEND_DIST_DIR = dir;
    app = createApp();
  });

  afterAll(() => {
    config.FRONTEND_DIST_DIR = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves index.html for client-side routes, uncached', async () => {
    for (const path of ['/', '/projects/abc/compare', '/login']) {
      const res = await request(app).get(path).expect(200);
      expect(res.text).toContain('<div id="root">');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('caches hashed assets for a year and 404s missing ones instead of returning HTML', async () => {
    const js = await request(app).get('/assets/index-abc123.js').expect(200);
    expect(js.headers['cache-control']).toContain('immutable');
    await request(app).get('/assets/missing.js').expect(404);
    await request(app).get('/theme-init.js').expect(200);
  });

  it('keeps unknown API routes as JSON 404s', async () => {
    const res = await request(app).get('/api/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    await request(app).get('/api').expect(404);
  });

  it('allows only same-origin scripts (no inline) through the security headers', async () => {
    const res = await request(app).get('/').expect(200);
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
  });
});
