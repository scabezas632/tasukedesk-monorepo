import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { NoteNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidMessageDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface AddInternalNoteCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the agent wrote. Personal data: it only reaches the message. */
  readonly body: string;
  readonly correlationId?: string;
}

export type AddInternalNoteError = TicketNotFoundError | NoteNotAllowedError | InvalidMessageDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * An agent leaves an INTERNAL note (docs/04: any agent, `AGENT` or more, with access to the ticket). Access is the policy's: a
 * member of the owner team, or a `SUPERVISOR` or more of the product, who see every team. A specialist, a platform admin
 * without a membership and an agent of another product are told the ticket does not exist. The customer who owns it knows it
 * exists, so they are refused instead. A note never leaves through a customer channel (golden rule 2) and a CLOSED ticket is immutable.
 * The note announces itself (`internal-note-added`); the ticket only counts it.
 */
export class AddInternalNote {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddInternalNoteCommand): Promise<Result<{ messageId: string }, AddInternalNoteError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ messageId: string }, AddInternalNoteError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const viewer = this.access.viewerOf(command.actor, ticket);
      if (viewer.isNone()) return Err(new TicketNotFoundError(command.ticketId));
      if (viewer.unwrap() !== 'AGENT' || command.actor.type !== 'AGENT') return Err(new NoteNotAllowedError());

      const note = Message.internalNote({ ticketId: ticket.id, productId: ticket.productId as string, agentId: command.actor.agentId, body: command.body }, ctx);
      if (note.isErr()) return note;
      const accepted = ticket.acceptMessage(await categoryOfTicket(this.statuses, ticket), ctx);
      if (accepted.isErr()) return accepted;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedNote = await this.messages.save(note.unwrap());
      if (savedNote.isErr()) return savedNote;
      return Ok({ messageId: note.unwrap().id });
    });
  }
}
