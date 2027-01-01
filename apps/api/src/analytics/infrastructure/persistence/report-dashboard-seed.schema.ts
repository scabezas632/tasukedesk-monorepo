import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const REPORT_DASHBOARD_SEEDS_COLLECTION = 'report_dashboard_seeds';

/**
 * A product that got its initial report dashboard (ADR-0192 §7): `_id` is the product id, so a product is marked once. It outlives the dashboard: one somebody
 * deleted is never seeded again. `seededAt` is `null` only while the migration of the existing products is half way through one product.
 */
export interface ReportDashboardSeedDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  reportDashboardId: Binary;
  seededAt: Date | null;
  /** The dashboard that replaced its page «Tiempo en estado» (ADR-0192 §8), with the same meaning. Only the migration writes it: a product created later never had that page. */
  timeInStatus?: { reportDashboardId: Binary; seededAt: Date | null };
}

export const ReportDashboardSeedSchema = new Schema<ReportDashboardSeedDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    reportDashboardId: { type: Schema.Types.UUID, required: true },
    seededAt: { type: Date, required: false, default: null },
    timeInStatus: { type: new Schema({ reportDashboardId: { type: Schema.Types.UUID, required: true }, seededAt: { type: Date, required: false, default: null } }, { _id: false }), required: false },
  },
  { collection: REPORT_DASHBOARD_SEEDS_COLLECTION, versionKey: false, timestamps: false },
);
