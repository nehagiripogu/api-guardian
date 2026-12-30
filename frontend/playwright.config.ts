import { defineConfig, devices } from '@playwright/test';
import {
  BACKEND_DIR,
  backendEnv,
  E2E_API_PORT,
  E2E_WEB_PORT,
  E2E_WEB_URL,
  PRODUCTION,
} from './e2e/env';

const prepareDb = 'npx prisma migrate deploy && npx tsx tests/e2e-reset.ts';

export default defineConfig({
  testDir: './e2e',
  // Tests share one database and build on the first registered (admin) user, so run them in order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: E2E_WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Bring the E2E database up to date (migrate deploy creates it if missing), empty it, then start
      // the API. Every run begins empty, so the first registered user becomes admin as on a fresh
      // install. (Playwright starts web servers before globalSetup, so this has to happen here.)
      command: `${prepareDb} && ${PRODUCTION ? 'node dist/server.js' : 'npx tsx src/server.ts'}`,
      cwd: BACKEND_DIR,
      env: backendEnv(),
      url: `http://localhost:${E2E_API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    ...(PRODUCTION
      ? []
      : [
          {
            command: `npx vite --port ${E2E_WEB_PORT} --strictPort`,
            env: { VITE_API_PROXY: `http://localhost:${E2E_API_PORT}` },
            url: E2E_WEB_URL,
            reuseExistingServer: false,
            timeout: 60_000,
          },
        ]),
  ],
});
