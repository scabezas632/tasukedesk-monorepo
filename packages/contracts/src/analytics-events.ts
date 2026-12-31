import { z } from 'zod';

const id = z.uuid();
/** The facts every event of a report dashboard carries: which one, of which product, and the least role that sees it (ADR-0192 §4). */
const reportDashboardFacts = z.strictObject({ reportDashboardId: id, productId: id, minimumRole: z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']) });

/**
 * Payload contract of the analytics events (outbox, ADR-0021, ADR-0192 §4). Ids and the least role alone: never the name of a dashboard, the title of a card nor
 * what it filters by (golden rule 7), which a strict object refuses. Who changed it is the envelope's actor.
 */
export const analyticsEventSchemas = {
  'analytics.report-dashboard-created': reportDashboardFacts,
  'analytics.report-dashboard-updated': reportDashboardFacts,
  'analytics.report-dashboard-deleted': reportDashboardFacts,
} as const;

export type AnalyticsEventType = keyof typeof analyticsEventSchemas;
