import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ApiKeyNotFoundError } from '../domain/api-key.errors.js';
import type { ApiKeyRepository } from '../domain/api-key.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { ApiKeyAdministrationPolicy } from './api-key-administration.policy.js';

export interface RevokeApiKeyCommand {
  readonly actor: ActorRef;
  readonly apiKeyId: string;
  readonly correlationId?: string;
}

export type RevokeApiKeyError = InsufficientRoleError | ApiKeyNotFoundError | ConcurrencyError;

/**
 * ADR-0017: PLATFORM_ADMIN only, idempotent, audited. The policy runs first, so "not found" is no oracle for outsiders. The id is the caller's text (it arrives in a
 * path): any spelling of a valid id finds the key, a value that is not an id never reaches the store (BSON UUIDs would throw on it) and the error never repeats it.
 */
export class RevokeApiKey {
  constructor(
    private readonly keys: ApiKeyRepository,
    private readonly policy: ApiKeyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokeApiKeyCommand): Promise<Result<void, RevokeApiKeyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const apiKeyId = canonicalUuid(command.apiKeyId);
    if (apiKeyId === undefined) return Err(new ApiKeyNotFoundError('unknown'));
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RevokeApiKeyError>> => {
      const found = await this.keys.findById(apiKeyId);
      if (found.isNone()) return Err(new ApiKeyNotFoundError(apiKeyId));
      const key = found.unwrap();
      if (!key.isActive()) return Ok(undefined); // already revoked: nothing to write, nothing to audit
      const done = key.revoke(ctx);
      if (done.isErr()) return done;
      return this.keys.save(key);
    });
  }
}
