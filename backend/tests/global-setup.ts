import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { TEST_ENV } from './helpers/test-env';

/** Brings the test database schema up to date once per test run. */
export default function setup() {
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, ...TEST_ENV },
    stdio: 'pipe',
  });
}
