import type { LinearCall } from './linear-issues.js';

/** `FORBIDDEN`: the app's grant does not allow it, so only a person can do it (ADR-0191 §7). */
export type LinearRemovalCall<T> = LinearCall<T> | { readonly kind: 'FORBIDDEN' };

/** An issue as what removes it reads it. PERSONAL DATA in `title` and `description`: never logged. */
export interface LinearIssueToRemove {
  readonly title: string;
  readonly description: string | null;
  /** Deleted already: in the trash for 30 days. */
  readonly trashed: boolean;
}

/** A comment of an issue, anybody's. PERSONAL DATA in `body`: never logged. */
export interface LinearIssueComment {
  readonly id: string;
  /** Of a reply: the comment it answers. */
  readonly parentId: string | null;
  readonly body: string;
}

/** What is removed from the connected workspace (ADR-0191 §7), by the app, with an access token of `LINEAR_ACCESS_TOKENS`. Nothing is logged. */
export interface LinearRemovals {
  /** `null` when Linear has no issue with this id (or none Tasuke can see). */
  issueToRemove(accessToken: string, issueId: string, now: Date): Promise<LinearRemovalCall<LinearIssueToRemove | null>>;
  /** One page of the comments of an issue; `next` is what asks for the following one, `null` at the end. */
  commentsOf(accessToken: string, issueId: string, after: string | null, now: Date): Promise<LinearRemovalCall<{ readonly comments: readonly LinearIssueComment[]; readonly next: string | null }>>;
  /** Replaces the title, which Linear does not take empty, and clears the description. */
  blankIssue(accessToken: string, issueId: string, title: string, now: Date): Promise<LinearRemovalCall<void>>;
  /** Into the trash: deleting for good needs a permission the app may lack. */
  deleteIssue(accessToken: string, issueId: string, now: Date): Promise<LinearRemovalCall<void>>;
  rewriteComment(accessToken: string, commentId: string, body: string, now: Date): Promise<LinearRemovalCall<void>>;
  /** Linear deletes the replies of a root comment with it. */
  deleteComment(accessToken: string, commentId: string, now: Date): Promise<LinearRemovalCall<void>>;
}
