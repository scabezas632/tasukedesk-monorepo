import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { isAcceptableBodyWithFiles, isAcceptableMessageBody, Message } from '../domain/message.js';
import type { EmailDetailsInput } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { DiscardReason, TicketOriginKind, TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { CustomerUploadOwner } from '../domain/attachment.js';
import { withGroupMembers } from './group-reach.js';
import type { GroupMembers } from './group-reach.js';
import { systemNoticeTaskOf } from './system-notice-task.js';
import { emailExtras, RequesterMessageWriter } from './requester-message-writer.js';
import type { EmailExtras, MessageExtras, ReceivedFiles } from './requester-message-writer.js';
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

export type { ReceivedFiles } from './requester-message-writer.js';

/**
 * A customer's e-mail threaded to a ticket (ADR-0048 §4). The e-mail adapter decided it may join this ticket (an authenticated sender who is a participant);
 * the author is the sender's own contact, which may not be the ticket's (a person in copy).
 */
export interface ReceiveCustomerEmailCommand {
  readonly ctx: DomainContext;
  readonly contactId: string;
  readonly ticketId: string;
  readonly body: string;
  readonly email: EmailDetailsInput;
  readonly files: ReceivedFiles;
}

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
 *   the discard, except that a ticket moved to another product says `MOVED` (ADR-0095 section 7), never the ticket it became.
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
    /** ADR-0116 §9: the members of a group, read now, for the tickets its customer writes on; without them, only the ones that entered through the group. */
    private readonly groups?: GroupMembers,
  ) {
    this.writer = new RequesterMessageWriter({ tickets, messages, statuses, workflows, unitOfWork, logger, sla });
  }

  /** What a message of the requester does to a ticket that is not CLOSED (shared with `ReplyToInternalRequest`, ADR-0110 §5). */
  private readonly writer: RequesterMessageWriter;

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
   * (or a chain that ends in one) stores it without reopening, announcing nothing (ADR-0035 §3, mail is asynchronous: there is nobody to answer 409), except
   * one discarded as `MOVED`, which hands it to the ticket it became, one hop (ADR-0095 section 7). A
   * `Message-ID` received before answers `EmailAlreadyReceivedError` and writes nothing.
   */
  async receiveEmail(command: ReceiveCustomerEmailCommand): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.unitOfWork.run((): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> => this.onceEmail(command));
      const lostTheRace = result.isErr() && result.unwrapErr() instanceof TicketAlreadyExistsError && (result.unwrapErr() as TicketAlreadyExistsError).reason === 'FOLLOW_UP';
      if (!lostTheRace || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  /**
   * `mayHop`: ADR-0095 section 7, a ticket discarded as `MOVED` (the one the e-mail answers, or the last of the chain of a CLOSED one) hands the e-mail to the
   * ticket it became, whose own rules then apply; never a second hop. A ticket it became that cannot be read leaves the e-mail on the moved one.
   */
  private async onceEmail(command: ReceiveCustomerEmailCommand, ticketId = command.ticketId, mayHop = true): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    const { ctx } = command;
    const extras = emailExtras(command.email, command.files);
    const loaded = await loadTicket(this.tickets, ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    // ADR-0110 §2: an internal request takes no message through a customer channel, e-mail included; it is "not found" for the mail too.
    if (ticket.source === TicketSource.INTERNAL) return Err(new TicketNotFoundError());
    const contact = { contactId: command.contactId, productId: ticket.productId };
    const onDiscarded = async (discarded: Ticket): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> => {
      const movedTo = mayHop ? discarded.discardInfo()?.movedToTicketId : undefined;
      if (movedTo !== undefined && (await this.tickets.findById(movedTo)).isSome()) return this.onceEmail(command, movedTo, false);
      return this.storeOnDiscarded(discarded, contact.contactId, command.body, extras, ctx);
    };
    if (ticket.ticketState.type === TicketStateType.DISCARDED) return onDiscarded(ticket);
    const category = await categoryOfTicket(this.statuses, ticket);
    if (category !== StatusCategory.CLOSED) return this.addTo(ticket, category, contact, command.body, ctx, extras);
    const last = await this.lastOfChain(ticket);
    if (last.ticketState.type === TicketStateType.DISCARDED) return onDiscarded(last);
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
    const actor = await withGroupMembers(this.groups, command.actor);
    const viewer = this.access.viewerOf(actor, ticket);
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() !== 'CONTACT' || actor.type !== 'CONTACT') return Err(new MessageNotAllowedError());
    // ADR-0116 §9: a group's customer writes on a ticket of one of the group's products (the viewer check above): its product is the ticket's, and their
    // uploads are the group's, which names no product.
    const group = isGroupContact(actor);
    const contact = { contactId: actor.contactId, productId: group ? (ticket.productId as string) : actor.productId };
    const files = this.customerFiles(command.attachmentIds, group ? { contactId: actor.contactId, groupId: actor.groupId } : contact);
    if (files.isErr()) return files;
    const extras = files.unwrap();

    if (ticket.ticketState.type === TicketStateType.DISCARDED) return Err(conversationClosed(ticket)); // section 3: not stored, not explained
    const category = await categoryOfTicket(this.statuses, ticket);
    if (category !== StatusCategory.CLOSED) return withoutEmail(this.addTo(ticket, category, contact, command.body, ctx, extras));

    const last = await this.lastOfChain(ticket);
    if (last.ticketState.type === TicketStateType.DISCARDED) return Err(conversationClosed(last));
    const lastCategory = await categoryOfTicket(this.statuses, last);
    if (lastCategory !== StatusCategory.CLOSED) {
      if (this.access.viewerOf(actor, last).isNone()) return Err(new TicketNotFoundError()); // a chain is one contact's: anything else is not theirs
      return withoutEmail(this.addTo(last, lastCategory, contact, command.body, ctx, extras));
    }
    return withoutEmail(this.openFollowUp(last, contact, command.body, ctx, extras));
  }

  /**
   * ADR-0111 §1-§2: the files a message of the widget or the API carries, linked to it on the ticket that receives it as uploads of THIS contact in THIS product,
   * or through THIS group (ADR-0116 §9) (`undefined` without files). A value that is not an id names no file.
   */
  private customerFiles(values: readonly string[] | undefined, contact: CustomerUploadOwner): Result<MessageExtras | undefined, AttachmentNotFoundError> {
    const attachmentIds = attachmentIdsOf(values);
    if (attachmentIds === undefined) return Err(new AttachmentNotFoundError());
    if (attachmentIds.length === 0) return Ok(undefined);
    const files = this.files;
    if (files === undefined) throw new Error('AddCustomerMessage was wired without attachments');
    return Ok({
      attachmentIds,
      link: async (target) => {
        const linked = await linkCustomerAttachments(files, attachmentIds, { ...contact, ...target });
        return linked.isErr() ? linked : Ok(undefined);
      },
    });
  }

  /** The message goes to this ticket, which is not CLOSED: counted and announced, and a SOLVED one is reopened first (section 1). */
  private addTo(
    ticket: Ticket,
    category: StatusCategory | undefined,
    contact: { readonly contactId: string; readonly productId: string | null },
    body: string,
    ctx: DomainContext,
    extras?: MessageExtras,
  ): Promise<Result<AddCustomerMessageResult, AddCustomerMessageError | EmailAlreadyReceivedError>> {
    return this.writer.addTo(ticket, category, contact, body, ctx, extras);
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
    if (ready.isNone()) return Err(new ProductNotAcceptingTicketsError());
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
        // ADR-0116 §8: like a move, the follow-up keeps the group, alias and label the case came in through, so it stays the group customer's after its product leaves.
        groupId: closed.entry?.groupId ?? null,
        aliasId: closed.entry?.aliasId ?? null,
        aliasLabel: closed.entry?.aliasLabel ?? null,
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
}

/** ADR-0035 section 3, ADR-0095 section 7: the refusal of a message to a discarded ticket; only a move is named, by its fixed reason. */
function conversationClosed(ticket: Ticket): ConversationClosedError {
  return ticket.discardInfo()?.reason === DiscardReason.MOVED ? new ConversationClosedError('MOVED') : new ConversationClosedError();
}
