import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { MAX_MOVE_REASON, Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketOriginKind, TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import {
  AttachmentNotAvailableError,
  InvalidAttachmentError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  MessageNotFoundError,
  MessageNotSplittableError,
  ProductNotAcceptingTicketsError,
  ProductNotInTicketGroupError,
  SplitNotAllowedError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TicketNotMovableError,
  TopicNotAvailableError,
} from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import { copyFieldFiles, planFieldFiles } from './copy-field-files.js';
import { copyMessagesInto, copyMovedAttachmentsTaskOf, inheritedValuesOf, isInTicketGroup } from './move-ticket-to-product.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { ContactDirectory } from './ports/contact.directory.js';
import type { ProductExistenceDirectory } from './ports/product-existence.directory.js';
import type { ProductIntake, ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { ProductMailboxDirectory } from './ports/product-mailbox.directory.js';
import type { TicketGroupMembershipDirectory } from './ports/ticket-group-membership.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import { NO_TEXT } from './receive-email.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface SplitTicketCommand {
  /** An agent who may add an internal note to the ticket (ADR-0034 section 7), authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The PUBLIC message of the customer that becomes the first message of the new ticket. */
  readonly messageId: string;
  /**
   * ADR-0095 §10: the product the new ticket opens in. Without it, or with the original's own, it is the split of ADR-0035 §5. Another product of the
   * organization takes it directly, and then only the owner help desk of the original splits, with a `reason`.
   */
  readonly productId?: string;
  /** With another product: an ACTIVE topic of it; without it the new ticket has none. Ignored for the original's own product. */
  readonly topicId?: string;
  /** With another product, required: why, 1 to 2000 characters, an internal note of the agent in both tickets. Personal data: never in an event or a log. */
  readonly reason?: string;
  readonly correlationId?: string;
}

/** ADR-0095 §10: what a split to another product needs besides a split's: the destination, its topics and mailbox, and the copy of the message's files. */
export interface SplitToProductDeps {
  /** Whether the destination is a product of the organization (404 otherwise). */
  readonly products: ProductExistenceDirectory;
  readonly topics: TopicDirectory;
  /** Whether the destination has a usable mailbox, for an e-mail ticket (`DESTINATION_HAS_NO_MAILBOX`). */
  readonly mailboxes: ProductMailboxDirectory;
  /** The copies of the message's files, `COPYING` until the copy task of a move copies their bytes (§4). */
  readonly attachments: AttachmentRepository;
  readonly scheduler: Scheduler;
  /** The e-mail conversation of the original, copied for the new ticket as a move copies it (participants and sender check, no threads). */
  readonly conversations: EmailConversationRepository;
  /** ADR-0116 §13: a ticket that entered through a group is split into another product only if that product is a member of the group now. */
  readonly groups: TicketGroupMembershipDirectory;
  /** ADR-0118 §11, Q10: the catalogs the original's custom field values are compared with; the new ticket keeps the compatible ones, as a move's does. */
  readonly customFields: CustomFieldFormDirectory;
}

export interface SplitTicketResult {
  /** The ticket that was made from the message: the new one, or the one an earlier call made (and a concurrent one won). */
  readonly ticketId: string;
  /** `{PREFIX}-{sequence}`. */
  readonly number: string;
  /** False when the message had been split before: the ticket of that first split is answered and nothing is written. */
  readonly created: boolean;
}

export type SplitTicketError =
  | TicketNotFoundError
  | SplitNotAllowedError
  | TicketNotModifiableError
  | MessageNotFoundError
  | MessageNotSplittableError
  | ProductNotAcceptingTicketsError
  | ProductNotInTicketGroupError
  | InvalidTicketDataError
  | InvalidMessageDataError
  | TicketAlreadyExistsError
  | ProductNotFoundError
  | TopicNotAvailableError
  | TicketNotMovableError
  | InvalidAttachmentError
  | AttachmentNotAvailableError
  | ConcurrencyError;

/** The command once checked on its own: `productId` and `topicId` canonical ids when given, `reason` 1 to 2000 characters when given. Nothing is echoed. */
interface CheckedSplit {
  readonly productId: string | undefined;
  readonly topicId: string | undefined;
  readonly reason: string | undefined;
}

/** A split to another product: the destination that answered, and the reason. */
interface CrossSplit {
  readonly productId: string;
  readonly intake: ProductIntake;
  readonly topicId: string | null;
  readonly reason: string;
}

/** A request that loses the race for the split of a message reads the winner and answers it: once is enough, a few are allowed. */
const MAX_ATTEMPTS = 3;

/**
 * `SplitTicket` (ADR-0035 section 5): the customer answers in the same thread both "it is still broken" and "oh, and this other thing happens too", and nothing
 * tells them apart reliably, so the AGENT decides: one PUBLIC message of the customer becomes a new ticket. Who: whoever may add an internal note to the ticket
 * (the policy: an agent of its owner team, or `SUPERVISOR` or more of the product); whoever does not see it is told it does not exist, and the customer who owns it
 * is refused. Not a DISCARDED ticket (it takes nothing) nor one in triage. A CLOSED or SOLVED one may be the origin: the original does not change.
 *
 * The new ticket has the same product, contact and source as the original, the CURRENT level-1 team as owner (ADR-0025) and the default NEW status of the product on
 * its current workflow version, a number of its own, a copy of the body without the markers of files (it carries none) as its first message (PUBLIC, written by the contact) and `origin: SPLIT` naming the ticket and
 * the message. The original is untouched: the message stays where it was, its status does not move and it records no event (`ticket-opened` of the new ticket is
 * what is announced, with the agent as its actor). Like `OpenTicket`, everything the use case can refuse by itself is refused before a number is spent.
 *
 * Idempotent per ticket and message: splitting the same message again answers the ticket the first split made, writing nothing. The store's unique key makes that
 * hold under a race: the loser is refused inside its transaction (which MongoDB aborts), and reads the winner in a new one. That refusal comes after the number was
 * asked of the counter, which is not given back (ADR-0018 accepts gaps), so the attempt that loses a race DOES spend one and the sequence skips it.
 *
 * Only the refusal of the key of a split is retried. A write conflict between two transactions is not a `ConcurrencyError`: the store throws it (a
 * TransientTransactionError) and the unit of work re-runs the whole transaction, which then reads the winner; a real-store test pins both.
 *
 * ADR-0095 §10, a split to ANOTHER product of the organization (`productId`): the new ticket opens there directly, as a moved ticket's would (§4: the
 * destination's number, owner, NEW status, current workflow and SLA; the same contact, company and source; the topic only if it is an active one of the
 * destination; no tags, no assignee). Its customer message is a copy (`Message.copyOf`, with `copiedFrom`) whose files are copied by the copy task of a move;
 * the reason is an INTERNAL note of the agent in both tickets. Only the owner help desk of the original with at least AGENT splits so (`SPLIT_NOT_ALLOWED`),
 * with a reason; the destination exists (404), takes tickets (409), and has a usable mailbox for an e-mail ticket (`TICKET_NOT_MOVABLE`,
 * `DESTINATION_HAS_NO_MAILBOX`). The original stays alive (it may be escalated, have replies on their way, or be SOLVED; a CLOSED one takes no note and is
 * refused). The event is the new ticket's `ticket-opened`, with the destination and ids only. Idempotent per ticket and message whatever product the first
 * split went to.
 */
export class SplitTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly access: TicketAccessPolicy,
    private readonly intake: ProductIntakeDirectory,
    private readonly numbers: TicketNumberSequence,
    private readonly contacts: ContactDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
    /** ADR-0095 §10; without it, no destination other than the original's product exists (`PRODUCT_NOT_FOUND`). */
    private readonly toProduct?: SplitToProductDeps,
  ) {}

  async execute(command: SplitTicketCommand): Promise<Result<SplitTicketResult, SplitTicketError>> {
    const checked = checkCommand(command);
    if (checked.isErr()) return checked;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.unitOfWork.run((): Promise<Result<SplitTicketResult, SplitTicketError>> => this.once(command, checked.unwrap(), ctx));
      const lostTheRace = result.isErr() && result.unwrapErr() instanceof TicketAlreadyExistsError && (result.unwrapErr() as TicketAlreadyExistsError).reason === 'SPLIT';
      if (!lostTheRace || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  private async once(command: SplitTicketCommand, split: CheckedSplit, ctx: DomainContext): Promise<Result<SplitTicketResult, SplitTicketError>> {
    const loaded = await loadTicket(this.tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const original = loaded.unwrap();
    const viewer = this.access.workerOf(command.actor, original); // ADR-0063 §7: its current assignee too
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() !== 'AGENT' || command.actor.type !== 'AGENT') return Err(new SplitNotAllowedError()); // who may add a note may split
    const toOther = split.productId !== undefined && split.productId !== original.productId;
    if (toOther && !this.access.canDiscard(command.actor, original)) return Err(new SplitNotAllowedError()); // ADR-0095 §10: the owner help desk, as for a move
    const { type } = original.ticketState;
    if (type !== TicketStateType.PRODUCT) return Err(new TicketNotModifiableError(type === TicketStateType.DISCARDED ? 'DISCARDED' : 'PENDING_TRIAGE'));
    if (original.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5: its message would leave it

    const splittable = await this.splittable(original, command.messageId);
    if (splittable.isErr()) return splittable;
    const { message, contactId: authorContactId } = splittable.unwrap();
    const { id: messageId } = message.toSnapshot();

    const earlier = await this.tickets.findSplitOf(original.id, messageId);
    if (earlier.isSome()) return Ok({ ticketId: earlier.unwrap().id, number: earlier.unwrap().number, created: false });
    // After the lookup: a retry that names another product without a reason still answers the earlier ticket.
    if (toOther && split.reason === undefined) return Err(new InvalidTicketDataError('reason'));
    if (toOther) {
      const destination = await this.destinationOf(original, split);
      if (destination.isErr()) return destination;
      return this.toAnotherProduct(original, message, destination.unwrap(), command.actor.agentId, ctx);
    }

    const body = await this.copiedBody(message, original.id);
    const productId = original.productId as string; // a product ticket has one
    const ready = await this.intake.intakeFor(productId);
    if (ready.isNone()) return Err(new ProductNotAcceptingTicketsError());
    const product = ready.unwrap();
    const snapshot = await this.contacts.snapshotOf(original.contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId'));
    const number = TicketNumber.of(product.prefix, await this.numbers.next(product.prefix));
    if (number.isErr()) return number;

    const firstMessageId = ctx.nextId();
    const opened = Ticket.open(
      {
        number: number.unwrap(),
        productId,
        ownerTeamId: product.ownerTeamId, // the level-1 team the product has now (ADR-0025)
        statusId: product.statusId,
        workflowVersion: product.workflowVersion,
        source: original.toSnapshot().source,
        contactId: original.contactId,
        freezesAtEnd: original.freezesAtEnd,
        contact: snapshot.unwrap(),
        firstMessageId,
        firstMessageBody: body, // the excerpt of the new ticket is that of the message it copies (ADR-0039)
        origin: { kind: TicketOriginKind.SPLIT, ticketId: original.id, messageId },
        ...original.entry, // ADR-0116 §13: the way in of the original, if it entered through a group
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    await this.sla.start(ticket, ctx); // its own clocks, from its own creation (ADR-0058 §8)
    const copy = Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId: authorContactId, body }, ctx);
    if (copy.isErr()) return copy;
    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket; // the key of the split refused it: the caller reads the winner in a new transaction
    const savedMessage = await this.messages.save(copy.unwrap());
    if (savedMessage.isErr()) return savedMessage;
    return Ok({ ticketId: ticket.id, number: ticket.number, created: true });
  }

  /** ADR-0095 §10: the destination is a product of the organization (404), takes tickets, has the topic if one is named, and a usable mailbox for e-mail. */
  private async destinationOf(original: Ticket, split: CheckedSplit): Promise<Result<CrossSplit, ProductNotFoundError | ProductNotInTicketGroupError | ProductNotAcceptingTicketsError | TopicNotAvailableError | TicketNotMovableError>> {
    const productId = split.productId as string;
    const deps = this.toProduct;
    if (deps === undefined) return Err(new ProductNotFoundError(productId));
    if (!(await isInTicketGroup(deps.groups, original, productId))) return Err(new ProductNotInTicketGroupError()); // ADR-0116 §13: names neither
    if (!(await deps.products.exists(productId))) return Err(new ProductNotFoundError(productId));
    const intake = await this.intake.intakeFor(productId);
    if (intake.isNone()) return Err(new ProductNotAcceptingTicketsError());
    if (split.topicId !== undefined && !(await deps.topics.isActiveTopicOf(productId, split.topicId))) return Err(new TopicNotAvailableError());
    if (original.source === TicketSource.EMAIL && !(await deps.mailboxes.hasConnectedMailbox(productId))) return Err(new TicketNotMovableError('DESTINATION_HAS_NO_MAILBOX'));
    return Ok({ productId, intake: intake.unwrap(), topicId: split.topicId ?? null, reason: split.reason as string });
  }

  /**
   * ADR-0095 §10: the new ticket in the destination, with a copy of `message` (its files copied by the copy task of a move) and the reason as a note of the
   * agent in both tickets. The original takes that note only (a CLOSED one takes none and is refused before a number is spent) and records no event.
   */
  private async toAnotherProduct(original: Ticket, message: Message, to: CrossSplit, agentId: string, ctx: DomainContext): Promise<Result<SplitTicketResult, SplitTicketError>> {
    const deps = this.toProduct as SplitToProductDeps;
    const state = original.ticketState;
    const counted = original.acceptMessage(state.type === TicketStateType.PRODUCT ? state.statusCategory : undefined, ctx); // the note of the reason
    if (counted.isErr()) return counted;
    const snapshot = await this.contacts.snapshotOf(original.contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId'));
    const number = TicketNumber.of(to.intake.prefix, await this.numbers.next(to.intake.prefix));
    if (number.isErr()) return number;

    const [firstMessageId, toNoteId, fromNoteId] = [ctx.nextId(), ctx.nextId(), ctx.nextId()];
    const fieldFiles = await planFieldFiles(deps.customFields, deps.attachments, original, to.productId, ctx); // ADR-0143 §9
    const opened = Ticket.open(
      {
        number: number.unwrap(),
        productId: to.productId,
        ownerTeamId: to.intake.ownerTeamId, // the level-1 team the destination has now (ADR-0025)
        statusId: to.intake.statusId,
        workflowVersion: to.intake.workflowVersion,
        source: original.toSnapshot().source,
        topicId: to.topicId,
        contactId: original.contactId,
        freezesAtEnd: original.freezesAtEnd,
        contact: snapshot.unwrap(),
        firstMessageId,
        firstMessageBody: message.plainText(),
        origin: { kind: TicketOriginKind.SPLIT, ticketId: original.id, messageId: message.id },
        originProductId: original.productId as string, // a product ticket has one
        ...original.entry, // ADR-0116 §13: the way in of the original, kept although the product changes
        // ADR-0118 §11, Q10: the compatible values, as a move carries them; never the system context, which stays with the original's case (phase 1).
        customFields: [...(await inheritedValuesOf(deps.customFields, original, to.productId)), ...fieldFiles.values],
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    const noted = ticket.acceptMessage(StatusCategory.NEW, ctx); // the note of the reason
    if (noted.isErr()) return noted;
    await this.sla.start(ticket, ctx); // its own clocks, from its own creation, with the destination's SLA (ADR-0058 §8)
    const copied = await copyMessagesInto(deps.attachments, [message], { ticketId: ticket.id, ids: [firstMessageId] }, ctx);
    if (copied.isErr()) return copied;
    const { messages: copies, files: messageFiles, toCopy: messageToCopy } = copied.unwrap();
    const inFields = copyFieldFiles(fieldFiles, ticket.id, ctx);
    const files = [...messageFiles, ...inFields.files];
    const toCopy = [...messageToCopy, ...inFields.toCopy];
    const toNote = Message.moveReasonNote({ id: toNoteId, ticketId: ticket.id, agentId, body: to.reason }, ctx);
    if (toNote.isErr()) return toNote;
    const fromNote = Message.moveReasonNote({ id: fromNoteId, ticketId: original.id, agentId, body: to.reason }, ctx);
    if (fromNote.isErr()) return fromNote;

    const savedTicket = await this.tickets.save(ticket);
    if (savedTicket.isErr()) return savedTicket; // the key of the split refused it: the caller reads the winner in a new transaction
    const savedOriginal = await this.tickets.save(original);
    if (savedOriginal.isErr()) return savedOriginal;
    for (const written of [...copies, toNote.unwrap(), fromNote.unwrap()]) {
      const saved = await this.messages.save(written);
      if (saved.isErr()) return saved;
    }
    for (const file of files) await deps.attachments.add(file);
    const conversation = await deps.conversations.findByTicket(original.id);
    if (conversation.isSome()) {
      const saved = await deps.conversations.save(conversation.unwrap().copyFor(ticket.id));
      if (saved.isErr()) return saved;
    }
    if (toCopy.length > 0) await deps.scheduler.schedule(copyMovedAttachmentsTaskOf({ fromTicketId: original.id, toTicketId: ticket.id, copies: toCopy }, ctx.now));
    return Ok({ ticketId: ticket.id, number: ticket.number, created: true });
  }

  /**
   * Decision D1 (ADR-0072 §8): the copy has no file and no expiry reaches it, so it says no marker of a file of the thread, the ones the message quotes included. A
   * message that said nothing else reads as one with no text: a copy without files needs a body.
   */
  private async copiedBody(message: Message, ticketId: string): Promise<string> {
    const thread = await this.messages.findByTicket(ticketId);
    const body = message.bodyForCopy(new Set(thread.flatMap((other) => other.fileMarkerLabels(new Set(other.attachmentIds)))));
    return body.trim() === '' ? NO_TEXT : body;
  }

  /** The message of THAT ticket that the customer wrote in public, with the contact who wrote it. A message of another ticket is "not found": it is named by the ticket it belongs to. */
  private async splittable(ticket: Ticket, messageId: string): Promise<Result<{ readonly message: Message; readonly contactId: string }, MessageNotFoundError | MessageNotSplittableError>> {
    const id = canonicalUuid(messageId);
    const found = id === undefined ? undefined : await this.messages.findById(id);
    if (found === undefined || found.isNone() || found.unwrap().ticketId !== ticket.id) return Err(new MessageNotFoundError());
    const message = found.unwrap();
    const { visibility, author } = message.toSnapshot();
    if (visibility !== MessageVisibility.PUBLIC) return Err(new MessageNotSplittableError('NOT_PUBLIC'));
    if (author.type !== 'CONTACT') return Err(new MessageNotSplittableError('NOT_FROM_CUSTOMER')); // an agent's, or an imported author's (ADR-0078 §4)
    return Ok({ message, contactId: author.id });
  }
}

/** The input on its own (ADR-0095 §10): the destination and the topic are ids, the reason 1 to 2000 characters. Which product it is, is the split's to read. */
function checkCommand(command: SplitTicketCommand): Result<CheckedSplit, InvalidTicketDataError> {
  const productId = command.productId === undefined ? undefined : canonicalUuid(command.productId);
  if (command.productId !== undefined && productId === undefined) return Err(new InvalidTicketDataError('productId'));
  const topicId = command.topicId === undefined ? undefined : canonicalUuid(command.topicId);
  if (command.topicId !== undefined && topicId === undefined) return Err(new InvalidTicketDataError('topicId'));
  const { reason } = command;
  if (reason !== undefined && (reason.trim() === '' || characterCount(reason) > MAX_MOVE_REASON)) return Err(new InvalidTicketDataError('reason'));
  return Ok({ productId, topicId, reason });
}
