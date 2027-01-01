import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { ReportCard, ReportDimension, ReportFilter, ReportGrouping, ReportValue } from '../../domain/report-card.js';
import { ReportDashboard } from '../../domain/report-dashboard.js';
import type { ReportDashboardSnapshot } from '../../domain/report-dashboard.js';
import type { ReportCardDoc, ReportDashboardDoc, StoredReportPart } from './report-dashboard.schema.js';

/** The dimensions whose values are ids; the others hold a code or the option of a field. */
const OF_IDS: ReadonlySet<ReportDimension> = new Set(['STATUS', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'TEAM', 'PRODUCT', 'OWN_PRODUCT']);

const partTo = (part: ReportGrouping | ReportFilter): StoredReportPart => {
  const field = part.by === 'CUSTOM_FIELD' ? { fieldId: toBinary(part.fieldId) } : {};
  const values = 'values' in part ? { values: part.values.map((value) => (value !== null && OF_IDS.has(part.by) ? toBinary(value) : value)) } : {};
  return { ...part, ...field, ...values };
};

/** Written by `partTo` from a card the domain validated, so reading trusts the shape: a document that breaks it is a bug, not input. */
const partFrom = (stored: StoredReportPart): StoredReportPart => {
  const field = stored['fieldId'] === undefined ? {} : { fieldId: fromBinary(stored['fieldId'] as Binary) };
  const ofIds = OF_IDS.has(stored['by'] as ReportDimension);
  const values = stored['values'] === undefined ? {} : { values: (stored['values'] as unknown[]).map((value) => (value !== null && ofIds ? fromBinary(value as Binary) : (value as ReportValue))) };
  return { ...stored, ...field, ...values };
};

export const cardTo = ({ id, groupings, filters, ...rest }: ReportCard): ReportCardDoc => ({ id: toBinary(id), ...rest, groupings: groupings.map(partTo), filters: filters.map(partTo) });

export const cardFrom = (doc: ReportCardDoc): ReportCard => ({
  id: fromBinary(doc.id),
  title: doc.title,
  measure: doc.measure as ReportCard['measure'],
  hours: doc.hours as ReportCard['hours'],
  groupings: doc.groupings.map((part) => partFrom(part) as unknown as ReportGrouping),
  filters: doc.filters.map((part) => partFrom(part) as unknown as ReportFilter),
  shape: doc.shape as ReportCard['shape'],
  place: { x: doc.place.x, y: doc.place.y, w: doc.place.w, h: doc.place.h },
});

export const toReportDashboard = (doc: ReportDashboardDoc): ReportDashboard =>
  ReportDashboard.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    name: doc.name,
    periodDays: doc.periodDays,
    minimumRole: doc.minimumRole as ProductRole,
    cards: doc.cards.map(cardFrom),
    createdAt: new Date(doc.createdAt),
    updatedAt: new Date(doc.updatedAt),
  });

export const toReportDashboardDocument = (s: ReportDashboardSnapshot): Omit<ReportDashboardDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productId: toBinary(s.productId),
  name: s.name,
  periodDays: s.periodDays,
  minimumRole: s.minimumRole,
  cards: s.cards.map(cardTo),
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});
