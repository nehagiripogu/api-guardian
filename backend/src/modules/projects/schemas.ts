import { z } from 'zod';

export const projectInputSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  description: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .transform((v) => (v ? v : null)),
});

export const projectUpdateSchema = projectInputSchema.partial().refine(
  (v) => v.name !== undefined || v.description !== undefined,
  'Nothing to update',
);

export const listProjectsQuery = z.object({
  search: z.string().trim().max(100).optional(),
  archived: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const deleteProjectSchema = z.object({
  confirm: z.string(),
});

export const projectRoleSchema = z.enum(['OWNER', 'MAINTAINER', 'VIEWER']);

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  role: projectRoleSchema.default('VIEWER'),
});

export const updateMemberSchema = z.object({ role: projectRoleSchema });
