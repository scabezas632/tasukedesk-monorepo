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
  /** Where it goes in the queues (`levelSlaDueKeyOf`): the nearest due instant of a running level clock, or `NO_LEVEL_SLA_DUE`. Never on the wire. */
  readonly levelSlaDueKey: Date;
  /** When it closed (`closure.at`), `null` while it is open (ADR-0062 §3). Never the closing text. */
  readonly closedAt: Date | null;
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
}

export interface HelpDeskCount {
  readonly ownerTeamIds: readonly string[];
  readonly ticketIds: readonly string[] | undefined;
  readonly openedBy: string | undefined;
  readonly states: readonly EscalationState[];
  readonly cap: number;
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
}
