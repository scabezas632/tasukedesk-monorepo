import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { isAcceptableBodyWithFiles, isAcceptableMessageBody, Message } from '../domain/message.js';
import type { EmailDetails } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { DiscardReason, TicketOriginKind, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import { systemNoticeTaskOf } from './system-notice-task.js';
import { SystemNoticeKind } from './system-notice.policy.js';
import {
  AttachmentNotFoundError,
  ConversationClosedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  MessageNotAllowedError,
  ProductNotAcceptingTicketsError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
} from '../domain/ticketing.errors.js';
import type { EmailAlreadyReceivedError, TicketNotModifiableError, TicketNotReopenableError } from '../domain/ticketing.errors.js';
import { attachmentIdsOf, linkCustomerAttachments } from './link-attachments.js';
import type { LinkAttachmentsError, MessageAttachments } from './link-attachments.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface AddCustomerMessageCommand {
  /** The contact who owns the ticket, authenticated with the token their product signed. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** What the customer wrote. Personal data: it only reaches the message. Empty only when files go with it (ADR-0049 §7). */
  readonly body: string;
  /**
   * ADR-0111 §1: the customer's pending uploads (`POST /v1/me/attachments`) the message carries, linked to it on the ticket that RECEIVES it (the one written
   * on, or its follow-up), in its transaction.
   */
  readonly attachmentIds?: readonly string[];
  readonly correlationId?: string;
}

export interface AddCustomerMessageResult {
  readonly messageId: string;
  /**
   * The ticket that received the message: the one the customer wrote on, or the follow-up (a new one, or the last of the chain) when that one is CLOSED
   * (ADR-0035 section 2). It is what the widget switches to, so the customer follows the conversation where it is.
   */
  readonly ticketId: string;
}

export type AddCustomerMessageError =
  | TicketNotFoundError
  | MessageNotAllowedError
  | ConversationClosedError
  | ProductNotAcceptingTicketsError
  | InvalidMessageDataError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketNotReopenableError
  | TicketAlreadyExistsError
  | LinkAttachmentsError
  | ConcurrencyError;

/**
 * The files an e-mail brought (ADR-0048 §6, ADR-0049): their bytes are stored already, under these ids; `link` writes their rows for the message that carries
 * them, on the ticket that received it, INSIDE the unit of work of the message (so a message and its files commit together).
 */
export interface ReceivedFiles {
  readonly attachmentIds: readonly string[];
  link(target: { readonly messageId: string; readonly ticketId: string }): Promise<void>;
}

/**
 * A customer's e-mail threaded to a ticket (ADR-0048 §4). The e-mail adapter decided it may join this ticket (an authenticated sender who is a participant);
 * the author is the sender's own contact, which may not be the ticket's (a person in copy).
 */
export interface ReceiveCustomerEmailCommand {
  readonly ctx: DomainContext;
  readonly contactId: string;
  readonly ticketId: string;
  readonly body: string;
  readonly email: EmailDetails;
  readonly files: ReceivedFiles;
}

/**
 * What a message of a customer carries besides its text, on its way to a ticket: the details of an e-mail (absent for the widget and the API), and the files
 * it carries with how to link them to the message on the ticket that receives it, inside its unit of work.
 */
interface MessageExtras {
  readonly email?: EmailDetails;
  readonly attachmentIds: readonly string[];
  link(target: { readonly messageId: string; readonly ticketId: string }): Promise<Result<void, LinkAttachmentsError>>;
}

/** An e-mail's files are stored already (ADR-0048 §6): linking them writes their rows and cannot be refused. */
type EmailExtras = MessageExtras & { readonly email: EmailDetails };

const emailExtras = (email: EmailDetails, files: ReceivedFiles): EmailExtras => ({
  email,
  attachmentIds: files.attachmentIds,
  link: async (target) => {
    await files.link(target);
    return Ok(undefined);
  },
});

/** A message of the widget or the API carries no `Message-ID`, so the refusal of a received e-mail never reaches its caller. */
const withoutEmail = (result: Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>>): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError>> =>
  result as Promise<Result<AddCustomerMessageResult, AddCustomerMessageError>>;

/** What opening a follow-up ticket needs (ADR-0035 section 2): the same ports `OpenTicket` asks, to put a ticket where a new one goes. */
export interface FollowUpDependencies {
  readonly intake: ProductIntakeDirectory;
  readonly numbers: TicketNumberSequence;
  readonly contacts: ContactDirectory;
  /** Schedules the NOT_SUPPORT notice of an e-mail stored on a ticket discarded for that reason (ADR-0035 §3-4); without it, none is sent. */
  readonly scheduler?: Scheduler;
}

/**
 * The actor of the move a customer message causes (reopening a SOLVED ticket, ADR-0035; resuming a WAITING_CUSTOMER one, P18): the system, not the customer,
 * whose own event is the message, in the tenant of the change (ADR-0030).
 */
const reopenActor = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'customer-message' });
/**
 * A request that loses the race for the follow-up of a CLOSED ticket reads the winner and adds its message there: once is enough, a few are allowed. Only the refusal
 * of the key of the follow-up is retried here: a write conflict between two transactions is not a `ConcurrencyError` (the store throws it as a TransientTransactionError
 * and the unit of work re-runs the transaction), and a real-store test pins it.
 */
const MAX_ATTEMPTS = 3;
/** No chain of follow-ups is this long: a longer one is a loop in the data, which is a fault and never a conversation without an end. */
const MAX_CHAIN = 1000;

/**
 * A customer writes on their own ticket (docs/04): a PUBLIC message, counted on the ticket. A ticket that is not theirs is "not found" and says nothing
 * of whether it exists; an agent that sees it is refused (the public voice of an agent is `ReplyToCustomer`, golden rule 1). What happens next depends on
 * the status category of the ticket (ADR-0035, which replaces ADR-0034 section 8):
 *
 * - SOLVED (section 1): the message is added and the ticket goes back to the OPEN category, in the same transaction, as a transition of the SYSTEM: it
 *   follows no edge, condition or validator of the workflow, because it has no role, assignee or team, and none of the validators applies when leaving
 *   SOLVED. The target is the status the product gave the REOPEN role (the products context finds it by role, never by name); the assignee and the owner
 *   team stay. A version of the workflow published before ADR-0035 may not reference that status: the ticket is reopened anyway (the customer is not to
 *   pay for an admin's old version) and it is reported, with ids only, once the transaction has committed.
 * - CLOSED (section 2): it stays immutable and the message goes to the LAST ticket of its chain of follow-ups. If that one is open, the message is added
 *   there (and section 1 applies if it is SOLVED), so that two answers in a row do not open two tickets. If it is CLOSED too (or the ticket has no
 *   follow-up yet), a NEW ticket is opened: same product, contact and source, a number of its own, the CURRENT level-1 team as its owner, that message as
 *   its first one and `origin: FOLLOW_UP` of the ticket it continues. A product that takes no tickets refuses it, like `OpenTicket`. The follow-up of a
 *   ticket is unique (the store's key), so under a race the loser reads the winner in a new transaction and adds its message there.
 * - DISCARDED, or a chain that ends in a discarded ticket (section 3): `ConversationClosedError`, nothing is stored, and the customer is told nothing of
 *   the discard.
 * - WAITING_CUSTOMER (P18): the message is added and the ticket goes back to work, in the same transaction, in the same REOPEN status, as a change of status
 *   of the SYSTEM (`ticket-status-changed`). Any other category (NEW, OPEN, ON_HOLD) only takes the message: a ticket the agent parked stays parked.
 *
 * The message announces itself (`customer-message-added`), except the first message of a new follow-up, which `ticket-opened` names (ADR-0034 section 3);
 * the ticket records `ticket-reopened` or `ticket-status-changed` when it moves and otherwise only counts the message.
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
    private readonly followUp: FollowUpDependencies,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
    /** The customer's uploads and the limits of the installation (ADR-0111 §1); without them a message with files is a wiring fault. */
    private readonly files?: MessageAttachments,
  ) {}

  async execute(command: AddCustomerMessageCommand): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    for (let attempt = 1; ; attempt += 1) {
      // Each attempt is a transaction of its own and builds its aggregates again: a loser of the race for a follow-up was rolled back, so the winner is read now.
      const result = await this.unitOfWork.run((): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError>> => this.once(command, ctx));
      const lostTheRace = result.isErr() && result.unwrapErr() instanceof TicketAlreadyExistsError && (result.unwrapErr() as TicketAlreadyExistsError).reason === 'FOLLOW_UP';
      if (!lostTheRace || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  /**
   * An e-mail of a customer joins a ticket (ADR-0048 §4) the way a message of the widget does (section 1: a SOLVED ticket reopens; section 2: a CLOSED one goes
   * to its follow-up), with two differences: the e-mail adapter vouched for the sender (no viewer check: it may be a person in copy), and a DISCARDED ticket
   * (or a chain that ends in one) stores it without reopening, announcing nothing (ADR-0035 §3, mail is asynchronous: there is nobody to answer 409). A
   * `Message-ID` received before answers `EmailAlreadyReceivedError` and writes nothing.
   */
  async receiveEmail(command: ReceiveCustomerEmailCommand): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.unitOfWork.run((): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> => this.onceEmail(command));
      const lostTheRace = result.isErr() && result.unwrapErr() instanceof TicketAlreadyExistsError && (result.unwrapErr() as TicketAlreadyExistsError).reason === 'FOLLOW_UP';
      if (!lostTheRace || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  private async onceEmail(command: ReceiveCustomerEmailCommand): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    const { ctx } = command;
    const extras = emailExtras(command.email, command.files);
    const loaded = await loadTicket(this.tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const contact = { contactId: command.contactId, productId: ticket.productId };
    if (ticket.ticketState.type === TicketStateType.DISCARDED) return this.storeOnDiscarded(ticket, contact.contactId, command.body, extras, ctx);
    const category = await categoryOfTicket(this.statuses, ticket);
    if (category !== StatusCategory.CLOSED) return this.addTo(ticket, category, contact, command.body, ctx, extras);
    const last = await this.lastOfChain(ticket);
    if (last.ticketState.type === TicketStateType.DISCARDED) return this.storeOnDiscarded(last, contact.contactId, command.body, extras, ctx);
    const lastCategory = await categoryOfTicket(this.statuses, last);
    if (lastCategory !== StatusCategory.CLOSED) return this.addTo(last, lastCategory, { contactId: contact.contactId, productId: last.productId }, command.body, ctx, extras);
    const productId = last.productId as string; // a CLOSED ticket is a product's
    return this.openFollowUp(last, { contactId: contact.contactId, productId }, command.body, ctx, extras);
  }

  /** ADR-0035 §3 for e-mail: the message is kept on the discarded ticket, which does not move and counts nothing; only a NOT_SUPPORT discard is told, by a notice. */
  private async storeOnDiscarded(
    ticket: Ticket,
    contactId: string,
    body: string,
    extras: EmailExtras,
    ctx: DomainContext,
  ): Promise<Result<AddCustomerMessageResult, InvalidMessageDataError | ConcurrencyError | EmailAlreadyReceivedError | LinkAttachmentsError>> {
    const id = ctx.nextId();
    const message = Message.receivedOnDiscarded({ id, ticketId: ticket.id, contactId, body, email: extras.email, attachmentIds: extras.attachmentIds }, ctx);
    if (message.isErr()) return message;
    const saved = await this.messages.saveReceived(message.unwrap());
    if (saved.isErr()) return saved;
    const linked = await extras.link({ messageId: id, ticketId: ticket.id });
    if (linked.isErr()) return linked;
    // ADR-0035 §3-4: only a NOT_SUPPORT discard tells the customer, through the system notice, in this unit of work (SendSystemNotice decides the rest).
    const state = ticket.ticketState;
    if (state.type === TicketStateType.DISCARDED && state.reason === DiscardReason.NOT_SUPPORT && this.followUp.scheduler !== undefined) {
      await this.followUp.scheduler.schedule(systemNoticeTaskOf({ ticketId: ticket.id, messageId: id, kind: SystemNoticeKind.NOT_SUPPORT }, ctx.now));
    }
    return Ok({ messageId: id, ticketId: ticket.id });
  }

  private async once(command: AddCustomerMessageCommand, ctx: DomainContext): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError>> {
    const loaded = await loadTicket(this.tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const viewer = this.access.viewerOf(command.actor, ticket);
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() !== 'CONTACT' || command.actor.type !== 'CONTACT') return Err(new MessageNotAllowedError());
    const contact = { contactId: command.actor.contactId, productId: command.actor.productId };
    const files = this.customerFiles(command.attachmentIds, contact);
    if (files.isErr()) return files;
    const extras = files.unwrap();

    if (ticket.ticketState.type === TicketStateType.DISCARDED) return Err(new ConversationClosedError()); // section 3: not stored, not explained
    const category = await categoryOfTicket(this.statuses, ticket);
    if (category !== StatusCategory.CLOSED) return withoutEmail(this.addTo(ticket, category, contact, command.body, ctx, extras));

    const last = await this.lastOfChain(ticket);
    if (last.ticketState.type === TicketStateType.DISCARDED) return Err(new ConversationClosedError());
    const lastCategory = await categoryOfTicket(this.statuses, last);
    if (lastCategory !== StatusCategory.CLOSED) {
      if (this.access.viewerOf(command.actor, last).isNone()) return Err(new TicketNotFoundError()); // a chain is one contact's: anything else is not theirs
      return withoutEmail(this.addTo(last, lastCategory, contact, command.body, ctx, extras));
    }
    return withoutEmail(this.openFollowUp(last, contact, command.body, ctx, extras));
  }

  /**
   * ADR-0111 §1-§2: the files a message of the widget or the API carries, linked to it on the ticket that receives it as uploads of THIS contact in THIS product
   * (`undefined` without files). A value that is not an id names no file.
   */
  private customerFiles(values: readonly string[] | undefined, contact: { readonly contactId: string; readonly productId: string }): Result<MessageExtras | undefined, AttachmentNotFoundError> {
    const attachmentIds = attachmentIdsOf(values);
    if (attachmentIds === undefined) return Err(new AttachmentNotFoundError());
    if (attachmentIds.length === 0) return Ok(undefined);
    const files = this.files;
    if (files === undefined) throw new Error('AddCustomerMessage was wired without attachments');
    return Ok({
      attachmentIds,
      link: async (target) => {
        const linked = await linkCustomerAttachments(files, attachmentIds, { ...target, ...contact });
        return linked.isErr() ? linked : Ok(undefined);
      },
    });
  }

  /** The message goes to this ticket, which is not CLOSED: counted and announced, and a SOLVED one is reopened first (section 1). */
  private async addTo(
    ticket: Ticket,
    category: StatusCategory | undefined,
    contact: { readonly contactId: string; readonly productId: string | null },
    body: string,
    ctx: DomainContext,
    extras?: MessageExtras,
  ): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    const message = Message.customerMessage(
      {
        ticketId: ticket.id,
        productId: contact.productId,
        contactId: contact.contactId,
        body,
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
    // ADR-0058 §3: the customer wrote, so the pause of a reply marked «Esperar respuesta del cliente» ends; the clocks follow the moves above.
    ticket.endCustomerReplyPause();
    await this.sla.keep(ticket, ctx);
    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket;
    const savedMessage = extras?.email === undefined ? await this.messages.save(message.unwrap()) : await this.messages.saveReceived(message.unwrap());
    if (savedMessage.isErr()) return savedMessage;
    const linked = await extras?.link({ messageId: message.unwrap().id, ticketId: ticket.id });
    if (linked?.isErr() === true) return linked;
    return Ok({ messageId: message.unwrap().id, ticketId: ticket.id });
  }

  /** The last ticket of the chain of follow-ups that starts at this one (itself when it has none): each ticket has at most one follow-up, which the store's key guarantees. */
  private async lastOfChain(first: Ticket): Promise<Ticket> {
    let current = first;
    for (let hops = 0; hops < MAX_CHAIN; hops += 1) {
      const next = await this.tickets.findFollowUpOf(current.id);
      if (next.isNone()) return current;
      current = next.unwrap();
    }
    throw new Error(`The follow-up chain that starts at the ticket ${first.id} is longer than ${MAX_CHAIN}: it loops`);
  }

  /**
   * A new ticket continues the CLOSED one (section 2). Everything that can be refused is refused before a number is spent: the message, the product that must
   * take tickets, the contact. Like `OpenTicket`, the number is the counter's and is not rolled back with the ticket, so a ticket that is not saved leaves a gap.
   */
  private async openFollowUp(
    closed: Ticket,
    contact: { readonly contactId: string; readonly productId: string },
    body: string,
    ctx: DomainContext,
    extras?: MessageExtras,
  ): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    // An e-mail is kept whatever its text (up to its cut); a message of the widget needs text unless files go with it (ADR-0049 §7).
    const acceptable = extras?.email !== undefined ? body.length <= 20_000 : (extras?.attachmentIds.length ?? 0) > 0 ? isAcceptableBodyWithFiles(body) : isAcceptableMessageBody(body);
    if (!acceptable) return Err(new InvalidMessageDataError('body'));
    const ready = await this.followUp.intake.intakeFor(contact.productId);
    if (ready.isNone()) return Err(new ProductNotAcceptingTicketsError(contact.productId));
    const product = ready.unwrap();
    const snapshot = await this.followUp.contacts.snapshotOf(contact.contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId')); // the actor names a contact that does not exist
    const number = TicketNumber.of(product.prefix, await this.followUp.numbers.next(product.prefix));
    if (number.isErr()) return number;

    const firstMessageId = ctx.nextId();
    const opened = Ticket.open(
      {
        number: number.unwrap(),
        productId: contact.productId,
        ownerTeamId: product.ownerTeamId, // the level-1 team the product has now (ADR-0025), not the one that owned the closed ticket
        statusId: product.statusId,
        workflowVersion: product.workflowVersion,
        source: closed.toSnapshot().source,
        contactId: contact.contactId,
        contact: snapshot.unwrap(),
        firstMessageId,
        firstMessageBody: body, // the excerpt of the follow-up is that of the message that opened it (ADR-0039)
        origin: { kind: TicketOriginKind.FOLLOW_UP, ticketId: closed.id },
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    await this.sla.start(ticket, ctx); // its own clocks, from its own creation (ADR-0058 §8)
    const first = Message.openingMessage(
      { id: firstMessageId, ticketId: ticket.id, contactId: contact.contactId, body, ...(extras === undefined ? {} : { attachmentIds: extras.attachmentIds }), ...(extras?.email === undefined ? {} : { email: extras.email }) },
      ctx,
    );
    if (first.isErr()) return first;
    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket; // the key of the follow-up refused it: the caller reads the winner in a new transaction
    const savedMessage = extras?.email === undefined ? await this.messages.save(first.unwrap()) : await this.messages.saveReceived(first.unwrap());
    if (savedMessage.isErr()) return savedMessage;
    const linked = await extras?.link({ messageId: firstMessageId, ticketId: ticket.id });
    if (linked?.isErr() === true) return linked;
    return Ok({ messageId: firstMessageId, ticketId: ticket.id });
  }

  /**
   * P18: the customer answered a ticket that waited for them, which goes back to work in the status with the REOPEN role (the OPEN status a customer message
   * puts a ticket back in), as a change of status of the system; a version that does not know it is reported after the commit, as for a reopening.
   * A product without that status (its catalog cannot be read) leaves the ticket waiting and is reported after the commit: the status move is a side effect,
   * and the customer's message is never lost for it, as the late effects of a delivered reply skip a product without a waiting status.
   */
  private async resume(ticket: Ticket, ctx: DomainContext): Promise<void> {
    const productId = ticket.productId as string; // a ticket with a status has a product
    const target = await this.statuses.reopenStatusOf(productId);
    if (target.isNone()) {
      this.unitOfWork.afterCommit(() => this.logger.warn('ticket_resume_status_missing', { ticketId: ticket.id, productId }));
      return;
    }
    // Both cannot fail: the ticket was just accepted as a WAITING_CUSTOMER product ticket (so it is in a workflow) and the target is an active OPEN status.
    const { workflowVersion } = ticket.placeInWorkflow().unwrap();
    if (!ticket.resumeForCustomer(target.unwrap(), { ...ctx, actor: reopenActor(ctx.tenantId) }).unwrap()) return;
    if (!(await this.workflows.referencesStatus(productId, workflowVersion, target.unwrap().statusId))) {
      this.unitOfWork.afterCommit(() => this.logger.warn('ticket_reopened_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion }));
    }
  }

  /** Puts the SOLVED ticket back in the status with the REOPEN role, as the system, and reports (after the commit) a version that does not know it. */
  private async reopen(ticket: Ticket, messageId: string, ctx: DomainContext): Promise<Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotReopenableError>> {
    const productId = ticket.productId as string; // a ticket with a status has a product
    const target = await this.statuses.reopenStatusOf(productId);
    if (target.isNone()) throw new Error(`The product ${productId} has no reopen status`); // a catalog always has one: a bug of ours, never an outcome
    const { statusId, statusCategory } = target.unwrap();
    const { workflowVersion } = ticket.placeInWorkflow().unwrap(); // it was just accepted as a SOLVED product ticket
    const moved = ticket.reopen({ statusId, statusCategory }, { messageId }, { ...ctx, actor: reopenActor(ctx.tenantId) }); // the same instant and correlation, another actor
    if (moved.isErr()) return moved;
    if (!(await this.workflows.referencesStatus(productId, workflowVersion, statusId))) {
      this.unitOfWork.afterCommit(() => this.logger.warn('ticket_reopened_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion }));
    }
    return Ok(undefined);
  }
}
