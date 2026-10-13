import type { EscalationState } from '../../domain/escalation.js';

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
}

export interface EscalationQueuePage {
  readonly teamId: string;
  readonly states: readonly EscalationState[];
  readonly limit: number;
  /** The id of the last row of the previous page; rows are newest first by id (UUIDv7, the order of opening). */
  readonly after: string | undefined;
}

/** The escalations whose CURRENT leg is at a team (its queue), newest first. The store is asked for `limit + 1` rows so that one more means a next page. */
export interface EscalationQueueReader {
  page(query: EscalationQueuePage): Promise<EscalationQueueRow[]>;
}
