import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { ParticipantChangeNotAllowedError, TicketHasNoEmailConversationError, TicketNotFoundError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { ParticipantLimitReachedError } from '../domain/ticketing.errors.js';
import type { GetTicketParticipants, TicketParticipantsView } from './get-ticket-participants.js';
import { loadTicket } from './load-ticket.js';
import { checkParticipantChange } from './participant-addresses.js';
import type { ParticipantAddressError } from './participant-addresses.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import type { SupportAddressDirectory } from './ports/system-notice.log.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { readerOfTicket } from './ticket-reader.js';

export const TICKET_PARTICIPANTS_CHANGED = 'ticketing.ticket-participants-changed';

export interface ChangeTicketParticipantsCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** Addresses to add to the copy, as typed. Personal data: it never reaches an event, a log or an error. */
  readonly add?: readonly string[] | undefined;
  /** Addresses to remove from the copy, as typed. */
  readonly remove?: readonly string[] | undefined;
  readonly correlationId?: string;
}

export interface ChangeTicketParticipantsDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly conversations: EmailConversationRepository;
  /** The support mailboxes of the installation (the e-mail context answers it): one of them is never added to the copy. */
  readonly supportAddresses: SupportAddressDirectory;
  /** The read the use case answers with: the one of `GET /tickets/:id/participants`, never a second lookup of the contacts. */
  readonly participants: GetTicketParticipants;
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The teams the escalations of a ticket are at (ADR-0055 §6), for who reads the ticket; without it, nobody reads a ticket through an escalation. */
  readonly escalatedTeams?: EscalatedTeamsReader;
}

export type ChangeTicketParticipantsError = TicketNotFoundError | TicketNotModifiableError | ParticipantChangeNotAllowedError | TicketHasNoEmailConversationError | ParticipantAddressError | ParticipantLimitReachedError | ConcurrencyError;

/**
 * ADR-0141: the help desk adds addresses to the copy of an e-mail ticket and removes any of them (the customer's or an agent's). Only the members of the ticket's owner
 * help desk team (`canReadParticipants`, the rule of replying to the customer, golden rule 1), decided here and never in the interface: whoever does not read the ticket is
 * told it does not exist; one who reads it and may not is refused. A ticket without an e-mail conversation has no copy to change. The addresses are checked as a reply's
 * copy is (`checkParticipantChange`: the contact and the support mailboxes are refused) and the 50 of the copy are a limit the agent is told of, never a silent cut.
 * A change that changes nothing writes and records nothing. A real one saves the conversation and records ONE event with HOW MANY entered and left, never who (golden
 * rule 7), in one unit of work. Answers the copy as `GetTicketParticipants` does. Nothing is sent: the next reply goes out with the new copy (ADR-0048 §8).
 */
export class ChangeTicketParticipants {
  constructor(private readonly deps: ChangeTicketParticipantsDeps) {}

  async execute(command: ChangeTicketParticipantsCommand): Promise<Result<TicketParticipantsView, ChangeTicketParticipantsError>> {
    const { actor, ticketId } = command;
    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    const done = await this.deps.unitOfWork.run(async (): Promise<Result<undefined, ChangeTicketParticipantsError>> => {
      const loaded = await loadTicket(this.deps.tickets, ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const reader = await readerOfTicket(this.deps.access, this.deps.escalatedTeams, actor, ticket);
      if (reader.isNone() || reader.unwrap() === 'CONTACT') return Err(new TicketNotFoundError());
      if (!this.deps.access.canReadParticipants(actor, ticket)) return Err(new ParticipantChangeNotAllowedError());
      if (ticket.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5
      const found = await this.deps.conversations.findByTicket(ticket.id);
      if (found.isNone()) return Err(new TicketHasNoEmailConversationError());
      const conversation = found.unwrap();

      const checked = await checkParticipantChange(this.deps.supportAddresses, ticket.toSnapshot().contact.email, command);
      if (checked.isErr()) return checked;
      const changed = conversation.changeByAgent(checked.unwrap());
      if (changed.isErr()) return changed;
      const { added, removed } = changed.unwrap();
      if (added.length === 0 && removed.length === 0) return Ok(undefined);

      const saved = await this.deps.conversations.save(conversation);
      if (saved.isErr()) return saved;
      await this.deps.events.record([
        eventOf(TICKET_PARTICIPANTS_CHANGED, { type: 'Ticket', id: ticket.id, productId: ticket.productId }, { ticketId: ticket.id, productId: ticket.productId, addedCount: added.length, removedCount: removed.length }, ctx),
      ]);
      return Ok(undefined);
    });
    if (done.isErr()) return done;
    return this.deps.participants.execute({ actor, ticketId });
  }
}
