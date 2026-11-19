import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Message } from '../domain/message.js';
import type { EmailDetailsInput } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { EmailAlreadyReceivedError, InvalidMessageDataError, InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError, TicketNotReopenableError } from '../domain/ticketing.errors.js';
import type { LinkAttachmentsError } from './link-attachments.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

/**
 * The files an e-mail brought (ADR-0048 §6, ADR-0049): their bytes are stored already, under these ids; `link` writes their rows for the message that carries
 * them, on the ticket that received it, INSIDE the unit of work of the message (so a message and its files commit together).
 */
export interface ReceivedFiles {
  readonly attachmentIds: readonly string[];
  link(target: { readonly messageId: string; readonly ticketId: string }): Promise<void>;
}

/**
 * What a message of a customer carries besides its text, on its way to a ticket: the details of an e-mail (absent for the widget and the API), and the files
 * it carries with how to link them to the message on the ticket that receives it, inside its unit of work.
 */
export interface MessageExtras {
  readonly email?: EmailDetailsInput;
  readonly attachmentIds: readonly string[];
  link(target: { readonly messageId: string; readonly ticketId: string }): Promise<Result<void, LinkAttachmentsError>>;
}

/** An e-mail's files are stored already (ADR-0048 §6): linking them writes their rows and cannot be refused. */
export type EmailExtras = MessageExtras & { readonly email: EmailDetailsInput };

export const emailExtras = (email: EmailDetailsInput, files: ReceivedFiles): EmailExtras => ({
  email,
  attachmentIds: files.attachmentIds,
  link: async (target) => {
    await files.link(target);
    return Ok(undefined);
  },
});

/**
 * Who writes as the requester of the ticket: its contact, in the product of the message (`null` for an e-mail on a ticket in triage), and, for an internal
 * request (ADR-0110 §5), the agent who wrote it on the requester's side.
 */
export interface RequesterAuthor {
  readonly contactId: string;
  readonly productId: string | null;
  readonly writtenByAgentId?: string;
}

export interface RequesterMessageAdded {
  readonly messageId: string;
  readonly ticketId: string;
}

/** `TicketAlreadyExistsError`: the ticket store may refuse a save by its unique keys (they never apply to a ticket that only takes a message). */
export type RequesterMessageError =
  | InvalidMessageDataError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketNotReopenableError
  | TicketAlreadyExistsError
  | ConcurrencyError
  | EmailAlreadyReceivedError
  | LinkAttachmentsError;

export interface RequesterMessageWriterDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
  /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
  readonly sla: TicketSlaKeeper;
}

/**
 * The actor of the move a requester message causes (reopening a SOLVED ticket, ADR-0035; resuming a WAITING_CUSTOMER one, P18): the system, not the requester,
 * whose own event is the message, in the tenant of the change (ADR-0030).
 */
const reopenActor = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'customer-message' });

/**
 * A message of the requester joins a ticket that is not CLOSED, with what it does to the ticket (ADR-0035 §1, P18, ADR-0058 §3): a SOLVED ticket is reopened, a
 * WAITING_CUSTOMER one goes back to work, the pause of «Esperar respuesta del cliente» ends, the clocks follow. Shared by the customer's own messages
 * (`AddCustomerMessage`) and the interlocutor of an internal request (`ReplyToInternalRequest`, ADR-0110 §5), who answers as the requester. Who may write, and
 * where (a CLOSED ticket's follow-up, a discarded one), is the caller's. It joins the caller's unit of work.
 */
export class RequesterMessageWriter {
  constructor(private readonly deps: RequesterMessageWriterDeps) {}

  async addTo(ticket: Ticket, category: StatusCategory | undefined, author: RequesterAuthor, body: string, ctx: DomainContext, extras?: MessageExtras): Promise<Result<RequesterMessageAdded, RequesterMessageError>> {
    const message = Message.customerMessage(
      {
        ticketId: ticket.id,
        productId: author.productId,
        contactId: author.contactId,
        body,
        ...(author.writtenByAgentId === undefined ? {} : { writtenByAgentId: author.writtenByAgentId }),
        ...(extras === undefined ? {} : { attachmentIds: extras.attachmentIds }),
        ...(extras?.email === undefined ? {} : { email: extras.email }),
      },
      ctx,
    );
    if (message.isErr()) return message;
    const accepted = ticket.acceptMessage(category, ctx);
    if (accepted.isErr()) return accepted;
    if (category === StatusCategory.SOLVED) {
      const reopened = await this.reopen(ticket, message.unwrap().id, ctx);
      if (reopened.isErr()) return reopened;
    }
    if (category === StatusCategory.WAITING_CUSTOMER) await this.resume(ticket, ctx);
    // ADR-0058 §3: the requester wrote, so the pause of a reply marked «Esperar respuesta del cliente» ends; the clocks follow the moves above.
    ticket.endCustomerReplyPause();
    await this.deps.sla.keep(ticket, ctx);
    const savedTicket = await this.deps.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket;
    const savedMessage = extras?.email === undefined ? await this.deps.messages.save(message.unwrap()) : await this.deps.messages.saveReceived(message.unwrap());
    if (savedMessage.isErr()) return savedMessage;
    const linked = await extras?.link({ messageId: message.unwrap().id, ticketId: ticket.id });
    if (linked?.isErr() === true) return linked;
    return Ok({ messageId: message.unwrap().id, ticketId: ticket.id });
  }

  /**
   * P18: the requester answered a ticket that waited for them, which goes back to work in the status with the REOPEN role (the OPEN status a customer message
   * puts a ticket back in), as a change of status of the system; a version that does not know it is reported after the commit, as for a reopening.
   * A product without that status (its catalog cannot be read) leaves the ticket waiting and is reported after the commit: the status move is a side effect,
   * and the message is never lost for it, as the late effects of a delivered reply skip a product without a waiting status.
   */
  private async resume(ticket: Ticket, ctx: DomainContext): Promise<void> {
    const productId = ticket.productId as string; // a ticket with a status has a product
    const target = await this.deps.statuses.reopenStatusOf(productId);
    if (target.isNone()) {
      this.deps.unitOfWork.afterCommit(() => this.deps.logger.warn('ticket_resume_status_missing', { ticketId: ticket.id, productId }));
      return;
    }
    // Both cannot fail: the ticket was just accepted as a WAITING_CUSTOMER product ticket (so it is in a workflow) and the target is an active OPEN status.
    const { workflowVersion } = ticket.placeInWorkflow().unwrap();
    if (!ticket.resumeForCustomer(target.unwrap(), { ...ctx, actor: reopenActor(ctx.tenantId) }).unwrap()) return;
    if (!(await this.deps.workflows.referencesStatus(productId, workflowVersion, target.unwrap().statusId))) {
      this.deps.unitOfWork.afterCommit(() => this.deps.logger.warn('ticket_reopened_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion }));
    }
  }

  /** Puts the SOLVED ticket back in the status with the REOPEN role, as the system, and reports (after the commit) a version that does not know it. */
  private async reopen(ticket: Ticket, messageId: string, ctx: DomainContext): Promise<Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotReopenableError>> {
    const productId = ticket.productId as string; // a ticket with a status has a product
    const target = await this.deps.statuses.reopenStatusOf(productId);
    if (target.isNone()) throw new Error(`The product ${productId} has no reopen status`); // a catalog always has one: a bug of ours, never an outcome
    const { statusId, statusCategory } = target.unwrap();
    const { workflowVersion } = ticket.placeInWorkflow().unwrap(); // it was just accepted as a SOLVED product ticket
    const moved = ticket.reopen({ statusId, statusCategory }, { messageId }, { ...ctx, actor: reopenActor(ctx.tenantId) }); // the same instant and correlation, another actor
    if (moved.isErr()) return moved;
    if (!(await this.deps.workflows.referencesStatus(productId, workflowVersion, statusId))) {
      this.deps.unitOfWork.afterCommit(() => this.deps.logger.warn('ticket_reopened_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion }));
    }
    return Ok(undefined);
  }
}
