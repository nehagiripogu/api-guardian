import 'dotenv/config';
import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // API_PORT wins over PORT: dev launchers often export PORT for the frontend server.
  PORT: z.coerce.number().int().positive().default(4000),
  API_PORT: z.coerce.number().int().positive().optional(),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)'),

  GITHUB_CLIENT_ID: optionalString,
  GITHUB_CLIENT_SECRET: optionalString,
  GITHUB_CALLBACK_URL: z.string().url().default('http://localhost:4000/api/auth/github/callback'),
  /** GitHub REST API base; only changed for GitHub Enterprise or tests. */
  GITHUB_API_URL: z.string().url().default('https://api.github.com'),
  /** Public base URL of this API, used for the GitHub push webhook URL shown to users. */
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  /** Let outgoing webhooks reach private/loopback addresses. Defaults to on outside production. */
  WEBHOOK_ALLOW_PRIVATE_URLS: z.enum(['true', 'false']).optional(),
  /** Mark auth cookies Secure. Defaults to on in production; turn off only for plain-HTTP setups other than localhost. */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** Built frontend (frontend/dist) to serve from this server, so one process hosts site and API. */
  FRONTEND_DIST_DIR: optionalString,
});

/**
 * APP_URL: the public address of a single-service deployment (site and API on one origin). It fills in
 * FRONTEND_URL, CORS_ORIGIN, PUBLIC_API_URL and GITHUB_CALLBACK_URL when those are not set. On Render it
 * defaults to RENDER_EXTERNAL_URL, which the platform provides.
 */
export function withAppUrlDefaults(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const appUrl = (source.APP_URL || source.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
  if (!appUrl) return source;
  return {
    FRONTEND_URL: appUrl,
    CORS_ORIGIN: appUrl,
    PUBLIC_API_URL: appUrl,
    GITHUB_CALLBACK_URL: `${appUrl}/api/auth/github/callback`,
    ...Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== '')),
  };
}

const parsed = envSchema.safeParse(withAppUrlDefaults(process.env));
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const env = parsed.data;

export const config = {
  ...env,
  PORT: env.API_PORT ?? env.PORT,
  isProd: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  corsOrigins: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
  githubEnabled: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  webhookAllowPrivateUrls:
    env.WEBHOOK_ALLOW_PRIVATE_URLS === undefined
      ? env.NODE_ENV !== 'production'
      : env.WEBHOOK_ALLOW_PRIVATE_URLS === 'true',
  cookieSecure:
    env.COOKIE_SECURE === undefined ? env.NODE_ENV === 'production' : env.COOKIE_SECURE === 'true',
  publicApiUrl: env.PUBLIC_API_URL.replace(/\/$/, ''),
};

export type AppConfig = typeof config;
