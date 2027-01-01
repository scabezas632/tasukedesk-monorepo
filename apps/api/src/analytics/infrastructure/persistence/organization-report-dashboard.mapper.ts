import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import { OrganizationReportDashboard } from '../../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardSnapshot } from '../../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardDoc } from './organization-report-dashboard.schema.js';
import { cardFrom, cardTo } from './report-dashboard.mapper.js';

export const toOrganizationReportDashboard = (doc: OrganizationReportDashboardDoc): OrganizationReportDashboard =>
  OrganizationReportDashboard.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productIds: doc.productIds.map(fromBinary),
    name: doc.name,
    periodDays: doc.periodDays,
    minimumRole: doc.minimumRole as ProductRole,
    cards: doc.cards.map(cardFrom),
    createdAt: new Date(doc.createdAt),
    updatedAt: new Date(doc.updatedAt),
  });

export const toOrganizationReportDashboardDocument = (s: OrganizationReportDashboardSnapshot): Omit<OrganizationReportDashboardDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productIds: s.productIds.map(toBinary),
  name: s.name,
  periodDays: s.periodDays,
  minimumRole: s.minimumRole,
  cards: s.cards.map(cardTo),
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});
