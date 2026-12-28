import { DomainError } from '../../shared/kernel/domain-error.js';
import type { CustomerAuthenticationFailureReason, CustomerIdentityUnavailableReason } from './customer-authentication.errors.js';

// Messages are constant and name nobody: never a token, a code, an address, a name or an external user id (golden rule 7).

/** Why a customer did not enter a portal (ADR-0176 §4). Constants for the server log: the page never says which. */
export type PortalSignInFailureReason =
  | CustomerAuthenticationFailureReason
  | CustomerIdentityUnavailableReason
  /** No portal is on in that domain. */
  | 'NO_PORTAL'
  /** Its product or its group does not say how it signs its customers. */
  | 'IDENTITY_NOT_CONFIGURED'
  | 'TOKEN_REPLAYED'
  /** The code of the return is not one, was used or is late. */
  | 'UNKNOWN_CODE'
  /** The visit did not begin in this browser, or not in this domain. */
  | 'ANOTHER_VISIT'
  | 'VISIT_EXPIRED'
  /** Its keys changed, or it was turned off and on, between the return and the end of the visit. */
  | 'PORTAL_CHANGED'
  /** Lost races for the same contact: another try may well succeed. */
  | 'CONTACT_BUSY';

/** The page of the portal says only that it did not work. */
export class PortalSignInFailedError extends DomainError {
  readonly code = 'PORTAL_SIGN_IN_FAILED';
  constructor(readonly reason: PortalSignInFailureReason) {
    super('The customer could not enter the portal');
  }
}
