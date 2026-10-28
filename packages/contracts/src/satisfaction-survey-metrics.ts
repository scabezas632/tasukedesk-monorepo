import { z } from 'zod';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';

const id = z.uuid();
const instant = z.iso.datetime();

/** `GET /v1/products/:productId/satisfaction-survey/metrics` (ADR-0086 §7): inclusive `from`, exclusive `to` (ISO-8601 instants). */
export const satisfactionSurveyMetricsQuerySchema = z
  .object({
    from: instant,
    to: instant,
  })
  .refine((q) => q.from < q.to, { message: '`from` must be before `to`', path: ['from'] });

export type SatisfactionSurveyMetricsQuery = z.infer<typeof satisfactionSurveyMetricsQuerySchema>;

export const satisfactionSurveyRatingBucketSchema = z.object({
  scale: satisfactionScaleSchema,
  rating: z.number().int(),
  count: z.number().int().nonnegative(),
});

export const satisfactionSurveyLowRatingReasonBucketSchema = z.object({
  reasonId: id,
  text: z.string(),
  count: z.number().int().nonnegative(),
});

/** Product-level CSAT summary for a period: sent and responded counts use `sentAt` and `ratedAt` respectively (ADR-0086 §7). */
export const satisfactionSurveyMetricsSchema = z.object({
  from: instant,
  to: instant,
  sentCount: z.number().int().nonnegative(),
  respondedCount: z.number().int().nonnegative(),
  responseRatePercent: z.number().int().min(0).max(100).nullable(),
  csatPercent: z.number().int().min(0).max(100).nullable(),
  positiveCount: z.number().int().nonnegative(),
  ratingDistribution: z.array(satisfactionSurveyRatingBucketSchema),
  lowRatingReasons: z.array(satisfactionSurveyLowRatingReasonBucketSchema),
});

export type SatisfactionSurveyMetrics = z.infer<typeof satisfactionSurveyMetricsSchema>;
