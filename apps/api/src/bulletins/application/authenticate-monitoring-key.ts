import { AuthenticationFailedError } from '../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { MonitoringConnectionRepository } from '../domain/monitoring-connection.repository.js';
import type { MonitoringKeySecrets } from './ports/monitoring-key-secrets.js';

export type MonitoringActorRef = Extract<ActorRef, { type: 'INTEGRATION'; integration: 'MONITORING' }>;

/** Compared when no key works for the prefix, so a miss costs the same comparison as a hit. */
const NO_SUCH_KEY_HASH = '0'.repeat(64);

/**
 * Turns the key a monitoring tool presents into its actor (golden rule 3). Every failure is the same `AuthenticationFailedError`, whose reason is for the log only. The actor
 * comes from the stored connection, never from the signal; the tenant is the one the guard resolved (ADR-0030).
 */
export class AuthenticateMonitoringKey {
  constructor(
    private readonly connections: Pick<MonitoringConnectionRepository, 'findByKeyPrefix'>,
    private readonly secrets: Pick<MonitoringKeySecrets, 'parse' | 'matches'>,
    private readonly clock: Clock,
  ) {}

  async execute(presented: string, tenantId: TenantId): Promise<Result<MonitoringActorRef, AuthenticationFailedError>> {
    const parsed = this.secrets.parse(presented);
    if (parsed === undefined) return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    const found = await this.connections.findByKeyPrefix(parsed.prefix);
    const expected = found.isNone() ? None : found.unwrap().secretHashOf(parsed.prefix, this.clock.now());
    const matches = this.secrets.matches(parsed.secretHash, expected.unwrapOr(NO_SUCH_KEY_HASH));
    if (found.isNone()) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
    if (expected.isNone()) return Err(new AuthenticationFailedError('KEY_REVOKED')); // the connection was revoked, or this key was the previous one and its day is over
    if (!matches) return Err(new AuthenticationFailedError('BAD_SIGNATURE'));
    return Ok({ type: 'INTEGRATION', tenantId, integration: 'MONITORING', connectionId: found.unwrap().id });
  }
}
