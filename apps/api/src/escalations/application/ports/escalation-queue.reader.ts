import type { EscalationState } from '../../domain/escalation.js';
import type { LegSlaSnapshot } from '../../domain/level-sla.js';

/** One row of the queue of a team: ids and facts, never the texts of the escalation (they are read one escalation at a time). */
export interface EscalationQueueRow {
  readonly id: string;
  readonly productId: string;
  readonly ticketIds: readonly string[];
  readonly ownerTeamId: string;
  readonly state: EscalationState;
  readonly teamId: string;
  readonly level: number;
  readonly takerId: string | null;
  readonly redirectCount: number;
  readonly openedAt: Date;
  /** When the current leg started: the opening, or the last redirect. */
  readonly legStartedAt: Date;
  /** The level clocks of the current leg (ADR-0058 §6), `null` when it has none. */
  readonly levelSla: LegSlaSnapshot | null;
  /**
   * ADR-0161 §9: only on a row of a sorted page (`sortedPage`): where the row stands in that order, so the use case builds the cursor from it. Numbers only, never a
   * subject or a name. Never on the wire.
   */
  readonly order?: SortedPosition | undefined;
  /** Where it goes in the queues (`levelSlaDueKeyOf`): the nearest due instant of a running level clock, or `NO_LEVEL_SLA_DUE`. Never on the wire. */
  readonly levelSlaDueKey: Date;
  /** When it closed (`closure.at`), `null` while it is open (ADR-0062 §3). Never the closing text. */
  readonly closedAt: Date | null;
}

/**
 * ADR-0161 §8: the SLA filter of a list or a count: `breached` (a live clock of the current leg past its due instant at `now`, running or paused after it
 * breached) or `atRisk` (a running one with a quarter of its target or less left at `now`, and none breached). Part of the query, in the store, never applied to
 * a page after reading it. Only an open escalation can match, so the closed groups are never read under it.
 */
export interface EscalationSlaFilter {
  readonly kind: 'breached' | 'atRisk';
  readonly now: Date;
}

/** Where a page of a queue ended: the due key and the id of its last row. */
export interface QueuePosition {
  readonly dueKey: Date;
  readonly id: string;
}

/**
 * Whose queue (ADR-0129 §6): the escalations whose CURRENT leg is at one of these teams, or at any team of a product (the scope of a supervisor, who reads every
 * team of it). The use case resolves who reads what before it asks; the reader never decides it.
 */
export type QueueScope = { readonly teamIds: readonly string[] } | { readonly productId: string };

export interface EscalationQueuePage {
  readonly scope: QueueScope;
  /** ADR-0134 §1: only the escalations whose CURRENT leg this agent holds (assigned and not taken yet, or taken); `undefined` for whoever holds them. */
  readonly holderId?: string | undefined;
  /** The OPEN states to read, in the order of the due key. */
  readonly states: readonly EscalationState[];
  readonly limit: number;
  /** Where the previous page ended; rows go by due key (the nearest first), then newest first by id (UUIDv7, the order of opening). */
  readonly after: QueuePosition | undefined;
  /** ADR-0161 §8: only the escalations breached or at risk now. */
  readonly sla?: EscalationSlaFilter | undefined;
}

/** Where a page of a help desk's escalations ended: the group (waiting for information or not), the due key and the id of its last row. */
export interface HelpDeskPagePosition extends QueuePosition {
  readonly awaiting: boolean;
}

export interface HelpDeskEscalationPage {
  /** The OPEN states to read (ADR-0129 §6): the waiting group is `AWAITING_INFORMATION`, the other one `PENDING` and `IN_PROGRESS`. */
  readonly states: readonly EscalationState[];
  /** The help desk teams (`ownerTeamId`) whose escalations are listed. */
  readonly ownerTeamIds: readonly string[];
  /** Only the escalations linked to one of these tickets; `undefined` for every ticket of those teams. */
  readonly ticketIds: readonly string[] | undefined;
  /** Only the escalations this agent opened (ADR-0062 §1, «Derivé yo»); `undefined` for whoever opened them. */
  readonly openedBy: string | undefined;
  readonly limit: number;
  readonly after: HelpDeskPagePosition | undefined;
  /** ADR-0161 §8: only the escalations breached or at risk now. */
  readonly sla?: EscalationSlaFilter | undefined;
}

/** Where a page of closed escalations ended: the closing instant and the id of its last row. */
export interface ClosedPagePosition {
  readonly closedAt: Date;
  readonly id: string;
}

export interface ClosedEscalationPage {
  /** The CLOSED states to read (ADR-0129 §6). */
  readonly states: readonly EscalationState[];
  /** The help desk teams (`ownerTeamId`) whose escalations are listed. */
  readonly ownerTeamIds: readonly string[];
  /** Only the escalations linked to one of these tickets; `undefined` for every ticket of those teams. */
  readonly ticketIds: readonly string[] | undefined;
  /** Only the escalations this agent opened; `undefined` for whoever opened them. */
  readonly openedBy: string | undefined;
  readonly limit: number;
  readonly after: ClosedPagePosition | undefined;
}

export interface ClosedEscalationQueuePage {
  readonly scope: QueueScope;
  /** ADR-0134 §1: only the escalations whose CURRENT leg this agent holds (assigned and not taken yet, or taken); `undefined` for whoever holds them. */
  readonly holderId?: string | undefined;
  /** The CLOSED states to read. */
  readonly states: readonly EscalationState[];
  readonly limit: number;
  readonly after: ClosedPagePosition | undefined;
}

/** What a count asks (ADR-0129 §6): the same filters as the page, for each of `states`, each stopping at `cap`. */
export interface QueueCount {
  readonly scope: QueueScope;
  /** ADR-0134 §1: only the escalations whose CURRENT leg this agent holds (assigned and not taken yet, or taken); `undefined` for whoever holds them. */
  readonly holderId?: string | undefined;
  readonly states: readonly EscalationState[];
  readonly cap: number;
  /** ADR-0161 §8: only the escalations breached or at risk now. */
  readonly sla?: EscalationSlaFilter | undefined;
}

export interface HelpDeskCount {
  readonly ownerTeamIds: readonly string[];
  readonly ticketIds: readonly string[] | undefined;
  readonly openedBy: string | undefined;
  readonly states: readonly EscalationState[];
  readonly cap: number;
  /** ADR-0161 §8: only the escalations breached or at risk now. */
  readonly sla?: EscalationSlaFilter | undefined;
}

/** The count of one state, at most the cap (`count >= cap` says there may be more). */
export interface StateCount {
  readonly state: EscalationState;
  readonly count: number;
}

/**
 * The escalations whose CURRENT leg is at a team (its queue): the nearest due instant of a running level clock first (product decision of 2026-10-16), then
 * newest first; those without one (`NO_LEVEL_SLA_DUE`) last, newest first. The store is asked for `limit + 1` rows so that one more means a next page.
 */
export interface EscalationQueueReader {
  page(query: EscalationQueuePage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0129 §6: the CLOSED escalations at those teams, the most recently closed first, then the newest first by id. `limit + 1` rows, like `page`. The queue
   * with every state reads `page` for the open ones and this one for the closed ones (the use case joins them).
   */
  closedQueuePage(query: ClosedEscalationQueuePage): Promise<EscalationQueueRow[]>;
  /** ADR-0129 §6: how many escalations the queue has in each state, each stopping at the cap, in the order of `states`. Counts only; no row is read. */
  countQueue(query: QueueCount): Promise<StateCount[]>;
  /** ADR-0129 §6: the same for «Mis derivaciones». */
  countHelpDesk(query: HelpDeskCount): Promise<StateCount[]>;
  /**
   * ADR-0056 §5, ADR-0129 §6: the OPEN escalations (of `states`) of the tickets of some help desk teams, those waiting for information first, then the pending and in progress ones; in
   * each group the nearest due instant of a running level clock first, then the oldest first (by id: UUIDv7 is the order of opening), those without one last.
   * `limit + 1` rows, like `page`.
   */
  helpDeskPage(query: HelpDeskEscalationPage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0062 §2, ADR-0129 §6: the CLOSED escalations (`RESOLVED`, `RETURNED`) of the tickets of some help desk teams (those an agent opened, in «Derivé yo»), the
   * most recently closed first, then the newest first by id. `limit + 1` rows, like `page`.
   */
  closedPage(query: ClosedEscalationPage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0161 §9: a page of the list in the order of a column, in one aggregation. `undefined` when the escalation of `after` is no longer in the scope (a `subject`
   * cursor reads its row again, within the same scope): the use case answers a 422 `cursor`.
   */
  sortedPage(query: SortedEscalationPage): Promise<EscalationQueueRow[] | undefined>;
  /** ADR-0161 §9: the distinct teams or holders of the escalations a sorted list reads, to ask their names. */
  sortedParties(query: SortedParties): Promise<readonly string[]>;
}

/** ADR-0161 §5, §9: the columns a list of escalations can be ordered by. */
export const ESCALATION_SORTS = ['priority', 'subject', 'due', 'state', 'team', 'assignee', 'opened'] as const;
export type EscalationSort = (typeof ESCALATION_SORTS)[number];
export type EscalationSortDirection = 'asc' | 'desc';

/** The lifecycle, the order of `state` (ADR-0161 §9): the first one first in `asc`. */
export const ESCALATION_STATE_ORDER: readonly EscalationState[] = ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'];

/**
 * ADR-0161 §9: where a row stands in a sorted list, as numbers: whether it has a value of the order at all (`noValue`: last in BOTH directions), the value (a rank, a
 * position among the names or an instant in milliseconds; `null` without one, and always for `subject`, which is never carried: the store reads it again), the group
 * of the default order of the list and the key inside it (the due key, or minus the closing instant), then the id. Never a subject and never a name.
 */
export interface SortedPosition {
  readonly id: string;
  readonly noValue: boolean;
  readonly value: number | null;
  readonly group: number;
  readonly tie: number;
}

/** What a sorted list reads: the escalations of a team queue (the scope and the holder asked), or of «Mis derivaciones» (the help desk teams, the tickets, the opener). */
export type SortedSource =
  | { readonly kind: 'queue'; readonly scope: QueueScope; readonly holderId: string | undefined }
  | { readonly kind: 'helpDesk'; readonly ownerTeamIds: readonly string[]; readonly ticketIds: readonly string[] | undefined; readonly openedBy: string | undefined };

/**
 * ADR-0161 §9: ONE aggregation over the escalations that pass the scope, the states and the SLA filter, which computes the value of the order and sorts by
 * [no value last, the value in `direction`, the default order of the list], `limit + 1` rows. The names of teams and agents were turned into positions by the
 * use case (`teamOrder`, `holderOrder`: the ids in the order of their names; an id that is not there goes after the named ones).
 */
export interface SortedEscalationPage {
  readonly source: SortedSource;
  /** Open and closed states together: the order is over all of them. */
  readonly states: readonly EscalationState[];
  readonly sla?: EscalationSlaFilter | undefined;
  readonly sort: EscalationSort;
  readonly direction: EscalationSortDirection;
  readonly teamOrder: readonly string[];
  readonly holderOrder: readonly string[];
  readonly limit: number;
  /** Where the previous page ended; for `subject` only its id counts. */
  readonly after: SortedPosition | undefined;
}

/** The ids a sort by name has to name: the teams (of the current leg) or the holders (the `takenBy` of the last leg) of the escalations a sorted list reads. */
export interface SortedParties {
  readonly source: SortedSource;
  readonly states: readonly EscalationState[];
  readonly sla?: EscalationSlaFilter | undefined;
  readonly field: 'team' | 'holder';
}
