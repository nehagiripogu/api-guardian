import { Router } from 'express';
import { sortKeys } from '../../engine/util';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { requireProjectRole } from '../../middleware/auth';
import { recordAudit } from '../audit/service';
import { compareWithPrevious, neighbours } from '../comparisons/service';
import { assertProjectWritable } from '../projects/service';
import { createVersionSchema, specContentSchema, updateVersionSchema } from './schemas';
import {
  createVersion,
  downloadName,
  findDuplicate,
  getVersion,
  labelTaken,
  loadOrReject,
  parseSemver,
  suggestLabel,
  toVersionDetail,
  versionSelect,
} from './service';

// Mounted at /api/projects/:projectId/versions (requireAuth already applied by the parent).
export const versionsRouter = Router({ mergeParams: true });

const ids = (params: Record<string, unknown>) => ({
  projectId: params.projectId as string,
  versionId: params.versionId as string,
});

versionsRouter.get('/', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const data = await prisma.apiVersion.findMany({
    where: { projectId },
    orderBy: { createdAt: 'desc' },
    select: versionSelect,
  });
  res.json({ data });
});

/** Dry run used by the upload form: parses and validates without storing anything. */
versionsRouter.post('/validate', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const { content } = specContentSchema.parse(req.body);
  const spec = await loadOrReject(content);
  const duplicate = await findDuplicate(projectId, spec.checksum);
  res.json({
    summary: {
      format: spec.format,
      specVersion: spec.specVersion,
      title: spec.title,
      apiVersion: spec.apiVersion,
      endpointCount: Object.keys(spec.normalized.operations).length,
      warnings: spec.warnings,
      duplicateOf: duplicate,
      suggestedLabel: await suggestLabel(projectId, spec.apiVersion),
    },
  });
});

versionsRouter.post('/', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId } = ids(req.params);
  const input = createVersionSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const spec = await loadOrReject(input.content);

  const duplicate = await findDuplicate(projectId, spec.checksum);
  if (duplicate) {
    throw new AppError(
      409,
      'DUPLICATE_SPEC',
      `This spec is identical to version "${duplicate.label}"`,
      { versionId: duplicate.id },
    );
  }
  const label = input.label ?? (await suggestLabel(projectId, spec.apiVersion));
  if (await labelTaken(projectId, label)) {
    throw new AppError(409, 'LABEL_TAKEN', `A version labelled "${label}" already exists`);
  }

  const version = await createVersion({
    projectId,
    userId: req.user!.id,
    content: input.content,
    spec,
    label,
    notes: input.notes,
  });
  await recordAudit(req, {
    action: 'version.uploaded',
    entityType: 'ApiVersion',
    entityId: version.id,
    projectId,
    metadata: {
      label,
      title: spec.title,
      specVersion: spec.specVersion,
      endpoints: version.endpointCount,
    },
  });
  // Score the upload against the previous version straight away, so history and dashboards have it.
  await compareWithPrevious(projectId, version.id, req.user!.id);
  res.status(201).json({ version, warnings: spec.warnings });
});

versionsRouter.get('/:versionId', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId, versionId } = ids(req.params);
  const version = await prisma.apiVersion.findFirst({
    where: { id: versionId, projectId },
    include: { createdBy: { select: { id: true, name: true } } },
  });
  if (!version) throw AppError.notFound('Version not found');
  res.json({ version: toVersionDetail(version) });
});

/** The document exactly as uploaded. `?download=1` serves it as an attachment. */
versionsRouter.get('/:versionId/raw', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId, versionId } = ids(req.params);
  const version = await getVersion(projectId, versionId);
  res.type(version.format === 'JSON' ? 'application/json' : 'application/yaml; charset=utf-8');
  if (req.query.download) {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { slug: true },
    });
    res.attachment(downloadName(project.slug, version.label, version.format));
  }
  res.send(version.rawSpec);
});

/** The canonical model the comparison engine works on. */
versionsRouter.get('/:versionId/normalized', requireProjectRole('VIEWER'), async (req, res) => {
  const { projectId, versionId } = ids(req.params);
  const version = await getVersion(projectId, versionId);
  // MySQL stores JSON keys shortest-first; sort them so the model reads predictably.
  res.json({ normalized: sortKeys(version.normalized) });
});

versionsRouter.patch('/:versionId', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId, versionId } = ids(req.params);
  const changes = updateVersionSchema.parse(req.body);
  await assertProjectWritable(projectId);
  const before = await getVersion(projectId, versionId);
  if (changes.label !== undefined && (await labelTaken(projectId, changes.label, versionId))) {
    throw new AppError(409, 'LABEL_TAKEN', `A version labelled "${changes.label}" already exists`);
  }
  const version = await prisma.apiVersion.update({
    where: { id: versionId },
    data: {
      ...(changes.label !== undefined && {
        label: changes.label,
        semver: parseSemver(changes.label),
      }),
      ...(changes.notes !== undefined && { notes: changes.notes }),
    },
    select: versionSelect,
  });
  await recordAudit(req, {
    action: 'version.updated',
    entityType: 'ApiVersion',
    entityId: versionId,
    projectId,
    metadata: { before: { label: before.label, notes: before.notes }, after: changes },
  });
  res.json({ version });
});

/** Also removes every comparison that used this version (cascade). */
versionsRouter.delete('/:versionId', requireProjectRole('MAINTAINER'), async (req, res) => {
  const { projectId, versionId } = ids(req.params);
  await assertProjectWritable(projectId);
  const version = await getVersion(projectId, versionId);
  const { newer } = await neighbours(projectId, versionId);
  await prisma.apiVersion.delete({ where: { id: versionId } }); // cascades to its comparisons
  // Close the gap: compare the version after the deleted one with the one before it.
  if (newer) await compareWithPrevious(projectId, newer, req.user!.id);
  await recordAudit(req, {
    action: 'version.deleted',
    entityType: 'ApiVersion',
    entityId: versionId,
    projectId,
    metadata: { label: version.label, title: version.title },
  });
  res.status(204).end();
});
