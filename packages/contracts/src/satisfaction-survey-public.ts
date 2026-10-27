import { z } from 'zod';

export const satisfactionSurveyTokenParamSchema = z.string().min(1);

export const satisfactionSurveyPageQuerySchema = z.object({
  rating: z.coerce.number().int().optional(),
  thanks: z.literal('1').optional(),
});

export const satisfactionSurveySubmitBodySchema = z.object({
  rating: z.coerce.number().int(),
  reasonId: z.union([z.string().uuid(), z.array(z.string().uuid())]).optional(),
  comment: z.string().max(1000).optional(),
});

export type SatisfactionSurveyPageQuery = z.infer<typeof satisfactionSurveyPageQuerySchema>;
export type SatisfactionSurveySubmitBody = z.infer<typeof satisfactionSurveySubmitBodySchema>;
