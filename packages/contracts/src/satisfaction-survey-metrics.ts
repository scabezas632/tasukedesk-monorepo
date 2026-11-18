import { z } from 'zod';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';

const id = z.uuid();
const instant = z.iso.datetime();

/** `GET /v1/products/:productId/satisfaction-survey/metrics` (ADR-0086 §7): inclusive `from`, exclusive `to` (ISO-8601 instants). */
// Compare instants, not strings: `...00Z` and `...00.500Z` differ in precision, so their text order is not their time order.
const fromBeforeTo = (q: { readonly from: string; readonly to: string }): boolean => Date.parse(q.from) < Date.parse(q.to);
const DATE_RANGE_ISSUE = { error: 'validation.date_range', path: ['from'] };

/**
 * The longest period the report reads: 366 days, a leap year, so any calendar year fits. Clients send local midnights, so 366 local days that cross one more
 * clock change back than forward last an hour longer: the bound tolerates that hour. Measured between the instants, to the millisecond: 366 days and 1 hour
 * pass, 1 ms more does not. A longer period is a 422 like an inverted one, named on `to`.
 */
export const MAX_SATISFACTION_REPORT_PERIOD_DAYS = 366;
const CLOCK_CHANGE_MS = 60 * 60 * 1000;
const MAX_PERIOD_MS = MAX_SATISFACTION_REPORT_PERIOD_DAYS * 24 * 60 * 60 * 1000 + CLOCK_CHANGE_MS;
const withinMaxPeriod = (q: { readonly from: string; readonly to: string }): boolean => Date.parse(q.to) - Date.parse(q.from) <= MAX_PERIOD_MS;
const PERIOD_TOO_LONG_ISSUE = { error: 'validation.period_too_long', path: ['to'] };

const periodFields = { from: instant, to: instant };

/** The period of a product report alone: inclusive `from`, exclusive `to`, at most 366 days (the internal request metrics, ADR-0110 §6, take only this). */
export const reportPeriodQuerySchema = z.object(periodFields).refine(fromBeforeTo, DATE_RANGE_ISSUE).refine(withinMaxPeriod, PERIOD_TOO_LONG_ISSUE);

/**
 * ADR-0116 §15: the product reports keep only the tickets that entered through this group, or through this alias of a group (an alias implies its group). Ids only;
 * both together must both match. Tickets recorded before groups existed have neither.
 */
export const reportEntryFilterFields = { groupId: id.optional(), aliasId: id.optional() };

export const satisfactionSurveyMetricsQuerySchema = z
  .object({ ...periodFields, ...reportEntryFilterFields })
  .refine(fromBeforeTo, DATE_RANGE_ISSUE)
  .refine(withinMaxPeriod, PERIOD_TOO_LONG_ISSUE);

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

/** What the CSAT report can be broken down by: the survey's assignee, owner team, topic or channel (the ticket's source), as the projection holds them. */
export const satisfactionSurveyBreakdownDimensionSchema = z.enum(['assignee', 'ownerTeam', 'topic', 'channel']);

export type SatisfactionSurveyBreakdownDimension = z.infer<typeof satisfactionSurveyBreakdownDimensionSchema>;

/** `GET /v1/products/:productId/satisfaction-survey/metrics/breakdown`: the period of the metrics query, with its bounds, and one dimension. */
export const satisfactionSurveyBreakdownQuerySchema = z
  .object({
    ...periodFields,
    dimension: satisfactionSurveyBreakdownDimensionSchema,
    ...reportEntryFilterFields,
  })
  .refine(fromBeforeTo, DATE_RANGE_ISSUE)
  .refine(withinMaxPeriod, PERIOD_TOO_LONG_ISSUE);

export type SatisfactionSurveyBreakdownQuery = z.infer<typeof satisfactionSurveyBreakdownQuerySchema>;

/**
 * One group of the breakdown, with the metrics of the sent cohort restricted to it. `key` is an id (agent, team, topic) or a channel code (`EMAIL`, `WEB`, `API`), never a name:
 * clients name it from what they already read. `null` groups the surveys without one (no assignee, no topic, or a fact the projection never got).
 */
export const satisfactionSurveyBreakdownGroupSchema = z.object({
  key: z.string().min(1).nullable(),
  sentCount: z.number().int().nonnegative(),
  respondedCount: z.number().int().nonnegative(),
  positiveCount: z.number().int().nonnegative(),
  csatPercent: z.number().int().min(0).max(100).nullable(),
  responseRatePercent: z.number().int().min(0).max(100).nullable(),
});

/** The CSAT report of a period broken down by one dimension (ADR-0086 §7, ADR-0089 §1): groups by sent count, most first, then by key, the null group last. */
export const satisfactionSurveyBreakdownSchema = z.object({
  from: instant,
  to: instant,
  dimension: satisfactionSurveyBreakdownDimensionSchema,
  groups: z.array(satisfactionSurveyBreakdownGroupSchema),
});

export type SatisfactionSurveyBreakdown = z.infer<typeof satisfactionSurveyBreakdownSchema>;
