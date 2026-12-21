import { Router } from 'express';
import { z } from 'zod';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import {
  createWebhook,
  deleteWebhook,
  listDeliveries,
  listWebhooks,
  redeliver,
  rotateSecret,
  sendTest,
  updateWebhook,
  WEBHOOK_EVENTS,
} from './service';

const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .url('Enter a full URL, e.g. https://example.com/hooks/api-guardian')
  .refine((u) => /^https?:$/.test(new URL(u).protocol), 'Use an http or https URL')
  .refine((u) => !new URL(u).username && !new URL(u).password, 'Leave credentials out of the URL');

const webhookSchema = z.object({
  url: urlSchema,
  description: z
    .string()
    .trim()
    .max(255)
    .nullable()
    .optional()
    .transform((v) => v || null),
  events: z
    .array(z.enum(WEBHOOK_EVENTS))
    .min(1, 'Choose at least one event')
    .transform((e) => [...new Set(e)].sort()),
});
const patchSchema = webhookSchema.partial().extend({ isActive: z.boolean().optional() });

// Mounted at /api/projects/:projectId/webhooks. Webhooks hold signing secrets: maintainers only.
export const webhooksRouter = Router({ mergeParams: true });
webhooksRouter.use(requireProjectRole('MAINTAINER'));

const pid = (p: Record<string, unknown>) => p.projectId as string;

webhooksRouter.get('/', async (req, res) => {
  res.json({ data: await listWebhooks(pid(req.params)), events: WEBHOOK_EVENTS });
});

webhooksRouter.post('/', async (req, res) => {
  const projectId = pid(req.params);
  const input = webhookSchema.parse(req.body);
  const { webhook, secret } = await createWebhook(projectId, input);
  await recordAudit(req, {
    action: 'webhook.created',
    entityType: 'Webhook',
    entityId: webhook.id,
    projectId,
    metadata: { url: webhook.url, events: webhook.events },
  });
  res.status(201).json({ webhook, secret });
});

webhooksRouter.patch('/:webhookId', async (req, res) => {
  const projectId = pid(req.params);
  const input = patchSchema.parse(req.body);
  const webhook = await updateWebhook(projectId, req.params.webhookId as string, input);
  await recordAudit(req, {
    action: 'webhook.updated',
    entityType: 'Webhook',
    entityId: webhook.id,
    projectId,
    metadata: { changes: Object.keys(input) },
  });
  res.json({ webhook });
});

webhooksRouter.post('/:webhookId/rotate-secret', async (req, res) => {
  const projectId = pid(req.params);
  const secret = await rotateSecret(projectId, req.params.webhookId as string);
  await recordAudit(req, {
    action: 'webhook.secret_rotated',
    entityType: 'Webhook',
    entityId: req.params.webhookId as string,
    projectId,
  });
  res.json({ secret });
});

webhooksRouter.delete('/:webhookId', async (req, res) => {
  const projectId = pid(req.params);
  const w = await deleteWebhook(projectId, req.params.webhookId as string);
  await recordAudit(req, {
    action: 'webhook.deleted',
    entityType: 'Webhook',
    entityId: w.id,
    projectId,
    metadata: { url: w.url },
  });
  res.status(204).end();
});

webhooksRouter.get('/:webhookId/deliveries', async (req, res) => {
  res.json({ data: await listDeliveries(pid(req.params), req.params.webhookId as string) });
});

webhooksRouter.post('/:webhookId/test', async (req, res) => {
  res.json({ delivery: await sendTest(pid(req.params), req.params.webhookId as string) });
});

webhooksRouter.post('/deliveries/:deliveryId/redeliver', async (req, res) => {
  res.json({ delivery: await redeliver(pid(req.params), req.params.deliveryId as string) });
});
