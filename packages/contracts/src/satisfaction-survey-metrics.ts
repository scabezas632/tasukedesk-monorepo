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
  // Compare instants, not strings: `...00Z` and `...00.500Z` differ in precision, so their text order is not their time order.
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), { error: 'validation.date_range', path: ['from'] });

export type SatisfactionSurveyMetricsQuery = z.infer<typeof satisfactionSurveyMetricsQuerySchema>;

export const satisfactionSurveyRatingBucketSchema = z.object({
  scale: satisfactionScaleSchema,
  rating: z.number().int(),
  count: z.number().int().nonnegative(),
});

/** ADR-0089 §2: a reason is named by its id only; clients take its current name (and whether it is archived) from the product's survey settings. */
export const satisfactionSurveyLowRatingReasonBucketSchema = z.object({
  reasonId: id,
  count: z.number().int().nonnegative(),
});

/** Product-level CSAT summary for a period (ADR-0086 §7), sent cohort: the surveys sent in `[from, to)`; responded counts the members of that cohort with a rating, whenever they rated. */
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
