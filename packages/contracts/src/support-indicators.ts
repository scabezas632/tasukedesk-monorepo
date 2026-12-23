import { z } from 'zod';

const id = z.uuid();
const instant = z.iso.datetime();
const count = z.number().int().nonnegative();

/** The first day that can be asked for: before any ticket, imported ones included, and far from the years whose local time zones do not know. */
export const MIN_SUPPORT_INDICATORS_DATE = '2000-01-01';

/** ADR-0164 §3: what the figures are measured against when the consumer does not say. Each company has its own targets, so they are asked for, never fixed. */
export const DEFAULT_SUPPORT_TARGET_HOURS = 24;
export const DEFAULT_SUPPORT_OLDER_THAN_DAYS = 7;
const MAX_TARGET_HOURS = 8760;
const MAX_OLDER_THAN_DAYS = 3650;

/** ADR-0164 §2: one calendar day in the time zone of the product. Only a day that has ended is answered. */
export const supportIndicatorsQuerySchema = z.object({
  // `YYYY-MM-DD` sorts as text in the order of time.
  date: z.iso.date().refine((date) => date >= MIN_SUPPORT_INDICATORS_DATE, { error: 'validation.date_range' }),
  targetHours: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TARGET_HOURS)
    .default(DEFAULT_SUPPORT_TARGET_HOURS)
    .meta({ description: 'The target of a resolution, in calendar hours: the answer counts how many took less.' }),
  olderThanDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_OLDER_THAN_DAYS)
    .default(DEFAULT_SUPPORT_OLDER_THAN_DAYS)
    .meta({ description: 'The age, in days of 24 hours, that a ticket of the backlog passes to be counted apart.' }),
});
export type SupportIndicatorsQuery = z.infer<typeof supportIndicatorsQuerySchema>;

const resolutions = { resolvedCount: count, resolvedWithinTargetCount: count };

/** What was resolved in the day, and how much of it took less than the target, in calendar hours. */
export const supportResolutionsSchema = z.object(resolutions).meta({ id: 'SupportResolutions' });

const internalRequests = { openedCount: count, ...resolutions, pendingCount: count, waitingSeconds: count };

/** One destination product of the internal requests: by id, with its current name (null when it no longer exists). */
export const supportInternalRequestsProductSchema = z.object({ productId: id, name: z.string().nullable(), ...internalRequests }).meta({ id: 'SupportInternalRequestsProduct' });

/**
 * ADR-0164: the support counts of the product of the API key in one day. Counts and never percentages, so that a consumer adds days into weeks or months before it
 * divides; never the content of a ticket.
 */
export const supportIndicatorsSchema = z
  .object({
    productId: id,
    date: z.iso.date(),
    timeZone: z.string(),
    from: instant,
    to: instant,
    targetHours: z.number().int().min(1).max(MAX_TARGET_HOURS).meta({ description: 'The target the resolutions were counted against: the one asked for, or the default.' }),
    olderThanDays: z.number().int().min(1).max(MAX_OLDER_THAN_DAYS).meta({ description: 'The age the old backlog was counted from: the one asked for, or the default.' }),
    createdCount: count,
    backlog: z.object({ openCount: count, olderCount: count }).meta({ description: 'The tickets open when the day ended. It is a level, not a flow: never add days.' }),
    satisfaction: z
      .object({ sentCount: count, respondedCount: count, positiveCount: count })
      .meta({ description: 'The surveys sent that day; an answer counts on the day its survey was sent, so a past day grows while its surveys are answered.' }),
    helpDesk: supportResolutionsSchema.meta({ description: 'N1: the tickets first resolved that day with no escalation and no internal request before it, from their creation.' }),
    escalations: supportResolutionsSchema.meta({ description: 'N2: the escalations a specialist team resolved that day, from when they were opened. A returned one is not resolved.' }),
    internalRequests: z.object({ ...internalRequests, byProduct: z.array(supportInternalRequestsProductSchema) }).meta({
      description:
        'The requests of the product to other products. waitingSeconds is the time its tickets waited inside the day; a stretch waiting on two products counts in both, so the sum by product may exceed the total.',
    }),
  })
  .meta({ id: 'SupportIndicators' });
export type SupportIndicators = z.infer<typeof supportIndicatorsSchema>;
