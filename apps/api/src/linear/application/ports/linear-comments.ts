import type { LinearCall } from './linear-issues.js';

/** A comment of Linear as Tasuke keeps it: its id only. */
export interface LinearCommentRef {
  readonly id: string;
}

/** `CommentCreateInput` as Tasuke fills it (ADR-0124 §4). PERSONAL DATA in `body` and `createAsUser`: never logged. */
export interface LinearCommentInput {
  /** A UUID v4 Tasuke chose before asking, so that asking again after a lost answer finds the same comment instead of posting a second one. */
  readonly id: string;
  readonly issueId: string;
  /** Markdown. */
  readonly body: string;
  /**
   * The display name of the message's author (never an address): Linear shows it as «<name> (via <app>)». Left out for what the app says itself (the notice
   * of a refused comment, ADR-0124 §3).
   */
  readonly createAsUser?: string;
}

/**
 * The comments of the connected workspace's issues (ADR-0124 §4), created by the app (`actor=app`) in the name of the message's author, with an access token
 * of `LINEAR_ACCESS_TOKENS`. Nothing is logged: the requests carry a token and people's text.
 */
export interface LinearComments {
  /** The comment with this id, archived ones included; `null` when Linear has none (or none Tasuke can see). */
  findComment(accessToken: string, commentId: string, now: Date): Promise<LinearCall<LinearCommentRef | null>>;
  createComment(accessToken: string, input: LinearCommentInput, now: Date): Promise<LinearCall<LinearCommentRef>>;
}
