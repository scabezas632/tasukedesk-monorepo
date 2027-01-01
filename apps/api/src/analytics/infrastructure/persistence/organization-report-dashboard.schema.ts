import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ReportCardDoc } from './report-dashboard.schema.js';

export const ORGANIZATION_REPORT_DASHBOARDS_COLLECTION = 'organization_report_dashboards';

/**
 * One report dashboard of several products (ADR-0192 §8). A collection of its own: a document without a product among the ones of `report_dashboards` would break
 * the version that is still running during a deploy, and what erases a product.
 */
export interface OrganizationReportDashboardDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** In the order they were chosen. */
  productIds: Binary[];
  name: string;
  periodDays: number;
  minimumRole: string;
  cards: ReportCardDoc[];
  createdAt: Date;
  updatedAt: Date;
}

export const OrganizationReportDashboardSchema = new Schema<OrganizationReportDashboardDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productIds: { type: [{ type: Schema.Types.UUID }], required: true },
    name: { type: String, required: true },
    periodDays: { type: Number, required: true },
    minimumRole: { type: String, required: true },
    cards: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: ORGANIZATION_REPORT_DASHBOARDS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// The ones of the organization, in the order they were created (UUIDv7). At most 20: who sees each one is decided after reading them.
OrganizationReportDashboardSchema.index({ tenantId: 1, _id: 1 });
