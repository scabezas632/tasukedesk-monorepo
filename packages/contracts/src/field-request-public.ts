import { z } from 'zod';

/** ADR-0145 §6: the public page where a customer completes the fields a ticket misses. The answers are the fields of an HTML form, read by the API itself. */
export const fieldRequestTokenPathSchema = z.object({ token: z.string().min(1) });

export const fieldRequestPageQuerySchema = z.object({ saved: z.literal('1').optional() });

export type FieldRequestPageQuery = z.infer<typeof fieldRequestPageQuerySchema>;
