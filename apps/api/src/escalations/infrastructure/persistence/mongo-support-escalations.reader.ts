import type { ResolvedEscalation, ResolvedTicket, SupportEscalationsReader } from '../../../analytics/application/ports/support-escalations.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { EscalationState } from '../../domain/escalation.js';
import type { EscalationDoc } from './escalation.schema.js';

/** The escalations of a product resolved in `[from, to)`, served by the index of the closed ones of a product (ADR-0129 §6). */
export const resolvedBetweenFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({
  productId: toBinary(productId),
  state: EscalationState.RESOLVED,
  'closure.at': { $gte: from, $lt: to },
});

/** The escalations that link any of the tickets, served by the index of the escalations of a ticket. */
export const escalationsOfTicketsFilter = (ticketIds: readonly string[]): Record<string, unknown> => ({ ticketIds: { $in: ticketIds.map(toBinary) } });

/** Implements the analytics port `SupportEscalationsReader` (ADR-0164) over `escalations`: each query projects ids and instants, never a text. */
export class MongoSupportEscalationsReader implements SupportEscalationsReader {
  constructor(private readonly escalations: TenantScopedCollection<EscalationDoc>) {}

  async resolvedBetween(productId: string, from: Date, to: Date): Promise<readonly ResolvedEscalation[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.escalations.find(resolvedBetweenFilter(product, from, to), { projection: { openedAt: 1, 'closure.at': 1 } });
    return docs.flatMap((doc) => (doc.closure === null ? [] : [{ openedAt: new Date(doc.openedAt), resolvedAt: new Date(doc.closure.at) }]));
  }

  /**
   * The ticket that opened the escalation (the first one, never unlinked) was escalated then. The date a later ticket was linked is not kept, but a ticket is linked
   * to an open escalation only and is not solved while it has one open (golden rule 6): it was linked before its resolution exactly when the escalation had closed
   * by then. The one case this misses is a ticket CLOSED without being solved while an escalation it was linked to stayed open.
   */
  async escalatedBefore(resolutions: readonly ResolvedTicket[]): Promise<ReadonlySet<string>> {
    const resolvedAtOf = new Map<string, Date>();
    for (const { ticketId, resolvedAt } of resolutions) {
      const id = canonicalUuid(ticketId);
      if (id !== undefined) resolvedAtOf.set(id, resolvedAt);
    }
    const escalated = new Set<string>();
    if (resolvedAtOf.size === 0) return escalated;
    const docs = await this.escalations.find(escalationsOfTicketsFilter([...resolvedAtOf.keys()]), { projection: { ticketIds: 1, openedAt: 1, 'closure.at': 1 } });
    for (const doc of docs) {
      const closedAt = doc.closure?.at; // the projection of `closure.at` leaves `closure` out, not null, while the escalation is open
      doc.ticketIds.map(fromBinary).forEach((ticketId, position) => {
        const resolvedAt = resolvedAtOf.get(ticketId);
        if (resolvedAt === undefined) return;
        const isOrigin = position === 0;
        if (isOrigin ? new Date(doc.openedAt) < resolvedAt : closedAt !== undefined && new Date(closedAt) <= resolvedAt) escalated.add(ticketId);
      });
    }
    return escalated;
  }
}
