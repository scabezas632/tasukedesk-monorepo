import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ContactAdministrationNotAllowedError } from '../domain/contact.errors.js';

/**
 * Pure (ADR-0032): changing what is known about a contact needs PRODUCT_ADMIN IN A PRODUCT THAT KNOWS THE CONTACT (the use
 * case checks that part). A role in another product grants nothing, and PLATFORM_ADMIN does not administer a contact of a
 * product it has no membership in (least privilege, like ADR-0017). Roles come from Tasuke, never from a token.
 */
export class ContactAdministrationPolicy {
  check(actor: ActorRef, productId: string): Result<void, ContactAdministrationNotAllowedError> {
    if (actor.type !== 'AGENT') return Err(new ContactAdministrationNotAllowedError('PRODUCT_ADMIN'));
    const allowed = roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new ContactAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}
