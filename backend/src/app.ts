import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './lib/config';
import { logger } from './lib/logger';
import { errorHandler, notFoundHandler } from './middleware/error';
import { auditRouter } from './modules/audit/routes';
import { authRouter } from './modules/auth/routes';
import { githubWebhookRouter } from './modules/github/routes';
import { healthRouter } from './modules/health/routes';
import { projectsRouter } from './modules/projects/routes';
import { ciRouter } from './modules/ci/routes';
import { dashboardRouter } from './modules/dashboard/routes';
import { usersRouter } from './modules/users/routes';
import { serveFrontend } from './static';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  // Before the JSON parser: GitHub signs the raw request body.
  app.use('/api/github/webhook', githubWebhookRouter);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  if (!config.isTest) app.use(pinoHttp({ logger }));

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/audit-logs', auditRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/ci', ciRouter);
  if (config.FRONTEND_DIST_DIR) serveFrontend(app, config.FRONTEND_DIST_DIR);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
