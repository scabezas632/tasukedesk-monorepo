import type { ImportedReportTicket, ReportOption, ReportSlaClock, ReportTicket, ReportTicketsReader } from '../../../analytics/application/ports/report-tickets.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import { importedOpenAtFilter } from './mongo-support-ticket-counts.reader.js';
import type { CustomFieldValueDoc, TicketDoc } from './ticket.schema.js';

/** Ids, closed sets, instants and the chosen options. Nothing under `pii`: a text a person wrote never reaches a report (ADR-0192 §3). */
const PROJECTION = {
  createdAt: 1,
  state: 1,
  frozenAt: 1,
  importedFrom: 1,
  statusId: 1,
  statusCategory: 1,
  statusChangedAt: 1,
  retentionStartsAt: 1,
  priority: 1,
  topicId: 1,
  assigneeId: 1,
  'contact.companyId': 1,
  source: 1,
  tagIds: 1,
  groupId: 1,
  aliasId: 1,
  customFields: 1,
  firstResponseAt: 1,
  'sla.suspended': 1,
  'sla.firstResponseSuspended': 1,
  'sla.firstResponse': 1,
  'sla.resolution': 1,
} as const;

/** Served by the index of the list of a product, which ends in the creation. */
export const reportCreatedBetweenFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({
  productId: toBinary(productId),
  createdAt: { $gte: from, $lt: to },
  state: { $ne: TicketStateType.DISCARDED },
});

const optionalId = (id: Binary | null | undefined): string | null => (id ? fromBinary(id) : null);
const optionalDate = (date: Date | null | undefined): Date | null => (date ? new Date(date) : null);

/** The options of a value, or none when the field has no options: a text, a number, a date and a file are never a group (ADR-0192 §3). */
function optionsOf({ type, value, label }: CustomFieldValueDoc): readonly ReportOption[] {
  if (typeof value === 'boolean') return [{ value: String(value), label: null }];
  const labels = Array.isArray(label) ? label : [label];
  if (Array.isArray(value)) return value.map((option, index) => ({ value: option, label: labels[index] ?? null }));
  return type === 'SELECT' && typeof value === 'string' ? [{ value, label: labels[0] ?? null }] : [];
}

const toClock = (clock: { breachedAt: Date | null; metAt: Date | null; dueAt: Date | null } | null | undefined, suspended: boolean): ReportSlaClock | null =>
  clock && !suspended ? { breachedAt: optionalDate(clock.breachedAt), metAt: optionalDate(clock.metAt), dueAt: optionalDate(clock.dueAt) } : null;

/** One whose data are frozen (ADR-0191 §5) is counted, and grouped by nothing of its person: as one that was erased, and as the inbox finds it. For everybody: a report has no reader. */
const toTicket = (doc: TicketDoc): ReportTicket => {
  const suspended = doc.sla?.suspended ?? false;
  const frozen = doc.frozenAt instanceof Date;
  return {
    ticketId: fromBinary(doc._id),
    createdAt: new Date(doc.createdAt),
    discarded: doc.state === TicketStateType.DISCARDED,
    imported: Boolean(doc.importedFrom),
    statusId: optionalId(doc.statusId),
    statusCategory: (doc.statusCategory ?? null) as StatusCategory | null,
    priority: doc.priority,
    topicId: optionalId(doc.topicId),
    assigneeId: optionalId(doc.assigneeId),
    companyId: frozen ? null : optionalId(doc.contact.companyId),
    source: doc.source,
    tagIds: (doc.tagIds ?? []).map(fromBinary),
    groupId: optionalId(doc.groupId),
    aliasId: optionalId(doc.aliasId),
    options: new Map((frozen ? [] : (doc.customFields ?? [])).map((field) => [fromBinary(field.fieldId), optionsOf(field)] as const).filter(([, options]) => options.length > 0)),
    firstResponseAt: optionalDate(doc.firstResponseAt),
    firstResponseClock: toClock(doc.sla?.firstResponse, suspended || (doc.sla?.firstResponseSuspended ?? false)),
    resolutionClock: toClock(doc.sla?.resolution, suspended),
  };
};

/** When an imported ticket left the queue. One that came resolved starts its retention at the import: the date of the source is the one of its status (ADR-0164). */
const leftAtOf = ({ retentionStartsAt, statusChangedAt }: TicketDoc): Date | null => {
  if (!retentionStartsAt) return null;
  return new Date(Math.min(new Date(retentionStartsAt).getTime(), new Date(statusChangedAt ?? retentionStartsAt).getTime()));
};

/** Implements the analytics port `ReportTicketsReader` (ADR-0192 §5) over `tickets`. */
export class MongoReportTicketsReader implements ReportTicketsReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async createdBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportTicket[]> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return [];
    return (await this.tickets.find(reportCreatedBetweenFilter(product, from, to), { projection: PROJECTION, limit })).map(toTicket);
  }

  async ticketsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ReportTicket>> {
    const ids = ticketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []);
    if (ids.length === 0) return new Map();
    const docs = await this.tickets.find({ _id: { $in: ids.map(toBinary) } }, { projection: PROJECTION });
    return new Map(docs.map((doc) => [fromBinary(doc._id), toTicket(doc)]));
  }

  async importedOpenBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ImportedReportTicket[]> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return [];
    const docs = await this.tickets.find({ ...importedOpenAtFilter(product, from), createdAt: { $lt: to } }, { projection: PROJECTION, limit });
    return docs.map((doc) => ({ ticket: toTicket(doc), leftAt: leftAtOf(doc) }));
  }
}
