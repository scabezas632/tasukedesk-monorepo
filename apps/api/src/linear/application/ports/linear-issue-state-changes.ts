import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../../shared/kernel/result.js';

/** How long a change of an issue's state is remembered: far beyond Linear's retries (1 minute, 1 hour, 6 hours) and the 1-minute replay window. */
export const LINEAR_ISSUE_STATE_CHANGE_RETENTION_SECONDS = 30 * 24 * 60 * 60;

/**
 * What became of one change of an issue's state that Tasuke acted on (ADR-0124 §6), a closed set: applied to the ticket; refused by Tasuke's rules (the ticket
 * stayed, an internal note explains it); or made by a person with no active agent account (nothing changed, the issue got one comment).
 */
export type LinearIssueStateChangeOutcome = 'APPLIED' | 'REFUSED' | 'AUTHOR_UNMAPPED';

/**
 * The key of one change of an issue's state, from signed fields of the delivery only (the `Linear-Delivery` header is not signed, and a replay or a retry
 * carries a new one): the issue, the moment Linear says it was updated, and the new state. When Linear sent no update time, the state it moved FROM takes
 * its place, so a replay still finds the record; the cost is that the same move between the same two states of that issue is acted on once per retention
 * window, which never acts twice on one change.
 */
export const linearIssueStateChangeKey = (issueId: string, updatedAt: string | null, previousStateId: string | null, stateId: string): string =>
  `${issueId}|${updatedAt ?? `from:${previousStateId ?? ''}`}|${stateId}`;

/** One change acted on, by its key: ids and the outcome only, never who made it. */
export interface LinearIssueStateChangeRecord {
  /** `linearIssueStateChangeKey`: signed fields of the change only, the same on every delivery of it, a replay under a new `Linear-Delivery` included. */
  readonly key: string;
  readonly ticketId: string;
  readonly linearIssueId: string;
  readonly linearStateId: string;
  readonly outcome: LinearIssueStateChangeOutcome;
  readonly recordedAt: Date;
}

/**
 * ADR-0124 §6-§7: the changes of issues' states Tasuke acted on, one per key, in the organization of the context, kept
 * `LINEAR_ISSUE_STATE_CHANGE_RETENTION_SECONDS`. A replayed or redelivered change (a new `Linear-Delivery`, which is not signed) finds its record and does
 * nothing again.
 */
export interface LinearIssueStateChanges {
  find(key: string): Promise<Option<LinearIssueStateChangeRecord>>;
  /** Records the change, joining the unit of work it is called in. A key already recorded (a concurrent run) is `Err(ConcurrencyError)` and writes nothing. */
  record(change: LinearIssueStateChangeRecord): Promise<Result<void, ConcurrencyError>>;
}
