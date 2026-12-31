import type { ReportEscalation, ReportEscalationsReader } from '../../../analytics/application/ports/report-escalations.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { EscalationState } from '../../domain/escalation.js';
import type { EscalationDoc } from './escalation.schema.js';

/** Ids and instants alone: never a reason, a summary, a note or the text of the closure (golden rule 7). */
const PROJECTION = { ticketIds: 1, teamId: 1, openedAt: 1, state: 1, 'closure.at': 1 } as const;

/** Served by the index of the openings of a product (ADR-0192 §5). */
export const openedBetweenFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({ productId: toBinary(productId), openedAt: { $gte: from, $lt: to } });

/** Served by the index of the closed escalations of a product (ADR-0129 §6). */
export const closedBetweenFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({
  productId: toBinary(productId),
  state: { $in: [EscalationState.RESOLVED, EscalationState.RETURNED] },
  'closure.at': { $gte: from, $lt: to },
});

const toEscalation = (doc: EscalationDoc): ReportEscalation => ({
  escalationId: fromBinary(doc._id),
  ticketIds: doc.ticketIds.map(fromBinary),
  teamId: fromBinary(doc.teamId),
  openedAt: new Date(doc.openedAt),
  // The projection of `closure.at` leaves `closure` out, not null, while the escalation is open.
  closure: doc.closure?.at === undefined ? null : { at: new Date(doc.closure.at), kind: doc.state === EscalationState.RETURNED ? 'RETURNED' : 'RESOLVED' },
});

/** Implements the analytics port `ReportEscalationsReader` (ADR-0192 §5) over `escalations`. */
export class MongoReportEscalationsReader implements ReportEscalationsReader {
  constructor(private readonly escalations: TenantScopedCollection<EscalationDoc>) {}

  openedBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportEscalation[]> {
    return this.read(productId, (product) => openedBetweenFilter(product, from, to), limit);
  }

  closedBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportEscalation[]> {
    return this.read(productId, (product) => closedBetweenFilter(product, from, to), limit);
  }

  private async read(productId: string, filterOf: (product: string) => Record<string, unknown>, limit: number): Promise<readonly ReportEscalation[]> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return [];
    return (await this.escalations.find(filterOf(product), { projection: PROJECTION, limit })).map(toEscalation);
  }
}
