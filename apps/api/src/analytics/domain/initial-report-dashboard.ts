import type { ReportCardInput } from './report-card.js';
import type { ReportDashboardContent } from './report-dashboard.js';

/** What most of its cards share: every ticket of the product, half the width, no time to tell. */
const card = (title: string, content: Pick<ReportCardInput, 'measure' | 'shape'> & Partial<ReportCardInput>): ReportCardInput => ({ title, hours: null, groupings: [], filters: [], width: 'HALF', ...content });

/**
 * ADR-0192 §7: «General», the dashboard every product starts with, for its supervisors and admins. Whoever edits it owns it: nothing here is read again. The
 * migration `2026-12-31-001-report-dashboards`, which gives it to the products that already existed, keeps its own frozen copy.
 */
export const INITIAL_REPORT_DASHBOARD: ReportDashboardContent = {
  name: 'General',
  periodDays: 30,
  minimumRole: 'SUPERVISOR',
  cards: [
    card('Tickets creados por semana', { measure: 'TICKETS_CREATED', groupings: [{ by: 'TIME', step: 'WEEK' }], shape: 'BARS' }),
    card('Tickets resueltos por semana', { measure: 'TICKETS_RESOLVED', groupings: [{ by: 'TIME', step: 'WEEK' }], shape: 'BARS' }),
    card('Tickets abiertos', { measure: 'TICKETS_OPEN', shape: 'FIGURE' }),
    card('Derivaciones por equipo', { measure: 'ESCALATIONS_OPENED', groupings: [{ by: 'TEAM' }], shape: 'BARS' }),
    card('Tiempo de primera respuesta', { measure: 'FIRST_RESPONSE_TIME', hours: 'ELAPSED', shape: 'FIGURE' }),
    card('Tiempo de resolución', { measure: 'RESOLUTION_TIME', hours: 'ELAPSED', shape: 'FIGURE' }),
    card('SLA de primera respuesta', { measure: 'FIRST_RESPONSE_SLA', shape: 'FIGURE' }),
    card('SLA de resolución', { measure: 'RESOLUTION_SLA', shape: 'FIGURE' }),
    card('Tickets creados por tema', { measure: 'TICKETS_CREATED', groupings: [{ by: 'TOPIC' }], shape: 'BARS', width: 'FULL' }),
  ],
};

/**
 * The `report_dashboard_seeds` collection: the products that got their initial dashboard, one mark per product. The mark outlives the dashboard, so one that
 * was deleted never comes back; it goes with the product (ADR-0115).
 */
export interface ReportDashboardSeeds {
  isSeeded(productId: string): Promise<boolean>;
  /** Joins the unit of work that saves the dashboard. A second mark of the same product is refused by the store, which undoes that dashboard. */
  markSeeded(productId: string, reportDashboardId: string, at: Date): Promise<void>;
}
