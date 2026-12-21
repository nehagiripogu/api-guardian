import { z } from 'zod';
import { MAX_SPEC_BYTES } from '../../engine/normalize';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const specContentSchema = z.object({
  // Characters, not bytes; the engine enforces the byte limit precisely.
  content: z
    .string()
    .min(1, 'Paste a spec or choose a file')
    .max(MAX_SPEC_BYTES, 'The document is larger than 5 MB'),
});

export const createVersionSchema = specContentSchema.extend({
  /** Defaults to the spec's `info.version`. */
  label: z.string().trim().min(1, 'Label is required').max(100).optional(),
  notes: optionalText(5000),
});

export const updateVersionSchema = z
  .object({
    label: z.string().trim().min(1, 'Label is required').max(100).optional(),
    notes: z
      .string()
      .trim()
      .max(5000)
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v || null)),
  })
  .refine((v) => v.label !== undefined || v.notes !== undefined, { message: 'Nothing to update' });
