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

export interface EscalationQueuePage {
  readonly teamId: string;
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
  /** The help desk teams (`ownerTeamId`) whose escalations are listed. */
  readonly ownerTeamIds: readonly string[];
  /** The agent who opened them. */
  readonly openedBy: string;
  readonly limit: number;
  readonly after: ClosedPagePosition | undefined;
}

/**
 * The escalations whose CURRENT leg is at a team (its queue): the nearest due instant of a running level clock first (product decision of 2026-10-16), then
 * newest first; those without one (`NO_LEVEL_SLA_DUE`) last, newest first. The store is asked for `limit + 1` rows so that one more means a next page.
 */
export interface EscalationQueueReader {
  page(query: EscalationQueuePage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0056 §5: the OPEN escalations of the tickets of some help desk teams, those waiting for information first, then the pending and in progress ones; in
   * each group the nearest due instant of a running level clock first, then the oldest first (by id: UUIDv7 is the order of opening), those without one last.
   * `limit + 1` rows, like `page`.
   */
  helpDeskPage(query: HelpDeskEscalationPage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0062 §2: the CLOSED escalations (`RESOLVED`, `RETURNED`) an agent opened for some help desk teams, the most recently closed first, then the newest
   * first by id. `limit + 1` rows, like `page`.
   */
  closedPage(query: ClosedEscalationPage): Promise<EscalationQueueRow[]>;
}
