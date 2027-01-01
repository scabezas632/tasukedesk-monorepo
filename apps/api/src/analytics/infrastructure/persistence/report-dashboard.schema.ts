import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const REPORT_DASHBOARDS_COLLECTION = 'report_dashboards';

/** A grouping or a filter as stored: its domain shape with every id as a BSON UUID (`report-dashboard.mapper.ts`). */
export type StoredReportPart = Record<string, unknown>;

export interface ReportCardDoc {
  id: Binary;
  title: string;
  measure: string;
  hours: string | null;
  groupings: StoredReportPart[];
  filters: StoredReportPart[];
  shape: string;
  place: { x: number; y: number; w: number; h: number };
}

/**
 * One report dashboard of a product (ADR-0192). A new collection: nothing existing changes shape. Its cards are a closed set of small shapes the domain validates,
 * stored whole: nothing queries inside them, and no figure is ever stored (§5).
 */
export interface ReportDashboardDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  name: string;
  periodDays: number;
  minimumRole: string;
  cards: ReportCardDoc[];
  createdAt: Date;
  updatedAt: Date;
}

export const ReportDashboardSchema = new Schema<ReportDashboardDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    periodDays: { type: Number, required: true },
    minimumRole: { type: String, required: true },
    cards: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: REPORT_DASHBOARDS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). The dashboards of a product, in the order they were created (UUIDv7).
ReportDashboardSchema.index({ tenantId: 1, productId: 1, _id: 1 });
