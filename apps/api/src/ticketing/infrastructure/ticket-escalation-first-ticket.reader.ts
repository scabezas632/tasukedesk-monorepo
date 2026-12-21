import type { EscalationTicketPriority } from '../../escalations/application/ports/escalation-ticket-digests.js';
import type { EscalationFirstTicketFacts, EscalationFirstTicketReader } from '../../escalations/application/ports/escalation-first-ticket-facts.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

const PROJECTION = { version: 1, priority: 1, 'pii.subject': 1 } as const;

/**
 * Implements the escalations port `EscalationFirstTicketReader` (ADR-0161 §9) over the tickets of the tenant of the context: the version, priority and subject of
 * ONE ticket NOW, which the copy of the first ticket of an escalation is made of. Never a message, the contact or anything else of the ticket.
 */
export class TicketEscalationFirstTicketReader implements EscalationFirstTicketReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async factsOf(ticketId: string): Promise<EscalationFirstTicketFacts | undefined> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return undefined; // BSON UUIDs would throw on it
    const doc = await this.tickets.findOne({ _id: toBinary(id) }, { projection: PROJECTION });
    if (doc === null) return undefined;
    const subject = doc.pii?.subject;
    return { version: doc.version, priority: doc.priority as EscalationTicketPriority, subject: typeof subject === 'string' && subject !== '' ? subject : null };
  }
}
