import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v || null);

const METHODS = ['*', 'GET', 'PUT', 'POST', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH', 'TRACE'] as const;

export const dependencySchema = z.object({
  method: z
    .string()
    .trim()
    .transform((m) => m.toUpperCase())
    .pipe(z.enum(METHODS, { message: 'Use an HTTP method or * for any' })),
  pathPattern: z
    .string()
    .trim()
    .min(1, 'Path is required')
    .max(500)
    .regex(
      /^\/[^\s?#]*$/,
      'Start with / and leave out the query string, e.g. /orders/{id} or /orders/**',
    )
    .refine((p) => !/\*\*./.test(p.replace(/\*\*$/, '')), {
      message: '** is only allowed at the end, e.g. /orders/**',
    }),
});

export const consumerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  team: optionalText(120),
  contactEmail: z
    .string()
    .trim()
    .max(191)
    .email('Enter a valid email address')
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null))
    .transform((v) => v || null),
  repositoryUrl: z
    .string()
    .trim()
    .max(500)
    .url('Enter a full URL, e.g. https://github.com/acme/app')
    .refine((u) => /^https?:\/\//.test(u), 'Use an http(s) URL')
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null))
    .transform((v) => v || null),
  description: optionalText(2000),
  dependencies: z
    .array(dependencySchema)
    .max(200, 'At most 200 endpoints per consumer')
    .default([])
    // Drop exact duplicates so the list stays tidy.
    .transform((deps) => {
      const seen = new Set<string>();
      return deps.filter((d) => {
        const key = `${d.method} ${d.pathPattern}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }),
});

export type ConsumerInput = z.infer<typeof consumerSchema>;
