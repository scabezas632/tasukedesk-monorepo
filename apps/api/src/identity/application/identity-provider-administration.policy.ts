import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientRoleError } from '../domain/identity.errors.js';

/**
 * Pure (ADR-0046 §11): only a TENANT_ADMIN of the organization lists, creates, edits, disables and deletes its agent identity providers. A PRODUCT_ADMIN does not, nor
 * does any service or customer. Roles come from Tasuke, never from a token (golden rule 9). It answers BEFORE anything is read, so "not found" is no oracle for outsiders.
 */
export class IdentityProviderAdministrationPolicy {
  check(actor: ActorRef): Result<void, InsufficientRoleError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  }
}
