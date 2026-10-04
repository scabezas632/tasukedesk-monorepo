import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';

/**
 * Pure (ADR-0032): keeping the registry of companies needs the platform admin mark. A company belongs to no product (the
 * same one writes to several), so no product role can stand for it, and the mark is read from Tasuke, never from a token
 * (golden rule 9). Company names and domains are not ticket content, which the platform admin does not read.
 */
export class CompanyAdministrationPolicy {
  check(actor: ActorRef): Result<void, CompanyAdministrationNotAllowedError> {
    return actor.type === 'AGENT' && actor.platformAdmin ? Ok(undefined) : Err(new CompanyAdministrationNotAllowedError('PLATFORM_ADMIN'));
  }
}
