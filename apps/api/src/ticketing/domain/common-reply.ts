import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { checkMarkdownBody, inlineReferencesOf, MAX_MARKDOWN_BODY, withoutAttachmentReferences } from '../../shared/kernel/message-body.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isAcceptableBodyWithFiles, isAcceptableMessageBody, MAX_MESSAGE_BODY } from './message.js';
import { CommonReplyCancelNotAllowedError, CommonReplyTicketsRefusedError, InvalidMessageDataError, InvalidMessageMarkdownError } from './ticketing.errors.js';

export const COMMON_REPLY_REQUESTED = 'ticketing.common-reply-requested';

/** ADR-0076 §3: a common reply goes to at most this many tickets, the one it is sent from included. */
export const MAX_COMMON_REPLY_TICKETS = 200;

/**
 * ADR-0076 §3: the tickets a common reply is for: a ticket and its direct relations, the tickets linked to an escalation, or those of the product of `ticketId` linked to a bulletin
 * (ADR-0173 §5).
 */
export type CommonReplyGroup =
  | { readonly kind: 'RELATED'; readonly ticketId: string }
  | { readonly kind: 'ESCALATION'; readonly escalationId: string }
  | { readonly kind: 'BULLETIN'; readonly bulletinId: string; readonly ticketId: string };

/**
 * - `PREPARING`: the fan-out is writing the reply of each ticket, held (ADR-0076 §5, decision of 2026-10-21: all replies leave together).
 * - `RELEASED`: every ticket was processed and the prepared replies share `sendAt`, the end of the one undo window.
 * - `CANCELLED`: the author undid it; nothing more is prepared, and every prepared reply is cancelled unless it had already left.
 * - `FAILED`: the hold of a prepared reply expired before the release (every run of the fan-out died, decision of 2026-10-21): nothing more is prepared and
 *   every prepared reply is cancelled, never sent alone, so the agent can send it again.
 */
export const CommonReplyStatus = { PREPARING: 'PREPARING', RELEASED: 'RELEASED', CANCELLED: 'CANCELLED', FAILED: 'FAILED' } as const;
export type CommonReplyStatus = (typeof CommonReplyStatus)[keyof typeof CommonReplyStatus];

/**
 * What became of one ticket (ADR-0076 §4): not processed yet; its reply written (held, then released); left out with the code of the error that refused it
 * (a closed set of error codes, never text); cancelled by the undo or the failure (with the reply it cancelled, if one was written). Once withdrawn, what
 * the reply written had become: SENT (it left before), FAILED (its delivery failed for good) or MISSING (it is gone from the store).
 */
export type CommonReplyTicketResult =
  | { readonly status: 'PENDING' }
  | { readonly status: 'PREPARED'; readonly messageId: string }
  | { readonly status: 'SKIPPED'; readonly code: string }
  | { readonly status: 'CANCELLED'; readonly messageId: string | null }
  | { readonly status: 'SENT'; readonly messageId: string }
  | { readonly status: 'FAILED'; readonly messageId: string }
  | { readonly status: 'MISSING'; readonly messageId: string };

/** What the withdrawal of one prepared reply found. */
export type CommonReplySettlement = 'CANCELLED' | 'SENT' | 'FAILED' | 'MISSING';

export interface CommonReplyTicket {
  readonly ticketId: string;
  /** The ids of this ticket's copies of the files, in the order of `attachmentIds` (ADR-0076 §4: each ticket gets files of its own). Fixed at the request. */
  readonly attachmentIds: readonly string[];
  readonly result: CommonReplyTicketResult;
}

export interface CommonReplySnapshot {
  id: string;
  version: number;
  /** The product of every ticket of the group (one product, ADR-0076 §3), whose undo window the send takes. */
  productId: string;
  /** The help desk that owns the tickets: the only team that reads it. */
  ownerTeamId: string;
  group: CommonReplyGroup;
  /** The ticket the author uploaded the files to (the origin ticket of the group). */
  sourceTicketId: string;
  authorId: string;
  /** PERSONAL DATA: what the agent wrote. It reaches the replies only, never an event, a log line or a task (golden rule 7). PUBLIC (golden rule 2). */
  body: string;
  /**
   * ADR-0087 §1-§3: `MARKDOWN` of the closed subset for what an agent writes now, checked at the request (its `attachment:` references name files of
   * `attachmentIds`); `PLAIN` for a record stored before the format, sent as it was written. Each ticket's reply takes this format.
   */
  bodyFormat: MessageBodyFormat;
  /** The author's pending uploads on `sourceTicketId`, copied to each ticket. */
  attachmentIds: string[];
  tickets: CommonReplyTicket[];
  status: CommonReplyStatus;
  /** When every prepared reply leaves (once released): the end of preparation plus the product's undo window. */
  sendAt: Date | null;
  requestedAt: Date;
  releasedAt: Date | null;
  cancelledAt: Date | null;
  /** When the hold of a prepared reply expired before the release (FAILED). */
  failedAt: Date | null;
}

/** A snapshot as the store may hold it: a record stored before ADR-0087 has no `bodyFormat` (it is `PLAIN`, never migrated). */
export type StoredCommonReplySnapshot = Omit<CommonReplySnapshot, 'bodyFormat'> & { bodyFormat?: MessageBodyFormat | undefined };

export interface CommonReplyRequest {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly group: CommonReplyGroup;
  readonly sourceTicketId: string;
  readonly authorId: string;
  readonly body: string;
  /** `PLAIN` when not given (the format before ADR-0087); what an agent writes through the API is `MARKDOWN`. */
  readonly bodyFormat?: MessageBodyFormat;
  readonly attachmentIds: readonly string[];
  /** The chosen tickets, in the order the reply goes to them. */
  readonly ticketIds: readonly string[];
}

const copyOf = (s: StoredCommonReplySnapshot): CommonReplySnapshot => ({
  ...s,
  bodyFormat: s.bodyFormat ?? 'PLAIN', // ADR-0087 §1: a record stored before the format is plain text
  group: { ...s.group },
  attachmentIds: [...s.attachmentIds],
  tickets: s.tickets.map((ticket) => ({ ticketId: ticket.ticketId, attachmentIds: [...ticket.attachmentIds], result: { ...ticket.result } })),
  sendAt: s.sendAt === null ? null : new Date(s.sendAt),
  requestedAt: new Date(s.requestedAt),
  releasedAt: s.releasedAt === null ? null : new Date(s.releasedAt),
  cancelledAt: s.cancelledAt === null ? null : new Date(s.cancelledAt),
  failedAt: s.failedAt === null ? null : new Date(s.failedAt),
});

/**
 * A common reply (ADR-0076 §4-5): written once by an agent of the help desk and sent as one `ReplyToCustomer` per chosen ticket by a scheduler task, never by
 * itself (golden rule 1). It records the result of every ticket in the unit of work of that ticket's reply, so a run that starts again passes the processed
 * tickets by and no customer gets two replies. Whether the author may send it, and which tickets the group holds, are the use case's: the tickets are other
 * aggregates. The event carries ids and a count only (golden rule 7).
 */
export class CommonReply extends AggregateRoot<string> {
  private constructor(private state: CommonReplySnapshot) {
    super(state.id, state.version);
  }

  static request(input: CommonReplyRequest, ctx: DomainContext): Result<CommonReply, CommonReplyTicketsRefusedError | InvalidMessageDataError | InvalidMessageMarkdownError> {
    const ticketIds = [...input.ticketIds];
    if (ticketIds.length === 0) return Err(new CommonReplyTicketsRefusedError('EMPTY'));
    if (ticketIds.length > MAX_COMMON_REPLY_TICKETS) return Err(new CommonReplyTicketsRefusedError('TOO_MANY'));
    if (new Set(ticketIds).size !== ticketIds.length) return Err(new CommonReplyTicketsRefusedError('DUPLICATE'));
    const bodyFormat = input.bodyFormat ?? 'PLAIN';
    const limit = bodyFormat === 'MARKDOWN' ? MAX_MARKDOWN_BODY : MAX_MESSAGE_BODY; // ADR-0087 §1: measured on the stored markdown
    const acceptable = input.attachmentIds.length > 0 ? isAcceptableBodyWithFiles(input.body, limit) : isAcceptableMessageBody(input.body, limit);
    if (!acceptable) return Err(new InvalidMessageDataError('body'));
    if (bodyFormat === 'MARKDOWN') {
      // ADR-0087 §2: of the subset, and every `attachment:` reference one of the files it carries; checked now, never first when a ticket's reply is written
      const checked = checkMarkdownBody(input.body, input.attachmentIds);
      if (checked.isErr()) return Err(new InvalidMessageMarkdownError(checked.unwrapErr()));
    }
    const reply = new CommonReply({
      id: ctx.nextId(),
      version: 0,
      productId: input.productId,
      ownerTeamId: input.ownerTeamId,
      group: { ...input.group },
      sourceTicketId: input.sourceTicketId,
      authorId: input.authorId,
      body: input.body,
      bodyFormat,
      attachmentIds: [...input.attachmentIds],
      tickets: ticketIds.map((ticketId) => ({ ticketId, attachmentIds: input.attachmentIds.map(() => ctx.nextId()), result: { status: 'PENDING' } })),
      status: CommonReplyStatus.PREPARING,
      sendAt: null,
      requestedAt: ctx.now,
      releasedAt: null,
      cancelledAt: null,
      failedAt: null,
    });
    const payload = { commonReplyId: reply.id, productId: input.productId, ticketCount: ticketIds.length };
    reply.record(eventOf(COMMON_REPLY_REQUESTED, { type: 'CommonReply', id: reply.id, productId: input.productId }, payload, ctx));
    return Ok(reply);
  }

  static fromSnapshot(snapshot: StoredCommonReplySnapshot): CommonReply {
    return new CommonReply(copyOf(snapshot));
  }

  get status(): CommonReplyStatus {
    return this.state.status;
  }

  get isCancelled(): boolean {
    return this.state.status === CommonReplyStatus.CANCELLED;
  }

  /** Undone or failed: no reply of it may leave any more, and each prepared one is withdrawn and settled. */
  get isWithdrawn(): boolean {
    return this.state.status === CommonReplyStatus.CANCELLED || this.state.status === CommonReplyStatus.FAILED;
  }

  get authorId(): string {
    return this.state.authorId;
  }

  get ownerTeamId(): string {
    return this.state.ownerTeamId;
  }

  get productId(): string {
    return this.state.productId;
  }

  get body(): string {
    return this.state.body;
  }

  get bodyFormat(): MessageBodyFormat {
    return this.state.bodyFormat;
  }

  /** The files the body shows inline (none for a PLAIN body), each once: whether each is an image a browser draws is the use case's to check (it needs the rows). */
  get inlineImageIds(): readonly string[] {
    return inlineReferencesOf(this.state.body, this.state.bodyFormat).images;
  }

  get sourceTicketId(): string {
    return this.state.sourceTicketId;
  }

  /** The author's uploads the copies are made from. */
  get sourceAttachmentIds(): readonly string[] {
    return [...this.state.attachmentIds];
  }

  /**
   * ADR-0072 §8 (decision D1): the text stops naming a source when it, or any ticket's copy of it, expired. The record outlives its files and names the file by the
   * source, whichever ticket's copy went first: a name the retention deleted on one ticket does not stay here because another ticket's copy still lives. Only the text
   * changes, and no event. `UNREADABLE`: a stored markdown that does not parse, a broken store whose text stays as it is. A PLAIN record has no references.
   */
  forgetFiles(attachmentIds: ReadonlySet<string>): 'CHANGED' | 'UNCHANGED' | 'UNREADABLE' {
    if (this.state.bodyFormat === 'PLAIN') return 'UNCHANGED';
    const { attachmentIds: sources, tickets } = this.state;
    const gone = new Set(sources.filter((source, index) => attachmentIds.has(source) || tickets.some((ticket) => attachmentIds.has(ticket.attachmentIds[index] as string))));
    if (gone.size === 0) return 'UNCHANGED';
    const body = withoutAttachmentReferences(this.state.body, gone);
    if (body === null) return 'UNREADABLE';
    if (body === this.state.body) return 'UNCHANGED';
    this.state.body = body;
    return 'CHANGED';
  }

  ticket(ticketId: string): CommonReplyTicket | undefined {
    const found = this.state.tickets.find((ticket) => ticket.ticketId === ticketId);
    return found === undefined ? undefined : { ...found, attachmentIds: [...found.attachmentIds], result: { ...found.result } };
  }

  /** The tickets not processed yet, in the order chosen. */
  pendingTicketIds(): string[] {
    return this.state.tickets.filter((ticket) => ticket.result.status === 'PENDING').map((ticket) => ticket.ticketId);
  }

  /** The replies written and not settled by an undo: held while preparing, due at `sendAt` once released. */
  preparedReplies(): Array<{ ticketId: string; messageId: string }> {
    return this.state.tickets.flatMap((ticket) => (ticket.result.status === 'PREPARED' ? [{ ticketId: ticket.ticketId, messageId: ticket.result.messageId }] : []));
  }

  /** The reply of `ticketId` was written (held). False, and nothing changes, unless the common reply is preparing and the ticket was not processed. */
  prepare(ticketId: string, messageId: string): boolean {
    return this.processPending(ticketId, { status: 'PREPARED', messageId });
  }

  /** `ticketId` was left out: its reply was refused with `code`. False, and nothing changes, unless preparing and the ticket was not processed. */
  skip(ticketId: string, code: string): boolean {
    return this.processPending(ticketId, { status: 'SKIPPED', code });
  }

  /** Every ticket was processed: the prepared replies leave together at `sendAt`. False while one is pending, or once released or cancelled. */
  release(sendAt: Date, now: Date): boolean {
    if (this.state.status !== CommonReplyStatus.PREPARING || this.pendingTicketIds().length > 0) return false;
    this.state = { ...this.state, status: CommonReplyStatus.RELEASED, sendAt: new Date(sendAt), releasedAt: new Date(now) };
    return true;
  }

  /**
   * The one undo (ADR-0076 §5), the author's only: nothing more is prepared and the tickets not processed are cancelled with no reply. The prepared replies
   * stay PREPARED until `settle` says what their own undo found. Ok(false) when it was cancelled already (idempotent).
   */
  cancel(agentId: string, now: Date): Result<boolean, CommonReplyCancelNotAllowedError> {
    if (agentId !== this.state.authorId) return Err(new CommonReplyCancelNotAllowedError());
    if (this.isWithdrawn) return Ok(false); // undone already, or failed: nothing left to undo
    this.state = { ...this.withdrawn(), status: CommonReplyStatus.CANCELLED, cancelledAt: new Date(now) };
    return Ok(true);
  }

  /**
   * Decision of 2026-10-21: a prepared reply's hold expired and the common reply was never released (every run of the fan-out died). It FAILS: nothing more
   * is prepared, the tickets not processed get no reply, and every prepared reply is withdrawn (`settle`), never sent alone. False unless preparing.
   */
  fail(now: Date): boolean {
    if (this.state.status !== CommonReplyStatus.PREPARING) return false;
    this.state = { ...this.withdrawn(), status: CommonReplyStatus.FAILED, failedAt: new Date(now) };
    return true;
  }

  /** Once withdrawn, what the withdrawal of one prepared reply found (see `CommonReplyTicketResult`). False unless withdrawn and that reply is unsettled. */
  settle(ticketId: string, outcome: CommonReplySettlement): boolean {
    if (!this.isWithdrawn) return false;
    const ticket = this.state.tickets.find((each) => each.ticketId === ticketId);
    if (ticket?.result.status !== 'PREPARED') return false;
    this.replaceResult(ticketId, { status: outcome, messageId: ticket.result.messageId });
    return true;
  }

  toSnapshot(): CommonReplySnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  /** The state with every ticket not processed cancelled with no reply. */
  private withdrawn(): CommonReplySnapshot {
    return { ...this.state, tickets: this.state.tickets.map((ticket) => (ticket.result.status === 'PENDING' ? { ...ticket, result: { status: 'CANCELLED', messageId: null } } : ticket)) };
  }

  private processPending(ticketId: string, result: CommonReplyTicketResult): boolean {
    if (this.state.status !== CommonReplyStatus.PREPARING) return false;
    if (this.state.tickets.find((ticket) => ticket.ticketId === ticketId)?.result.status !== 'PENDING') return false;
    this.replaceResult(ticketId, result);
    return true;
  }

  private replaceResult(ticketId: string, result: CommonReplyTicketResult): void {
    this.state = { ...this.state, tickets: this.state.tickets.map((ticket) => (ticket.ticketId === ticketId ? { ...ticket, result } : ticket)) };
  }
}
