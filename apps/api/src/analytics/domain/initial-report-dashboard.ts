import type { ReportCardInput } from './report-card.js';
import type { ReportDashboardContent } from './report-dashboard.js';

/** What most of its cards share: every ticket of the product and no time to tell. */
const card = (title: string, [x, y, w, h]: readonly [number, number, number, number], content: Pick<ReportCardInput, 'measure' | 'shape'> & Partial<ReportCardInput>): ReportCardInput => ({
  title, hours: null, groupings: [], filters: [], place: { x, y, w, h }, ...content,
});

/**
 * ADR-0192 §7: «General», the dashboard every product starts with, for its supervisors and admins: the figures on top, and the charts under them. Whoever edits it owns it: nothing here is read again. The
 * migration `2026-12-31-001-report-dashboards`, which gives it to the products that already existed, keeps its own frozen copy.
 */
export const INITIAL_REPORT_DASHBOARD: ReportDashboardContent = {
  name: 'General',
  periodDays: 30,
  minimumRole: 'SUPERVISOR',
  cards: [
    card('Tiempo de primera respuesta', [0, 0, 6, 5], { measure: 'FIRST_RESPONSE_TIME', hours: 'ELAPSED', shape: 'FIGURE' }),
    card('Tiempo de resolución', [6, 0, 6, 5], { measure: 'RESOLUTION_TIME', hours: 'ELAPSED', shape: 'FIGURE' }),
    card('SLA de primera respuesta', [12, 0, 6, 5], { measure: 'FIRST_RESPONSE_SLA', shape: 'FIGURE' }),
    card('SLA de resolución', [18, 0, 6, 5], { measure: 'RESOLUTION_SLA', shape: 'FIGURE' }),
    card('Tickets creados por semana', [0, 5, 16, 11], { measure: 'TICKETS_CREATED', groupings: [{ by: 'TIME', step: 'WEEK' }], shape: 'BARS' }),
    card('Tickets abiertos', [16, 5, 8, 5], { measure: 'TICKETS_OPEN', shape: 'FIGURE' }),
    card('Derivaciones por equipo', [16, 10, 8, 6], { measure: 'ESCALATIONS_OPENED', groupings: [{ by: 'TEAM' }], shape: 'BARS' }),
    card('Tickets resueltos por semana', [0, 16, 12, 10], { measure: 'TICKETS_RESOLVED', groupings: [{ by: 'TIME', step: 'WEEK' }], shape: 'BARS' }),
    card('Tickets creados por tema', [12, 16, 12, 10], { measure: 'TICKETS_CREATED', groupings: [{ by: 'TOPIC' }], shape: 'BARS' }),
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
