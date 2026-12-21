import { Router } from 'express';
import { z } from 'zod';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { createApiKey, listApiKeys, revokeApiKey } from './service';

// Mounted at /api/projects/:projectId/api-keys. Keys can upload versions: maintainers only.
export const apiKeysRouter = Router({ mergeParams: true });
apiKeysRouter.use(requireProjectRole('MAINTAINER'));

const pid = (p: Record<string, unknown>) => p.projectId as string;
const nameSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(100) });

apiKeysRouter.get('/', async (req, res) => {
  res.json({ data: await listApiKeys(pid(req.params)) });
});

apiKeysRouter.post('/', async (req, res) => {
  const projectId = pid(req.params);
  const { name } = nameSchema.parse(req.body);
  const { apiKey, key } = await createApiKey(projectId, name, req.user!.id);
  await recordAudit(req, {
    action: 'apikey.created',
    entityType: 'ApiKey',
    entityId: apiKey.id,
    projectId,
    metadata: { name, prefix: apiKey.prefix },
  });
  res.status(201).json({ apiKey, key });
});

apiKeysRouter.delete('/:keyId', async (req, res) => {
  const projectId = pid(req.params);
  const apiKey = await revokeApiKey(projectId, req.params.keyId as string);
  await recordAudit(req, {
    action: 'apikey.revoked',
    entityType: 'ApiKey',
    entityId: apiKey.id,
    projectId,
    metadata: { name: apiKey.name, prefix: apiKey.prefix },
  });
  res.json({ apiKey });
});
