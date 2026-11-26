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

/** Linear could not be reached, or asked to wait (429 `RATELIMITED`): the request may succeed later. `retryAt` only when Linear said when. */
export class LinearUnavailableError extends DomainError {
  readonly code = 'LINEAR_UNAVAILABLE';
  constructor(readonly retryAt?: Date) {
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
