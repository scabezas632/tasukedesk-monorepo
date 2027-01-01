import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { CannedResponseTarget, CannedResponseTargetDirectory, CannedResponseTargetTicket } from '../../canned-responses/application/ports/canned-response-target.directory.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { contactFirstNameOf } from '../../shared/kernel/escalation-notice-template.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomFieldFormDirectory } from '../application/ports/custom-field-form.directory.js';
import type { EscalationGroupReader } from '../application/ports/escalation-group.reader.js';
import type { ReadableEscalations } from '../application/ports/readable-escalations.js';
import type { TicketAccessPolicy } from '../application/ticket-access.policy.js';
import type { Ticket } from '../domain/ticket.js';
import { customerCustomFieldTextsOf, noteCustomFieldTextsOf } from '../domain/ticket-custom-fields.js';
import type { TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { shownTicket } from '../application/frozen-ticket.js';

/**
 * Implements the canned-responses port (ADR-0080 §5): the ticket a composer writes on. A ticket is answered to whoever READS it (`TicketAccessPolicy.canRead`,
 * ADR-0063); an escalation to whoever reads the escalation (the escalations context's rule, through `ReadableEscalations`), with its ORIGIN ticket. Only the
 * product, the number, the topic and the contact's first name by the ADR-0053 rule leave: never the contact's address, phone or full name (golden rule 7). And the
 * text of its custom field values (ADR-0118 §13), those the customer sees apart from those a note may show, by the product's catalog read now.
 */
export class TicketingCannedResponseTargets implements CannedResponseTargetDirectory {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findById'>,
    private readonly access: TicketAccessPolicy,
    private readonly escalations: ReadableEscalations,
    private readonly groups: EscalationGroupReader,
    private readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf'>,
    private readonly customerLanguageOf: (productId: string) => Promise<CustomerLanguage>,
  ) {}

  async ticketOf(actor: ActorRef, target: CannedResponseTarget): Promise<Option<CannedResponseTargetTicket>> {
    if (actor.type !== 'AGENT') return None; // quick replies are for agents only: the customer who reads their own ticket gets nothing
    if ('ticketId' in target) {
      const ticket = await this.load(target.ticketId);
      return ticket !== undefined && this.access.canRead(actor, ticket) ? await this.factsOf(actor, ticket) : None;
    }
    const escalationId = canonicalUuid(target.escalationId);
    if (escalationId === undefined || !(await this.escalations.readableOf(actor, [escalationId])).includes(escalationId)) return None;
    const group = await this.groups.groupOf(escalationId);
    const ticket = group.isSome() ? await this.load(group.unwrap().originTicketId) : undefined;
    return ticket === undefined ? None : await this.factsOf(actor, ticket);
  }

  private async load(ticketId: string): Promise<Ticket | undefined> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return undefined; // BSON UUIDs would throw on it
    const found = await this.tickets.findById(id);
    return found.isSome() ? found.unwrap() : undefined;
  }

  private async factsOf(actor: ActorRef, ticket: Ticket): Promise<Option<CannedResponseTargetTicket>> {
    const stored = ticket.toSnapshot();
    const { id, productId, number, topicId, contact, customFields: values } = shownTicket(actor, stored); // ADR-0191 §5: nothing of the person while it is frozen
    if (productId === null) return None; // a ticket in triage has no product, so no quick reply
    const customFields = values.length === 0 ? { customer: {}, internal: {} } : await this.textsOf(productId, values);
    return Some({ ticketId: id, productId, ticketNumber: number, topicId, contactFirstName: isWithheldFrom(actor, stored) ? '' : contactFirstNameOf(contact.displayName), customFields });
  }

  /** ADR-0118 §13: the text of the values by the catalog of the product now (a CHECKBOX in its customer language): what the customer sees, and what a note may show. */
  private async textsOf(productId: string, values: readonly TicketCustomFieldValue[]): Promise<CannedResponseTargetTicket['customFields']> {
    const [catalog, language] = await Promise.all([this.customFields.catalogOf(productId), this.customerLanguageOf(productId)]);
    return { customer: customerCustomFieldTextsOf(catalog, values, language), internal: noteCustomFieldTextsOf(catalog, values, language) };
  }
}
