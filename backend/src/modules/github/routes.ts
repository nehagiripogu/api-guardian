import express, { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { decrypt } from '../../lib/crypto';
import { config } from '../../lib/config';
import { prisma } from '../../lib/prisma';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import {
  disconnect,
  getConnection,
  handlePush,
  importSpec,
  saveConnection,
  startConnectOAuth,
  verifyGithubSignature,
  webhookSecret,
} from './service';

const connectionSchema = z.object({
  repository: z.string().trim().min(1, 'Repository is required').max(300),
  branch: z
    .string()
    .trim()
    .min(1, 'Branch is required')
    .max(255)
    .regex(/^[^\s~^:?*[\\]+$/, 'Not a valid branch name'),
  specPath: z
    .string()
    .trim()
    .min(1, 'Spec path is required')
    .max(500)
    .regex(
      /^[^\s?#]+\.(ya?ml|json)$/i,
      'Path to a .yaml, .yml or .json file, e.g. docs/openapi.yaml',
    )
    .refine((p) => !p.split('/').includes('..'), 'Path must stay inside the repository'),
  autoImport: z.boolean().default(true),
  token: z.string().trim().max(500).nullable().optional(),
});

// Mounted at /api/projects/:projectId/github.
export const projectGithubRouter = Router({ mergeParams: true });
const pid = (p: Record<string, unknown>) => p.projectId as string;

projectGithubRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  res.json({
    connection: await getConnection(pid(req.params)),
    oauthEnabled: config.githubEnabled,
  });
});

projectGithubRouter.put('/', requireProjectRole('MAINTAINER'), async (req, res) => {
  const projectId = pid(req.params);
  const input = connectionSchema.parse(req.body);
  const { connection, created } = await saveConnection(
    projectId,
    { ...input, token: input.token === '' ? undefined : input.token },
    req.user!.id,
  );
  await recordAudit(req, {
    action: created ? 'github.connected' : 'github.updated',
    entityType: 'GithubConnection',
    entityId: connection.id,
    projectId,
    metadata: {
      repository: connection.repository,
      branch: connection.branch,
      specPath: connection.specPath,
      token: input.token === undefined ? 'kept' : input.token ? 'set' : 'removed',
    },
  });
  res.status(created ? 201 : 200).json({ connection });
});

projectGithubRouter.delete('/', requireProjectRole('MAINTAINER'), async (req, res) => {
  const projectId = pid(req.params);
  const c = await disconnect(projectId);
  await recordAudit(req, {
    action: 'github.disconnected',
    entityType: 'GithubConnection',
    entityId: c.id,
    projectId,
    metadata: { repository: c.repository },
  });
  res.status(204).end();
});

projectGithubRouter.post('/import', requireProjectRole('MAINTAINER'), async (req, res) => {
  const projectId = pid(req.params);
  const { ref } = z.object({ ref: z.string().trim().max(255).optional() }).parse(req.body ?? {});
  const result = await importSpec(projectId, { ref, userId: req.user!.id });
  if (result.status === 'created') {
    await recordAudit(req, {
      action: 'version.uploaded',
      entityType: 'ApiVersion',
      entityId: result.version.id,
      projectId,
      metadata: { label: result.version.label, source: 'GITHUB', sha: result.sha },
    });
  }
  res.status(result.status === 'created' ? 201 : 200).json(result);
});

projectGithubRouter.get('/webhook-secret', requireProjectRole('MAINTAINER'), async (req, res) => {
  res.json({ secret: await webhookSecret(pid(req.params)) });
});

projectGithubRouter.post(
  '/webhook-secret/rotate',
  requireProjectRole('MAINTAINER'),
  async (req, res) => {
    const projectId = pid(req.params);
    const secret = await webhookSecret(projectId, true);
    await recordAudit(req, {
      action: 'github.webhook_secret_rotated',
      entityType: 'GithubConnection',
      projectId,
    });
    res.json({ secret });
  },
);

projectGithubRouter.post('/authorize', requireProjectRole('MAINTAINER'), async (req, res) => {
  res.json({ url: await startConnectOAuth(res, pid(req.params), req.user!.id) });
});

/**
 * `/api/github/webhook/:connectionId`: GitHub push events. Mounted before the JSON parser because
 * the signature is computed over the raw body.
 */
export const githubWebhookRouter = Router();
githubWebhookRouter.post(
  '/:connectionId',
  express.raw({ type: '*/*', limit: '5mb' }),
  async (req, res) => {
    const id = req.params.connectionId as string;
    const connection = await prisma.githubConnection.findUnique({
      where: { id },
      select: { projectId: true, webhookSecret: true },
    });
    if (!connection) throw AppError.notFound('Unknown webhook');
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (
      !verifyGithubSignature(decrypt(connection.webhookSecret), raw, req.get('x-hub-signature-256'))
    ) {
      throw new AppError(401, 'INVALID_SIGNATURE', 'Signature does not match the webhook secret');
    }
    const event = req.get('x-github-event');
    if (event === 'ping') return void res.json({ status: 'ok' });
    if (event !== 'push')
      return void res.status(202).json({ status: 'ignored', reason: `event ${event}` });

    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      throw AppError.badRequest('Payload is not JSON (set the content type to application/json)');
    }
    try {
      const result = await handlePush(id, payload as Parameters<typeof handlePush>[1]);
      if (result.status === 'created') {
        await recordAudit(req, {
          action: 'version.uploaded',
          actorId: null,
          entityType: 'ApiVersion',
          entityId: result.version.id,
          projectId: connection.projectId,
          metadata: { label: result.version.label, source: 'GITHUB', sha: result.sha },
        });
      }
      res
        .status(result.status === 'created' ? 201 : result.status === 'ignored' ? 202 : 200)
        .json(result);
    } catch (err) {
      // Report the failure to GitHub (visible in its delivery log) without failing the delivery.
      logger.warn({ err, connectionId: id }, 'GitHub push import failed');
      const message = err instanceof AppError ? err.message : 'Import failed';
      await recordAudit(req, {
        action: 'github.import_failed',
        actorId: null,
        entityType: 'GithubConnection',
        entityId: id,
        projectId: connection.projectId,
        metadata: { message },
      });
      res.status(200).json({ status: 'failed', error: message });
    }
  },
);
