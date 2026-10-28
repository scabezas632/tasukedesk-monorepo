import { z } from 'zod';

export const satisfactionSurveyTokenParamSchema = z.string().min(1);

export const satisfactionSurveyTokenPathSchema = z.object({ token: satisfactionSurveyTokenParamSchema });

export const satisfactionSurveyPageQuerySchema = z.object({
  rating: z.coerce.number().int().optional(),
  thanks: z.literal('1').optional(),
});

export const satisfactionSurveySubmitBodySchema = z.object({
  rating: z.coerce.number().int(),
  reasonId: z.union([z.string().uuid(), z.array(z.string().uuid())]).optional(),
  // Set by a page that already listed the low-rating reasons, so a rating sent without any is not asked for them again (ADR-0086 §5).
  reasonsOffered: z.literal('1').optional(),
  // HTML forms always send `comment`; blank input is `null` for the domain, not ''.
  comment: z
    .string()
    .max(1000)
    .optional()
    .transform((value) => {
      if (value === undefined) return null;
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    }),
});

export type SatisfactionSurveyPageQuery = z.infer<typeof satisfactionSurveyPageQuerySchema>;
export type SatisfactionSurveySubmitBody = z.output<typeof satisfactionSurveySubmitBodySchema>;
