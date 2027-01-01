import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { hasAtLeast, isPrivacyOfficer, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PersonalDataNotAllowedError } from '../domain/privacy.errors.js';

/** Pure. */
export class PrivacyPolicy {
  /** ADR-0191 §2: everything about the data of a person is of the «Responsable de privacidad» only, whoever administers the organization included. */
  mayAttend(actor: ActorRef): Result<void, PersonalDataNotAllowedError> {
    return isPrivacyOfficer(actor) ? Ok(undefined) : Err(new PersonalDataNotAllowedError());
  }

  /** ADR-0191 §6: how long data is kept says nothing about anybody. A product administrator sees it as they see that of the files (ADR-0072 §5). */
  mayReadRetention(actor: ActorRef): Result<void, InsufficientRoleError> {
    const administers = actor.type === 'AGENT' && actor.memberships.some(({ role }) => hasAtLeast(role, 'PRODUCT_ADMIN'));
    return isTenantAdmin(actor) || isPrivacyOfficer(actor) || administers ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  }

  mayConfigureRetention(actor: ActorRef): Result<void, InsufficientRoleError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  }
}
