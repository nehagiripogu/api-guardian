import { Router } from 'express';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { assertProjectWritable } from '../projects/service';
import { consumerSchema } from './schemas';
import {
  createConsumer,
  deleteConsumer,
  getConsumer,
  listConsumers,
  updateConsumer,
} from './service';

// Mounted at /api/projects/:projectId/consumers (requireAuth already applied by the parent).
export const consumersRouter = Router({ mergeParams: true });

const ids = (p: Record<string, unknown>) => ({
  projectId: p.projectId as string,
  consumerId: p.consumerId as string,
});

consumersRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  res.json(await listConsumers(ids(req.params).projectId));
});

consumersRouter.get('/:consumerId', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId, consumerId } = ids(req.params);
  res.json({ consumer: await getConsumer(projectId, consumerId) });
});

consumersRouter.post('/', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const input = consumerSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const consumer = await createConsumer(projectId, input);
  await recordAudit(req, {
    action: 'consumer.created',
    entityType: 'Consumer',
    entityId: consumer.id,
    projectId,
    metadata: { name: consumer.name, dependencies: consumer.dependencies.length },
  });
  res.status(201).json({ consumer });
});

consumersRouter.put('/:consumerId', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId, consumerId } = ids(req.params);
  const input = consumerSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const consumer = await updateConsumer(projectId, consumerId, input);
  await recordAudit(req, {
    action: 'consumer.updated',
    entityType: 'Consumer',
    entityId: consumerId,
    projectId,
    metadata: { name: consumer.name, dependencies: consumer.dependencies.length },
  });
  res.json({ consumer });
});

consumersRouter.delete('/:consumerId', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId, consumerId } = ids(req.params);
  await assertProjectWritable(projectId);
  const consumer = await deleteConsumer(projectId, consumerId);
  await recordAudit(req, {
    action: 'consumer.deleted',
    entityType: 'Consumer',
    entityId: consumerId,
    projectId,
    metadata: { name: consumer.name },
  });
  res.status(204).end();
});
