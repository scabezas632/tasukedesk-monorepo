import type { LinearCall } from './linear-issues.js';

/**
 * The workflow state of the ticket issues (ADR-0124 §6), read and changed by the app itself (`actor=app`) with an access token of `LINEAR_ACCESS_TOKENS`.
 * Ids only: nothing here carries people's text.
 */
export interface LinearIssueStates {
  /** The id of the issue's current workflow state (`Issue.state`), archived issues included; `null` when Linear has no such issue (or none Tasuke can see). */
  stateOf(accessToken: string, issueId: string, now: Date): Promise<LinearCall<{ readonly stateId: string } | null>>;
  /** Moves the issue to that state of its team (`issueUpdate(id, input: { stateId })`); a state of another team, or an issue gone, is `UNEXPECTED`. */
  moveIssue(accessToken: string, issueId: string, stateId: string, now: Date): Promise<LinearCall<void>>;
}
