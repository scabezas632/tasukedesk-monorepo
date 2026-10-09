import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ApiKeyRepository } from '../domain/api-key.repository.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { ApiKeySecrets } from './ports/api-key-secrets.js';

export type ServiceActorRef = Extract<ActorRef, { type: 'SERVICE' }>;

/**
 * `lastUsedAt` is written at most once per key per this interval. A write per request would turn every authenticated
 * call into a database write (and a hot document for a busy key); a minute of resolution is plenty to answer "is this
 * key still in use?" before revoking it.
 */
export const LAST_USED_INTERVAL_MS = 60_000;

/** Compared when the prefix is unknown, so a miss costs the same comparison as a hit. */
const NO_SUCH_KEY_HASH = '0'.repeat(64);

/**
 * Turns a presented API key into the SERVICE `ActorRef` (golden rules 3 and 10). Every failure is the same
 * `AuthenticationFailedError`: the reason is for the log and the caller cannot tell an unknown key from a revoked one.
 * The `ActorRef` comes from the stored key (product and scopes), never from anything the request says; the tenant is the one the guard resolved (ADR-0030).
 */
export class AuthenticateApiKey {
  /** Last write attempt per key in this process. Bounded by the number of keys, which a platform admin creates by hand. */
  private readonly lastTouch = new Map<string, number>();

  constructor(
    private readonly keys: ApiKeyRepository,
    private readonly secrets: ApiKeySecrets,
    private readonly clock: Clock,
    /** Receives the failure of a `lastUsedAt` write; it must not log the key (the error never contains it). */
    private readonly onTouchFailed: (error: unknown) => void,
  ) {}

  async execute(presented: string, tenantId: TenantId): Promise<Result<ServiceActorRef, AuthenticationFailedError>> {
    const parsed = this.secrets.parse(presented);
    if (parsed === undefined) return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    const found = await this.keys.findByPrefix(parsed.prefix);
    if (found.isNone()) {
      this.secrets.matches(parsed.secretHash, NO_SUCH_KEY_HASH);
      return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
    }
    const key = found.unwrap().toSnapshot();
    if (!this.secrets.matches(parsed.secretHash, key.secretHash)) return Err(new AuthenticationFailedError('BAD_SIGNATURE'));
    if (key.revokedAt !== null) return Err(new AuthenticationFailedError('KEY_REVOKED'));
    this.recordUse(key.id, key.lastUsedAt);
    return Ok({ type: 'SERVICE', tenantId, productId: key.productId, apiKeyId: key.id, scopes: key.scopes });
  }

  /** Fire and forget: the request never waits for it and never fails because of it. */
  private recordUse(apiKeyId: string, storedLastUsedAt: Date | null): void {
    const now = this.clock.now().getTime();
    const last = Math.max(this.lastTouch.get(apiKeyId) ?? 0, storedLastUsedAt?.getTime() ?? 0);
    if (last !== 0 && now - last < LAST_USED_INTERVAL_MS) return;
    this.lastTouch.set(apiKeyId, now); // also on failure: a database that is down must not be hammered per request
    // `new Promise` turns a synchronous throw of the port into a rejection too: neither may reach the request.
    new Promise<void>((resolve) => {
      resolve(this.keys.touchLastUsed(apiKeyId, new Date(now), new Date(now - LAST_USED_INTERVAL_MS)));
    }).catch(this.onTouchFailed);
  }
}
