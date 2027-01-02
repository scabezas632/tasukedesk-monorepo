import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { SystemContext } from './system-context.js';
import { cleanSubject, excerptOf, isPastInstant } from './ticket-fields.js';
import { copyCustomFieldValues, customFieldChangesBetween } from './ticket-custom-fields.js';
import type { CustomFieldChange, TicketCustomFieldValue } from './ticket-custom-fields.js';
import { importedPayload, importedTicket, movedTicketInput, newTicket, newTicketInTriage, openedPayload } from './ticket-opening.js';
import type { ImportTicketInput, MovedTicketInput, OpenInTriageInput, OpenTicketInput } from './ticket-opening.js';
import { copySystemContext, copyTicketSnapshot, isResolved, isSolved } from './ticket-snapshot.js';
import type { TicketEscalationWindow, TicketSnapshot } from './ticket-snapshot.js';
import { SLA_AT_RISK, SLA_BREACHED, TICKET_ASSIGNED, TICKET_BULLETIN_CHANGED, TICKET_COMPANY_CHANGED, TICKET_CUSTOM_FIELDS_CHANGED, TICKET_DISCARDED, TICKET_ESCALATION_WINDOW_OPENED, TICKET_IMPORTED, TICKET_MOVED_TO_PRODUCT, TICKET_OPENED, TICKET_PRIORITY_CHANGED, TICKET_REOPENED, TICKET_RESTORED, TICKET_SATISFACTION_SURVEY_SUPPRESSED, TICKET_STATUS_CHANGED, TICKET_SUBJECT_CHANGED, TICKET_TAGS_CHANGED, TICKET_TOPIC_CHANGED, TICKET_TRIAGED, TICKET_UNASSIGNED, TICKET_WORKFLOW_VERSION_CHANGED } from './ticket.events.js';
import { followHoldPause, keepTicketSla, noteTicketSlaNotice, pauseForCustomerReply, rescheduleTicketSla, retargetTicketSla, startTicketSla, suspendFirstResponse, suspendTicketSla } from './ticket-sla-clocks.js';
import type { HoldPauseOutcome } from './ticket-sla-clocks.js';
import { copyTicketSla, SlaNoticeKind } from './ticket-sla.js';
import type { SlaNotice, SlaStatusHistory, TicketSlaSnapshot, TicketSlaTerms } from './ticket-sla.js';
import { DiscardReason, isDiscardRequestReason, isTicketPriority, TicketStateType } from './ticket-vocabulary.js';
import type { ImportSystem, ProductPlace, StatusMove, TicketOrigin, TicketSource, TicketState } from './ticket-vocabulary.js';
import { TicketNotInTriageError } from './triage.errors.js';
import { InvalidTicketDataError, TicketNotDiscardableError, TicketNotModifiableError, TicketNotMovableError, TicketNotReopenableError, TicketNotRestorableError, TicketTagLimitReachedError } from './ticketing.errors.js';
import type { TicketField } from './ticketing.errors.js';

/* What the rest of the code knows of a ticket comes from here, whatever file of the domain keeps it. */
export { cleanExternalId, cleanSubject, customerSubjectOf, excerptOf, importedExternalId, importedSourceOf } from './ticket-fields.js';
export type { ImportedSource } from './ticket-fields.js';
export type { ImportTicketInput, MovedTicketInput, OpenInTriageInput, OpenTicketInput } from './ticket-opening.js';
export type { HoldPauseOutcome } from './ticket-sla-clocks.js';
export type { TicketContactSnapshot, TicketSnapshot } from './ticket-snapshot.js';
export type { StatusMove } from './ticket-vocabulary.js';
export { SLA_AT_RISK, SLA_BREACHED, TICKET_MOVED_TO_PRODUCT, TICKET_STATUS_CHANGED, TICKET_TRIAGED } from './ticket.events.js';

/** ADR-0116 §8: the group and the alias a ticket entered through, with the label it stored; the three always together. */
export interface TicketEntry {
  readonly groupId: string;
  readonly aliasId: string;
  readonly aliasLabel: string;
}

/** How many tags a ticket keeps (ADR-0091 §2). */
export const MAX_TAGS_PER_TICKET = 50;

/** What a change of tags asks (ADR-0091 §2): the tags to add and the tags to remove, so that two agents tagging at once never undo each other. */
export interface TicketTagsChange {
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

/** What a change of tags did: the tags that entered and the ones that left, both empty when it changed nothing. */
export interface TicketTagsChanged {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** Where a ticket in triage goes when it is classified (ADR-0018): the product, its level-1 team (ADR-0025), its default NEW status and its current workflow version. */
export interface TriageTarget {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly statusId: string;
  readonly workflowVersion: number;
}

/** What a ticket remembers of being discarded (ADR-0024): why, when, and the place it was in, which restoring it needs. */
export interface DiscardInfo {
  readonly reason: DiscardReason;
  readonly discardedAt: Date;
  /** The place it had in its product, or `null` when it was discarded from triage (ADR-0018): it had none. */
  readonly previous: ProductPlace | null;
  /** ADR-0095 §3, §5: the ticket it became in another product, for a ticket discarded as `MOVED`; absent for every other discard. */
  readonly movedToTicketId?: string;
}

/**
 * What a new pass of the import brings for a ticket it imported before (ADR-0078 §2, §10): the status its source state maps to now, the priority and subject
 * the source has now, when the source last changed its status, and how many comments it added since (with the instant of the newest).
 */
export interface ImportRefreshInput {
  readonly status: StatusMove;
  readonly priority: string;
  readonly subject: string | null;
  readonly statusChangedAt: Date;
  readonly addedMessages: number;
  readonly lastMessageAt: Date;
}

/**
 * What became of a notice the scheduler asked for (`noteSlaNotice`): `SENT` recorded its event; `SUPPRESSED` handled it without one (an at-risk notice of a
 * clock that already breached); `NOT_DUE` is a task that ran early (the clock moved while it ran), due at `dueAt`; `NONE` is a stale task (the clock is not
 * running, the notice was handled, or the ticket has no clocks).
 */
export type SlaNoticeOutcome = { readonly outcome: 'SENT' } | { readonly outcome: 'SUPPRESSED' } | { readonly outcome: 'NOT_DUE'; readonly dueAt: Date } | { readonly outcome: 'NONE' };

/** ADR-0024: a discarded ticket can be restored for 30 days. */
export const RESTORE_WINDOW_DAYS = 30;
const RESTORE_WINDOW_MS = RESTORE_WINDOW_DAYS * 86_400_000;

const invalid = (field: TicketField): Result<never, InvalidTicketDataError> => Err(new InvalidTicketDataError(field));


/**
 * The customer-facing case (docs/03). The help desk owns it (`ownerTeamId`, ADR-0025), it runs on one version of its product's
 * workflow, and its status (with its category), assignee and counters are all it keeps: messages are their own aggregate in their own
 * collection, and the ticket only counts them. It is opened, counts messages, is assigned, moves between statuses (the use case
 * evaluates the conditions and validators of the workflow), is discarded and restored (ADR-0024). A ticket in triage (`PENDING_TRIAGE`, ADR-0018) takes
 * internal notes, is discarded by the triage team or classified into a product (`triage`).
 *
 * Rules that span aggregates are the use cases' (the assignee belongs to the owner team; the topic belongs to the product).
 * The ticket does not know status categories: the caller reads the category of its status and hands it in where it matters.
 */
export class Ticket extends AggregateRoot<string> {
  private constructor(private state: TicketSnapshot) {
    super(state.id, state.version);
  }

  static open(input: OpenTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    const opened = newTicket(input, ctx);
    if (opened.isErr()) return opened;
    const ticket = new Ticket(opened.unwrap());
    ticket.recordOpened(input, ctx);
    if (ticket.state.bulletinId !== null) ticket.recordBulletinChange(input.productId, null, ctx); // every link is told by its own event, the one a ticket is born with too
    return Ok(ticket);
  }

  /**
   * ADR-0095 §4, §8: the ticket a move opens in the destination for the case of `from`. Like a split's, it is a new ticket of the destination (its number, owner,
   * default NEW status, current workflow version, no assignee, no tags), with the origin `MOVE`; unlike a split's, it carries the case over: the same contact,
   * company and customer snapshot, the same source (an e-mail ticket is still answered by e-mail), the priority (fixed, not the product's), the subject the
   * help desk works with and the one it was opened with, the excerpt, and the group, alias and label it entered through (ADR-0116 §13). Never the topic of the origin (another product's catalog) nor its external id (the key
   * of intake stays the origin's). It stays linked to the bulletin of the origin, which may bring tickets of several products (ADR-0173 §5). It starts with
   * `messageCount` messages, created now, and no first response: a copied reply is no delivery (golden rule 4).
   * It records `ticket-opened`, `ticket-bulletin-changed` when the origin was linked to one, and then `ticket-moved-to-product`. Whether `from` may move, and the
   * copies themselves, are the use case's.
   */
  static openMovedFrom(from: Ticket, input: MovedTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    const source = from.state;
    const moved = movedTicketInput(source, input);
    if (moved.isErr()) return moved;
    const opened = Ticket.open(moved.unwrap(), ctx);
    if (opened.isErr()) return opened;
    const ticket = opened.unwrap();
    ticket.state = { ...ticket.state, subject: source.subject, originalSubject: source.originalSubject, excerpt: source.excerpt, messageCount: input.messageCount };
    const payload = { fromTicketId: from.id, toTicketId: ticket.id, fromProductId: source.productId, toProductId: input.productId, fromNoteId: input.fromNoteId, toNoteId: input.toNoteId };
    ticket.record(eventOf(TICKET_MOVED_TO_PRODUCT, { type: 'Ticket', id: ticket.id, productId: input.productId }, payload, ctx));
    return Ok(ticket);
  }

  /**
   * A ticket in triage (ADR-0018): only e-mail lands here (ADR-0048 §3: the default mailbox, or recipients of several products); widget and API requests without
   * a product are refused, never triaged. It has the reserved `TRI` number for good, no product, no owner team and the system state `PENDING_TRIAGE`. Its only
   * possible origin is the ticket of an inactive product the e-mail answers (ADR-0115 §4), which it keeps once it is classified.
   */
  static openInTriage(input: OpenInTriageInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    const opened = newTicketInTriage(input, ctx);
    if (opened.isErr()) return opened;
    const ticket = new Ticket(opened.unwrap());
    ticket.recordOpened(input, ctx);
    return Ok(ticket);
  }

  /**
   * A ticket brought from another help desk with its history (ADR-0078 §2): created at its own instant, in the status its source state maps to (by category,
   * golden rule 5), on the workflow version in force, with source `EMAIL` (its replies leave by e-mail), `importedFrom` and its namespaced source number as
   * `externalId`. It records `ticketing.ticket-imported` and
   * never `ticket-opened`, so nothing that reacts to a new ticket runs: no acknowledgement, no SLA clocks (§6: they are not retroactive), no Slack thread and no
   * notice. A ticket imported SOLVED or CLOSED starts the retention of its attachments at the import (§8), not at its historic date. It brings no escalation
   * (golden rule 6). Whether the product, team, status and assignee exist and fit is the use case's to check.
   */
  static import(input: ImportTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    const imported = importedTicket(input, ctx);
    if (imported.isErr()) return imported;
    const ticket = new Ticket(imported.unwrap());
    ticket.record(eventOf(TICKET_IMPORTED, { type: 'Ticket', id: ticket.id, productId: input.productId }, importedPayload(ticket.state, input), ctx));
    return Ok(ticket);
  }

  static fromSnapshot(snapshot: TicketSnapshot): Ticket {
    return new Ticket(copyTicketSnapshot(snapshot));
  }

  /** ADR-0191 §4: the data of its person was erased, so only its figures are left. */
  get erased(): boolean {
    return this.state.erasedAt instanceof Date;
  }

  /** ADR-0191 §5: nobody uses it while it is. */
  get frozen(): boolean {
    return this.state.frozenAt instanceof Date;
  }

  /** ADR-0191 §5: what is opened from it repeats what it says, and is frozen when it ends too. */
  get freezesAtEnd(): boolean {
    return this.state.freezesAtEnd === true;
  }

  /** ADR-0116 §8: the group and the alias the ticket entered through, with the label it stored; `null` for a ticket that did not enter through a group. */
  get entry(): TicketEntry | null {
    const { groupId, aliasId, aliasLabel } = this.state;
    return groupId === null || aliasId === null || aliasLabel === null ? null : { groupId, aliasId, aliasLabel };
  }

  /** ADR-0118 §8: the page the ticket was opened from and the customer's technical data; `null` for a ticket without them. Agents only. */
  get systemContext(): SystemContext | null {
    return copySystemContext(this.state.systemContext);
  }

  /** ADR-0118 §3: the custom field values of the ticket, as a copy. */
  get customFields(): TicketCustomFieldValue[] {
    return copyCustomFieldValues(this.state.customFields);
  }

  /** ADR-0173 §5: the bulletin of Shirase the ticket is linked to, or `null`. */
  get bulletinId(): string | null {
    return this.state.bulletinId;
  }

  /** The help desk an imported ticket came from (ADR-0078 §2); `undefined` for every other ticket. */
  get importedFrom(): ImportSystem | undefined {
    return this.state.importedFrom;
  }

  /** Where the ticket came from (docs/03); `INTERNAL` for an internal request opened from another ticket (ADR-0110 §2). */
  get source(): TicketSource {
    return this.state.source;
  }

  /** `{PREFIX}-{sequence}`: for people, never a reference between aggregates. */
  get number(): string {
    return this.state.number;
  }

  get productId(): string | null {
    return this.state.productId;
  }

  get ownerTeamId(): string | null {
    return this.state.ownerTeamId;
  }

  get contactId(): string {
    return this.state.contactId;
  }

  /** The company in the snapshot of the customer (ADR-0041: it follows a link made from the ticket); `null` without one. Its SLA policy depends on it (ADR-0060). */
  get companyId(): string | null {
    return this.state.contact.companyId;
  }

  get assigneeId(): string | null {
    return this.state.assigneeId;
  }

  get ticketState(): TicketState {
    return { ...this.state.state };
  }

  /** The ticket this one continues or was split from (ADR-0035), as a copy; `null` for a ticket opened by a request of its own. */
  get origin(): TicketOrigin | null {
    return this.state.origin === null ? null : { ...this.state.origin };
  }

  /**
   * A new pass of the import over a ticket it brought before (ADR-0078 §2): the source's status (with its date of change), priority and subject, and the
   * comments it added since. The ticket stays on the workflow version it was pinned to. It records no event: the source changed, nobody here did, so nothing
   * that reacts to a change of status, priority or subject runs (no notice, no SLA, no Slack). The retention of its attachments follows the status as in any
   * move (§8). `false` when nothing changed. A CLOSED ticket is immutable and a discarded one takes nothing. Whether the ticket was answered here since (then
   * it is not refreshed at all) and whether the status is the product's are the use case's to check.
   */
  refreshImport(input: ImportRefreshInput, ctx: DomainContext): Result<boolean, InvalidTicketDataError | TicketNotModifiableError> {
    if (this.state.importedFrom === undefined) return invalid('importedFrom');
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotModifiableError(sealed));
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type !== TicketStateType.PRODUCT) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    if (!isCanonicalUuid(input.status.statusId)) return invalid('statusId');
    if (!isStatusCategory(input.status.statusCategory)) return invalid('statusCategory');
    if (!isTicketPriority(input.priority)) return invalid('priority');
    let subject: string | null = null;
    if (input.subject !== null) {
      const cleaned = cleanSubject(input.subject);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    if (!Number.isSafeInteger(input.addedMessages) || input.addedMessages < 0) return invalid('messageCount');
    const { createdAt } = this.state;
    if (!isPastInstant(input.statusChangedAt, ctx.now) || input.statusChangedAt < createdAt) return invalid('statusChangedAt');
    if (!isPastInstant(input.lastMessageAt, ctx.now) || input.lastMessageAt < createdAt) return invalid('lastMessageAt');

    const moved = current.statusId !== input.status.statusId;
    if (!moved && input.priority === this.state.priority && subject === this.state.subject && input.addedMessages === 0) return Ok(false);
    let { state, statusChangedAt, retentionStartsAt, solvedAt, lastMessageAt } = this.state;
    if (moved) {
      state = { type: TicketStateType.PRODUCT, statusId: input.status.statusId, statusCategory: input.status.statusCategory, workflowVersion: current.workflowVersion };
      statusChangedAt = new Date(input.statusChangedAt);
      retentionStartsAt = isResolved(state) ? (isResolved(current) ? (retentionStartsAt ?? ctx.now) : ctx.now) : null;
      solvedAt = isSolved(state) ? (isSolved(current) ? (solvedAt ?? statusChangedAt) : statusChangedAt) : null;
    }
    if (input.lastMessageAt > lastMessageAt) lastMessageAt = new Date(input.lastMessageAt);
    this.state = { ...this.state, state, statusChangedAt, retentionStartsAt, solvedAt, lastMessageAt, priority: input.priority, subject, messageCount: this.state.messageCount + input.addedMessages };
    this.freezeIfEnded(ctx);
    return Ok(true);
  }

  /**
   * ADR-0072 §8 (decision D1): a stored body was rewritten because a file it named expired. The excerpt follows it when it came from that body, whichever message
   * that was; true when it changed. The search and `customerSubjectOf` read it, so the name must leave it too. No event: no fact of the ticket changed.
   */
  excerptFollows(before: string, after: string): boolean {
    const excerpt = excerptOf(after);
    if (this.state.excerpt !== excerptOf(before) || this.state.excerpt === excerpt) return false;
    this.state = { ...this.state, excerpt };
    return true;
  }

  /**
   * One more message, of either visibility, arrives (docs/03: `messageCount`, `lastMessageAt`). A CLOSED ticket is immutable
   * and a DISCARDED one takes nothing (ADR-0024). A SOLVED ticket does take it and stays SOLVED: moving it back to work is a
   * transition, which comes with the workflow evaluation of the next slice.
   *
   * `category` is the category of the ticket's status, read by the caller; a product ticket is always in a status, so asking
   * without one is a bug of the caller, not an outcome.
   */
  acceptMessage(category: StatusCategory | undefined, ctx: DomainContext): Result<void, TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    this.state = { ...this.state, messageCount: this.state.messageCount + 1, lastMessageAt: ctx.now };
    return Ok(undefined);
  }

  /**
   * Whether the help desk may write to the customer now (ADR-0008): not on a CLOSED ticket (immutable), a DISCARDED one (ADR-0024) or one in triage, which
   * has no owner team yet (ADR-0018). It changes nothing: a reply that is only scheduled is no activity of the ticket; its effects come with `ReplyDelivered`.
   */
  ensureRepliable(category: StatusCategory | undefined): Result<void, TicketNotModifiableError> {
    if (this.state.state.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    const blocked = this.blockedBy(category);
    return blocked === undefined ? Ok(undefined) : Err(new TicketNotModifiableError(blocked));
  }

  /**
   * The effects of a reply that reached the customer (golden rule 4, run by the consumer of `ReplyDelivered`): the first response of the SLA, kept once
   * (ADR-0008: measured at the real delivery), one more message and the last activity, which never moves backwards. A CLOSED or DISCARDED ticket is not
   * touched (`false`): it is immutable, and the reply that left before it closed already says it all. No event: the reply announced its delivery.
   */
  replyDelivered(deliveredAt: Date, category: StatusCategory | undefined): boolean {
    if (this.state.state.type === TicketStateType.PENDING_TRIAGE || this.erased || this.endedBy(category) !== undefined) return false; // one that is frozen counts it: the customer has it
    const lastMessageAt = deliveredAt > this.state.lastMessageAt ? new Date(deliveredAt) : this.state.lastMessageAt;
    this.state = { ...this.state, firstResponseAt: this.state.firstResponseAt ?? new Date(deliveredAt), lastMessageAt, messageCount: this.state.messageCount + 1 };
    return true;
  }

  /**
   * Puts the agent on the ticket. Idempotent: the assignee it already has changes nothing and records nothing. Whether the agent is an active agent of the
   * ticket's product (ADR-0063 §3) is the use case's to check: agents live in another context.
   */
  assign(agentId: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (!isCanonicalUuid(agentId)) return invalid('assigneeId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.ownerTeamId === null || this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to be assigned from
    const from = this.state.assigneeId;
    if (from === agentId) return Ok(undefined);
    this.state = { ...this.state, assigneeId: agentId };
    this.record(
      eventOf(TICKET_ASSIGNED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: agentId }, ctx),
    );
    return Ok(undefined);
  }

  /**
   * Leaves the ticket without an assignee (ADR-0063 §3). The rules of `assign`: a CLOSED ticket is immutable and a DISCARDED one takes nothing. Idempotent: a
   * ticket without an assignee changes nothing and records nothing. The event names who had it, by id.
   * The system takes it from who left the organization even while it is frozen (ADR-0191 §5): it would come back with somebody who is not there.
   */
  unassign(category: StatusCategory | undefined, ctx: DomainContext): Result<void, TicketNotModifiableError> {
    const blocked = ctx.actor.type === 'SYSTEM' && !this.erased ? this.endedBy(category) : this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    const from = this.state.assigneeId;
    if (from === null || this.state.productId === null) return Ok(undefined); // a ticket in triage has no assignee
    this.state = { ...this.state, assigneeId: null };
    this.record(eventOf(TICKET_UNASSIGNED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from }, ctx));
    return Ok(undefined);
  }

  /**
   * The help desk rewrites what the ticket is about, or clears it with `null` (ADR-0039). The new subject follows the rules of the one the creator sends (`cleanSubject`). A CLOSED
   * ticket is immutable and a DISCARDED one takes nothing, as for a message. Idempotent: the subject it already has changes nothing and records nothing. The event carries the
   * ticket and its product, never a word of the subject. Who may rewrite it is the use case's to decide.
   */
  changeSubject(raw: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    let subject: string | null = null;
    if (raw !== null) {
      const cleaned = cleanSubject(raw);
      if (cleaned === undefined) return invalid('subject');
      subject = cleaned;
    }
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to tell it to
    if (this.state.subject === subject) return Ok(undefined);
    this.state = { ...this.state, subject };
    this.record(eventOf(TICKET_SUBJECT_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId }, ctx));
    return Ok(undefined);
  }

  /**
   * The help desk sets how urgent the ticket is (A7): one of the fixed priorities of ADR-0020. A CLOSED ticket is immutable and a DISCARDED one takes nothing, as for a subject, and a
   * ticket in triage has no product to tell. Idempotent: the priority it already has changes nothing and records nothing. The event carries both priorities (a closed set, not personal
   * data). The `priorityRank` the list sorts by is derived from the priority when the ticket is stored, so it cannot drift. Who may change it is the use case's to decide.
   */
  changePriority(raw: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (!isTicketPriority(raw)) return invalid('priority');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // nobody to tell it to
    const from = this.state.priority;
    if (from === raw) return Ok(undefined);
    this.state = { ...this.state, priority: raw };
    this.record(eventOf(TICKET_PRIORITY_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: raw }, ctx));
    return Ok(undefined);
  }

  /**
   * The topic of the ticket (ADR-0042, docs/04 `ChangeTicketTopic`): any topic of the product's tree, a root or a subtopic. A ticket may open without a topic, but a change never takes
   * it out (product decision, 2026-10-09): anything that is not an id, `null` included, is invalid data. A CLOSED ticket is immutable and a
   * DISCARDED one takes nothing, as for the priority; a ticket in triage has no product to have topics. Idempotent: the topic it already has changes nothing and records nothing. The
   * event carries the two topics by id, never a name (golden rule 7). Whether the topic is an active one of the product, and who may change it, are the use case's.
   */
  changeTopic(topicId: string, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (typeof topicId !== 'string' || !isCanonicalUuid(topicId)) return invalid('topicId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // no product, so no topics
    const from = this.state.topicId;
    if (from === topicId) return Ok(undefined);
    this.state = { ...this.state, topicId };
    this.record(eventOf(TICKET_TOPIC_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: topicId }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0118 §10, §6: whether the ticket takes a change of its custom field values. A CLOSED ticket is immutable and a DISCARDED one takes nothing, as for its topic;
   * a ticket in triage has no product, so no catalog. A SOLVED one does: resolving never asks for the fields, and an agent may still complete them.
   */
  mayChangeCustomFields(category: StatusCategory | undefined): Result<void, TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    return Ok(undefined);
  }

  /**
   * ADR-0118 §3: the ticket keeps `values` (what `applyCustomFieldChanges` answered for the request) and records `ticket-custom-fields-changed` with every field whose
   * value entered, changed or left, by id and key with the value before and after; nothing for the values it already has. Answers the changes. The use case decides
   * who may and validates the values; it never changes the status, the clocks or the conversation (§10). `origin`: the customer answered through the link of a
   * request (ADR-0145 §7), which the event says because whoever has the e-mail may have used it.
   */
  changeCustomFields(values: readonly TicketCustomFieldValue[], category: StatusCategory | undefined, ctx: DomainContext, origin?: 'FIELD_REQUEST'): Result<CustomFieldChange[], TicketNotModifiableError> {
    const allowed = this.mayChangeCustomFields(category);
    if (allowed.isErr()) return allowed;
    const changes = customFieldChangesBetween(this.state.customFields, values);
    if (changes.length === 0) return Ok([]);
    const productId = this.state.productId as string; // checked by mayChangeCustomFields
    this.state = { ...this.state, customFields: copyCustomFieldValues(values) };
    this.record(eventOf(TICKET_CUSTOM_FIELDS_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, changes: changes.map((c) => ({ ...c })), ...(origin === undefined ? {} : { origin }) }, ctx));
    return Ok(changes);
  }

  /**
   * The tags of the ticket (ADR-0091 §2): the ones to add enter after the ones it has, the ones to remove leave, so that two agents tagging at once never undo each other.
   * Tagging is not work: a CLOSED or discarded ticket takes it too, and it never reopens the ticket, moves its status or touches its clocks (product decision, 2026-10-29). A ticket
   * in triage has no product, so no catalog. Ids in their canonical form only, and a tag both added and removed is invalid data. Idempotent: a tag it has, one it does not have to
   * remove and repeated ids change nothing; a change that changes nothing records nothing. More than `MAX_TAGS_PER_TICKET` is refused whole. The event carries the tags by id
   * (golden rule 7). Whether an added tag is an active one of the product, and who may tag, are the use case's.
   */
  changeTags(change: TicketTagsChange, ctx: DomainContext): Result<TicketTagsChanged, InvalidTicketDataError | TicketNotModifiableError | TicketTagLimitReachedError> {
    const isIds = (ids: unknown): ids is readonly string[] => Array.isArray(ids) && ids.every((id) => typeof id === 'string' && isCanonicalUuid(id));
    if (!isIds(change.add) || !isIds(change.remove)) return invalid('tagIds');
    const [add, remove] = [new Set(change.add), new Set(change.remove)];
    if ([...add].some((id) => remove.has(id))) return invalid('tagIds');
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotModifiableError(sealed));
    const productId = this.state.productId;
    if (productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE')); // no product, so no catalog
    const current = this.state.tagIds;
    const removed = current.filter((id) => remove.has(id));
    const added = [...add].filter((id) => !current.includes(id));
    if (added.length === 0 && removed.length === 0) return Ok({ added: [], removed: [] });
    const tagIds = [...current.filter((id) => !remove.has(id)), ...added];
    if (tagIds.length > MAX_TAGS_PER_TICKET) return Err(new TicketTagLimitReachedError(MAX_TAGS_PER_TICKET));
    this.state = { ...this.state, tagIds };
    this.record(eventOf(TICKET_TAGS_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, added, removed }, ctx));
    return Ok({ added: [...added], removed: [...removed] });
  }

  /**
   * ADR-0173 §5: links the ticket to a bulletin of Shirase, in place of the one it had, or to none with `null`. A SOLVED ticket takes it (an incident is often written after its
   * first tickets), a CLOSED or DISCARDED one does not, and one in triage has no help desk to say so; a link is taken away from any of them. It moves no status, clock nor message:
   * a bulletin never answers, closes or changes a ticket. Idempotent: the link it already has changes nothing and records nothing. Whether the bulletin is published, and who may
   * link, are the use case's.
   */
  changeBulletin(bulletinId: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (bulletinId !== null && (typeof bulletinId !== 'string' || !isCanonicalUuid(bulletinId))) return invalid('bulletinId');
    const previous = this.state.bulletinId;
    const productId = this.state.productId;
    if (bulletinId !== null) {
      const blocked = this.blockedBy(category);
      if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
      if (productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    }
    if (previous === bulletinId || productId === null) return Ok(undefined); // a ticket in triage has no link to take away
    this.state = { ...this.state, bulletinId };
    this.recordBulletinChange(productId, previous, ctx);
    return Ok(undefined);
  }

  private recordBulletinChange(productId: string, previousBulletinId: string | null, ctx: DomainContext): void {
    this.record(eventOf(TICKET_BULLETIN_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, bulletinId: this.state.bulletinId, previousBulletinId }, ctx));
  }

  /**
   * The company in the ticket's snapshot of its customer follows a link made from a ticket (ADR-0041, which amends the snapshot rule of ADR-0034 for this one field): an admin linked the
   * customer to a company, or unlinked them with `null`. The name and the address in the snapshot stay as they were when the ticket was opened. A CLOSED ticket is immutable and a DISCARDED
   * one takes nothing, as for a message; a SOLVED one takes it (the admin acts from it and it can be reopened). A ticket in triage takes it too (ADR-0092 §2: a company
   * added by domain; its event has a null product), so the clocks it starts once triaged follow the company. Idempotent: the company it already has changes nothing and
   * records nothing. The event carries the two companies by id, never a name. Whether the actor may link, and the contact itself, are the use case's.
   */
  changeContactCompany(companyId: string | null, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    if (companyId !== null && !isCanonicalUuid(companyId)) return invalid('companyId');
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    const from = this.state.contact.companyId;
    if (from === companyId) return Ok(undefined);
    this.state = { ...this.state, contact: { ...this.state.contact, companyId } };
    this.record(eventOf(TICKET_COMPANY_CHANGED, { type: 'Ticket', id: this.id, productId: this.state.productId }, { ticketId: this.id, productId: this.state.productId, from, to: companyId }, ctx));
    return Ok(undefined);
  }

  /**
   * Moves the ticket to another status of its workflow (docs/03, docs/04). Whether it MAY move (the transition is in the version it
   * runs on, its conditions hold for the actor, its validators pass, the target is not archived) is the use case's to decide: the
   * workflow belongs to another context and the validators ask about other aggregates. What the ticket keeps is what must stay true
   * of itself: a CLOSED ticket is immutable (docs/03), a DISCARDED one or one in triage is in no workflow, the status is an id and
   * its category one of the fixed set. The version of the workflow it runs on does not change when it moves. Idempotent: the status
   * it is in changes nothing and records nothing.
   */
  transitionTo(move: StatusMove, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    return this.frozen && !this.erased ? Err(new TicketNotModifiableError('FROZEN')) : this.moveTo(move, ctx);
  }

  /** What the system moves follows its escalations and its workflow even while it is frozen: it says nothing of the person, and the ticket is right once it is not. */
  private moveTo(move: StatusMove, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    const placed = this.place();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    if (!isCanonicalUuid(move.statusId)) return invalid('statusId');
    if (!isStatusCategory(move.statusCategory)) return invalid('statusCategory');
    if (current.statusId === move.statusId) return Ok(undefined);
    const productId = this.state.productId as string; // a product ticket always has one
    // ADR-0086 §1: only ENTERING SOLVED opens a resolution cycle (`enter` increments it, so it is at least 1); a move within SOLVED names none.
    const entersSolved = move.statusCategory === StatusCategory.SOLVED && current.statusCategory !== StatusCategory.SOLVED;
    this.enter({ type: TicketStateType.PRODUCT, statusId: move.statusId, statusCategory: move.statusCategory, workflowVersion: current.workflowVersion }, ctx);
    this.record(
      eventOf(
        TICKET_STATUS_CHANGED,
        { type: 'Ticket', id: this.id, productId },
        {
          ticketId: this.id,
          productId,
          fromStatusId: current.statusId,
          toStatusId: move.statusId,
          from: current.statusCategory,
          to: move.statusCategory,
          workflowVersion: current.workflowVersion,
          ...(entersSolved ? { resolutionCycle: this.state.resolutionCycle } : {}),
          ...(move.openDependencyTicketIds !== undefined && move.openDependencyTicketIds.length > 0 ? { openDependencyTicketIds: [...move.openDependencyTicketIds] } : {}),
        },
        ctx,
      ),
    );
    return Ok(undefined);
  }

  /**
   * ADR-0142 §1, §4: the ticket takes the version `toVersion` of its product's workflow (the use case chose it: the current one, which the workflow context
   * knows), and moves to `move` when its status has no way out in that version. The assignee, the owner team, the priority and the escalations stay. Only to a
   * HIGHER version: a ticket that already has `toVersion` or more answers `{ versionChanged: false }` and records nothing, so a pass can run again. A CLOSED ticket is
   * immutable, and a discarded one or one in triage is in no workflow (`TicketNotModifiableError`).
   *
   * The move is a transition of the SYSTEM (no edge, condition or validator of the workflow, like the reopening of ADR-0035), recorded as any other change of
   * status, and it carries the NEW version. Never into CLOSED, and into SOLVED only from SOLVED (a pass does not resolve tickets): both are the same refusal,
   * `statusCategory`. Whether a SOLVED destination may take the ticket (`NO_OPEN_ESCALATIONS`, golden rule 6) is the use case's, as for any move.
   */
  adoptWorkflowVersion(adoption: { readonly toVersion: number; readonly migrationId: string; readonly move?: StatusMove }, ctx: DomainContext): Result<{ readonly versionChanged: boolean; readonly statusChanged: boolean }, InvalidTicketDataError | TicketNotModifiableError> {
    const placed = this.place();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    const { toVersion, migrationId, move } = adoption;
    if (!Number.isSafeInteger(toVersion) || toVersion < 1) return invalid('workflowVersion');
    if (!isCanonicalUuid(migrationId)) return invalid('migrationId');
    if (move !== undefined) {
      if (!isCanonicalUuid(move.statusId)) return invalid('statusId');
      if (!isStatusCategory(move.statusCategory) || move.statusCategory === StatusCategory.CLOSED) return invalid('statusCategory');
      if (move.statusCategory === StatusCategory.SOLVED && current.statusCategory !== StatusCategory.SOLVED) return invalid('statusCategory');
    }
    if (toVersion <= current.workflowVersion) return Ok({ versionChanged: false, statusChanged: false });
    const productId = this.state.productId as string; // a product ticket always has one
    // The version first, so that the status change below says the version the ticket has now.
    this.state = { ...this.state, state: { type: TicketStateType.PRODUCT, statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: toVersion } };
    this.record(eventOf(TICKET_WORKFLOW_VERSION_CHANGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, from: current.workflowVersion, to: toVersion, migrationId }, ctx));
    if (move === undefined || move.statusId === current.statusId) return Ok({ versionChanged: true, statusChanged: false });
    this.moveTo(move, ctx).unwrap(); // a product ticket outside CLOSED, a valid id and category: the move cannot be refused
    return Ok({ versionChanged: true, statusChanged: true });
  }

  /** ADR-0086 §4: agents may mark a ticket so it never receives a satisfaction survey while the flag is on. */
  setSatisfactionSurveySuppressed(suppressed: boolean, category: StatusCategory | undefined, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    const blocked = this.blockedBy(category);
    if (blocked !== undefined) return Err(new TicketNotModifiableError(blocked));
    if (this.state.productId === null) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (this.state.satisfactionSurveySuppressed === suppressed) return Ok(undefined);
    const productId = this.state.productId;
    this.state = { ...this.state, satisfactionSurveySuppressed: suppressed };
    this.record(eventOf(TICKET_SATISFACTION_SURVEY_SUPPRESSED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, suppressed }, ctx));
    return Ok(undefined);
  }

  /**
   * A customer wrote on a SOLVED ticket and it goes back to work (ADR-0035): to the OPEN category, in the status the use case chose (the one that
   * holds the REOPEN role of the product). It is a transition of the SYSTEM, so it does not follow an edge of the workflow and no condition or
   * validator applies; the use case gives it the context of that actor. The version of the workflow it runs on, the assignee and the owner team stay.
   * Only a SOLVED ticket reopens (a CLOSED one is immutable: it gets a follow-up instead, a DISCARDED one or one in triage is in no workflow), and
   * `messageId` is the customer message that caused it, which the event names and nothing of its text.
   */
  reopen(into: StatusMove, causedBy: { readonly messageId: string }, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotReopenableError> {
    const placed = this.placeInWorkflow();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    if (current.statusCategory !== StatusCategory.SOLVED) return Err(new TicketNotReopenableError('NOT_SOLVED'));
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (into.statusCategory !== StatusCategory.OPEN) return invalid('statusCategory');
    if (!isCanonicalUuid(causedBy.messageId)) return invalid('messageId');
    const productId = this.state.productId as string; // a product ticket always has one
    this.enter({ type: TicketStateType.PRODUCT, statusId: into.statusId, statusCategory: StatusCategory.OPEN, workflowVersion: current.workflowVersion }, ctx);
    this.record(
      eventOf(
        TICKET_REOPENED,
        { type: 'Ticket', id: this.id, productId },
        {
          ticketId: this.id,
          productId,
          fromStatusId: current.statusId,
          toStatusId: into.statusId,
          from: StatusCategory.SOLVED,
          to: StatusCategory.OPEN,
          workflowVersion: current.workflowVersion,
          messageId: causedBy.messageId,
          resolutionCycle: this.state.resolutionCycle,
        },
        ctx,
      ),
    );
    return Ok(undefined);
  }

  /**
   * A reply reached the customer (P18, run on `ReplyDelivered`, golden rule 4): the ticket now waits for them, in the WAITING_CUSTOMER status the use
   * case chose. Only a ticket the help desk was working (NEW or OPEN) moves; one the agent parked elsewhere (ON_HOLD), already waiting, SOLVED, CLOSED,
   * DISCARDED or in triage stays where it is (`false`). Like the reopening, a transition of the SYSTEM: no edge, condition or validator of the workflow,
   * and the target can never be SOLVED (golden rule 6). Recorded as any other change of status.
   *
   * The effects run after the delivery (dispatcher lag, a redelivery, a retry), so the reply must still be the last word: a ticket whose customer wrote
   * after `deliveredAt` (`customerWroteSince`, read from the messages by the use case) or whose status changed after it stays where it is (`false`).
   * A change at the very instant of the delivery came first: the reply answered it.
   */
  awaitCustomer(into: StatusMove, delivery: { readonly deliveredAt: Date; readonly customerWroteSince: boolean }, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    const newer = delivery.customerWroteSince || this.state.statusChangedAt > delivery.deliveredAt;
    return this.moveAsSystem(into, StatusCategory.WAITING_CUSTOMER, newer ? [] : [StatusCategory.NEW, StatusCategory.OPEN], ctx);
  }

  /**
   * The customer wrote on a ticket that waited for them (P18): it goes back to work, in the OPEN status the use case chose (the one with the REOPEN
   * role). Only from WAITING_CUSTOMER: a SOLVED ticket is reopened instead (`reopen`, ADR-0035) and a ticket the agent parked in ON_HOLD stays parked
   * (`false`). A transition of the SYSTEM, recorded as any other change of status.
   */
  resumeForCustomer(into: StatusMove, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    return this.moveAsSystem(into, StatusCategory.OPEN, [StatusCategory.WAITING_CUSTOMER], ctx);
  }

  /**
   * The escalation window of the ticket opened or closed (ADR-0055 §5): it goes to the status the use case chose by its sync role (INTERNAL_REVIEW when the
   * window opens; PENDING_COMMUNICATION or REOPEN when it closes). A transition of the SYSTEM, like the reopening of ADR-0035: no edge, condition or validator
   * of the workflow, recorded as any other change of status. It never leads to SOLVED (golden rule 6) nor CLOSED. A ticket that is SOLVED, CLOSED, discarded
   * or in triage, or already in that status, stays where it is (`false`): none of them can be in an escalation window.
   */
  moveForEscalations(into: StatusMove, ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (!isStatusCategory(into.statusCategory) || into.statusCategory === StatusCategory.SOLVED || into.statusCategory === StatusCategory.CLOSED) return invalid('statusCategory');
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT || current.statusCategory === StatusCategory.SOLVED || current.statusCategory === StatusCategory.CLOSED || current.statusId === into.statusId) return Ok(false);
    this.moveTo(into, ctx).unwrap(); // a product ticket outside CLOSED, a valid id and category: the move cannot be refused
    return Ok(true);
  }

  /** ADR-0125 §2: the escalation window the ticket tracks, `null` when none is. */
  get escalationWindow(): TicketEscalationWindow | null {
    return this.state.escalationWindow ?? null;
  }

  /**
   * ADR-0125 §2: the escalation window stays (or becomes) open, remembering whether an item of it ended resolved (`resolved`: the item that just closed did). Once
   * remembered it stays until the window closes. Ticketing's memory only: no event, and the status is the use case's (`moveForEscalations`).
   */
  keepEscalationWindowOpen(resolved: boolean): void {
    this.state = { ...this.state, escalationWindow: { anyResolved: (this.state.escalationWindow?.anyResolved ?? false) || resolved } };
  }

  /** ADR-0125 §2: the last item of the escalation window closed: nothing of it is remembered. */
  closeEscalationWindow(): void {
    this.state = { ...this.state, escalationWindow: null };
  }

  /**
   * ADR-0053 §4, ADR-0085 §1 («una derivación se creó»): the ticket went from no open escalation to at least one, opened by the escalation `windowKey`. Announced
   * once per window, whether or not the ticket moved, so that the rules of that event run once per window of each ticket. A ticket without a product has none.
   */
  openEscalationWindow(windowKey: string, ctx: DomainContext): void {
    if (!isCanonicalUuid(windowKey)) throw new Error('An escalation window is opened by an escalation id'); // the escalations context gives one: a bug of ours
    if (this.state.productId === null) return;
    const { productId } = this.state;
    this.record(eventOf(TICKET_ESCALATION_WINDOW_OPENED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, escalationId: windowKey }, ctx));
  }

  /**
   * Where the ticket is in its workflow: the status, its category and the version it runs on. A ticket that is not in one (DISCARDED,
   * or in triage) or that is CLOSED (immutable, docs/03) is not modifiable and answers why. The use case that moves a ticket asks it
   * first, because the workflow it evaluates is the one of this version and from this status.
   */
  placeInWorkflow(): Result<ProductPlace, TicketNotModifiableError> {
    return this.frozen && !this.erased ? Err(new TicketNotModifiableError('FROZEN')) : this.place();
  }

  private place(): Result<ProductPlace, TicketNotModifiableError> {
    if (this.erased) return Err(new TicketNotModifiableError('ERASED'));
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    return Ok({ statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion });
  }

  /**
   * Classifies a ticket in triage (ADR-0018, `TriageTicket`): it gets its product, the product's level-1 team as its owner for good (ADR-0025), and the product's
   * default NEW status on the CURRENT version of its workflow, all chosen by the use case (the product is another context's). Its `TRI-` number stays (the customer
   * may have seen it), and so do its priority, its messages and its creation instant: the SLA of the product counts from there, the time in triage included. The
   * event carries ids only. A ticket discarded from triage is out of the queue, and one that has a product already is not in triage.
   */
  triage(target: TriageTarget, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError | TicketNotInTriageError> {
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type !== TicketStateType.PENDING_TRIAGE) return Err(new TicketNotInTriageError());
    if (this.frozen) return Err(new TicketNotModifiableError('FROZEN'));
    if (!isCanonicalUuid(target.productId)) return invalid('productId');
    if (!isCanonicalUuid(target.ownerTeamId)) return invalid('ownerTeamId');
    if (!isCanonicalUuid(target.statusId)) return invalid('statusId');
    if (!Number.isSafeInteger(target.workflowVersion) || target.workflowVersion < 1) return invalid('workflowVersion');
    const { productId, ownerTeamId, statusId, workflowVersion } = target;
    this.state = { ...this.state, productId, ownerTeamId };
    this.enter({ type: TicketStateType.PRODUCT, statusId, statusCategory: StatusCategory.NEW, workflowVersion }, ctx);
    this.record(eventOf(TICKET_TRIAGED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, ownerTeamId, statusId, workflowVersion }, ctx));
    return Ok(undefined);
  }

  /**
   * Takes the ticket out of every workflow, for a reason (ADR-0024). Allowed for a product ticket whose status is of category NEW:
   * the category, never the name of the status. That nobody has answered it publicly (and who may discard it) are not the ticket's
   * to know: they come from the messages and from the roles, so the use case checks them. It is never deleted: it keeps why, when
   * and where it was, and the customer is not told. A ticket in triage is discarded by the triage team (ADR-0018): it had no place in a
   * product, so it keeps `null` as the place it came from.
   */
  discard(reason: string, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotDiscardableError> {
    if (!isDiscardRequestReason(reason)) return invalid('reason'); // MOVED is markMovedTo's alone (ADR-0095 §3)
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotDiscardableError('ALREADY_DISCARDED'));
    if (this.frozen) return Err(new TicketNotDiscardableError('FROZEN'));
    if (current.type === TicketStateType.PRODUCT && current.statusCategory !== StatusCategory.NEW) return Err(new TicketNotDiscardableError('NOT_NEW'));
    const previous = current.type === TicketStateType.PRODUCT ? { statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion } : null;
    const { productId } = this.state; // null for a ticket in triage
    this.enter({ type: TicketStateType.DISCARDED, reason, discardedAt: ctx.now, previous }, ctx);
    this.record(eventOf(TICKET_DISCARDED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, reason, previousStatusId: previous === null ? null : previous.statusId }, ctx));
    return Ok(undefined);
  }

  /**
   * ADR-0095 §2: whether the ticket is open work that can move to another product (a status of category NEW, OPEN, WAITING_CUSTOMER or ON_HOLD). It changes
   * nothing, so the use case asks it before it spends a number; `markMovedTo` asks it again.
   */
  movable(): Result<void, TicketNotMovableError> {
    if (this.frozen) return Err(new TicketNotMovableError('FROZEN'));
    const current = this.state.state;
    if (current.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotMovableError('PENDING_TRIAGE'));
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotMovableError('DISCARDED'));
    if (current.statusCategory === StatusCategory.SOLVED || current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotMovableError(current.statusCategory));
    return Ok(undefined);
  }

  /**
   * ADR-0095 §2, §3: the ticket was moved to another product, where `movedToTicketId` opened for the same case. It is discarded as `MOVED` from any status of
   * open work (category NEW, OPEN, WAITING_CUSTOMER or ON_HOLD: unlike a discard, a move loses nothing, the conversation goes on in the new ticket) and
   * remembers the new ticket, the one link from it to that one. Everything else is the usual discard: the same event, the place it was in, its number,
   * messages and assignee, and clocks that pause (ADR-0059 §4) once the use case keeps them. Who may move it, and whether it can (its escalations, its
   * pending replies, the destination), are the use case's to check.
   */
  markMovedTo(movedToTicketId: string, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotMovableError> {
    const movable = this.movable();
    if (movable.isErr()) return movable;
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT) return Err(new TicketNotMovableError('DISCARDED')); // `movable` refused the others; narrows the type
    if (!isCanonicalUuid(movedToTicketId) || movedToTicketId === this.id) return invalid('movedToTicketId');
    const previous = { statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion };
    const productId = this.state.productId as string; // a ticket in a status is a product ticket
    this.enter({ type: TicketStateType.DISCARDED, reason: DiscardReason.MOVED, discardedAt: ctx.now, previous, movedToTicketId }, ctx);
    this.record(eventOf(TICKET_DISCARDED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, reason: DiscardReason.MOVED, previousStatusId: previous.statusId }, ctx));
    return Ok(undefined);
  }

  /**
   * Gives a discarded ticket back to the workflow, in the place it is given, within 30 days of the discard (ADR-0024: the window is
   * measured from the discard; exactly 30 days is still inside). The place is the status it had, or the product's default NEW status
   * when that one was archived since: which one is the use case's to say, because the catalog is another context's. It must be a
   * NEW status: a restored ticket is a ticket nobody has worked on. Nothing else changes: its number, its messages and its
   * creation instant (so the SLA still counts from the creation) stay.
   */
  restore(place: ProductPlace, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotRestorableError> {
    const restorable = this.restorable(ctx);
    if (restorable.isErr()) return restorable;
    if (!isCanonicalUuid(place.statusId)) return invalid('statusId');
    if (place.statusCategory !== StatusCategory.NEW) return invalid('statusCategory');
    if (!Number.isSafeInteger(place.workflowVersion) || place.workflowVersion < 1) return invalid('workflowVersion');
    const productId = this.state.productId as string; // a discarded ticket was a product ticket
    this.enter({ type: TicketStateType.PRODUCT, statusId: place.statusId, statusCategory: place.statusCategory, workflowVersion: place.workflowVersion }, ctx);
    this.record(eventOf(TICKET_RESTORED, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, statusId: place.statusId, workflowVersion: place.workflowVersion }, ctx));
    return Ok(undefined);
  }

  /**
   * Whether the ticket may be given back to the workflow at `ctx.now`: it is discarded and the 30 days of ADR-0024 have not passed. These are
   * facts of the ticket alone, so a use case asks them BEFORE it asks the products context where the ticket would go: an expired ticket is
   * expired, whatever its old status or its product have become. Answers where it was discarded from, which is what choosing the place needs.
   */
  restorable(ctx: DomainContext): Result<DiscardInfo & { readonly previous: ProductPlace }, TicketNotRestorableError> {
    const sealed = this.sealed;
    if (sealed !== undefined) return Err(new TicketNotRestorableError(sealed));
    const info = this.discardInfo();
    if (info === undefined) return Err(new TicketNotRestorableError('NOT_DISCARDED'));
    if (info.reason === DiscardReason.MOVED) return Err(new TicketNotRestorableError('MOVED')); // ADR-0095 §3: never two live tickets for one case
    if (info.previous === null) return Err(new TicketNotRestorableError('DISCARDED_FROM_TRIAGE')); // back to triage is ADR-0024's, and not built yet
    if (ctx.now.getTime() - info.discardedAt.getTime() > RESTORE_WINDOW_MS) return Err(new TicketNotRestorableError('WINDOW_EXPIRED'));
    return Ok({ ...info, previous: info.previous });
  }

  /** Why, when and from where the ticket was discarded, as a copy; `undefined` for a ticket that is not discarded. */
  discardInfo(): DiscardInfo | undefined {
    const current = this.state.state;
    if (current.type !== TicketStateType.DISCARDED) return undefined;
    return {
      reason: current.reason,
      discardedAt: new Date(current.discardedAt),
      previous: current.previous === null ? null : { ...current.previous },
      ...(current.movedToTicketId === undefined ? {} : { movedToTicketId: current.movedToTicketId }),
    };
  }

  /** The customer's SLA clocks (ADR-0058), as a copy; `null` when the ticket has none. */
  get slaClocks(): TicketSlaSnapshot | null {
    return copyTicketSla(this.state.sla);
  }

  /**
   * The ticket entered a product whose SLA is on (ADR-0058 §8: at its creation, or when it is classified out of triage): its clocks start (`startTicketSla`).
   * Whether the product's SLA is on is the caller's to know. A ticket that has clocks already, or is not in a product's workflow, gets none (`false`): a
   * ticket created before its product's SLA was turned on never gets one, because the clocks only start when a ticket enters a product.
   */
  startSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): boolean {
    if (this.state.sla !== null || this.state.state.type !== TicketStateType.PRODUCT) return false;
    this.state = { ...this.state, sla: startTicketSla(this.state, terms, ctx.now) };
    return true;
  }

  /**
   * Brings the clocks in line with the ticket at `ctx.now` (`keepTicketSla`). Every use case that changes what the clocks depend on calls it before it saves the
   * ticket, so they change in the ticket's own unit of work. Nothing for a ticket without clocks.
   */
  keepSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): void {
    this.changeSla((sla) => keepTicketSla(sla, this.state, terms, ctx.now));
  }

  /** ADR-0058 §8: the product's SLA is on or off now. Off suspends the clocks; on lifts it. `false` when nothing changes or the ticket has no clocks. */
  followSlaSwitch(enabled: boolean): boolean {
    return this.changeSla((sla) => suspendTicketSla(sla, !enabled));
  }

  /**
   * ADR-0135 §3: the product measures the first response now, or stopped. Off suspends the first-response clock alone; on lifts it. `false` when nothing changes,
   * or the ticket has no first-response clock (it never had one: it entered the product while it was not measured).
   */
  followFirstResponseSwitch(measured: boolean): boolean {
    return this.changeSla((sla) => suspendFirstResponse(sla, !measured));
  }

  /** ADR-0168: the product's `pauseOnHold` changed and this OPEN ticket does not follow it yet (`followHoldPause`). Nothing for a ticket without clocks. */
  followHoldPause(terms: TicketSlaTerms, history: SlaStatusHistory, ctx: DomainContext): HoldPauseOutcome {
    const { sla } = this.state;
    if (sla === null) return 'UNCHANGED';
    const followed = followHoldPause(sla, this.state, terms, history, ctx.now);
    this.state = { ...this.state, sla: followed.sla };
    return followed.outcome;
  }

  /**
   * ADR-0059 §2: the priority changed, an explicit act of an agent: both clocks take the targets in force NOW for the new priority. A clock already met (a first
   * response, the resolution of a SOLVED ticket) keeps its target. `terms` are those of the policy the ticket's company has now (ADR-0060).
   */
  recalculateSlaTargets(terms: TicketSlaTerms, ctx: DomainContext): void {
    this.changeSla((sla) => retargetTicketSla(sla, this.state, terms, false, ctx.now));
  }

  /**
   * ADR-0060 §5: the company of the ticket changed (ADR-0041), so its clocks take `terms`, the policy of the new company (the default one without company), for
   * the current priority. Unlike a priority change, the stopped resolution of a SOLVED ticket takes the new target too (§8.9).
   */
  retargetSlaForCompany(terms: TicketSlaTerms, ctx: DomainContext): void {
    this.changeSla((sla) => retargetTicketSla(sla, this.state, terms, true, ctx.now));
  }

  /** ADR-0059 §3: the product's calendar changed (`rescheduleTicketSla`). Idempotent: `false` when no clock was running since before the change. */
  rescheduleSlaClocks(terms: TicketSlaTerms, ctx: DomainContext): boolean {
    return this.changeSla((sla) => rescheduleTicketSla(sla, terms, ctx.now));
  }

  /**
   * ADR-0058 §3 (D11): a reply marked «Esperar respuesta del cliente» reached the customer while the ticket was escalated, so its clocks pause until the
   * customer writes or the escalation window closes; its status does not change. Whether it was escalated is the caller's to know (another context). `false`
   * for a ticket without clocks. The clocks follow on the next `keepSlaClocks`.
   */
  pauseSlaUntilCustomerWrites(): boolean {
    this.changeSla((sla) => pauseForCustomerReply(sla, true));
    return this.state.sla !== null;
  }

  /** The customer wrote, or the escalation window closed (ADR-0058 §3): the pause of a marked reply ends. `false` when there was none. */
  endCustomerReplyPause(): boolean {
    return this.changeSla((sla) => pauseForCustomerReply(sla, false));
  }

  /**
   * ADR-0058 §5: the scheduler says a notice of a clock is due (`noteTicketSlaNotice` checks it again). One that has to be told records `ticketing.sla-at-risk` or
   * `ticketing.sla-breached`, which the notifications context turns into notices, with the target of the clock in force when it was due (what the history
   * shows). Nobody is told of a frozen ticket (ADR-0191 §5).
   */
  noteSlaNotice(notice: SlaNotice, terms: TicketSlaTerms, ctx: DomainContext): SlaNoticeOutcome {
    const { sla, productId } = this.state;
    if (this.frozen || sla === null || productId === null) return { outcome: 'NONE' };
    const noted = noteTicketSlaNotice(sla, notice, terms, ctx.now);
    if (noted.outcome === 'NONE' || noted.outcome === 'NOT_DUE') return noted;
    this.state = { ...this.state, sla: noted.sla };
    if (noted.outcome === 'SUPPRESSED') return { outcome: 'SUPPRESSED' };
    const type = notice.kind === SlaNoticeKind.AT_RISK ? SLA_AT_RISK : SLA_BREACHED;
    this.record(eventOf(type, { type: 'Ticket', id: this.id, productId }, { ticketId: this.id, productId, clock: notice.clock, targetMinutes: noted.targetMinutes }, ctx));
    return { outcome: 'SENT' };
  }

  toSnapshot(): TicketSnapshot {
    return copyTicketSnapshot({ ...this.state, version: this.version });
  }

  private recordOpened(input: Pick<OpenTicketInput, 'firstMessageId' | 'originProductId'>, ctx: DomainContext): void {
    this.record(eventOf(TICKET_OPENED, { type: 'Ticket', id: this.id, productId: this.state.productId }, openedPayload(this.state, input), ctx));
  }

  /** Puts on the ticket what `change` makes of its clocks. `false` when it has none, or `change` answers the same ones: nothing changed. */
  private changeSla(change: (sla: TicketSlaSnapshot) => TicketSlaSnapshot): boolean {
    const { sla } = this.state;
    if (sla === null) return false;
    const changed = change(sla);
    if (changed === sla) return false;
    this.state = { ...this.state, sla: changed };
    return true;
  }

  /**
   * The ticket enters `next` at `ctx.now`: every change of state goes through here, so its last change (`statusChangedAt`, P18) and the start of the retention of
   * its attachments (ADR-0072 §6) move with it. The retention starts when the ticket comes into the resolved group (SOLVED, CLOSED, discarded) from outside it,
   * stays when it moves inside the group, and clears when it leaves. A ticket stored in the group without a start (before ADR-0072's migration) starts now.
   * `solvedAt` (ADR-0107 §15) follows the same rule on the SOLVED category alone.
   */
  private enter(next: TicketState, ctx: DomainContext): void {
    const retentionStartsAt = isResolved(next) ? (isResolved(this.state.state) ? (this.state.retentionStartsAt ?? ctx.now) : ctx.now) : null;
    const solvedAt = isSolved(next) ? (isSolved(this.state.state) ? (this.state.solvedAt ?? ctx.now) : ctx.now) : null;
    let resolutionCycle = this.state.resolutionCycle;
    if (next.type === TicketStateType.PRODUCT && next.statusCategory === StatusCategory.SOLVED) {
      const prev = this.state.state;
      if (prev.type === TicketStateType.PRODUCT && prev.statusCategory !== StatusCategory.SOLVED) resolutionCycle += 1;
    }
    this.state = { ...this.state, state: next, statusChangedAt: ctx.now, retentionStartsAt, solvedAt, resolutionCycle };
    this.freezeIfEnded(ctx);
  }

  /** ADR-0191 §5: in the very change that ends it, so that nothing sees it in between. Whatever gives it another state calls it. */
  private freezeIfEnded(ctx: DomainContext): void {
    if (this.freezesAtEnd && isResolved(this.state.state)) this.state = { ...this.state, frozenAt: ctx.now, freezesAtEnd: false };
  }

  /** A move of the system into a status of category `to`, only from the categories `from`; any other ticket stays where it is (`false`). */
  private moveAsSystem(into: StatusMove, to: StatusCategory, from: readonly StatusCategory[], ctx: DomainContext): Result<boolean, InvalidTicketDataError> {
    if (!isCanonicalUuid(into.statusId)) return invalid('statusId');
    if (into.statusCategory !== to) return invalid('statusCategory');
    const current = this.state.state;
    if (current.type !== TicketStateType.PRODUCT || !from.includes(current.statusCategory) || current.statusId === into.statusId) return Ok(false);
    // A product ticket outside CLOSED, a valid id and category: the move cannot be refused, and it records `ticket-status-changed` like any other.
    this.moveTo(into, ctx).unwrap();
    return Ok(true);
  }

  /** Whether nobody may change it, whatever its status: the data of its person are gone, or nobody uses them (ADR-0191 §4, §5). */
  private get sealed(): 'ERASED' | 'FROZEN' | undefined {
    return this.erased ? 'ERASED' : this.frozen ? 'FROZEN' : undefined;
  }

  private blockedBy(category: StatusCategory | undefined): 'CLOSED' | 'DISCARDED' | 'ERASED' | 'FROZEN' | undefined {
    return this.sealed ?? this.endedBy(category);
  }

  /** The state or the status that takes no change. */
  private endedBy(category: StatusCategory | undefined): 'CLOSED' | 'DISCARDED' | undefined {
    const { type } = this.state.state;
    if (type === TicketStateType.DISCARDED) return 'DISCARDED';
    if (type === TicketStateType.PENDING_TRIAGE) return undefined; // no status, so no category
    if (category === undefined) throw new Error('A product ticket needs the category of its status');
    return category === StatusCategory.CLOSED ? 'CLOSED' : undefined;
  }
}

