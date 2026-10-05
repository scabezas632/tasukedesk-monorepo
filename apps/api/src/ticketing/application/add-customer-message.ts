import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidMessageDataError, InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError, TicketNotReopenableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface AddCustomerMessageCommand {
  /** The contact who owns the ticket, authenticated with the token their product signed. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the customer wrote. Personal data: it only reaches the message. */
  readonly body: string;
  readonly correlationId?: string;
}

export type AddCustomerMessageError =
  | TicketNotFoundError
  | MessageNotAllowedError
  | InvalidMessageDataError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketNotReopenableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/** The actor of the transition that reopens a SOLVED ticket (ADR-0035): the system, not the customer, whose own event is the message. */
const REOPEN_ACTOR: ActorRef = { type: 'SYSTEM', reason: 'customer-message' };

/**
 * A customer writes on their own ticket (docs/04): a PUBLIC message, counted on the ticket. A ticket that is not theirs is "not
 * found" and says nothing of whether it exists; an agent that sees it is refused (the public voice of an agent is
 * `ReplyToCustomer`, golden rule 1). A CLOSED ticket is immutable (a follow-up ticket is not built yet).
 *
 * ADR-0035 §1: a message on a SOLVED ticket is added and the ticket goes back to the OPEN category, in the same transaction, as a transition of the
 * SYSTEM: it follows no edge, condition or validator of the workflow, because it has no role, assignee or team, and none of the validators applies when
 * leaving SOLVED. The target is the status the product gave the REOPEN role (the products context finds it by role, never by name); the assignee and the
 * owner team stay. A version of the workflow published before ADR-0035 may not reference that status: the ticket is reopened anyway (the customer is not
 * to pay for an admin's old version) and it is reported, with ids only, once the transaction has committed.
 *
 * The message announces itself (`customer-message-added`); the ticket records `ticket-reopened` when it moves, and otherwise only counts the message.
 */
export class AddCustomerMessage {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly workflows: WorkflowDirectory,
    private readonly logger: AppLogger,
  ) {}

  async execute(command: AddCustomerMessageCommand): Promise<Result<{ messageId: string }, AddCustomerMessageError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ messageId: string }, AddCustomerMessageError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const viewer = this.access.viewerOf(command.actor, ticket);
      if (viewer.isNone()) return Err(new TicketNotFoundError());
      if (viewer.unwrap() !== 'CONTACT' || command.actor.type !== 'CONTACT') return Err(new MessageNotAllowedError());

      const message = Message.customerMessage({ ticketId: ticket.id, productId: command.actor.productId, contactId: command.actor.contactId, body: command.body }, ctx);
      if (message.isErr()) return message;
      const category = await categoryOfTicket(this.statuses, ticket);
      const accepted = ticket.acceptMessage(category, ctx);
      if (accepted.isErr()) return accepted;
      if (category === StatusCategory.SOLVED) {
        const reopened = await this.reopen(ticket, message.unwrap().id, ctx);
        if (reopened.isErr()) return reopened;
      }
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedMessage = await this.messages.save(message.unwrap());
      if (savedMessage.isErr()) return savedMessage;
      return Ok({ messageId: message.unwrap().id });
    });
  }

  /** Puts the SOLVED ticket back in the status with the REOPEN role, as the system, and reports (after the commit) a version that does not know it. */
  private async reopen(ticket: Ticket, messageId: string, ctx: DomainContext): Promise<Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotReopenableError>> {
    const productId = ticket.productId as string; // a ticket with a status has a product
    const target = await this.statuses.reopenStatusOf(productId);
    if (target.isNone()) throw new Error(`The product ${productId} has no reopen status`); // a catalog always has one: a bug of ours, never an outcome
    const { statusId, statusCategory } = target.unwrap();
    const { workflowVersion } = ticket.placeInWorkflow().unwrap(); // it was just accepted as a SOLVED product ticket
    const moved = ticket.reopen({ statusId, statusCategory }, { messageId }, { ...ctx, actor: REOPEN_ACTOR }); // the same instant and correlation, another actor
    if (moved.isErr()) return moved;
    if (!(await this.workflows.referencesStatus(productId, workflowVersion, statusId))) {
      this.unitOfWork.afterCommit(() => this.logger.warn('ticket_reopened_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion }));
    }
    return Ok(undefined);
  }
}
