import type { ScheduleTask, Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { Attachment } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import { DeliveryStatus, MAX_MOVE_REASON, Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { Ticket } from '../domain/ticket.js';
import { inheritedCustomFieldValues } from '../domain/ticket-custom-fields.js';
import type { TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { DiscardReason, MessageVisibility, TicketSource, TicketStateType } from '../domain/ticket-vocabulary.js';
import {
  InvalidTicketDataError,
  ProductNotAcceptingTicketsError,
  ProductNotInTicketGroupError,
  TicketAlreadyExistsError,
  TicketMoveNotAllowedError,
  TicketNotFoundError,
  TicketNotMovableError,
  TopicNotAvailableError,
} from '../domain/ticketing.errors.js';
import type { AttachmentNotAvailableError, InvalidAttachmentError, InvalidMessageDataError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { ProductExistenceDirectory } from './ports/product-existence.directory.js';
import type { ProductIntake, ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { ProductMailboxDirectory } from './ports/product-mailbox.directory.js';
import type { TicketGroupMembershipDirectory } from './ports/ticket-group-membership.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface MoveTicketToProductCommand {
  /** An agent of the help desk that owns the ticket, with at least AGENT in its product (ADR-0095 §2), authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The destination: another product of the organization that takes tickets. */
  readonly productId: string;
  /** Why it moves, 1 to 2000 characters: an internal note of the agent in both tickets. Personal data: never in an event, a log line or the audit trail. */
  readonly reason: string;
  /** An ACTIVE topic of the destination; without it the new ticket has none. */
  readonly topicId?: string;
  /** The internal notes of the origin, written by an agent, that the new ticket takes too (at most 50); without them it takes none. */
  readonly noteIds?: readonly string[];
  /** The version of the origin the agent saw: a ticket changed since is refused (`CONCURRENT_MODIFICATION`), unless it was moved to that same product. */
  readonly expectedVersion?: number;
  readonly correlationId?: string;
}

export interface MoveTicketToProductResult {
  /** The origin, discarded as MOVED. */
  readonly fromTicketId: string;
  /** The ticket of the destination: the new one, or the one an earlier move made. */
  readonly ticketId: string;
  /** Its number, `{PREFIX}-{sequence}` of the destination. */
  readonly number: string;
  /** False when the ticket had been moved to this product before: that ticket is answered and nothing is written. */
  readonly created: boolean;
}

export type MoveTicketToProductError =
  | TicketNotFoundError
  | TicketMoveNotAllowedError
  | TicketNotMovableError
  | ProductNotFoundError
  | ProductNotAcceptingTicketsError
  | ProductNotInTicketGroupError
  | TopicNotAvailableError
  | InvalidTicketDataError
  | InvalidMessageDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | InvalidAttachmentError
  | AttachmentNotAvailableError
  | ConcurrencyError;

/**
 * ADR-0095 §4 «Adjuntos»: the scheduler task that copies the files of the copied messages and notes into files of the new ticket, one copy per file, idempotent
 * per file. Scheduled in the unit of work of the move, or of a split to another product (§10), whose new ticket is `toTicketId`. Ids only: never a name, a
 * body or anything of the customer.
 */
export const COPY_MOVED_ATTACHMENTS_TASK = 'ticketing.copy-moved-attachments';

/** One file to copy: the file of the origin, the id its copy takes in the new ticket, and the copied message that names it. */
export interface MovedAttachmentCopy {
  readonly sourceAttachmentId: string;
  readonly attachmentId: string;
  readonly messageId: string;
}

export interface CopyMovedAttachmentsPayload {
  readonly fromTicketId: string;
  readonly toTicketId: string;
  readonly copies: readonly MovedAttachmentCopy[];
}

/** One copy task per new ticket: a retry of the same unit of work schedules nothing more. */
export const copyMovedAttachmentsTaskKeyOf = (toTicketId: string): string => `${COPY_MOVED_ATTACHMENTS_TASK}:${toTicketId}`;

/** The copy task of the files of `payload`, due at `runAt`; a split to another product schedules the same one (ADR-0095 §10). */
export const copyMovedAttachmentsTaskOf = (payload: CopyMovedAttachmentsPayload, runAt: Date): ScheduleTask => ({
  type: COPY_MOVED_ATTACHMENTS_TASK,
  payload: { fromTicketId: payload.fromTicketId, toTicketId: payload.toTicketId, copies: payload.copies.map((copy) => ({ ...copy })) },
  runAt,
  dedupeKey: copyMovedAttachmentsTaskKeyOf(payload.toTicketId),
});

/** What copying messages into a new ticket writes: the copies, the rows of their files and the files whose bytes the copy task copies. */
export interface CopiedMessages {
  readonly messages: Message[];
  readonly files: Attachment[];
  readonly toCopy: MovedAttachmentCopy[];
}

/**
 * ADR-0095 §4, §10: the copies (`Message.copyOf`, no events, no delivery) of `sources` in the ticket `into.ticketId`, the i-th with the id `into.ids[i]`, each
 * file of them a file of its own of the new ticket (`Attachment.copyOf`): `COPYING` until the copy task copies its bytes, or already `EXPIRED` for an expired
 * source, which has nothing to copy. A file that is not of its message is left out, as its thread does not show it either.
 */
export async function copyMessagesInto(
  attachments: AttachmentRepository,
  sources: readonly Message[],
  into: { readonly ticketId: string; readonly ids: readonly string[] },
  ctx: DomainContext,
): Promise<Result<CopiedMessages, InvalidMessageDataError | InvalidAttachmentError | AttachmentNotAvailableError>> {
  const stored = new Map((await attachments.findByIds(sources.flatMap((message) => message.attachmentIds))).map((file) => [file.id, file]));
  const messages: Message[] = [];
  const files: Attachment[] = [];
  const toCopy: MovedAttachmentCopy[] = [];
  for (const [index, source] of sources.entries()) {
    const id = into.ids[index] as string;
    const attachmentIds = source.attachmentIds.map(() => ctx.nextId());
    const copy = Message.copyOf(source, { ticketId: into.ticketId, id, attachmentIds }, ctx);
    if (copy.isErr()) return copy;
    messages.push(copy.unwrap());
    for (const [at, sourceAttachmentId] of source.attachmentIds.entries()) {
      const file = stored.get(sourceAttachmentId);
      if (file === undefined || file.toSnapshot().messageId !== source.id) continue; // not a file of that message: its thread does not show it either
      const fileCopy = Attachment.copyOf(file, { id: attachmentIds[at] as string, ticketId: into.ticketId, messageId: id, copiedAt: ctx.now });
      if (fileCopy.isErr()) return fileCopy;
      files.push(fileCopy.unwrap());
      if (fileCopy.unwrap().isCopying) toCopy.push({ sourceAttachmentId, attachmentId: fileCopy.unwrap().id, messageId: id }); // an expired one has nothing to copy
    }
  }
  return Ok({ messages, files, toCopy });
}

/** ADR-0095 §4: how many internal notes a move carries at most. */
export const MAX_MOVED_NOTES = 50;

/** A move that loses the race for the same origin reads the winner and answers it: once is enough, a few are allowed. */
const MAX_ATTEMPTS = 3;

export interface MoveTicketToProductDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly conversations: EmailConversationRepository;
  /** ADR-0076 §4: a common reply in preparation is a reply on its way (`REPLY_PENDING`). */
  readonly commonReplies: CommonReplyRepository;
  /** §4: the copies of the copied files, `COPYING` until the copy task copies their bytes. */
  readonly attachments: AttachmentRepository;
  readonly access: TicketAccessPolicy;
  /** Whether the destination is a product of the organization (404 otherwise). */
  readonly products: ProductExistenceDirectory;
  readonly intake: ProductIntakeDirectory;
  readonly topics: TopicDirectory;
  /** Whether the destination has a connected mailbox (`DESTINATION_HAS_NO_MAILBOX`). */
  readonly mailboxes: ProductMailboxDirectory;
  readonly escalations: OpenEscalationsReader;
  readonly numbers: TicketNumberSequence;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The customer's SLA clocks: the new ticket's start with the destination's policy; the origin's pause as for any discard (ADR-0059 §4). */
  readonly sla: TicketSlaKeeper;
  /** ADR-0116 §13: a ticket that entered through a group goes only to a current member of that group (`PRODUCT_NOT_IN_TICKET_GROUP`). */
  readonly groups: TicketGroupMembershipDirectory;
  /** ADR-0118 §11: the catalogs the origin's custom field values are compared with; the new ticket keeps the compatible ones. */
  readonly customFields: CustomFieldFormDirectory;
}

/** What the command says once it was checked on its own, before anything is read. */
interface CheckedMove {
  readonly productId: string;
  readonly reason: string;
  readonly topicId: string | undefined;
  readonly noteIds: ReadonlySet<string>;
}

/** What the destination answered: it exists, takes tickets, and the topic (if any) is one of its active ones. */
interface Destination {
  readonly intake: ProductIntake;
  readonly topicId: string | null;
}

/**
 * `MoveTicketToProduct` (ADR-0095): a ticket reached the wrong product, and the help desk that owns it moves it. No ticket changes its product or owner team
 * (ADR-0025): in ONE unit of work the origin is discarded as `MOVED` (never restorable) pointing to a new ticket that opens in the destination, which points back
 * by its origin `MOVE`, and the reason is an internal note of the agent in both.
 *
 * - Who (§2, golden rule 9): a member of the origin's OWNER help desk with at least AGENT in its product (the rule of discarding); no role in the destination is
 *   needed. Whoever does not see the ticket is told it does not exist; whoever sees it and is not one (a SUPERVISOR or PRODUCT_ADMIN outside the team, the
 *   customer) is refused (`TICKET_MOVE_NOT_ALLOWED`). A ticket in triage is the triage team's to classify (`PENDING_TRIAGE`); nobody else knows it exists.
 * - What (§2): open work only (`movable`), not to its own product, without an open escalation (as origin or linked), without a public reply on its way (SCHEDULED
 *   or SENDING, or held by a common reply being prepared), and an e-mail ticket only to a destination with a connected mailbox. The destination is a product of
 *   the organization (404) that takes tickets; the topic, if given, an active one of it. A ticket that entered through a product group goes only to a
 *   current member of that group (`PRODUCT_NOT_IN_TICKET_GROUP`, ADR-0116 §13), and the new ticket keeps its group, alias and label.
 * - The new ticket (§4): `Ticket.openMovedFrom`, with a number of the destination asked AFTER every refusal the use case can make by itself (a lost race still
 *   spends one: ADR-0018 accepts gaps), its clocks started now with the destination's SLA. It takes copies (`Message.copyOf`, no events, no delivery) of the
 *   conversation the customer saw (PUBLIC messages that are not replies, and the replies that were SENT), in order and with their instants, plus the internal notes of
 *   an agent the command chose; each copied file gets an id of its own and a row `COPYING` (`Attachment.copyOf`; already `EXPIRED` for an expired source), whose bytes ONE
 *   scheduler task copies (`ticketing.copy-moved-attachments`). The e-mail
 *   participants go with it (`EmailConversation.copyFor`).
 * - Events (§8): `ticket-discarded` (MOVED) of the origin, `ticket-opened` (MOVE) and `ticket-moved-to-product` of the new ticket. Ids only.
 * - Concurrency and idempotency (§9): `expectedVersion` against the origin; a ticket already moved to the SAME product answers that ticket and writes nothing (even
 *   with the version read before the move), to another product it is DISCARDED. The store keeps at most one ticket per MOVE origin: a move that loses the race is
 *   refused inside its transaction (which MongoDB aborts) and reads the winner in a new one. A write conflict is not returned: the store throws it and the unit
 *   of work re-runs the whole transaction.
 */
export class MoveTicketToProduct {
  constructor(private readonly deps: MoveTicketToProductDeps) {}

  async execute(command: MoveTicketToProductCommand): Promise<Result<MoveTicketToProductResult, MoveTicketToProductError>> {
    const checked = checkCommand(command);
    if (checked.isErr()) return checked;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.deps.unitOfWork.run((): Promise<Result<MoveTicketToProductResult, MoveTicketToProductError>> => this.once(command, checked.unwrap(), ctx));
      if (!lostTheRace(result, command) || attempt >= MAX_ATTEMPTS) return result;
    }
  }

  private async once(command: MoveTicketToProductCommand, move: CheckedMove, ctx: DomainContext): Promise<Result<MoveTicketToProductResult, MoveTicketToProductError>> {
    const { tickets, messages, access } = this.deps;
    const loaded = await loadTicket(tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const origin = loaded.unwrap();
    if (isTriageTicket(origin)) return Err(access.canWorkTriage(command.actor) ? new TicketNotMovableError('PENDING_TRIAGE') : new TicketNotFoundError());
    if (access.viewerOf(command.actor, origin).isNone()) return Err(new TicketNotFoundError());
    if (!access.canDiscard(command.actor, origin) || command.actor.type !== 'AGENT') return Err(new TicketMoveNotAllowedError()); // the owner help desk, at least AGENT
    const agentId = command.actor.agentId;

    const earlier = await this.earlierMove(origin, move.productId);
    if (earlier !== undefined) return earlier;
    if (command.expectedVersion !== undefined && command.expectedVersion !== origin.version) return Err(new ConcurrencyError('Ticket', origin.id));
    if (move.productId === origin.productId) return Err(new TicketNotMovableError('SAME_PRODUCT'));
    const movable = origin.movable();
    if (movable.isErr()) return movable;
    if (!(await isInTicketGroup(this.deps.groups, origin, move.productId))) return Err(new ProductNotInTicketGroupError());
    const destination = await this.destinationOf(move);
    if (destination.isErr()) return destination;
    const thread = await messages.findByTicket(origin.id);
    const blocked = await this.blockerOf(origin, move.productId, thread);
    if (blocked !== undefined) return Err(new TicketNotMovableError(blocked));
    const chosen = thread.filter((message) => move.noteIds.has(message.id));
    if (chosen.length !== move.noteIds.size || !chosen.every(isAgentNote)) return Err(new InvalidTicketDataError('noteIds')); // never says which one
    const copied = thread.filter((message) => seenByCustomer(message) || move.noteIds.has(message.id));

    const { intake, topicId } = destination.unwrap();
    const number = TicketNumber.of(intake.prefix, await this.deps.numbers.next(intake.prefix));
    if (number.isErr()) return number;
    const copyIds = copied.map(() => ctx.nextId());
    const [fromNoteId, toNoteId] = [ctx.nextId(), ctx.nextId()];
    const opened = Ticket.openMovedFrom(
      origin,
      {
        number: number.unwrap(),
        productId: move.productId,
        ownerTeamId: intake.ownerTeamId, // the level-1 team the destination has now (ADR-0025)
        statusId: intake.statusId,
        workflowVersion: intake.workflowVersion,
        topicId,
        firstMessageId: copyIds[0] ?? toNoteId,
        messageCount: copied.length + 1, // and the note of the reason
        fromNoteId,
        toNoteId,
        customFields: await inheritedValuesOf(this.deps.customFields, origin, move.productId),
      },
      ctx,
    );
    if (opened.isErr()) return opened;
    const moved = opened.unwrap();
    await this.deps.sla.start(moved, ctx); // its own clocks, from the move, with the destination's SLA (ADR-0058 §8)

    const copiedMessages = await copyMessagesInto(this.deps.attachments, copied, { ticketId: moved.id, ids: copyIds }, ctx);
    if (copiedMessages.isErr()) return copiedMessages;
    const { messages: copies, files: fileCopies, toCopy: files } = copiedMessages.unwrap();
    const toNote = Message.moveReasonNote({ id: toNoteId, ticketId: moved.id, agentId, body: move.reason }, ctx);
    if (toNote.isErr()) return toNote;
    const fromNote = Message.moveReasonNote({ id: fromNoteId, ticketId: origin.id, agentId, body: move.reason }, ctx);
    if (fromNote.isErr()) return fromNote;

    const state = origin.ticketState;
    const counted = origin.acceptMessage(state.type === TicketStateType.PRODUCT ? state.statusCategory : undefined, ctx); // the note of the reason, before the discard
    if (counted.isErr()) return counted;
    const discarded = origin.markMovedTo(moved.id, ctx);
    if (discarded.isErr()) return discarded;
    await this.deps.sla.keep(origin, ctx); // ADR-0059 §4: a discarded ticket's clocks pause

    const savedMoved = await tickets.save(moved);
    if (savedMoved.isErr()) return savedMoved; // the key of the move refused it: the caller reads the winner in a new transaction
    const savedOrigin = await tickets.save(origin);
    if (savedOrigin.isErr()) return savedOrigin;
    for (const message of [...copies, toNote.unwrap(), fromNote.unwrap()]) {
      const saved = await messages.save(message);
      if (saved.isErr()) return saved;
    }
    for (const file of fileCopies) await this.deps.attachments.add(file);
    const conversation = await this.deps.conversations.findByTicket(origin.id);
    if (conversation.isSome()) {
      const saved = await this.deps.conversations.save(conversation.unwrap().copyFor(moved.id));
      if (saved.isErr()) return saved;
    }
    if (files.length > 0) await this.deps.scheduler.schedule(copyMovedAttachmentsTaskOf({ fromTicketId: origin.id, toTicketId: moved.id, copies: files }, ctx.now));
    return Ok({ fromTicketId: origin.id, ticketId: moved.id, number: moved.number, created: true });
  }

  /** §9: the origin was moved before. To the same product, that ticket is the answer and nothing is written; to another, it is out of the work. */
  private async earlierMove(origin: Ticket, productId: string): Promise<Result<MoveTicketToProductResult, TicketNotMovableError> | undefined> {
    const info = origin.discardInfo();
    if (info?.reason !== DiscardReason.MOVED || info.movedToTicketId === undefined) return undefined;
    const found = await this.deps.tickets.findById(info.movedToTicketId);
    if (found.isNone()) return Err(new TicketNotMovableError('DISCARDED')); // one unit of work wrote both: only a broken store loses it, and it is out of the work
    const moved = found.unwrap();
    return moved.productId === productId ? Ok({ fromTicketId: origin.id, ticketId: moved.id, number: moved.number, created: false }) : Err(new TicketNotMovableError('DISCARDED'));
  }

  private async destinationOf(move: CheckedMove): Promise<Result<Destination, ProductNotFoundError | ProductNotAcceptingTicketsError | TopicNotAvailableError>> {
    if (!(await this.deps.products.exists(move.productId))) return Err(new ProductNotFoundError(move.productId));
    const intake = await this.deps.intake.intakeFor(move.productId);
    if (intake.isNone()) return Err(new ProductNotAcceptingTicketsError());
    if (move.topicId !== undefined && !(await this.deps.topics.isActiveTopicOf(move.productId, move.topicId))) return Err(new TopicNotAvailableError());
    return Ok({ intake: intake.unwrap(), topicId: move.topicId ?? null });
  }

  /** §2: what the ticket alone does not know, asked in the transaction of the move. */
  private async blockerOf(origin: Ticket, productId: string, thread: readonly Message[]): Promise<'OPEN_ESCALATIONS' | 'REPLY_PENDING' | 'DESTINATION_HAS_NO_MAILBOX' | undefined> {
    if (await this.deps.escalations.hasOpenEscalations(origin.id)) return 'OPEN_ESCALATIONS';
    if (thread.some(isReplyOnItsWay) || (await this.deps.commonReplies.hasPreparingReplyFor(origin.id))) return 'REPLY_PENDING';
    if (origin.source === TicketSource.EMAIL && !(await this.deps.mailboxes.hasConnectedMailbox(productId))) return 'DESTINATION_HAS_NO_MAILBOX';
    return undefined;
  }
}

/** The input on its own: the destination and the topic are ids, the reason 1 to 2000 characters, the notes at most 50 ids (each named once). Nothing is echoed. */
function checkCommand(command: MoveTicketToProductCommand): Result<CheckedMove, InvalidTicketDataError> {
  const productId = canonicalUuid(command.productId);
  if (productId === undefined) return Err(new InvalidTicketDataError('productId'));
  const topicId = command.topicId === undefined ? undefined : canonicalUuid(command.topicId);
  if (command.topicId !== undefined && topicId === undefined) return Err(new InvalidTicketDataError('topicId'));
  if (command.reason.trim() === '' || characterCount(command.reason) > MAX_MOVE_REASON) return Err(new InvalidTicketDataError('reason'));
  const raw = command.noteIds ?? [];
  if (raw.length > MAX_MOVED_NOTES) return Err(new InvalidTicketDataError('noteIds'));
  const noteIds = raw.map(canonicalUuid);
  if (noteIds.some((id) => id === undefined)) return Err(new InvalidTicketDataError('noteIds'));
  return Ok({ productId, reason: command.reason, topicId, noteIds: new Set(noteIds as string[]) });
}

/**
 * ADR-0118 §11, Q10: the custom field values of `origin` the new ticket of a move or a split to `productId` keeps (`inheritedCustomFieldValues`). The destination's
 * catalog is read only when the origin has values, and the origin's only for a value written before phase 3 (no type) or an option value (its field's source).
 */
export async function inheritedValuesOf(directory: CustomFieldFormDirectory, origin: Ticket, productId: string): Promise<TicketCustomFieldValue[]> {
  const values = origin.customFields;
  if (values.length === 0) return [];
  const to = await directory.catalogOf(productId);
  const needsOrigin = values.some((v) => v.type === undefined || v.type === 'SELECT' || v.type === 'MULTI_SELECT'); // the type, or an option field's source
  const from = needsOrigin && origin.productId !== null ? await directory.catalogOf(origin.productId) : [];
  return inheritedCustomFieldValues({ values, from, to });
}

/**
 * ADR-0116 §13: a ticket that entered through a product group goes only to a product that is a member of THAT group now (not of any group of its product); one
 * that did not enter through a group goes anywhere, as before. A split into another product asks the same.
 */
export async function isInTicketGroup(groups: TicketGroupMembershipDirectory, ticket: Ticket, productId: string): Promise<boolean> {
  const entry = ticket.entry;
  return entry === null || groups.isMember(entry.groupId, productId);
}

/** Only the refusal of the key of a move is retried, and a stale write when the caller named no version of its own. */
function lostTheRace(result: Result<unknown, MoveTicketToProductError>, command: MoveTicketToProductCommand): boolean {
  if (result.isOk()) return false;
  const error = result.unwrapErr();
  return (error instanceof TicketAlreadyExistsError && error.reason === 'MOVE') || (error instanceof ConcurrencyError && command.expectedVersion === undefined);
}

/** What the customer saw of the thread (golden rules 2 and 4): the PUBLIC messages that are not replies, and the replies that left. */
const seenByCustomer = (message: Message): boolean => message.visibility === MessageVisibility.PUBLIC && (message.deliveryStatus === undefined || message.deliveryStatus === DeliveryStatus.SENT);

/** A public reply that is still leaving: it would leave from a discarded ticket, and its effects would land there (golden rule 4). */
const isReplyOnItsWay = (message: Message): boolean => message.visibility === MessageVisibility.PUBLIC && (message.deliveryStatus === DeliveryStatus.SCHEDULED || message.deliveryStatus === DeliveryStatus.SENDING);

/** A note the agent may carry: INTERNAL and written by an agent (not a rule's, ADR-0085). */
const isAgentNote = (message: Message): boolean => message.visibility === MessageVisibility.INTERNAL && message.toSnapshot().author.type === 'AGENT';
