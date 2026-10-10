import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientRoleError } from '../domain/identity.errors.js';

/**
 * Pure (ADR-0017): only PLATFORM_ADMIN creates and revokes API keys. A PRODUCT_ADMIN does not, even for their own
 * product, and no service (whatever its scopes) can mint keys. Roles come from Tasuke, not from tokens.
 */
export class ApiKeyAdministrationPolicy {
  check(actor: ActorRef): Result<void, InsufficientRoleError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('PLATFORM_ADMIN'));
  }
}
