import type { LinearWorkspace } from '../../domain/linear-connection.js';

/** A fresh pair from Linear: the access token lives about a day (`expiresInSeconds`), the refresh token 30 days and rotates on every refresh. */
export interface LinearTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInSeconds: number;
}

/** Linear could not be reached, failed, or asked to wait (429 `RATELIMITED`); `retryAt` when it said until when (`Retry-After`). */
export interface LinearUnavailable {
  readonly kind: 'UNAVAILABLE';
  readonly retryAt?: Date;
}

export type LinearCodeExchange =
  | { readonly kind: 'OK'; readonly accessToken: string; readonly refreshToken: string | null; readonly expiresInSeconds: number }
  | { readonly kind: 'REJECTED' }
  | LinearUnavailable;

/** `REVOKED`: Linear refused the refresh token (`invalid_grant`). `CLIENT_REJECTED`: Linear refused the OAuth client itself (`invalid_client`, 401). */
export type LinearTokenRefresh = ({ readonly kind: 'OK' } & LinearTokens) | { readonly kind: 'REVOKED' } | { readonly kind: 'CLIENT_REJECTED' } | LinearUnavailable;

/** What `viewer` and `organization` answer right after the exchange: the app actor and the workspace. */
export type LinearWorkspaceRead =
  | { readonly kind: 'OK'; readonly appActorId: string; readonly workspace: LinearWorkspace }
  | { readonly kind: 'REJECTED' }
  | { readonly kind: 'UNEXPECTED' }
  | LinearUnavailable;

/**
 * The installation's OAuth app at Linear (ADR-0124 §1): the consent URL (`actor=app`, PKCE S256, to the panel's callback), the code exchange, the refresh
 * of an access token, the revocation of a token and the read of the workspace a token belongs to. `configured: false` without an app. Nothing it sends or
 * receives is logged: it carries codes and tokens.
 */
export interface LinearAuthorizer {
  readonly configured: boolean;
  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string }): string;
  exchange(input: { readonly code: string; readonly codeVerifier: string }, now: Date): Promise<LinearCodeExchange>;
  refresh(refreshToken: string, now: Date): Promise<LinearTokenRefresh>;
  readWorkspace(accessToken: string, now: Date): Promise<LinearWorkspaceRead>;
  /** Best effort: true when Linear forgot the token (or already had: a 400 that says the token is unknown). Never throws. */
  revoke(token: string, hint: 'access_token' | 'refresh_token'): Promise<boolean>;
}
