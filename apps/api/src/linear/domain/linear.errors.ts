import { DomainError } from '../../shared/kernel/domain-error.js';

/** The installation has no Linear OAuth app (`LINEAR_OAUTH_CLIENT_ID`/`_SECRET`, ADR-0124 §1): nothing can be connected. A state the request conflicts with. */
export class LinearNotConfiguredError extends DomainError {
  readonly code = 'LINEAR_NOT_CONFIGURED';
  constructor() {
    super('The installation has no Linear OAuth app to connect a workspace: configure LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET');
  }
}

/** Why a connection could not be finished. A closed set, for the log (`linear_connection_failed`); the caller sees one code. */
export type LinearConnectionFailure = 'UNKNOWN_ATTEMPT' | 'CODE_REJECTED' | 'NO_REFRESH_TOKEN' | 'WORKSPACE_UNREADABLE';

/** Finishing a connection failed: the attempt is unknown, expired or another agent's, Linear refused the code, gave no refresh token or refused to show the workspace. */
export class LinearConnectionFailedError extends DomainError {
  readonly code = 'LINEAR_CONNECTION_FAILED';
  constructor(readonly reason: LinearConnectionFailure) {
    super(`The Linear workspace could not be connected: ${reason}`);
  }
}

/**
 * Linear could not be reached, or asked to wait (429 `RATELIMITED`): the request may succeed later. `retryAt` only when Linear said when; `rateLimited` when
 * Linear asked to wait, which a task waits out without counting it as a failed attempt.
 */
export class LinearUnavailableError extends DomainError {
  readonly code = 'LINEAR_UNAVAILABLE';
  constructor(
    readonly retryAt?: Date,
    readonly rateLimited = false,
  ) {
    super('Linear could not be reached');
  }
}

/** Linear answered something the integration does not expect (a workspace without its id, a token answer without a token). An upstream fault. */
export class LinearUnexpectedResponseError extends DomainError {
  readonly code = 'LINEAR_UNEXPECTED_RESPONSE';
  constructor() {
    super('Linear answered something the integration does not expect');
  }
}

/**
 * A list of the connected workspace (its teams, a team's projects or workflow states) goes on past what one lookup reads (5,000 rows): it is refused
 * rather than answered in part as if it were whole. An upstream limit, never transient: retrying answers the same until the workspace has fewer.
 */
export class LinearLookupTooLargeError extends DomainError {
  readonly code = 'LINEAR_LOOKUP_TOO_LARGE';
  constructor() {
    super('The Linear workspace has more teams, projects or workflow states than one lookup reads');
  }
}

/**
 * Linear refused the installation's OAuth client itself (`invalid_client`, a 401): the client secret is wrong or was rotated at Linear. A configuration
 * error of the installation, never transient: retrying cannot succeed until `LINEAR_OAUTH_CLIENT_SECRET` is fixed. The connection stays as it is.
 */
export class LinearClientRejectedError extends DomainError {
  readonly code = 'LINEAR_CLIENT_REJECTED';
  constructor() {
    super('Linear refused the installation OAuth client: check LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET');
  }
}

/** The organization has no Linear connection. */
export class LinearNotConnectedError extends DomainError {
  readonly code = 'LINEAR_NOT_CONNECTED';
  constructor() {
    super('The organization has no Linear connection');
  }
}

/** Linear refused the refresh token (`invalid_grant`): the app was uninstalled or the grant revoked. An administrator connects again. */
export class LinearConnectionRevokedError extends DomainError {
  readonly code = 'LINEAR_CONNECTION_REVOKED';
  constructor() {
    super('The Linear connection was revoked at Linear: connect it again');
  }
}

/**
 * Why the Linear settings of a product cannot be kept (ADR-0124 §1, §6). `INVALID_SETTINGS`: a malformed id, a state or status mapped twice, a table too
 * long, an empty team name, team key or project name. The others are checked against Linear and the product: the team is not in the connected workspace, the project or a state not of that team, a
 * status not an active one of the product.
 */
export type LinearProductLinkRefusal = 'INVALID_SETTINGS' | 'TEAM_NOT_FOUND' | 'PROJECT_NOT_IN_TEAM' | 'STATE_NOT_IN_TEAM' | 'STATUS_NOT_IN_PRODUCT';

/** The Linear settings of a product were refused; `reason` says which rule (a closed set, safe for the Problem's detail). */
export class LinearProductLinkInvalidError extends DomainError {
  readonly code = 'LINEAR_PRODUCT_LINK_INVALID';
  constructor(readonly reason: LinearProductLinkRefusal) {
    super(`The Linear settings of the product were refused: ${reason}`);
  }
}

/**
 * Why a ticket cannot have a Linear issue (ADR-0124 §2): `NO_PRODUCT` (in triage), `NOT_LINKED` (its product has no link) or `WORKSPACE_MISMATCH` (the link is
 * of another workspace than the organization's connection now, so it does not sync until it is saved again), or `TICKET_MOVED` (ADR-0124 §8: the ticket moved
 * to another product, the sync with its issue ended, and the new ticket has an issue of its own), or `ISSUE_REMOVED` (ADR-0191 §7: removed with a person's
 * data).
 */
export type LinearProductNotLinkedReason = 'NO_PRODUCT' | 'NOT_LINKED' | 'WORKSPACE_MISMATCH' | 'TICKET_MOVED' | 'ISSUE_REMOVED';

/** The ticket's product is not linked to the connected Linear workspace; `reason` says why (a closed set, safe for the Problem's detail). */
export class LinearProductNotLinkedError extends DomainError {
  readonly code = 'LINEAR_PRODUCT_NOT_LINKED';
  constructor(readonly reason: LinearProductNotLinkedReason) {
    super(`The ticket's product is not linked to Linear: ${reason}`);
  }
}

/** ADR-0124 §2: only an agent who may work the ticket asks for its Linear issue; one who only reads it (a VIEWER, ADR-0121 §5) may not. */
export class LinearIssueNotAllowedError extends DomainError {
  readonly code = 'LINEAR_ISSUE_NOT_ALLOWED';
  constructor() {
    super('Only an agent who works the ticket may open its Linear issue');
  }
}

/** What a ticket's Linear issue refuses to keep (ADR-0124 §2): the field only, a closed set, never the value. */
export type LinearTicketIssueInvalidField = 'ticketId' | 'productId' | 'linearIssueId' | 'target' | 'status';

/**
 * A reservation of a ticket's Linear issue with an id that is not one (a ticket or product id that is no UUID, an issue id that is no UUID v4, a target that
 * is not of Linear ids), or a change a created issue no longer takes. Tasuke chose every one of them, so it is a fault of the server: a 500, retried by the task.
 */
export class LinearTicketIssueInvalidError extends DomainError {
  readonly code = 'LINEAR_TICKET_ISSUE_INVALID';
  constructor(readonly field: LinearTicketIssueInvalidField) {
    super(`The Linear issue of the ticket cannot be kept: invalid ${field}`);
  }
}

/** What a link between a message and its Linear comment refuses to keep (ADR-0124 §4): the field only, a closed set, never the value. */
export type LinearCommentLinkInvalidField = 'ticketId' | 'productId' | 'messageId' | 'visibility' | 'linearIssueId' | 'linearCommentId' | 'status' | 'noticeCommentId' | 'reason';

/**
 * A reservation of a message's Linear comment with an id that is not one (a ticket, product or message id that is no UUID, an issue id that is no Linear id, a
 * comment id that is no UUID v4) or a visibility no message has. Tasuke chose every one of them, so it is a fault of the server, retried by the task.
 */
export class LinearCommentLinkInvalidError extends DomainError {
  readonly code = 'LINEAR_COMMENT_LINK_INVALID';
  constructor(readonly field: LinearCommentLinkInvalidField) {
    super(`The Linear comment of the message cannot be kept: invalid ${field}`);
  }
}

/**
 * ADR-0124 §7: the Linear workspace is already connected to another organization of the installation. Linear sends a workspace's webhooks once, to the
 * installation's OAuth app, so they can reach one organization only: a second one is refused. A state the request conflicts with.
 */
export class LinearWorkspaceTakenError extends DomainError {
  readonly code = 'LINEAR_WORKSPACE_TAKEN';
  constructor() {
    super('The Linear workspace is already connected to another organization');
  }
}

/**
 * ADR-0124 §7: a delivery to the Linear webhook route that is refused (401): its signature is missing or wrong, its `Linear-Delivery` is missing or no UUID
 * v4, or its `webhookTimestamp` is OUTSIDE the replay window (more than a minute from now: a replay). Its answer says nothing more.
 */
export class LinearWebhookRejectedError extends DomainError {
  readonly code = 'LINEAR_WEBHOOK_REJECTED';
  constructor() {
    super('The Linear webhook delivery was rejected');
  }
}

/** ADR-0124 §7: a delivery to the Linear webhook route over its size limit; nothing of it was kept or read. */
export class LinearWebhookTooLargeError extends DomainError {
  readonly code = 'LINEAR_WEBHOOK_TOO_LARGE';
  constructor() {
    super('The Linear webhook delivery is too large');
  }
}
