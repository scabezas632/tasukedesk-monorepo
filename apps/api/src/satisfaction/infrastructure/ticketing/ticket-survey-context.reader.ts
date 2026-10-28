import { MessageVisibility } from '../../../ticketing/domain/ticket-vocabulary.js';
import type { MessageRepository } from '../../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../../ticketing/domain/ticket.repository.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { TicketSurveyContext, TicketSurveyContextReader } from '../../application/ports/ticket-survey-context.js';

export class RepositoryTicketSurveyContextReader implements TicketSurveyContextReader {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
  ) {}

  async contextOf(ticketId: string): Promise<TicketSurveyContext | undefined> {
    const found = await this.tickets.findById(ticketId);
    if (found.isNone()) return undefined;
    const ticket = found.unwrap();
    const snapshot = ticket.toSnapshot();
    const state = snapshot.state;
    if (state.type === 'PENDING_TRIAGE' || snapshot.productId === null || snapshot.ownerTeamId === null) return undefined;
    if (state.type === 'DISCARDED') {
      return {
        ticketId: snapshot.id,
        productId: snapshot.productId as string,
        contactId: snapshot.contactId,
        ownerTeamId: snapshot.ownerTeamId as string,
        topicId: snapshot.topicId,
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
    const author = rawAuthor === 'AUTOMATION' ? 'AGENT' : rawAuthor;
    return {
      ticketId: snapshot.id,
      productId: snapshot.productId as string,
      contactId: snapshot.contactId,
      ownerTeamId: snapshot.ownerTeamId as string,
      topicId: snapshot.topicId,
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
