import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Tests never touch the dev database: TEST_DATABASE_URL wins, otherwise the dev
 * DATABASE_URL from backend/.env is reused with the database renamed to apiguardian_test.
 */
export function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envFile = resolve(__dirname, '../../.env');
  const devUrl = existsSync(envFile) ? parse(readFileSync(envFile)).DATABASE_URL : undefined;
  if (!devUrl) return 'mysql://root:root@localhost:3306/apiguardian_test';
  const url = new URL(devUrl);
  url.pathname = '/apiguardian_test';
  return url.toString();
}

export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  JWT_ACCESS_SECRET: 'test-secret-that-is-definitely-longer-than-32-chars',
  ENCRYPTION_KEY: 'ab'.repeat(32),
  FRONTEND_URL: 'http://localhost:5173',
  GITHUB_CLIENT_ID: 'test-client-id',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
  GITHUB_CALLBACK_URL: 'http://localhost:4000/api/auth/github/callback',
};
