import { Prisma, type ApiVersion, type VersionSource } from '@prisma/client';
import { SpecError } from '../../engine/errors';
import { loadSpec, type LoadedSpec } from '../../engine/normalize';
import type { NormalizedSpec } from '../../engine/types';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

const SEMVER = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;

/** `v1.2.3` / `1.2.3-beta.1` → normalized semver string, else null. */
export function parseSemver(label: string): string | null {
  return SEMVER.exec(label.trim())?.[1] ?? null;
}

/** Runs the engine and turns its SpecError into a 422 the frontend can render issue by issue. */
export async function loadOrReject(content: string): Promise<LoadedSpec> {
  try {
    return await loadSpec(content);
  } catch (e) {
    if (e instanceof SpecError)
      throw new AppError(422, 'INVALID_SPEC', e.message, { issues: e.issues });
    throw e;
  }
}

export const versionSelect = {
  id: true,
  projectId: true,
  label: true,
  semver: true,
  notes: true,
  format: true,
  specVersion: true,
  title: true,
  apiVersion: true,
  checksum: true,
  endpointCount: true,
  source: true,
  sourceRef: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.ApiVersionSelect;

export type VersionSummary = Prisma.ApiVersionGetPayload<{ select: typeof versionSelect }>;

export async function findDuplicate(projectId: string, checksum: string) {
  return prisma.apiVersion.findFirst({
    where: { projectId, checksum },
    select: { id: true, label: true },
  });
}

export async function labelTaken(projectId: string, label: string, exceptId?: string) {
  const existing = await prisma.apiVersion.findFirst({
    where: { projectId, label, ...(exceptId && { id: { not: exceptId } }) },
    select: { id: true },
  });
  return Boolean(existing);
}

/** `info.version` if it's free, otherwise the next unused `vN`. */
export async function suggestLabel(projectId: string, apiVersion: string): Promise<string> {
  const candidate = apiVersion.trim().slice(0, 100);
  if (candidate && !(await labelTaken(projectId, candidate))) return candidate;
  const count = await prisma.apiVersion.count({ where: { projectId } });
  for (let n = count + 1; ; n++) {
    if (!(await labelTaken(projectId, `v${n}`))) return `v${n}`;
  }
}

export async function createVersion(opts: {
  projectId: string;
  userId: string | null;
  content: string;
  spec: LoadedSpec;
  label: string;
  notes: string | null;
  source?: VersionSource;
  sourceRef?: string | null;
}) {
  const { spec } = opts;
  try {
    const [version] = await prisma.$transaction([
      prisma.apiVersion.create({
        data: {
          projectId: opts.projectId,
          label: opts.label,
          semver: parseSemver(opts.label),
          notes: opts.notes,
          rawSpec: opts.content,
          normalized: spec.normalized as unknown as Prisma.InputJsonValue,
          format: spec.format,
          specVersion: spec.specVersion,
          title: spec.title.slice(0, 255),
          apiVersion: spec.apiVersion.slice(0, 100) || null,
          checksum: spec.checksum,
          endpointCount: Object.keys(spec.normalized.operations).length,
          createdById: opts.userId,
          source: opts.source ?? 'UPLOAD',
          sourceRef: opts.sourceRef ?? null,
        },
        select: versionSelect,
      }),
      // Keeps "recently updated" project ordering meaningful.
      prisma.project.update({ where: { id: opts.projectId }, data: { updatedAt: new Date() } }),
    ]);
    return version;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new AppError(409, 'LABEL_TAKEN', `A version labelled "${opts.label}" already exists`);
    }
    throw e;
  }
}

export async function getVersion(projectId: string, versionId: string) {
  const version = await prisma.apiVersion.findFirst({ where: { id: versionId, projectId } });
  if (!version) throw AppError.notFound('Version not found');
  return version;
}

const OMIT_FROM_DETAIL = new Set(['rawSpec', 'normalized', 'createdById']);
const METHOD_ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE'];
const byKey = <T>([a]: [string, T], [b]: [string, T]) => a.localeCompare(b);

/** Metadata plus a light endpoint index — the full model is served separately because it can be large. */
export function toVersionDetail(
  version: ApiVersion & { createdBy: { id: string; name: string } | null },
) {
  const model = version.normalized as unknown as NormalizedSpec;
  const meta = Object.fromEntries(
    Object.entries(version).filter(([k]) => !OMIT_FROM_DETAIL.has(k)),
  ) as Omit<typeof version, 'rawSpec' | 'normalized' | 'createdById'>;
  return {
    ...meta,
    servers: model.servers,
    description: model.description ?? null,
    // MySQL's JSON type reorders object keys (shortest first), so always sort on the way out.
    securitySchemes: Object.entries(model.securitySchemes)
      .sort(byKey)
      .map(([name, s]) => ({ name, type: s.type, scheme: s.scheme ?? null })),
    tags: model.tags,
    operations: Object.values(model.operations)
      .sort(
        (a, b) =>
          a.path.localeCompare(b.path) ||
          METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method),
      )
      .map((op) => ({
        key: op.key,
        method: op.method,
        path: op.path,
        operationId: op.operationId ?? null,
        summary: op.summary ?? null,
        tags: op.tags,
        deprecated: op.deprecated,
        authenticated: op.security.length > 0,
        parameterCount: Object.keys(op.parameters).length,
        responseCodes: Object.keys(op.responses).sort(),
      })),
  };
}

/** Safe filename for Content-Disposition: letters, digits, dot, dash, underscore only. */
export function downloadName(slug: string, label: string, format: 'JSON' | 'YAML') {
  const clean = `${slug}-${label}`.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 150);
  return `${clean}.${format === 'JSON' ? 'json' : 'yaml'}`;
}
