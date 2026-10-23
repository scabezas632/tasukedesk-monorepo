import type { CannedResponseTarget, CannedResponseTargetDirectory, CannedResponseTargetTicket } from '../../canned-responses/application/ports/canned-response-target.directory.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { contactFirstNameOf } from '../../shared/kernel/escalation-notice-template.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EscalationGroupReader } from '../application/ports/escalation-group.reader.js';
import type { ReadableEscalations } from '../application/ports/readable-escalations.js';
import type { TicketAccessPolicy } from '../application/ticket-access.policy.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

/**
 * Implements the canned-responses port (ADR-0078 §5): the ticket a composer writes on. A ticket is answered to whoever READS it (`TicketAccessPolicy.canRead`,
 * ADR-0063); an escalation to whoever reads the escalation (the escalations context's rule, through `ReadableEscalations`), with its ORIGIN ticket. Only the
 * product, the number, the topic and the contact's first name by the ADR-0053 rule leave: never the contact's address, phone or full name (golden rule 7).
 */
export class TicketingCannedResponseTargets implements CannedResponseTargetDirectory {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findById'>,
    private readonly access: TicketAccessPolicy,
    private readonly escalations: ReadableEscalations,
    private readonly groups: EscalationGroupReader,
  ) {}

  async ticketOf(actor: ActorRef, target: CannedResponseTarget): Promise<Option<CannedResponseTargetTicket>> {
    if (actor.type !== 'AGENT') return None; // quick replies are for agents only: the customer who reads their own ticket gets nothing
    if ('ticketId' in target) {
      const ticket = await this.load(target.ticketId);
      return ticket !== undefined && this.access.canRead(actor, ticket) ? this.factsOf(ticket) : None;
    }
    const escalationId = canonicalUuid(target.escalationId);
    if (escalationId === undefined || !(await this.escalations.readableOf(actor, [escalationId])).includes(escalationId)) return None;
    const group = await this.groups.groupOf(escalationId);
    const ticket = group.isSome() ? await this.load(group.unwrap().originTicketId) : undefined;
    return ticket === undefined ? None : this.factsOf(ticket);
  }

  private async load(ticketId: string): Promise<Ticket | undefined> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return undefined; // BSON UUIDs would throw on it
    const found = await this.tickets.findById(id);
    return found.isSome() ? found.unwrap() : undefined;
  }

  private factsOf(ticket: Ticket): Option<CannedResponseTargetTicket> {
    const { id, productId, number, topicId, contact } = ticket.toSnapshot();
    if (productId === null) return None; // a ticket in triage has no product, so no quick reply
    return Some({ ticketId: id, productId, ticketNumber: number, topicId, contactFirstName: contactFirstNameOf(contact.displayName) });
  }
}
