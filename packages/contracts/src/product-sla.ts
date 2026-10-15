import { z } from 'zod';

/** ADR-0058 §8: no SLA target is longer than a year of minutes (the domain refuses it too, INVALID_SLA_SETTINGS). */
export const MAX_SLA_TARGET_MINUTES = 525_600;
/** Rows of level targets a product may keep: more than any support chain has. */
export const MAX_SLA_LEVEL_ROWS = 20;
/** Opening intervals of one weekday. */
export const MAX_SLA_INTERVALS_PER_DAY = 12;
/** Holidays a product may keep: a few years of them. */
export const MAX_SLA_HOLIDAYS = 400;

/** Whole business minutes, from 1 to a year. */
const minutes = z.number().int().min(1).max(MAX_SLA_TARGET_MINUTES);
/** Local `HH:MM`; whether it is a real time (and `24:00` only as an end) is the domain's to say. */
const localTime = z.string().regex(/^\d{2}:\d{2}$/);
const interval = z.strictObject({ start: localTime, end: localTime });
const day = z.array(interval).max(MAX_SLA_INTERVALS_PER_DAY);

const priorities = <T extends z.ZodType>(target: T) => z.strictObject({ URGENT: target, HIGH: target, NORMAL: target, LOW: target });
const customerTargets = priorities(z.strictObject({ firstResponseMinutes: minutes, resolutionMinutes: minutes }));
const levelTargets = priorities(z.strictObject({ takeMinutes: minutes, resolveMinutes: minutes }));
const levelRows = z.array(z.strictObject({ level: z.number().int().min(2), targets: levelTargets })).max(MAX_SLA_LEVEL_ROWS);
const timeZone = z.string().min(1).max(64);
const holidays = z.array(z.iso.date()).max(MAX_SLA_HOLIDAYS);

/**
 * `GET /v1/products/:productId/sla` (ADR-0058): whether the product's SLA clocks run, the ON_HOLD pause (§3), its business calendar (§2: IANA zone, the
 * opening intervals of every weekday, holidays as local dates), the customer's targets per priority (§1) and the escalation targets per level (§6: a default for
 * every level from 2 and rows for the levels that differ), all in business minutes. A product created before ADR-0058 reads as off over a UTC placeholder.
 * Read by every agent with a role in the product (ADR-0038). Configuration, not personal data.
 */
export const productSlaSchema = z
  .object({
    enabled: z.boolean(),
    pauseOnHold: z.boolean(),
    calendar: z.object({
      timeZone,
      weeklySchedule: z.object({ MONDAY: day, TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day, SATURDAY: day, SUNDAY: day }),
      holidays,
    }),
    customerTargets,
    defaultLevelTargets: levelTargets,
    levelTargets: levelRows,
  })
  .meta({ id: 'ProductSla' });
export type ProductSla = z.infer<typeof productSlaSchema>;

/**
 * `PUT /v1/products/:productId/sla`: the PRODUCT_ADMIN replaces the whole SLA of the product. STRICT. A weekday left out is closed. Whether the calendar holds
 * (a known zone, real times, no overlap, some opening hours, real dates) and whether each level is used once are the domain's to say (422
 * `INVALID_SLA_SETTINGS`, naming the field and the kind of problem, never the value).
 */
export const updateProductSlaRequestSchema = z
  .strictObject({
    enabled: z.boolean(),
    pauseOnHold: z.boolean(),
    calendar: z.strictObject({
      timeZone,
      weeklySchedule: z.strictObject({
        MONDAY: day.optional(),
        TUESDAY: day.optional(),
        WEDNESDAY: day.optional(),
        THURSDAY: day.optional(),
        FRIDAY: day.optional(),
        SATURDAY: day.optional(),
        SUNDAY: day.optional(),
      }),
      holidays,
    }),
    customerTargets,
    defaultLevelTargets: levelTargets,
    levelTargets: levelRows,
  })
  .meta({ id: 'UpdateProductSlaRequest' });
export type UpdateProductSlaRequest = z.infer<typeof updateProductSlaRequestSchema>;
