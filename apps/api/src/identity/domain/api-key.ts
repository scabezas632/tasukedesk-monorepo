import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { isScope } from '../../shared/kernel/actor-ref.js';
import type { Scope } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidApiKeyDataError } from './api-key.errors.js';

export interface ApiKeySnapshot {
  id: string;
  version: number;
  productId: string;
  /** What the key is for ("iBuilder backoffice"). Free text chosen by a platform admin: never in events or logs. */
  label: string;
  scopes: Scope[];
  /** Non-secret lookup handle (the `<prefix>` of `tsk_<prefix>_<secret>`). Unique. */
  prefix: string;
  /** SHA-256 (hex) of the secret part. The plaintext is shown once at creation and kept nowhere. */
  secretHash: string;
  createdBy: string;
  createdAt: Date;
  /** Throttled (at most once a minute) and best-effort: it says "recently used", not "used at this exact moment". */
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface IssueApiKeyInput {
  readonly productId: string;
  readonly label: string;
  readonly scopes: readonly string[];
  readonly prefix: string;
  readonly secretHash: string;
  /** The platform admin that created it. */
  readonly createdBy: string;
}

export const API_KEY_CREATED = 'identity.api-key-created';
export const API_KEY_REVOKED = 'identity.api-key-revoked';

const PREFIX = /^[0-9a-f]{16}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_LABEL = 100;

/**
 * Service API key of one product (ADR-0016, ADR-0017). It holds the hash of the secret, never the secret, and
 * its events carry ids, scopes and the lookup prefix only (golden rules 7 and 10). A key is revoked, never
 * edited: a different scope set is a new key (rotation = create the new one, move the caller, revoke the old).
 */
export class ApiKey extends AggregateRoot<string> {
  private constructor(private state: ApiKeySnapshot) {
    super(state.id, state.version);
  }

  static issue(input: IssueApiKeyInput, ctx: DomainContext): Result<ApiKey, InvalidApiKeyDataError> {
    const label = input.label.trim();
    if (label === '' || label.length > MAX_LABEL) return Err(new InvalidApiKeyDataError('label'));
    if (!isCanonicalUuid(input.productId)) return Err(new InvalidApiKeyDataError('productId'));
    if (!isCanonicalUuid(input.createdBy)) return Err(new InvalidApiKeyDataError('createdBy'));
    const scopes = [...input.scopes];
    if (scopes.length === 0 || !scopes.every(isScope) || new Set(scopes).size !== scopes.length) return Err(new InvalidApiKeyDataError('scopes'));
    if (!PREFIX.test(input.prefix)) return Err(new InvalidApiKeyDataError('prefix'));
    if (!SHA256_HEX.test(input.secretHash)) return Err(new InvalidApiKeyDataError('secretHash'));
    const key = new ApiKey({
      id: ctx.nextId(), version: 0, productId: input.productId, label, scopes, prefix: input.prefix, secretHash: input.secretHash,
      createdBy: input.createdBy, createdAt: ctx.now, lastUsedAt: null, revokedAt: null,
    });
    key.emit(API_KEY_CREATED, { scopes, prefix: input.prefix }, ctx);
    return Ok(key);
  }

  static fromSnapshot(snapshot: ApiKeySnapshot): ApiKey {
    return new ApiKey({ ...snapshot, scopes: [...snapshot.scopes] });
  }

  /** Idempotent: revoking a revoked key changes nothing and records nothing. */
  revoke(ctx: DomainContext): Result<void, never> {
    if (this.state.revokedAt !== null) return Ok(undefined);
    this.state = { ...this.state, revokedAt: ctx.now };
    this.emit(API_KEY_REVOKED, {}, ctx);
    return Ok(undefined);
  }

  isActive(): boolean {
    return this.state.revokedAt === null;
  }

  toSnapshot(): ApiKeySnapshot {
    return { ...this.state, version: this.version, scopes: [...this.state.scopes] };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'ApiKey', id: this.id, productId: this.state.productId }, { apiKeyId: this.id, productId: this.state.productId, ...payload }, ctx));
  }
}
