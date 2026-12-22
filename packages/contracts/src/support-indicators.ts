import { z } from 'zod';

const id = z.uuid();
const instant = z.iso.datetime();
const count = z.number().int().nonnegative();

/** The first day that can be asked for: before any ticket, imported ones included, and far from the years whose local time zones do not know. */
export const MIN_SUPPORT_INDICATORS_DATE = '2000-01-01';

/** ADR-0164 §2: one calendar day in the time zone of the product. Only a day that has ended is answered. */
export const supportIndicatorsQuerySchema = z.object({
  // `YYYY-MM-DD` sorts as text in the order of time.
  date: z.iso.date().refine((date) => date >= MIN_SUPPORT_INDICATORS_DATE, { error: 'validation.date_range' }),
});
export type SupportIndicatorsQuery = z.infer<typeof supportIndicatorsQuerySchema>;

const resolutions = { resolvedCount: count, resolvedWithin24hCount: count };

/** What was resolved in the day, and how much of it took less than 24 calendar hours. */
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
    createdCount: count,
    backlog: z.object({ openCount: count, olderThan7DaysCount: count }).meta({ description: 'The tickets open when the day ended. It is a level, not a flow: never add days.' }),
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
