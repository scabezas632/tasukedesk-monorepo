import { MessageVisibility } from '../../../ticketing/domain/ticket-vocabulary.js';
import type { MessageRepository } from '../../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import type { ContactRepository } from '../../../contacts/domain/contact.repository.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketSurveyContext, TicketSurveyContextReader } from '../../application/ports/ticket-survey-context.js';

export class RepositoryTicketSurveyContextReader implements TicketSurveyContextReader {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly contacts: ContactRepository,
  ) {}

  /** ADR-0086 §11: only the company id of the contact leaves the contacts store here, never its address or name (golden rule 7). */
  private async companyOf(contactId: string): Promise<string | null> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return null;
    const found = await this.contacts.findById(id);
    return found.isNone() ? null : found.unwrap().companyId;
  }

  async contextOf(ticketId: string): Promise<TicketSurveyContext | undefined> {
    const found = await this.tickets.findById(ticketId);
    if (found.isNone()) return undefined;
    const ticket = found.unwrap();
    if (ticket.frozen) return undefined;
    const snapshot = ticket.toSnapshot();
    const state = snapshot.state;
    if (state.type === 'PENDING_TRIAGE' || snapshot.productId === null || snapshot.ownerTeamId === null) return undefined;
    if (state.type === 'DISCARDED') {
      return {
        ticketId: snapshot.id,
        productId: snapshot.productId,
        contactId: snapshot.contactId,
        companyId: null, // a discarded ticket is skipped before the exclusion list is read
        ownerTeamId: snapshot.ownerTeamId,
        topicId: snapshot.topicId,
        groupId: snapshot.groupId,
        aliasId: snapshot.aliasId,
        assigneeId: snapshot.assigneeId,
        source: snapshot.source,
        resolutionCycle: snapshot.resolutionCycle,
        satisfactionSurveySuppressed: snapshot.satisfactionSurveySuppressed,
        statusCategory: StatusCategory.NEW,
        discarded: true,
        firstPublicAuthorType: 'NONE',
      };
    }
    const messages = await this.messages.findByTicket(ticketId, { visibility: MessageVisibility.PUBLIC });
    const first = messages.reduce<(typeof messages)[number] | undefined>((earliest, message) => {
      const at = message.toSnapshot().createdAt.getTime();
      if (earliest === undefined || at < earliest.toSnapshot().createdAt.getTime()) return message;
      return earliest;
    }, undefined);
    const rawAuthor = first === undefined ? 'NONE' : first.toSnapshot().author.type;
    // Only PUBLIC messages are read: a rule's and an integration's notes are INTERNAL (ADR-0085 §3, ADR-0126 §2), so neither is ever first; were one, it is support's.
    const author = rawAuthor === 'AUTOMATION' || rawAuthor === 'INTEGRATION' ? 'AGENT' : rawAuthor;
    return {
      ticketId: snapshot.id,
      productId: snapshot.productId,
      contactId: snapshot.contactId,
      companyId: await this.companyOf(snapshot.contactId),
      ownerTeamId: snapshot.ownerTeamId,
      topicId: snapshot.topicId,
      groupId: snapshot.groupId,
      aliasId: snapshot.aliasId,
      assigneeId: snapshot.assigneeId,
      source: snapshot.source,
      resolutionCycle: snapshot.resolutionCycle,
      satisfactionSurveySuppressed: snapshot.satisfactionSurveySuppressed,
      statusCategory: state.statusCategory,
      discarded: false,
      firstPublicAuthorType: author,
    };
  }
}
