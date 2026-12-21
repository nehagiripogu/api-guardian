import type { ChangeClassification, Severity } from '@prisma/client';
import { CLASSIFICATIONS, SEVERITIES } from '../../engine/rules';
import { prisma } from '../../lib/prisma';
import type { AuthUser } from '../../types/express';
import { compareVersions, isCurrent, type ComparisonResult } from '../comparisons/service';

type Counts<K extends string> = Record<K, number>;
const zero = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Counts<K>;

const versionSelect = {
  id: true,
  label: true,
  title: true,
  apiVersion: true,
  endpointCount: true,
  source: true,
  createdAt: true,
} as const;

/** One entry per version, oldest first, with its comparison against the version before it. */
export interface HistoryEntry {
  version: {
    id: string;
    label: string;
    title: string;
    apiVersion: string | null;
    endpointCount: number;
    source: string;
    createdAt: Date;
  };
  previous: { id: string; label: string } | null;
  comparison: ComparisonResult | null;
}

/**
 * The project's upload history: every version compared with the one uploaded before it (the same
 * pairs that are stored on upload). Stored results are reused; outdated or missing ones are
 * recomputed, and stored again unless the project is archived.
 */
export async function versionHistory(projectId: string, userId: string | null) {
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { archivedAt: true },
  });
  const versions = await prisma.apiVersion.findMany({
    where: { projectId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: versionSelect,
  });
  const history: HistoryEntry[] = [];
  for (let i = 0; i < versions.length; i++) {
    const version = versions[i]!;
    const prev = versions[i - 1];
    history.push({
      version,
      previous: prev ? { id: prev.id, label: prev.label } : null,
      comparison: prev
        ? await compareVersions(projectId, prev.id, version.id, {
            store: !project.archivedAt,
            userId,
          })
        : null,
    });
  }
  return history;
}

const compact = (c: ComparisonResult) => ({
  comparisonId: c.comparisonId,
  score: c.score,
  breaking: c.summary.breaking,
  potentiallyBreaking: c.summary.potentiallyBreaking,
  nonBreaking: c.summary.nonBreaking,
  documentation: c.summary.documentation,
  total: c.summary.total,
  maxSeverity: c.summary.maxSeverity,
});

/** Score trend, version timeline and change distribution for one project. */
export async function projectDashboard(projectId: string, userId: string | null) {
  const [history, consumers] = await Promise.all([
    versionHistory(projectId, userId),
    prisma.consumer.count({ where: { projectId } }),
  ]);
  const byClassification = zero(CLASSIFICATIONS);
  const bySeverity = zero(SEVERITIES);
  const scores: number[] = [];
  for (const h of history) {
    if (!h.comparison) continue;
    scores.push(h.comparison.score);
    for (const c of h.comparison.changes) {
      byClassification[c.classification]++;
      bySeverity[c.severity]++;
    }
  }
  const latest = history.at(-1);
  return {
    totals: {
      versions: history.length,
      consumers,
      comparisons: scores.length,
      changes: Object.values(byClassification).reduce((a, b) => a + b, 0),
      breakingReleases: history.filter((h) => (h.comparison?.summary.breaking ?? 0) > 0).length,
      averageScore: scores.length
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : null,
      latestScore: latest?.comparison?.score ?? null,
    },
    timeline: history.map((h) => ({
      version: h.version,
      previous: h.previous,
      comparison: h.comparison ? compact(h.comparison) : null,
    })),
    distribution: { byClassification, bySeverity },
  };
}

export interface ChangeFilters {
  classification?: ChangeClassification[];
  severity?: Severity[];
  versionId?: string;
  q?: string;
  page: number;
  pageSize: number;
}

/**
 * Every change across the upload history, newest version first, filtered and paginated. Facets count
 * the changes that match every filter except the facet's own, so the UI can show what each option
 * would add.
 */
export async function listChanges(projectId: string, userId: string | null, f: ChangeFilters) {
  const history = await versionHistory(projectId, userId);
  const rows = history
    .filter((h) => h.comparison)
    .reverse()
    .flatMap((h) =>
      h.comparison!.changes.map((c, position) => ({
        ...c,
        position,
        comparisonId: h.comparison!.comparisonId,
        version: { id: h.version.id, label: h.version.label, createdAt: h.version.createdAt },
        previous: h.previous!,
      })),
    );

  const q = f.q?.trim().toLowerCase();
  const matchesText = (r: (typeof rows)[number]) =>
    !q ||
    [r.message, r.ruleId, r.location, r.operation?.path ?? '', r.operation?.method ?? '']
      .join('\n')
      .toLowerCase()
      .includes(q);
  const base = rows.filter((r) => (!f.versionId || r.version.id === f.versionId) && matchesText(r));
  const inClass = (r: (typeof rows)[number]) =>
    !f.classification?.length || f.classification.includes(r.classification);
  const inSeverity = (r: (typeof rows)[number]) =>
    !f.severity?.length || f.severity.includes(r.severity);

  const byClassification = zero(CLASSIFICATIONS);
  for (const r of base.filter(inSeverity)) byClassification[r.classification]++;
  const bySeverity = zero(SEVERITIES);
  for (const r of base.filter(inClass)) bySeverity[r.severity]++;

  const filtered = base.filter((r) => inClass(r) && inSeverity(r));
  const start = (f.page - 1) * f.pageSize;
  return {
    data: filtered.slice(start, start + f.pageSize),
    total: filtered.length,
    page: f.page,
    pageSize: f.pageSize,
    facets: { byClassification, bySeverity },
    versions: history
      .filter((h) => h.comparison)
      .reverse()
      .map((h) => ({ id: h.version.id, label: h.version.label })),
  };
}

/**
 * Overview across the projects the user can see (active ones only): totals, each project's latest
 * release score, and recent uploads. Uses stored comparisons; a missing or outdated one is
 * recomputed for the latest release only.
 */
export async function globalDashboard(user: AuthUser) {
  const projects = await prisma.project.findMany({
    where: {
      archivedAt: null,
      ...(user.role !== 'ADMIN' && { members: { some: { userId: user.id } } }),
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      name: true,
      slug: true,
      _count: { select: { versions: true, consumers: true } },
      versions: {
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 2,
        select: { id: true, label: true, createdAt: true },
      },
    },
  });

  const latest = await Promise.all(
    projects.map(async (p) => {
      const [target, base] = p.versions;
      if (!target || !base) return null;
      const stored = await prisma.comparison.findUnique({
        where: {
          baseVersionId_targetVersionId: { baseVersionId: base.id, targetVersionId: target.id },
        },
      });
      if (stored && isCurrent(stored)) {
        return {
          score: stored.score,
          breaking: stored.breakingCount,
          potentiallyBreaking: stored.potentiallyBreakingCount,
          total: stored.totalChanges,
          maxSeverity: stored.maxSeverity,
        };
      }
      const c = await compareVersions(p.id, base.id, target.id, { store: true, userId: user.id });
      const { score, breaking, potentiallyBreaking, total, maxSeverity } = compact(c);
      return { score, breaking, potentiallyBreaking, total, maxSeverity };
    }),
  );

  const ids = projects.map((p) => p.id);
  const recent = ids.length
    ? await prisma.apiVersion.findMany({
        where: { projectId: { in: ids } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: {
          ...versionSelect,
          project: { select: { id: true, name: true } },
          comparisonsAsTarget: {
            select: { baseVersionId: true, score: true, breakingCount: true, createdAt: true },
          },
        },
      })
    : [];
  // The score shown for an upload is its comparison with the version before it in that project.
  const recentUploads = await Promise.all(
    recent.map(async ({ comparisonsAsTarget, ...v }) => {
      const previous = await prisma.apiVersion.findFirst({
        where: {
          projectId: v.project.id,
          OR: [{ createdAt: { lt: v.createdAt } }, { createdAt: v.createdAt, id: { lt: v.id } }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, label: true },
      });
      const c = previous && comparisonsAsTarget.find((x) => x.baseVersionId === previous.id);
      return {
        ...v,
        previous,
        score: c ? c.score : null,
        breaking: c ? c.breakingCount : null,
      };
    }),
  );

  const rows = projects.map((p, i) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    versions: p._count.versions,
    consumers: p._count.consumers,
    latestVersion: p.versions[0] ?? null,
    previousVersion: p.versions[1] ?? null,
    latest: latest[i],
  }));
  return {
    totals: {
      projects: rows.length,
      versions: rows.reduce((n, r) => n + r.versions, 0),
      consumers: rows.reduce((n, r) => n + r.consumers, 0),
      atRisk: rows.filter((r) => (r.latest?.breaking ?? 0) > 0).length,
    },
    projects: rows,
    recentUploads,
  };
}
