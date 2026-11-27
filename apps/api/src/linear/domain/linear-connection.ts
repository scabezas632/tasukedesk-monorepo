import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';
import { LinearUnexpectedResponseError } from './linear.errors.js';

/** ADR-0124 §1: an administrator connected the organization's Linear workspace. */
export const LINEAR_CONNECTED = 'linear.connected';
/** The connection was removed (by an administrator, or replaced by a new one) and its tokens forgotten. */
export const LINEAR_DISCONNECTED = 'linear.disconnected';
/** Linear refused the refresh token (`invalid_grant`): the connection stays, REVOKED, until an administrator connects again. */
export const LINEAR_CONNECTION_REVOKED = 'linear.connection-revoked';

export const LINEAR_CONNECTION_AGGREGATE = 'LinearConnection';

/** An access token that expires within this margin is refreshed before it is used. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type LinearConnectionStatus = 'CONNECTED' | 'REVOKED';
export type LinearDisconnectReason = 'BY_ADMIN' | 'REPLACED';

/** The Linear workspace (Linear calls it organization) the connection belongs to. */
export interface LinearWorkspace {
  readonly id: string;
  readonly name: string;
  readonly urlKey: string;
}

/** Both tokens SEALED (`linearAccessTokenContext`, `linearRefreshTokenContext`): the aggregate never sees them in plain text. */
export interface LinearTokenPair {
  readonly accessToken: SealedSecret;
  readonly refreshToken: SealedSecret;
  readonly accessExpiresAt: Date;
}

export interface LinearConnectionInput {
  readonly workspace: LinearWorkspace;
  /** The `viewer.id` of the app actor (`actor=app`): a webhook whose actor it is reports Tasuke's own change (ADR-0124 §7, `AcceptLinearWebhook`). */
  readonly appActorId: string;
  readonly tokens: LinearTokenPair;
}

export interface LinearConnectionSnapshot {
  readonly id: string;
  readonly version: number;
  readonly workspace: LinearWorkspace;
  readonly appActorId: string;
  readonly tokens: LinearTokenPair;
  readonly status: LinearConnectionStatus;
  readonly connectedBy: string | null;
  readonly connectedAt: Date;
  readonly revokedAt: Date | null;
}

/** Linear ids are UUIDs; a bound that refuses anything else keeps text out of the stores, the events and the audit trail. */
const LINEAR_ID = /^[A-Za-z0-9-]{1,64}$/;
const URL_KEY = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_NAME_LENGTH = 256;

/** An expiry that is no date (NaN, an overflow) would never compare as due, so the connection would keep using an expired token. */
const isDate = (value: Date): boolean => Number.isFinite(value.getTime());

function validate(input: LinearConnectionInput): Result<LinearConnectionInput, LinearUnexpectedResponseError> {
  const { workspace, appActorId, tokens } = input;
  const name = workspace.name.trim();
  const valid = LINEAR_ID.test(workspace.id) && LINEAR_ID.test(appActorId) && URL_KEY.test(workspace.urlKey) && name.length > 0 && name.length <= MAX_NAME_LENGTH && isDate(tokens.accessExpiresAt);
  return valid ? Ok({ ...input, workspace: { ...workspace, name } }) : Err(new LinearUnexpectedResponseError());
}

const copyOf = (s: LinearConnectionSnapshot): LinearConnectionSnapshot => ({ ...s, workspace: { ...s.workspace }, tokens: { ...s.tokens } });

/**
 * The organization's Linear workspace (ADR-0124 §1), connected through OAuth with Tasuke as the client and `actor=app`. One per organization. Both tokens
 * are SEALED with the installation's `SecretSealer` and never leave the API (golden rule 10): no event, view or error carries them. The access token lives
 * about a day and is refreshed lazily; the refresh token rotates on every refresh.
 */
export class LinearConnection extends AggregateRoot<string> {
  private constructor(private state: LinearConnectionSnapshot) {
    super(state.id, state.version);
  }

  static connect(input: LinearConnectionInput, ctx: DomainContext): Result<LinearConnection, LinearUnexpectedResponseError> {
    const valid = validate(input);
    if (valid.isErr()) return valid;
    const { workspace, appActorId, tokens } = valid.unwrap();
    const connection = new LinearConnection({
      id: ctx.nextId(),
      version: 0,
      workspace,
      appActorId,
      tokens,
      status: 'CONNECTED',
      connectedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null,
      connectedAt: ctx.now,
      revokedAt: null,
    });
    connection.record(eventOf(LINEAR_CONNECTED, connection.ref(), connection.facts(), ctx));
    return Ok(connection);
  }

  static fromSnapshot(snapshot: LinearConnectionSnapshot): LinearConnection {
    return new LinearConnection(copyOf(snapshot));
  }

  get status(): LinearConnectionStatus {
    return this.state.status;
  }

  get tokens(): LinearTokenPair {
    return { ...this.state.tokens };
  }

  get workspace(): LinearWorkspace {
    return { ...this.state.workspace };
  }

  get appActorId(): string {
    return this.state.appActorId;
  }

  /** When the workspace was connected: a webhook received before it speaks of an earlier grant (`LinearAppRevokedHandler`). */
  get connectedAt(): Date {
    return new Date(this.state.connectedAt);
  }

  /** Whether the access token expires within `REFRESH_MARGIN_MS` of `now` (or already did). A stored expiry that is no date is due: it cannot be trusted. */
  needsRefresh(now: Date): boolean {
    const expiresAt = this.state.tokens.accessExpiresAt;
    return !isDate(expiresAt) || expiresAt.getTime() - now.getTime() <= REFRESH_MARGIN_MS;
  }

  /**
   * Keeps the pair a refresh answered (the refresh token rotates). Not an audited fact: it happens every day. Ignored once revoked. A pair whose expiry is
   * no date is refused and the stored pair stays.
   */
  rotateTokens(tokens: LinearTokenPair): Result<void, LinearUnexpectedResponseError> {
    if (!isDate(tokens.accessExpiresAt)) return Err(new LinearUnexpectedResponseError());
    if (this.state.status === 'CONNECTED') this.state = { ...this.state, tokens: { ...tokens } };
    return Ok(undefined);
  }

  /** Linear refused the refresh token. False when it already was revoked: nothing changes and nothing is recorded. */
  markRevoked(ctx: DomainContext): boolean {
    if (this.state.status === 'REVOKED') return false;
    this.state = { ...this.state, status: 'REVOKED', revokedAt: ctx.now };
    this.record(eventOf(LINEAR_CONNECTION_REVOKED, this.ref(), this.facts(), ctx));
    return true;
  }

  /** Records the removal of the connection; the repository deletes it with this event. */
  disconnect(reason: LinearDisconnectReason, ctx: DomainContext): void {
    this.record(eventOf(LINEAR_DISCONNECTED, this.ref(), { ...this.facts(), reason }, ctx));
  }

  toSnapshot(): LinearConnectionSnapshot {
    return copyOf(this.state);
  }

  private facts(): { connectionId: string; workspaceId: string } {
    return { connectionId: this.id, workspaceId: this.state.workspace.id };
  }

  private ref() {
    return { type: LINEAR_CONNECTION_AGGREGATE, id: this.id, productId: null };
  }
}
