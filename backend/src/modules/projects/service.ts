import type { Prisma, ProjectRole } from '@prisma/client';
import type { AuthUser } from '../../types/express';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return base || 'project';
}

/** Slugs are global and permanent; on collision append -2, -3, … */
export async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  const taken = await prisma.project.findMany({
    where: { slug: { startsWith: base } },
    select: { slug: true },
  });
  const used = new Set(taken.map((t) => t.slug));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

const projectInclude = {
  _count: { select: { versions: true, members: true, consumers: true, comparisons: true } },
  versions: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, label: true, createdAt: true } },
  createdBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ProjectInclude;

type ProjectWithMeta = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

export function toProjectDto(p: ProjectWithMeta, role: ProjectRole | null) {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    archivedAt: p.archivedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    createdBy: p.createdBy,
    role,
    counts: p._count,
    latestVersion: p.versions[0] ?? null,
  };
}

export async function listProjects(user: AuthUser, opts: { search?: string; archived: boolean }) {
  const where: Prisma.ProjectWhereInput = {
    archivedAt: opts.archived ? { not: null } : null,
    ...(opts.search && {
      OR: [{ name: { contains: opts.search } }, { description: { contains: opts.search } }],
    }),
    // Platform admins see every project; everyone else only projects they belong to.
    ...(user.role !== 'ADMIN' && { members: { some: { userId: user.id } } }),
  };
  const projects = await prisma.project.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
    include: { ...projectInclude, members: { where: { userId: user.id }, select: { role: true } } },
  });
  return projects.map((p) => toProjectDto(p, p.members[0]?.role ?? (user.role === 'ADMIN' ? 'OWNER' : null)));
}

export async function getProject(projectId: string) {
  return prisma.project.findUniqueOrThrow({ where: { id: projectId }, include: projectInclude });
}

export async function createProject(user: AuthUser, input: { name: string; description: string | null }) {
  const project = await prisma.project.create({
    data: {
      name: input.name,
      description: input.description,
      slug: await uniqueSlug(input.name),
      createdById: user.id,
      members: { create: { userId: user.id, role: 'OWNER' } },
    },
    include: projectInclude,
  });
  return project;
}

/** Archived projects are read-only until restored. */
export async function assertProjectWritable(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { archivedAt: true } });
  if (!project) throw AppError.notFound('Project not found');
  if (project.archivedAt) throw AppError.conflict('This project is archived. Restore it to make changes.');
}

/** Throws if the change would leave the project without an owner. */
export async function assertKeepsAnOwner(projectId: string, memberId: string, newRole: ProjectRole | null) {
  const member = await prisma.projectMember.findFirst({ where: { id: memberId, projectId } });
  if (!member) throw AppError.notFound('Member not found');
  if (member.role === 'OWNER' && newRole !== 'OWNER') {
    const owners = await prisma.projectMember.count({ where: { projectId, role: 'OWNER' } });
    if (owners <= 1) throw AppError.badRequest('A project must keep at least one owner');
  }
  return member;
}
