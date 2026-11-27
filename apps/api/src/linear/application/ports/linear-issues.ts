/** An issue of Linear as Tasuke keeps it: its id, its identifier (`ENG-123`, the team key and a number) and its address in Linear. */
export interface LinearIssueRef {
  readonly id: string;
  readonly identifier: string;
  readonly url: string;
}

/**
 * What a call to Linear answered. `REJECTED`: Linear refused the access token (401/403), so the grant is gone. `UNEXPECTED`: an answer the integration does
 * not read (a GraphQL error, a shape it does not know, `success: false`). `RATE_LIMITED`: a 429 or Linear's `RATELIMITED` error, to wait out until
 * `retryAt` (`Retry-After`) without counting as a failure. `UNAVAILABLE`: Linear could not be reached, failed (5xx) or sent a body that could not be read.
 */
export type LinearCall<T> =
  | { readonly kind: 'OK'; readonly value: T }
  | { readonly kind: 'REJECTED' }
  | { readonly kind: 'UNEXPECTED' }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAt?: Date }
  | { readonly kind: 'UNAVAILABLE'; readonly retryAt?: Date };

/** `IssueCreateInput` as Tasuke fills it (ADR-0124 §2). PERSONAL DATA in `title` and `description`: never logged. */
export interface LinearIssueInput {
  /** A UUID v4 Tasuke chose before asking, so that asking again after a lost answer finds the same issue instead of creating a second one. */
  readonly id: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly title: string;
  readonly description: string;
}

/** `AttachmentCreateInput` of a link: Linear keeps one attachment per issue and URL, so linking the same URL again updates it. */
export interface LinearLinkInput {
  readonly issueId: string;
  readonly url: string;
  readonly title: string;
  readonly subtitle: string;
}

/**
 * The issues of the connected workspace (ADR-0124 §2), created by the app itself (`actor=app`, never `createAsUser` for an issue), with an access token of
 * `LINEAR_ACCESS_TOKENS`. Nothing is logged: the requests carry a token and people's text.
 */
export interface LinearIssues {
  /** The issue with this id, archived ones included; `null` when Linear has none (or none Tasuke can see). */
  findIssue(accessToken: string, issueId: string, now: Date): Promise<LinearCall<LinearIssueRef | null>>;
  createIssue(accessToken: string, input: LinearIssueInput, now: Date): Promise<LinearCall<LinearIssueRef>>;
  /** Pins a link on the side of the issue (`attachmentCreate`): idempotent per issue and URL. */
  linkUrl(accessToken: string, input: LinearLinkInput, now: Date): Promise<LinearCall<void>>;
}
