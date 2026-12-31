import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { PersonalDataRequest } from '../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import { PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import type { PersonalDataNotAllowedError } from '../domain/privacy.errors.js';
import type { PrivacyPolicy } from './privacy.policy.js';

/** Policy first, store second: whoever may not attend a request does not learn whether it exists. */
export async function loadRequest(
  { policy, requests }: { readonly policy: PrivacyPolicy; readonly requests: Pick<PersonalDataRequestRepository, 'findById'> },
  { actor, requestId }: { readonly actor: ActorRef; readonly requestId: string },
): Promise<Result<PersonalDataRequest, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError>> {
  const allowed = policy.mayAttend(actor);
  if (allowed.isErr()) return allowed;
  const id = canonicalUuid(requestId);
  const found = id === undefined ? undefined : await requests.findById(id);
  return found === undefined || found.isNone() ? Err(new PersonalDataRequestNotFoundError()) : Ok(found.unwrap());
}
