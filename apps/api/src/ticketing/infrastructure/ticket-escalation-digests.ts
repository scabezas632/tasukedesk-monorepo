import type { EscalationTicketDigest, EscalationTicketDigests, EscalationTicketPriority, EscalationTicketSlaFacts } from '../../escalations/application/ports/escalation-ticket-digests.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/** What a list of escalations shows of a ticket: never its contact, a message or its working state. */
const PROJECTION = { number: 1, priority: 1, 'pii.subject': 1, 'pii.excerpt': 1 } as const;

/**
 * Implements the escalations context's `EscalationTicketDigests` over the tickets of the tenant of the context, in one read for a whole page (like
 * `TicketNotificationDirectory` does for the notifications). Who may read them is the escalations' policy: it asks only for the tickets of escalations the actor reads.
 */
export class TicketEscalationDigests implements EscalationTicketDigests {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>> {
    const ids = [...new Set(ticketIds.flatMap((id) => canonicalUuid(id) ?? []))]; // not an id: no ticket, and BSON UUIDs would throw on it
    if (ids.length === 0) return new Map();
    const docs = await this.tickets.find({ _id: { $in: ids.map(toBinary) } }, { projection: PROJECTION });
    const found = new Map(docs.map((doc) => [fromBinary(doc._id), doc] as const));
    // In the order asked; a ticket stored before ADR-0039 has no `pii`: no subject, no excerpt.
    return new Map(
      ids.flatMap((id) => {
        const doc = found.get(id);
        if (doc === undefined) return [];
        return [[id, { id, number: doc.number, subject: doc.pii?.subject ?? null, excerpt: doc.pii?.excerpt ?? '', priority: doc.priority as EscalationTicketPriority }] as const];
      }),
    );
  }

  /** ADR-0060: the priority and the company of the snapshot of one ticket, for the level clocks of its escalations; never the contact itself. */
  async slaFactsOf(ticketId: string): Promise<EscalationTicketSlaFacts | undefined> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return undefined;
    const [doc] = await this.tickets.find({ _id: toBinary(id) }, { projection: { priority: 1, 'contact.companyId': 1 } });
    if (doc === undefined) return undefined;
    // A stored ticket without a company in its snapshot (or without the snapshot, storage we did not write) has none: never a fault for the clocks.
    const companyId = (doc.contact as Partial<TicketDoc['contact']> | undefined)?.companyId ?? null;
    return { priority: doc.priority as EscalationTicketPriority, companyId: companyId === null ? null : fromBinary(companyId) };
  }
}
