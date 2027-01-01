import { z } from 'zod';

/**
 * ADR-0192: what the BFF accepts for the report dashboards. Keep aligned with `packages/contracts/src/report-dashboards.ts` (the admin cannot import contracts). Only the shape:
 * which grouping goes with which measure is the API's to say (`INVALID_REPORT_CARD`).
 */
const id = z.uuid();
const dimension = z.enum(['STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'SOURCE', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'TEAM', 'PRODUCT', 'OWN_PRODUCT']);
const byTime = z.strictObject({ by: z.literal('TIME'), step: z.enum(['DAY', 'WEEK', 'MONTH']) });
const byField = z.strictObject({ by: z.literal('CUSTOM_FIELD'), fieldId: id });
const byDimension = z.strictObject({ by: dimension });
const values = z.array(z.string().min(1).max(200).nullable()).min(1).max(50);
const name = z.string().trim().min(1).max(400);

/** What a card shows; where it is goes apart, and a preview has none. */
const definition = {
  title: name,
  measure: z.enum([
    'TICKETS_CREATED', 'TICKETS_RESOLVED', 'TICKETS_REOPENED', 'TICKETS_OPEN', 'FIRST_RESPONSE_TIME', 'RESOLUTION_TIME', 'FIRST_RESPONSE_SLA', 'RESOLUTION_SLA', 'TIME_IN_STATUS',
    'ESCALATIONS_OPENED', 'ESCALATIONS_RESOLVED', 'ESCALATIONS_RETURNED', 'ESCALATION_RESOLUTION_TIME', 'REQUESTS_SENT', 'REQUESTS_RECEIVED', 'REQUEST_WAITING_TIME',
  ]),
  hours: z.enum(['ELAPSED', 'BUSINESS']).nullable(),
  groupings: z.array(z.discriminatedUnion('by', [byTime, byField, byDimension])).max(2),
  filters: z.array(z.discriminatedUnion('by', [byField.extend({ values }), byDimension.extend({ values })])).max(10),
  shape: z.enum(['FIGURE', 'BARS', 'LINE', 'TABLE']),
};
/** In cells of a grid of 24 columns. Whether two cards share one is the API's to say. */
const place = z
  .strictObject({ x: z.int().min(0), y: z.int().min(0), w: z.int().min(4), h: z.int().min(3).max(24) })
  .refine(({ x, y, w, h }) => x + w <= 24 && y + h <= 600);
const content = {
  name,
  periodDays: z.number().int().min(1).max(366),
  minimumRole: z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']),
  cards: z.array(z.strictObject({ id: id.optional(), ...definition, place })).max(12),
};
export const createReportDashboardBody = z.strictObject(content);
export const updateReportDashboardBody = z.strictObject({ ...content, expectedVersion: z.number().int().min(1) });

/** §8: a dashboard of the organization names its products. How many a new one needs, and that none is repeated, is the API's to say. */
const productIds = z.array(id).min(1).max(50);
export const createOrganizationReportDashboardBody = z.strictObject({ productIds, ...content });
export const updateOrganizationReportDashboardBody = z.strictObject({ productIds, ...content, expectedVersion: z.number().int().min(1) });

const days = { from: z.iso.date(), to: z.iso.date() };
export const previewReportCardBody = z.strictObject({ ...days, card: z.strictObject(definition) });
export const previewOrganizationReportCardBody = z.strictObject({ productIds, ...days, card: z.strictObject(definition) });
export const reportCardResultQuery = z.strictObject(days);
/** `group` is the id the result gave, handed back unread. */
export const reportCardTicketsQuery = z.strictObject({
  ...days,
  group: z.string().min(1).max(3000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
});

export const reportDashboardParams = z.object({ productId: id, reportDashboardId: id });
export const reportCardParams = reportDashboardParams.extend({ cardId: id });
export const organizationReportDashboardParams = z.object({ reportDashboardId: id });
export const organizationReportCardParams = organizationReportDashboardParams.extend({ cardId: id });
