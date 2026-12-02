import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidPersonalAccessTokenDataError } from './personal-access-token.errors.js';

export interface PersonalAccessTokenSnapshot {
  id: string;
  version: number;
  /** The agent the token acts as. */
  agentId: string;
  /** What the token is for ("my deploy script"). Free text chosen by its owner: never in events or logs. */
  name: string;
  /** Non-secret lookup handle (the `<prefix>` of `tsp_<prefix>_<secret>`). Unique. */
  prefix: string;
  /** SHA-256 (hex) of the secret part. The plaintext is shown once at creation and kept nowhere. */
  secretHash: string;
  createdAt: Date;
  /** `null`: the owner chose no expiry (ADR-0131 §3). */
  expiresAt: Date | null;
  /** Throttled (at most once a minute) and best-effort: it says "recently used", not "used at this exact moment". */
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface IssuePersonalAccessTokenInput {
  readonly agentId: string;
  readonly name: string;
  readonly prefix: string;
  readonly secretHash: string;
  readonly expiresAt: Date | null;
}

export const PERSONAL_ACCESS_TOKEN_CREATED = 'identity.personal-access-token-created';
export const PERSONAL_ACCESS_TOKEN_REVOKED = 'identity.personal-access-token-revoked';

const PREFIX = /^[0-9a-f]{16}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
export const MAX_PERSONAL_ACCESS_TOKEN_NAME = 100;

/**
 * Personal access token (ADR-0131): a long-lived credential of one agent, who acts through it as in the panel but never as the organization's administrator. It holds the
 * hash of the secret, never the secret, and its events carry ids and facts only (golden rule 10, ADR-0021). A token is revoked, never edited: rotating is creating the
 * new one and revoking the old.
 */
export class PersonalAccessToken extends AggregateRoot<string> {
  private constructor(private state: PersonalAccessTokenSnapshot) {
    super(state.id, state.version);
  }

  static issue(input: IssuePersonalAccessTokenInput, ctx: DomainContext): Result<PersonalAccessToken, InvalidPersonalAccessTokenDataError> {
    const name = input.name.trim();
    if (name === '' || name.length > MAX_PERSONAL_ACCESS_TOKEN_NAME) return Err(new InvalidPersonalAccessTokenDataError('name'));
    if (!isCanonicalUuid(input.agentId)) return Err(new InvalidPersonalAccessTokenDataError('agentId'));
    if (!PREFIX.test(input.prefix)) return Err(new InvalidPersonalAccessTokenDataError('prefix'));
    if (!SHA256_HEX.test(input.secretHash)) return Err(new InvalidPersonalAccessTokenDataError('secretHash'));
    if (input.expiresAt !== null && !(input.expiresAt.getTime() > ctx.now.getTime())) return Err(new InvalidPersonalAccessTokenDataError('expiresAt'));
    const token = new PersonalAccessToken({
      id: ctx.nextId(), version: 0, agentId: input.agentId, name, prefix: input.prefix, secretHash: input.secretHash,
      createdAt: ctx.now, expiresAt: input.expiresAt, lastUsedAt: null, revokedAt: null,
    });
    token.emit(PERSONAL_ACCESS_TOKEN_CREATED, { expiresAt: input.expiresAt === null ? null : input.expiresAt.toISOString() }, ctx);
    return Ok(token);
  }

  static fromSnapshot(snapshot: PersonalAccessTokenSnapshot): PersonalAccessToken {
    return new PersonalAccessToken({ ...snapshot });
  }

  /** Idempotent: revoking a revoked token changes nothing and records nothing. */
  revoke(ctx: DomainContext): Result<void, never> {
    if (this.state.revokedAt !== null) return Ok(undefined);
    this.state = { ...this.state, revokedAt: ctx.now };
    this.emit(PERSONAL_ACCESS_TOKEN_REVOKED, {}, ctx);
    return Ok(undefined);
  }

  get agentId(): string {
    return this.state.agentId;
  }

  /** Whether the token authenticates at `now`: not revoked and not expired (an expiry that has passed or is this very instant is over). */
  isUsableAt(now: Date): boolean {
    return this.state.revokedAt === null && (this.state.expiresAt === null || this.state.expiresAt.getTime() > now.getTime());
  }

  isRevoked(): boolean {
    return this.state.revokedAt !== null;
  }

  toSnapshot(): PersonalAccessTokenSnapshot {
    return { ...this.state, version: this.version };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'PersonalAccessToken', id: this.id, productId: null }, { personalAccessTokenId: this.id, agentId: this.state.agentId, ...payload }, ctx));
  }
}
