import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidMessageDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface AddCustomerMessageCommand {
  /** The contact who owns the ticket, authenticated with the token their product signed. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the customer wrote. Personal data: it only reaches the message. */
  readonly body: string;
  readonly correlationId?: string;
}

export type AddCustomerMessageError = TicketNotFoundError | MessageNotAllowedError | InvalidMessageDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * A customer writes on their own ticket (docs/04): a PUBLIC message, counted on the ticket. A ticket that is not theirs is "not
 * found" and says nothing of whether it exists; an agent that sees it is refused (the public voice of an agent is
 * `ReplyToCustomer`, golden rule 1). A CLOSED ticket is immutable (a follow-up ticket is not built yet). A SOLVED one takes the
 * message and stays SOLVED: moving it back to work is a transition, and the workflow is evaluated in the next slice.
 *
 * The message announces itself (`customer-message-added`); the ticket only counts it, so a save of the ticket records no event.
 */
export class AddCustomerMessage {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddCustomerMessageCommand): Promise<Result<{ messageId: string }, AddCustomerMessageError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ messageId: string }, AddCustomerMessageError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const viewer = this.access.viewerOf(command.actor, ticket);
      if (viewer.isNone()) return Err(new TicketNotFoundError(command.ticketId));
      if (viewer.unwrap() !== 'CONTACT' || command.actor.type !== 'CONTACT') return Err(new MessageNotAllowedError());

      const message = Message.customerMessage({ ticketId: ticket.id, productId: command.actor.productId, contactId: command.actor.contactId, body: command.body }, ctx);
      if (message.isErr()) return message;
      const accepted = ticket.acceptMessage(await categoryOfTicket(this.statuses, ticket), ctx);
      if (accepted.isErr()) return accepted;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedMessage = await this.messages.save(message.unwrap());
      if (savedMessage.isErr()) return savedMessage;
      return Ok({ messageId: message.unwrap().id });
    });
  }
}
