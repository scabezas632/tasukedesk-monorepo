import { isPrivacyOfficer } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PersonalDataNotAllowedError } from '../domain/privacy.errors.js';

/** Pure (ADR-0191 §2): everything about personal data is of the «Responsable de privacidad» only, whoever administers the organization included. */
export class PrivacyPolicy {
  mayAttend(actor: ActorRef): Result<void, PersonalDataNotAllowedError> {
    return isPrivacyOfficer(actor) ? Ok(undefined) : Err(new PersonalDataNotAllowedError());
  }
}
