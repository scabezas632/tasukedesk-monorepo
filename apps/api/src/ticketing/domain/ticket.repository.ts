import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { Ticket } from './ticket.js';
import type { TicketAlreadyExistsError } from './ticketing.errors.js';
import type { TicketSource } from './ticket-vocabulary.js';

/**
 * What makes an intake request the same request (docs/04): the product it came to, the channel and the sender's own id. The
 * product is part of it because two products' backends choose their ids independently: `order-17` of one is not `order-17` of
 * another, and a key shared across products would answer one with the ticket of the other.
 */
export interface ExternalTicketKey {
  readonly productId: string;
  readonly source: TicketSource;
  readonly externalId: string;
}

/** Where a ticket sits in the walk over an agent's tickets: newest first by creation, then by id (`findPositionsAssignedTo`). */
export interface AssignedTicketPosition {
  readonly id: string;
  readonly createdAt: Date;
}

/** Where a ticket sits in the walk of a pass to the current workflow (`findPositionsBelowWorkflowVersion`): lowest version first, then by id. */
export interface WorkflowVersionPosition {
  readonly id: string;
  readonly workflowVersion: number;
}

/** How many tickets of a product are in a status (`countBelowWorkflowVersionByStatus`). */
export interface TicketsInStatus {
  readonly statusId: string;
  readonly count: number;
}

/** Where a ticket sits in the walk over the tickets whose retention started (`findRetentionStartedBefore`): oldest start first, then by id. */
export interface RetentionStartedTicket {
  readonly id: string;
  readonly retentionStartsAt: Date;
}

/** Where a ticket sits in the walk of a rule by time (`findEnteredStatusBefore`): oldest entry into its current status first, then by id. */
export interface StatusEnteredTicket {
  readonly id: string;
  readonly statusChangedAt: Date;
}

/** The tickets a rule by time looks at (ADR-0085 §1): of one product, not closed, in a category (and one status of it) when given, entered before an instant. */
export interface EnteredStatusQuery {
  readonly productId: string;
  readonly enteredBefore: Date;
  readonly statusCategory: StatusCategory | null;
  readonly statusId: string | null;
}

export interface TicketRepository {
  /** Any spelling of a valid id finds the ticket; a value that is not an id is `None`. */
  findById(id: string): Promise<Option<Ticket>>;
  /** The tickets with these ids, in no order, in one read: any spelling of a valid id finds its ticket; unknown ids and values that are not ids are passed by. */
  findByIds(ids: readonly string[]): Promise<readonly Ticket[]>;
  /** The ticket with this number (`IBU-1042`, `TRI-57`), compared exactly: an e-mail names it in our Message-ID or a subaddress (ADR-0048 §4). */
  findByNumber(number: string): Promise<Option<Ticket>>;
  /** The ticket that request opened, compared exactly (the id is the sender's). `None` for a product that is not an id. */
  findByExternalId(key: ExternalTicketKey): Promise<Option<Ticket>>;
  /**
   * The follow-up of a ticket (ADR-0035): the ticket whose origin is a FOLLOW_UP of it. There is at most one, which a unique key guarantees, so a CLOSED
   * ticket and the follow-ups after it are a chain. Any spelling of a valid id finds it; a value that is not an id has none.
   */
  findFollowUpOf(ticketId: string): Promise<Option<Ticket>>;
  /** The ticket an agent split out of that message of that ticket (ADR-0035), if they did: at most one per message, which a unique key guarantees. A value that is not an id has none. */
  findSplitOf(ticketId: string, messageId: string): Promise<Option<Ticket>>;
  /**
   * ADR-0059 §3: up to `limit` ids of the product's tickets with a clock that has been RUNNING since before `before` (a calendar change), in id order: the
   * tickets whose due instants a change of the calendar moves. With `afterId`, only ids after it (a cursor: a ticket that cannot be rebased is passed by,
   * never read again). Ids only; each one is loaded and saved in its own unit of work.
   */
  findIdsWithSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0058 §8: the ids of the product's tickets with clocks that do not follow its SLA switch yet (suspended while it is on, or not suspended while it is
   * off), in id order, at most `limit`, after `afterId`.
   */
  findIdsWithSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0135 §3: the ids of the product's tickets that HAVE a first-response clock and do not follow its first-response switch yet (suspended while it is
   * measured, or not suspended while it is not), in id order, at most `limit`, after `afterId`. A ticket without that clock is never pending.
   */
  findIdsWithFirstResponseSwitchPending(productId: string, measured: boolean, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0168: the ids of the product's OPEN tickets with clocks (NEW, OPEN, WAITING_CUSTOMER or ON_HOLD) that do not follow its `pauseOnHold` value yet, in id
   * order, at most `limit`, after `afterId`. Off, it also answers an ON_HOLD ticket with a clock paused and no marked reply, which a change of the ticket paused
   * while the setting was on without the ticket ever following it.
   */
  findIdsWithHoldPauseSwitchPending(productId: string, pauseOnHold: boolean, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0065 §1: up to `limit` positions of the tickets assigned to the agent that are neither CLOSED nor discarded (the ones a deactivation unassigns), newest
   * first by creation and then by id, after `after` when given (a cursor: a ticket the walk passes by is never read again). A value that is not an id answers
   * nothing. Ids and instants only; each ticket is loaded and saved in its own unit of work.
   */
  findPositionsAssignedTo(agentId: string, limit: number, after?: AssignedTicketPosition): Promise<readonly AssignedTicketPosition[]>;
  /**
   * ADR-0142 §2, §5: up to `limit` positions of the product's tickets in its work (not in triage, not discarded, not CLOSED; SOLVED included) whose version is
   * LOWER than `version`, lowest version first and then by id, after `after` when given (a cursor: a ticket the walk passes by is never read again, and one
   * that took the version leaves the set). A product or a cursor that is not an id answers nothing. Ids and numbers only; each ticket is loaded and saved in its
   * own unit of work.
   */
  findPositionsBelowWorkflowVersion(productId: string, version: number, limit: number, after?: WorkflowVersionPosition): Promise<readonly WorkflowVersionPosition[]>;
  /** ADR-0142 §4: how many tickets of the same set are in each status (the ones a pass reads), the statuses without any left out. A product that is not an id answers nothing. */
  countBelowWorkflowVersionByStatus(productId: string, version: number): Promise<readonly TicketsInStatus[]>;
  /**
   * ADR-0092 §2: up to `limit` ids of the contact's tickets whose snapshot has no company and that are neither CLOSED nor discarded, in every product and in
   * triage, in id order, after `afterId` when given (a cursor: a ticket that takes a company leaves the set, and the next page does not move). A contact or a
   * cursor that is not an id answers nothing. Ids only; each ticket is loaded and saved in its own unit of work.
   */
  findIdsOfContactWithoutCompany(contactId: string, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * ADR-0072 §7: up to `limit` tickets whose retention started strictly before `before` (resolved, closed or discarded) and whose data are not frozen (ADR-0191 §5), oldest start first and then by id,
   * after `after` when given (a cursor: a ticket the walk passes by is never read again). A cursor that is not an id answers nothing. Ids and instants only:
   * the expiry reads their files with `AttachmentRepository.findExpirable`.
   */
  findRetentionStartedBefore(before: Date, limit: number, after?: RetentionStartedTicket): Promise<readonly RetentionStartedTicket[]>;
  /** ADR-0191 §5: every ticket whose data are frozen, in any order. They are the ones of a few people. */
  findFrozenIds(): Promise<readonly string[]>;
  /**
   * ADR-0085 §1, §4: the tickets of a product in its work (not in triage, not discarded, not CLOSED) that entered their current status before
   * `query.enteredBefore`, in the category and status the query names when it does, oldest entry first and then by id, `limit` of them after `after`.
   * Empty for a product or a cursor that is not an id, and for the CLOSED category.
   */
  findEnteredStatusBefore(query: EnteredStatusQuery, limit: number, after?: StatusEnteredTicket): Promise<readonly StatusEnteredTicket[]>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of the same id.
   * `Err(TicketAlreadyExistsError)` when another ticket has the key (the external id of intake, the ticket a follow-up continues, the message a split
   * copies): the unique index decides, so two concurrent writers cannot both succeed. Inside a larger unit of work the duplicate aborts that transaction
   * (MongoDB does not let it continue), so the caller reads the winner in a NEW one (`OpenTicket`, `AddCustomerMessage`, `SplitTicket`).
   */
  save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>>;
}
