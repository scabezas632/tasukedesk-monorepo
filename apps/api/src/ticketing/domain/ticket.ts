import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketNumber } from './ticket-number.js';
import { DEFAULT_PRIORITY, isTicketPriority, isTicketSource, TicketStateType } from './ticket-vocabulary.js';
import type { TicketPriority, TicketSource, TicketState } from './ticket-vocabulary.js';
import { InvalidTicketDataError, TicketNotModifiableError } from './ticketing.errors.js';
import type { TicketField } from './ticketing.errors.js';

/**
 * What the ticket remembers of the requester when it is opened (docs/03), so that history does not change when the contact
 * does. PERSONAL DATA: `displayName` and `email` never leave the ticket by an event, a log line or a span (golden rule 7) and a
 * stored ticket keeps them apart under `pii`, where the anonymizer of Phase 4 clears them (ADR-0021, Ley 21.719). The company
 * is an id and stays.
 */
export interface TicketContactSnapshot {
  companyId: string | null;
  displayName: string;
  email: string;
}

export interface TicketSnapshot {
  id: string;
  version: number;
  /** `{PREFIX}-{sequence}`, immutable (ADR-0018). */
  number: string;
  /** Empty only while the ticket is in triage (ADR-0018). */
  productId: string | null;
  /** The level-1 team that owns the customer relationship (ADR-0025); empty only in triage. It never changes. */
  ownerTeamId: string | null;
  assigneeId: string | null;
  state: TicketState;
  priority: TicketPriority;
  topicId: string | null;
  source: TicketSource;
  /** The sender's own id for the request (an API id, a widget submission id), unique per product and source: the key of idempotent intake. */
  externalId: string | null;
  contactId: string;
  contact: TicketContactSnapshot;
  createdAt: Date;
  /** Set when a public agent reply is delivered (Phase 2): never by anything in this context yet. */
  firstResponseAt: Date | null;
  lastMessageAt: Date;
  /** Messages of both visibilities. A customer never sees this number: it would tell them how many internal notes there are. */
  messageCount: number;
}

/** Where a ticket goes when it moves: a status of its product and the category of that status, which the caller read (the aggregate does not know the catalog). */
export interface StatusMove {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
}

/** Where a product ticket is: the status, its category and the workflow version it runs on. */
export interface ProductPlace {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly workflowVersion: number;
}

export interface OpenTicketInput {
  readonly number: TicketNumber;
  readonly productId: string;
  readonly ownerTeamId: string;
  /** The default `NEW` status of the product (ADR-0020). */
  readonly statusId: string;
  /** The version of the product's workflow in force; the ticket runs on it for good (docs/03). */
  readonly workflowVersion: number;
  readonly source: string;
  readonly priority?: string;
  readonly topicId?: string | null;
  readonly externalId?: string | null;
  readonly contactId: string;
  readonly contact: TicketContactSnapshot;
  /** The request that opens a ticket is its first message; the id is known here because the event names it. */
  readonly firstMessageId: string;
}

export const TICKET_OPENED = 'ticketing.ticket-opened';
export const TICKET_ASSIGNED = 'ticketing.ticket-assigned';
export const TICKET_STATUS_CHANGED = 'ticketing.ticket-status-changed';

const MAX_EXTERNAL_ID = 200;
const MAX_NAME = 200;
const MAX_EMAIL = 254;
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/u;

const invalid = (field: TicketField): Result<never, InvalidTicketDataError> => Err(new InvalidTicketDataError(field));

/**
 * The sender's id for a request in the one form a ticket keeps it, or `undefined` when it cannot be an id: trimmed, not empty, at
 * most 200 characters, with no control character and no line or paragraph separator. The key of idempotent intake is looked up
 * with it before a ticket is built, so the use case and `open` agree on what the same id is.
 */
export function cleanExternalId(raw: string): string | undefined {
  const id = raw.trim();
  return id === '' || id.length > MAX_EXTERNAL_ID || CONTROL_OR_SEPARATOR.test(id) ? undefined : id;
}

/**
 * The customer-facing case (docs/03). The help desk owns it (`ownerTeamId`, ADR-0025), it runs on one version of its product's
 * workflow, and its status, assignee and counters are all it keeps: messages are their own aggregate in their own collection,
 * and the ticket only counts them. This slice opens tickets, counts messages and assigns them; moving a ticket between statuses
 * (transitions, with their conditions and validators), triage and discarding come with the next one, so the model of the two system
 * states exists here and no behavior reaches them yet.
 *
 * Rules that span aggregates are the use cases' (the assignee belongs to the owner team; the topic belongs to the product).
 * The ticket does not know status categories: the caller reads the category of its status and hands it in where it matters.
 */
export class Ticket extends AggregateRoot<string> {
  private constructor(private state: TicketSnapshot) {
    super(state.id, state.version);
  }

  static open(input: OpenTicketInput, ctx: DomainContext): Result<Ticket, InvalidTicketDataError> {
    if (input.number.isTriage()) return invalid('number'); // TRI is for tickets that have no product yet
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    if (!isCanonicalUuid(input.ownerTeamId)) return invalid('ownerTeamId');
    if (!isCanonicalUuid(input.statusId)) return invalid('statusId');
    if (!Number.isSafeInteger(input.workflowVersion) || input.workflowVersion < 1) return invalid('workflowVersion');
    if (!isCanonicalUuid(input.contactId)) return invalid('contactId');
    if (!isCanonicalUuid(input.firstMessageId)) return invalid('messageId');
    const topicId = input.topicId ?? null;
    if (topicId !== null && !isCanonicalUuid(topicId)) return invalid('topicId');
    const priority = input.priority ?? DEFAULT_PRIORITY;
    if (!isTicketPriority(priority)) return invalid('priority');
    if (!isTicketSource(input.source)) return invalid('source');
    let externalId: string | null = null;
    if (input.externalId !== undefined && input.externalId !== null) {
      const cleaned = cleanExternalId(input.externalId);
      if (cleaned === undefined) return invalid('externalId');
      externalId = cleaned;
    }
    const { displayName, email, companyId } = input.contact;
    const named = displayName.trim() !== '' && displayName.length <= MAX_NAME;
    const addressed = email.trim() !== '' && email.length <= MAX_EMAIL;
    if (!named || !addressed || (companyId !== null && !isCanonicalUuid(companyId))) return invalid('contact');

    const ticket = new Ticket({
      id: ctx.nextId(),
      version: 0,
      number: input.number.toString(),
      productId: input.productId,
      ownerTeamId: input.ownerTeamId,
      assigneeId: null,
      // The default status of a product is a `NEW` status by the invariant of its catalog (ADR-0020, ADR-0027).
      state: { type: TicketStateType.PRODUCT, statusId: input.statusId, statusCategory: StatusCategory.NEW, workflowVersion: input.workflowVersion },
      priority,
      topicId,
      source: input.source,
      externalId,
      contactId: input.contactId,
      contact: { companyId, displayName, email },
      createdAt: ctx.now,
      firstResponseAt: null,
      lastMessageAt: ctx.now,
      messageCount: 1,
    });
    ticket.record(
      eventOf(
        TICKET_OPENED,
        { type: 'Ticket', id: ticket.id, productId: input.productId },
        {
          ticketId: ticket.id,
          productId: input.productId,
          ownerTeamId: input.ownerTeamId,
          statusId: input.statusId,
          workflowVersion: input.workflowVersion,
          priority,
          source: input.source,
          contactId: input.contactId,
          topicId,
          messageId: input.firstMessageId,
        },
        ctx,
      ),
    );
    return Ok(ticket);
  }

  static fromSnapshot(snapshot: TicketSnapshot): Ticket {
    return new Ticket(copy(snapshot));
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

  get assigneeId(): string | null {
    return this.state.assigneeId;
  }

  get ticketState(): TicketState {
    return { ...this.state.state };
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
   * Puts the agent on the ticket. Idempotent: the assignee it already has changes nothing and records nothing. Whether the
   * agent belongs to `ownerTeamId` (docs/03: the assignee always does) is the use case's to check: the team is another aggregate.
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
   * Moves the ticket to another status of its workflow (docs/03, docs/04). Whether it MAY move (the transition is in the version it
   * runs on, its conditions hold for the actor, its validators pass, the target is not archived) is the use case's to decide: the
   * workflow belongs to another context and the validators ask about other aggregates. What the ticket keeps is what must stay true
   * of itself: a CLOSED ticket is immutable (docs/03), a DISCARDED one or one in triage is in no workflow, the status is an id and
   * its category one of the fixed set. The version of the workflow it runs on does not change when it moves. Idempotent: the status
   * it is in changes nothing and records nothing.
   */
  transitionTo(move: StatusMove, ctx: DomainContext): Result<void, InvalidTicketDataError | TicketNotModifiableError> {
    const placed = this.placeInWorkflow();
    if (placed.isErr()) return placed;
    const current = placed.unwrap();
    if (!isCanonicalUuid(move.statusId)) return invalid('statusId');
    if (!isStatusCategory(move.statusCategory)) return invalid('statusCategory');
    if (current.statusId === move.statusId) return Ok(undefined);
    const productId = this.state.productId as string; // a product ticket always has one
    this.state = { ...this.state, state: { type: TicketStateType.PRODUCT, statusId: move.statusId, statusCategory: move.statusCategory, workflowVersion: current.workflowVersion } };
    this.record(
      eventOf(
        TICKET_STATUS_CHANGED,
        { type: 'Ticket', id: this.id, productId },
        { ticketId: this.id, productId, fromStatusId: current.statusId, toStatusId: move.statusId, from: current.statusCategory, to: move.statusCategory, workflowVersion: current.workflowVersion },
        ctx,
      ),
    );
    return Ok(undefined);
  }

  /**
   * Where the ticket is in its workflow: the status, its category and the version it runs on. A ticket that is not in one (DISCARDED,
   * or in triage) or that is CLOSED (immutable, docs/03) is not modifiable and answers why. The use case that moves a ticket asks it
   * first, because the workflow it evaluates is the one of this version and from this status.
   */
  placeInWorkflow(): Result<ProductPlace, TicketNotModifiableError> {
    const current = this.state.state;
    if (current.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
    if (current.type === TicketStateType.PENDING_TRIAGE) return Err(new TicketNotModifiableError('PENDING_TRIAGE'));
    if (current.statusCategory === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
    return Ok({ statusId: current.statusId, statusCategory: current.statusCategory, workflowVersion: current.workflowVersion });
  }

  toSnapshot(): TicketSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  private blockedBy(category: StatusCategory | undefined): 'CLOSED' | 'DISCARDED' | undefined {
    const { type } = this.state.state;
    if (type === TicketStateType.DISCARDED) return 'DISCARDED';
    if (type === TicketStateType.PENDING_TRIAGE) return undefined; // no status, so no category
    if (category === undefined) throw new Error('A product ticket needs the category of its status');
    return category === StatusCategory.CLOSED ? 'CLOSED' : undefined;
  }
}

function copy(snapshot: TicketSnapshot): TicketSnapshot {
  return {
    ...snapshot,
    state: { ...snapshot.state },
    contact: { ...snapshot.contact },
    createdAt: new Date(snapshot.createdAt),
    firstResponseAt: snapshot.firstResponseAt === null ? null : new Date(snapshot.firstResponseAt),
    lastMessageAt: new Date(snapshot.lastMessageAt),
  };
}
