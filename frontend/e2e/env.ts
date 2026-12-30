import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Settings for the end-to-end run. The backend and frontend run on their own ports (4100/5174) against
 * their own database, so a running dev server and its data are never touched.
 */
export const E2E_API_PORT = 4100;
export const E2E_WEB_PORT = 5174;
/**
 * E2E_PRODUCTION=1 tests the production build the Docker image runs: compiled backend with
 * NODE_ENV=production serving frontend/dist on one port. Build both apps first.
 */
export const PRODUCTION = process.env.E2E_PRODUCTION === '1';
export const E2E_WEB_URL = PRODUCTION
  ? `http://localhost:${E2E_API_PORT}`
  : `http://localhost:${E2E_WEB_PORT}`;
export const BACKEND_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../backend');

/** E2E_DATABASE_URL, or backend/.env's DATABASE_URL with the database renamed to apiguardian_e2e. */
export function e2eDatabaseUrl(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL;
  const envFile = resolve(BACKEND_DIR, '.env');
  const line = existsSync(envFile)
    ? readFileSync(envFile, 'utf8')
        .split(/\r?\n/)
        .find((l) => /^\s*DATABASE_URL\s*=/.test(l))
    : undefined;
  if (!line)
    throw new Error('Set E2E_DATABASE_URL or DATABASE_URL in backend/.env to run the E2E tests');
  const url = new URL(line.replace(/^\s*DATABASE_URL\s*=\s*/, '').replace(/^["']|["']$/g, ''));
  url.pathname = '/apiguardian_e2e';
  return url.toString();
}

/** Environment for the E2E backend: throwaway secrets, GitHub sign-in off; test mode unless PRODUCTION. */
export function backendEnv(): Record<string, string> {
  return {
    NODE_ENV: PRODUCTION ? 'production' : 'test',
    ...(PRODUCTION && { FRONTEND_DIST_DIR: resolve(BACKEND_DIR, '../frontend/dist') }),
    LOG_LEVEL: 'warn',
    API_PORT: String(E2E_API_PORT),
    DATABASE_URL: e2eDatabaseUrl(),
    // Test-only values; this database is wiped before every run.
    JWT_ACCESS_SECRET: 'e2e-access-secret-0123456789abcdef0123456789',
    ENCRYPTION_KEY: 'e2'.repeat(32),
    FRONTEND_URL: E2E_WEB_URL,
    CORS_ORIGIN: E2E_WEB_URL,
    PUBLIC_API_URL: `http://localhost:${E2E_API_PORT}`,
    GITHUB_CLIENT_ID: '',
    GITHUB_CLIENT_SECRET: '',
  };
}
