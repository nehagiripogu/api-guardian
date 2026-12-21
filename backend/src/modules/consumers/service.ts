import { Prisma } from '@prisma/client';
import { countMatches } from '../../engine/impact';
import type { NormalizedSpec } from '../../engine/types';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import type { ConsumerInput } from './schemas';

const consumerSelect = {
  id: true,
  name: true,
  team: true,
  contactEmail: true,
  repositoryUrl: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  dependencies: {
    select: { id: true, method: true, pathPattern: true },
    orderBy: [{ pathPattern: 'asc' }, { method: 'asc' }],
  },
} satisfies Prisma.ConsumerSelect;

export type ConsumerRow = Prisma.ConsumerGetPayload<{ select: typeof consumerSelect }>;

/** Operations of the project's latest version, used to flag patterns that match nothing. */
async function latestOperations(projectId: string) {
  const latest = await prisma.apiVersion.findFirst({
    where: { projectId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { label: true, normalized: true },
  });
  if (!latest) return null;
  const spec = latest.normalized as unknown as NormalizedSpec;
  return {
    label: latest.label,
    operations: Object.values(spec.operations).map((o) => ({ method: o.method, path: o.path })),
  };
}

export async function listConsumers(projectId: string) {
  const [consumers, latest] = await Promise.all([
    prisma.consumer.findMany({
      where: { projectId },
      orderBy: { name: 'asc' },
      select: consumerSelect,
    }),
    latestOperations(projectId),
  ]);
  return {
    latestVersion: latest?.label ?? null,
    data: consumers.map((c) => ({
      ...c,
      dependencies: c.dependencies.map((d) => ({
        ...d,
        /** Endpoints of the latest version this pattern matches; null when there is no version. */
        matches: latest ? countMatches(d, latest.operations) : null,
      })),
    })),
  };
}

export async function getConsumer(projectId: string, consumerId: string) {
  const consumer = await prisma.consumer.findFirst({
    where: { id: consumerId, projectId },
    select: consumerSelect,
  });
  if (!consumer) throw AppError.notFound('Consumer not found');
  return consumer;
}

function nameTaken(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new AppError(
      409,
      'NAME_TAKEN',
      'A consumer with this name already exists in this project',
      {
        fieldErrors: { name: ['A consumer with this name already exists in this project'] },
      },
    );
  }
  throw e;
}

export async function createConsumer(projectId: string, input: ConsumerInput) {
  const { dependencies, ...fields } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      const consumer = await tx.consumer.create({
        data: { ...fields, projectId, dependencies: { createMany: { data: dependencies } } },
        select: consumerSelect,
      });
      await tx.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
      return consumer;
    });
  } catch (e) {
    nameTaken(e);
  }
}

/** Replaces the consumer's details and its whole dependency list. */
export async function updateConsumer(projectId: string, consumerId: string, input: ConsumerInput) {
  await getConsumer(projectId, consumerId);
  const { dependencies, ...fields } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.consumerDependency.deleteMany({ where: { consumerId } });
      return tx.consumer.update({
        where: { id: consumerId },
        data: { ...fields, dependencies: { createMany: { data: dependencies } } },
        select: consumerSelect,
      });
    });
  } catch (e) {
    nameTaken(e);
  }
}

export async function deleteConsumer(projectId: string, consumerId: string) {
  const consumer = await getConsumer(projectId, consumerId);
  await prisma.consumer.delete({ where: { id: consumerId } });
  return consumer;
}

/** Consumers in the shape the impact engine expects. */
export async function consumersForImpact(projectId: string) {
  return prisma.consumer.findMany({
    where: { projectId },
    select: { id: true, name: true, dependencies: { select: { method: true, pathPattern: true } } },
  });
}
