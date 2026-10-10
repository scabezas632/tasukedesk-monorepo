import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';

/**
 * Pure (ADR-0032, ADR-0036, ADR-0038). KEEPING the registry of companies (`check`) needs the platform admin mark: a company belongs to no product (the same one writes to several), so
 * no product role can stand for it. READING it (`checkRead`) is also open to any agent that holds a role in some product (ADR-0038): a PRODUCT_ADMIN links the contacts of their product to a
 * company and has to pick one, and every agent reads the company named on a ticket. The marks and roles are read from Tasuke, never from a token (golden rule 9). Company names and domains are not ticket content, which the platform admin does not read.
 */
export class CompanyAdministrationPolicy {
  check(actor: ActorRef): Result<void, CompanyAdministrationNotAllowedError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new CompanyAdministrationNotAllowedError('PLATFORM_ADMIN'));
  }

  checkRead(actor: ActorRef): Result<void, CompanyAdministrationNotAllowedError> {
    const allowed = actor.type === 'AGENT' && (isTenantAdmin(actor) || actor.memberships.length > 0);
    return allowed ? Ok(undefined) : Err(new CompanyAdministrationNotAllowedError('ANY_PRODUCT_ROLE'));
  }
}
