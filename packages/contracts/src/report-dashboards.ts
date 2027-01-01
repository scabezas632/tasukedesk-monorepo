import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { MIN_SUPPORT_INDICATORS_DATE } from './support-indicators.js';
import { ticketListItemSchema } from './tickets.js';

const id = z.uuid();
const instant = z.iso.datetime();
const count = z.int().min(0);
/** Mirrored from the domain, which this package cannot import; `apps/api/test/report-dashboards-contract-limits.spec.ts` ties every set and number below to it. */
export const MAX_REPORT_DASHBOARDS = 20;
export const MAX_ORGANIZATION_REPORT_DASHBOARDS = 20;
export const MIN_REPORTED_PRODUCTS = 2;
export const MAX_REPORTED_PRODUCTS = 50;
export const MAX_REPORT_DASHBOARD_CARDS = 12;
export const MAX_REPORT_PERIOD_DAYS = 366;
export const MAX_REPORT_GROUPINGS = 2;
export const MAX_REPORT_FILTERS = 10;
export const MAX_REPORT_FILTER_VALUES = 50;
export const REPORT_GRID_COLUMNS = 24;
export const MIN_REPORT_CARD_SIZE = { w: 4, h: 3 } as const;
export const MAX_REPORT_CARD_ROWS = 24;
export const MAX_REPORT_GRID_ROWS = 600;
const MAX_NAME = 80;
const MAX_OPTION = 200;
const MAX_GROUP_ID = 3000;

const name = z.string().trim().normalize('NFC').min(1).max(MAX_NAME);

/** ADR-0192 §2: what a card measures. */
export const reportMeasureSchema = z.enum([
  'TICKETS_CREATED',
  'TICKETS_RESOLVED',
  'TICKETS_REOPENED',
  'TICKETS_OPEN',
  'FIRST_RESPONSE_TIME',
  'RESOLUTION_TIME',
  'FIRST_RESPONSE_SLA',
  'RESOLUTION_SLA',
  'TIME_IN_STATUS',
  'ESCALATIONS_OPENED',
  'ESCALATIONS_RESOLVED',
  'ESCALATIONS_RETURNED',
  'ESCALATION_RESOLUTION_TIME',
  'REQUESTS_SENT',
  'REQUESTS_RECEIVED',
  'REQUEST_WAITING_TIME',
]);
export type ReportMeasure = z.infer<typeof reportMeasureSchema>;

/** Of a time: every hour, or the hours of the product's current calendar. */
export const reportHoursSchema = z.enum(['ELAPSED', 'BUSINESS']);
export const reportTimeStepSchema = z.enum(['DAY', 'WEEK', 'MONTH']);
export const reportShapeSchema = z.enum(['FIGURE', 'BARS', 'LINE', 'TABLE']);
/** The least role of the product that sees a dashboard (ADR-0192 §4). */
const minimumRole = z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);

/**
 * What a ticket, an escalation or a request is grouped and filtered by, besides the time and the custom fields (ADR-0192 §3). `PRODUCT` is the other product of an
 * internal request; `OWN_PRODUCT` is the one each thing was counted in, only for a dashboard of several products (§8).
 * `PRODUCT_GROUP` and `ALIAS` are the ones of the widget a ticket was opened with (ADR-0116 §8).
 */
const plainDimension = z.enum(['STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'SOURCE', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'TEAM', 'PRODUCT', 'OWN_PRODUCT']);

const byTime = z.strictObject({ by: z.literal('TIME'), step: reportTimeStepSchema });
const byField = z.strictObject({ by: z.literal('CUSTOM_FIELD'), fieldId: id });
const byDimension = z.strictObject({ by: plainDimension });
export const reportGroupingSchema = z.discriminatedUnion('by', [byTime, byField, byDimension]).meta({ id: 'ReportGrouping' });
export type ReportGrouping = z.infer<typeof reportGroupingSchema>;

/** An id, a member of a closed set or the option of a field; `null` is «without»: a ticket with no topic, no company, no assignee. */
const values = z.array(z.string().min(1).max(MAX_OPTION).nullable()).min(1).max(MAX_REPORT_FILTER_VALUES);
/** Only the ones with any of `values`. Several filters are all met at once. */
export const reportFilterSchema = z.discriminatedUnion('by', [byField.extend({ values }), byDimension.extend({ values })]).meta({ id: 'ReportFilter' });
export type ReportFilter = z.infer<typeof reportFilterSchema>;

/**
 * Where a card is, in whole cells of a grid of 24 columns: its first column and row, from 0, and how many of each it takes. There may be gaps. Two cards never share a cell, which is the API's rule:
 * 422 `INVALID_REPORT_CARD`, field `place`, reason `OVERLAPS`.
 */
export const reportCardPlaceSchema = z
  .strictObject({ x: z.int().min(0), y: z.int().min(0), w: z.int().min(MIN_REPORT_CARD_SIZE.w), h: z.int().min(MIN_REPORT_CARD_SIZE.h).max(MAX_REPORT_CARD_ROWS) })
  .refine(({ x, w }) => x + w <= REPORT_GRID_COLUMNS, { error: 'validation.out_of_grid', path: ['x'] })
  .refine(({ y, h }) => y + h <= MAX_REPORT_GRID_ROWS, { error: 'validation.out_of_grid', path: ['y'] })
  .meta({ id: 'ReportCardPlace' });
export type ReportCardPlace = z.infer<typeof reportCardPlaceSchema>;

const definitionShape = {
  title: name,
  measure: reportMeasureSchema,
  /** Only of a time, and then required; `null` otherwise. */
  hours: reportHoursSchema.nullable(),
  /** The first one gives the rows and the second one the series. */
  groupings: z.array(reportGroupingSchema).max(MAX_REPORT_GROUPINGS),
  filters: z.array(reportFilterSchema).max(MAX_REPORT_FILTERS),
  shape: reportShapeSchema,
};
const cardShape = { ...definitionShape, place: reportCardPlaceSchema };

/** A card of a dashboard (ADR-0192 §1): a definition, never a result. */
export const reportCardSchema = z.strictObject({ id, ...cardShape }).meta({ id: 'ReportCard' });
export type ReportCard = z.infer<typeof reportCardSchema>;

/** What a card shows, without where it is: enough to try it. STRICT. Which grouping goes with which measure is the API's rule: 422 `INVALID_REPORT_CARD` names the field and the reason. */
const cardDefinition = z.strictObject(definitionShape).meta({ id: 'ReportCardDefinition' });
export type ReportCardDefinition = z.infer<typeof cardDefinition>;
/** With its `id` when the dashboard already has it, without one when it is new. */
const cardInput = z.strictObject({ id: id.optional(), ...cardShape }).meta({ id: 'ReportCardInput' });
export type ReportCardInput = z.infer<typeof cardInput>;

const content = {
  name,
  /** The period it opens with: the last days, today included. */
  periodDays: z.int().min(1).max(MAX_REPORT_PERIOD_DAYS),
  minimumRole,
  cards: z.array(cardInput).max(MAX_REPORT_DASHBOARD_CARDS),
};

/** `POST /v1/products/:productId/report-dashboards`. STRICT. */
export const createReportDashboardRequestSchema = z.strictObject(content).meta({ id: 'CreateReportDashboardRequest' });
export type CreateReportDashboardRequest = z.infer<typeof createReportDashboardRequestSchema>;

/** `PUT /v1/products/:productId/report-dashboards/:reportDashboardId`: the whole content, at the version that was edited (409 `CONCURRENT_MODIFICATION`). A card it does not name is gone. */
export const updateReportDashboardRequestSchema = z.strictObject({ ...content, expectedVersion: z.int().min(1) }).meta({ id: 'UpdateReportDashboardRequest' });
export type UpdateReportDashboardRequest = z.infer<typeof updateReportDashboardRequestSchema>;

export const reportDashboardCreatedSchema = z.strictObject({ id, version: z.int().min(1) }).meta({ id: 'ReportDashboardCreated' });
export type ReportDashboardCreated = z.infer<typeof reportDashboardCreatedSchema>;
export const reportDashboardUpdatedSchema = z.strictObject({ version: z.int().min(1) }).meta({ id: 'ReportDashboardUpdated' });
export type ReportDashboardUpdated = z.infer<typeof reportDashboardUpdatedSchema>;

const stored = { id, version: z.int().min(1), productId: id, name: z.string(), periodDays: z.int(), minimumRole, createdAt: instant, updatedAt: instant };
/** One dashboard with the cards the caller reads, in the order of their places, from the top and each row from its start: the ones with figures by agent are only for a SUPERVISOR or above. */
export const reportDashboardSchema = z.strictObject({ ...stored, cards: z.array(reportCardSchema) }).meta({ id: 'ReportDashboard' });
export type ReportDashboard = z.infer<typeof reportDashboardSchema>;

/** The dashboards of a product the caller sees, in the order they were created. */
export const reportDashboardListSchema = z.strictObject({ items: z.array(z.strictObject({ ...stored, cardCount: count }).meta({ id: 'ReportDashboardListItem' })) }).meta({ id: 'ReportDashboardList' });
export type ReportDashboardList = z.infer<typeof reportDashboardListSchema>;

/**
 * The products a dashboard of the organization is over (ADR-0192 §8), each one once, which is the API's rule. The first one gives the time zone of its days. At least two: the API takes one only
 * from the dashboard that was left with it when the others were deleted, and answers 422 `INVALID_REPORT_DASHBOARD`, field `productIds`, reason `TOO_FEW` otherwise.
 */
const productIds = z.array(id).min(1).max(MAX_REPORTED_PRODUCTS);

/** `POST /v1/report-dashboards`. STRICT. */
export const createOrganizationReportDashboardRequestSchema = z.strictObject({ productIds, ...content }).meta({ id: 'CreateOrganizationReportDashboardRequest' });
export type CreateOrganizationReportDashboardRequest = z.infer<typeof createOrganizationReportDashboardRequestSchema>;

/** `PUT /v1/report-dashboards/:reportDashboardId`: the whole content, the products too, at the version that was edited (409 `CONCURRENT_MODIFICATION`). */
export const updateOrganizationReportDashboardRequestSchema = z
  .strictObject({ productIds, ...content, expectedVersion: z.int().min(1) })
  .meta({ id: 'UpdateOrganizationReportDashboardRequest' });
export type UpdateOrganizationReportDashboardRequest = z.infer<typeof updateOrganizationReportDashboardRequestSchema>;

const storedOfOrganization = { id, version: z.int().min(1), productIds: z.array(id), name: z.string(), periodDays: z.int(), minimumRole, createdAt: instant, updatedAt: instant };
/** One dashboard of several products, with the cards the caller reads. */
export const organizationReportDashboardSchema = z.strictObject({ ...storedOfOrganization, cards: z.array(reportCardSchema) }).meta({ id: 'OrganizationReportDashboard' });
export type OrganizationReportDashboard = z.infer<typeof organizationReportDashboardSchema>;

/** The dashboards of the organization the caller sees, in the order they were created: the ones whose least role they reach in every one of their products. */
export const organizationReportDashboardListSchema = z
  .strictObject({ items: z.array(z.strictObject({ ...storedOfOrganization, cardCount: count }).meta({ id: 'OrganizationReportDashboardListItem' })) })
  .meta({ id: 'OrganizationReportDashboardList' });
export type OrganizationReportDashboardList = z.infer<typeof organizationReportDashboardListSchema>;

// `YYYY-MM-DD` sorts as text in the order of time.
const day = z.iso.date().refine((date) => date >= MIN_SUPPORT_INDICATORS_DATE, { error: 'validation.date_range' });
/** Both included, in the time zone of the product, or of the first one when they are several. */
const days = { from: day, to: day };
const DAY_MS = 86_400_000;
const isPeriod = ({ from, to }: { readonly from: string; readonly to: string }): boolean => from <= to && (Date.parse(to) - Date.parse(from)) / DAY_MS < MAX_REPORT_PERIOD_DAYS;
const outOfRange = { error: 'validation.date_range', path: ['to'] };

/** `GET .../cards/:cardId/result`: at most 366 days. */
export const reportCardResultQuerySchema = z.object(days).refine(isPeriod, outOfRange);
export type ReportCardResultQuery = z.infer<typeof reportCardResultQuerySchema>;

/** `GET .../cards/:cardId/tickets`: the tickets behind a figure. `group` is the `id` of a group of the result, handed back unread; without it, the ones of the total. */
export const reportCardTicketsQuerySchema = z
  .object({ ...days, group: z.string().min(1).max(MAX_GROUP_ID).optional(), limit: pageLimitSchema, cursor: pageCursorSchema })
  .refine(isPeriod, outOfRange);
export type ReportCardTicketsQuery = z.infer<typeof reportCardTicketsQuerySchema>;

/** `POST /v1/products/:productId/report-dashboards/preview`: a card that is not saved, only for who creates dashboards. STRICT. A read: nothing is written. */
export const previewReportCardRequestSchema = z.strictObject({ ...days, card: cardDefinition }).refine(isPeriod, outOfRange).meta({ id: 'PreviewReportCardRequest' });
export type PreviewReportCardRequest = z.infer<typeof previewReportCardRequestSchema>;

/** `POST /v1/report-dashboards/preview`: the same over several products, only for who supervises all of them. STRICT. */
export const previewOrganizationReportCardRequestSchema = z
  .strictObject({ productIds, ...days, card: cardDefinition })
  .refine(isPeriod, outOfRange)
  .meta({ id: 'PreviewOrganizationReportCardRequest' });
export type PreviewOrganizationReportCardRequest = z.infer<typeof previewOrganizationReportCardRequestSchema>;

const seconds = count.nullable().optional();
/** `count` is always there; the seconds only of a time (`null`: nothing was measured; `totalSeconds` is all of it together) and the rest only of a target (`percentage` with one decimal). */
export const reportFiguresSchema = z
  .strictObject({ count, medianSeconds: seconds, averageSeconds: seconds, totalSeconds: seconds, met: count.optional(), breached: count.optional(), percentage: z.number().min(0).max(100).nullable().optional() })
  .meta({ id: 'ReportFigures' });
export type ReportFigures = z.infer<typeof reportFiguresSchema>;

/**
 * What a group is of. `NONE` is «without», and `OTHERS` joins the groups a chart does not draw. `value`: the first day of a slice of time, an id, a member of a
 * closed set or the option of a field. `name`: of an id or an option; `null` for what the client names itself and for something no longer in the product.
 */
export const reportKeySchema = z.strictObject({ kind: z.enum(['VALUE', 'NONE', 'OTHERS']), value: z.string().nullable(), name: z.string().nullable() }).meta({ id: 'ReportKey' });
export type ReportKey = z.infer<typeof reportKeySchema>;
/** `id` is opaque: it asks for the tickets behind the figure. One key per grouping of the card, in its order. */
export const reportGroupSchema = z.strictObject({ id: z.string(), keys: z.array(reportKeySchema), figures: reportFiguresSchema }).meta({ id: 'ReportGroup' });
export type ReportGroup = z.infer<typeof reportGroupSchema>;

const fieldType = z.enum(['SELECT', 'MULTI_SELECT', 'CHECKBOX']);
/** Of the result: a custom field comes with the name and the type it has now, unless it is `missing`. */
const resultGrouping = z.discriminatedUnion('by', [byTime, byField.extend({ name: z.string().optional(), type: fieldType.optional() }), byDimension]).meta({ id: 'ReportResultGrouping' });

/** The result of a card (ADR-0192 §5), computed when it is asked for. Ids, names of the configuration and figures: never a ticket nor a customer. */
export const reportCardResultSchema = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    timeZone: z.string(),
    measure: reportMeasureSchema,
    hours: reportHoursSchema.nullable(),
    groupings: z.array(resultGrouping),
    /** What the card names and is no longer in the product. When there is any, `figures` is `null`: one without that filter would look right and be wrong. */
    missing: z.array(z.strictObject({ part: z.enum(['GROUPING', 'FILTER']), by: z.enum(['TIME', 'CUSTOM_FIELD', ...plainDimension.options]), fieldId: id.optional() })),
    figures: z
      .strictObject({
        total: reportFiguresSchema,
        /** The rows of the table, at most 500, and how many smaller ones with data it leaves out. */
        groups: z.array(reportGroupSchema),
        groupsLeftOut: count,
        /** What a chart draws: the same groups, or the largest ones and the rest joined. */
        chart: z.array(reportGroupSchema),
        /** Something is in more than one row: they add up to more than the total. */
        overlaps: z.boolean(),
        /** The period has imported tickets that this measure cannot count. */
        importedLeftOut: z.boolean(),
      })
      .nullable(),
  })
  .meta({ id: 'ReportCardResult' });
export type ReportCardResult = z.infer<typeof reportCardResultSchema>;

/** The tickets behind a figure, newest first, as the list shows them. `total` is how many the figure has: one the caller may not list is counted and not shown. */
export const reportCardTicketsSchema = z
  .object({ items: z.array(ticketListItemSchema), nextCursor: z.string().nullable(), total: count })
  .meta({ id: 'ReportCardTickets' });
export type ReportCardTickets = z.infer<typeof reportCardTicketsSchema>;
