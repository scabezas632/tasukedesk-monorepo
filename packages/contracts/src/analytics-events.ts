import { z } from 'zod';

const id = z.uuid();
/** The facts every event of a report dashboard carries: which one, of which product, and the least role that sees it (ADR-0192 §4). */
const minimumRole = z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
const reportDashboardFacts = z.strictObject({ reportDashboardId: id, productId: id, minimumRole });
/** The same of one of several products (ADR-0192 §8), which is of no product: the envelope names none. */
const organizationReportDashboardFacts = z.strictObject({ reportDashboardId: id, productIds: z.array(id).min(1), minimumRole });

/**
 * Payload contract of the analytics events (outbox, ADR-0021, ADR-0192 §4). Ids and the least role alone: never the name of a dashboard, the title of a card nor
 * what it filters by (golden rule 7), which a strict object refuses. Who changed it is the envelope's actor.
 */
export const analyticsEventSchemas = {
  'analytics.report-dashboard-created': reportDashboardFacts,
  'analytics.report-dashboard-updated': reportDashboardFacts,
  'analytics.report-dashboard-deleted': reportDashboardFacts,
  'analytics.organization-report-dashboard-created': organizationReportDashboardFacts,
  'analytics.organization-report-dashboard-updated': organizationReportDashboardFacts,
  'analytics.organization-report-dashboard-deleted': organizationReportDashboardFacts,
} as const;

export type AnalyticsEventType = keyof typeof analyticsEventSchemas;
