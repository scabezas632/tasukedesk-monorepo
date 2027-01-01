import { z } from 'zod';
import { satisfactionSurveyMetricsQuerySchema } from './satisfaction-survey-metrics.js';

const id = z.uuid();
const instant = z.iso.datetime();
const seconds = z.int().min(0);
/** The fixed categories of a status (ADR-0002). */
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);

/** The roles of a product that work tickets (ADR-0038), never the read-only VIEWER (ADR-0121 covers only the CSAT report); the report is read by this one and every higher role. */
const minimumRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);

/**
 * `GET /v1/products/:productId/time-in-status-report` (ADR-0114 decision 12): the least role in the product that sees the time in status report. A setting of its
 * own, independent of the CSAT `reportMinimumRole`; `PRODUCT_ADMIN` unless a PRODUCT_ADMIN had changed it. Configuration, not personal data. Deprecated (ADR-0192 §8):
 * the report is a dashboard, with a minimum role of its own.
 */
export const timeInStatusReportSettingsSchema = z.strictObject({ minimumRole }).meta({ id: 'TimeInStatusReportSettings' });
export type TimeInStatusReportSettings = z.infer<typeof timeInStatusReportSettingsSchema>;

/** `PUT /v1/products/:productId/time-in-status-report`: gone (410, ADR-0192 §8). STRICT: still parsed, so a malformed body is a 422. */
export const updateTimeInStatusReportSettingsRequestSchema = z.strictObject({ minimumRole }).meta({ id: 'UpdateTimeInStatusReportSettingsRequest' });
export type UpdateTimeInStatusReportSettingsRequest = z.infer<typeof updateTimeInStatusReportSettingsRequestSchema>;

/**
 * One stretch of a ticket in a state (ADR-0114 §1). `STATUS` has a status; `TRIAGE` and `DISCARDED` are system intervals with no status or category, shown and
 * never summed. `exitedAt` is null while it runs. `seconds` is wall-clock from the stored instants; `businessSeconds` uses the product's calendar now (decision 13)
 * and is null for triage and for a stretch nothing measures; both are null for a `CLOSED` interval and for a discard nothing ended. Names are admin text, not personal data.
 */
export const timeInStatusIntervalSchema = z
  .strictObject({
    kind: z.enum(['STATUS', 'TRIAGE', 'DISCARDED']),
    statusId: id.nullable(),
    statusName: z.string().nullable(),
    statusCategory: statusCategory.nullable(),
    enteredAt: instant,
    exitedAt: instant.nullable(),
    seconds: seconds.nullable(),
    businessSeconds: seconds.nullable(),
  })
  .meta({ id: 'TimeInStatusInterval' });
export type TimeInStatusInterval = z.infer<typeof timeInStatusIntervalSchema>;

/**
 * `GET /v1/tickets/:ticketId/time-in-status` (ADR-0114): the time a ticket spent in each status, for whoever may read the ticket (ADR-0063). `IMPORTED` tickets are
 * never measured (decision 7) and `PENDING` ones have not reached the projection yet: both answer no intervals. `totals` sum measured status time only. `origin`
 * is the direct origin of a ticket created by a move (decision 14), limited to its number, product and intervals (decision 9): no message, subject, contact,
 * assignee or team of the origin ticket (golden rule 7). STRICT.
 */
export const ticketTimeInStatusSchema = z
  .strictObject({
    ticketId: id,
    measurement: z.enum(['MEASURED', 'IMPORTED', 'PENDING']),
    intervals: z.array(timeInStatusIntervalSchema),
    totals: z.array(z.strictObject({ statusId: id, statusName: z.string().nullable(), statusCategory, seconds, businessSeconds: seconds })),
    origin: z
      .strictObject({ kind: z.literal('MOVE'), ticketId: id, number: z.string(), productId: id, productName: z.string().nullable(), intervals: z.array(timeInStatusIntervalSchema) })
      .nullable(),
  })
  .meta({ id: 'TicketTimeInStatus' });
export type TicketTimeInStatus = z.infer<typeof ticketTimeInStatusSchema>;

/**
 * `GET /v1/products/:productId/time-in-status-metrics` (ADR-0114): inclusive `from`, exclusive `to`, at most 366 days, as the other reports of a product, and the
 * optional group and alias filters of ADR-0116 §15.
 */
export const timeInStatusMetricsQuerySchema = satisfactionSurveyMetricsQuerySchema;
export type TimeInStatusMetricsQuery = z.infer<typeof timeInStatusMetricsQuerySchema>;

/** The figures of a group of the report: the tickets that spent time in it, the time in whole seconds and the average per ticket, in wall-clock and business seconds. */
const figures = {
  ticketCount: seconds,
  totalSeconds: seconds,
  averageSeconds: seconds,
  totalBusinessSeconds: seconds,
  averageBusinessSeconds: seconds,
};

/**
 * `GET /v1/products/:productId/time-in-status-metrics` (ADR-0114): the time the tickets of a product spent in each status in a period, by `StatusCategory` with
 * the drill-down by status, for the roles of the product that reach the product's own minimum role. Ids and figures only, never a status name, subject, contact
 * or message: who asks names the statuses from the product's catalog (golden rule 7). Triage, discarded, `CLOSED` and imported time never counts. STRICT. Deprecated
 * (ADR-0192 §8): the cards of the report dashboards give the same figures.
 */
export const timeInStatusMetricsSchema = z
  .strictObject({
    from: instant,
    to: instant,
    categories: z.array(z.strictObject({ category: statusCategory, ...figures, statuses: z.array(z.strictObject({ statusId: id, ...figures })) })),
  })
  .meta({ id: 'TimeInStatusMetrics' });
export type TimeInStatusMetrics = z.infer<typeof timeInStatusMetricsSchema>;
