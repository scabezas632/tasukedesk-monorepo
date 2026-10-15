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
}

export interface EscalationQueuePage {
  readonly teamId: string;
  readonly states: readonly EscalationState[];
  readonly limit: number;
  /** The id of the last row of the previous page; rows are newest first by id (UUIDv7, the order of opening). */
  readonly after: string | undefined;
}

/** Where a page of a help desk's escalations ended: the group (waiting for information or not) and the id of its last row. */
export interface HelpDeskPagePosition {
  readonly awaiting: boolean;
  readonly id: string;
}

export interface HelpDeskEscalationPage {
  /** The help desk teams (`ownerTeamId`) whose escalations are listed. */
  readonly ownerTeamIds: readonly string[];
  /** Only the escalations linked to one of these tickets; `undefined` for every ticket of those teams. */
  readonly ticketIds: readonly string[] | undefined;
  readonly limit: number;
  readonly after: HelpDeskPagePosition | undefined;
}

/** The escalations whose CURRENT leg is at a team (its queue), newest first. The store is asked for `limit + 1` rows so that one more means a next page. */
export interface EscalationQueueReader {
  page(query: EscalationQueuePage): Promise<EscalationQueueRow[]>;
  /**
   * ADR-0056 §5: the OPEN escalations of the tickets of some help desk teams, those waiting for information first, then the pending and in progress ones, the
   * oldest first in each group (by id: UUIDv7 is the order of opening). `limit + 1` rows, like `page`.
   */
  helpDeskPage(query: HelpDeskEscalationPage): Promise<EscalationQueueRow[]>;
}
