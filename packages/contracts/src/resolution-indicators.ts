import { z } from 'zod';
import { MIN_SUPPORT_INDICATORS_DATE } from './support-indicators.js';

const id = z.uuid();
const instant = z.iso.datetime();
const count = z.number().int().nonnegative();

/** ADR-0165 §1: the most tags one query takes, the same bound as a filter of the ticket list. */
export const MAX_RESOLUTION_TAGS = 20;
const MAX_TAG_NAME_TEXT = 200;

/** One tag or several (the parameter repeated), without repeats: what a query string parser reads as a list when it comes more than once. */
const tagNames = z.preprocess(
  (raw: unknown): unknown => (typeof raw === 'string' ? [raw] : Array.isArray(raw) ? [...new Set(raw as unknown[])] : raw),
  z.array(z.string().min(1).max(MAX_TAG_NAME_TEXT)).min(1).max(MAX_RESOLUTION_TAGS),
);

/** ADR-0165 §1: one finished day of the product, and what to count in it. */
export const resolutionIndicatorsQuerySchema = z.object({
  date: z.iso.date().refine((date) => date >= MIN_SUPPORT_INDICATORS_DATE, { error: 'validation.date_range' }),
  tag: tagNames.optional().meta({ description: 'Exact names of tags of the product: only the tickets that have any of them now are counted. Repeat the parameter for several.' }),
  excludeRequestsTo: id.optional().meta({ description: 'A product id: the tickets that opened an internal request to it, at any moment, are not counted.' }),
});
export type ResolutionIndicatorsQuery = z.infer<typeof resolutionIndicatorsQuerySchema>;

/** The status categories a ticket spends time in before it is resolved, in the order they are answered. */
const workCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']);

export const resolutionTimeInStatusSchema = z.object({ category: workCategory, ticketCount: count, seconds: count }).meta({ id: 'ResolutionTimeInStatus' });

const tally = {
  resolvedCount: count,
  sla: z
    .object({ onTimeCount: count, breachedCount: count })
    .meta({ description: 'Against the resolution clock of the ticket. One with no clock, a suspended SLA, or reopened without having breached is in neither count.' }),
  timeInStatus: z.array(resolutionTimeInStatusSchema).meta({
    description: 'Wall-clock seconds in each status category from creation until the first resolution, and how many tickets were in it. A category without tickets is left out.',
  }),
};

export const resolutionTallySchema = z.object(tally).meta({ id: 'ResolutionTally' });

/** The tickets of one topic: the topic of the ticket now, with its current name. Both null without a topic; the name alone when the topic no longer exists. */
export const resolutionTopicSchema = z.object({ topicId: id.nullable(), name: z.string().nullable(), ...tally }).meta({ id: 'ResolutionTopic' });

/** ADR-0165: what was first resolved in one day in the product of the API key. Counts only, never the content of a ticket. */
export const resolutionIndicatorsSchema = z
  .object({
    productId: id,
    date: z.iso.date(),
    timeZone: z.string(),
    from: instant,
    to: instant,
    total: resolutionTallySchema,
    byTopic: z.array(resolutionTopicSchema).meta({ description: 'The rows add up to the total, the topic with most resolutions first.' }),
  })
  .meta({ id: 'ResolutionIndicators' });
export type ResolutionIndicators = z.infer<typeof resolutionIndicatorsSchema>;
