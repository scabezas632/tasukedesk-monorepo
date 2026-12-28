import type { CustomerIdentityOwner, CustomerTokenClaims } from './ports/customer-token.verifier.js';
import type { ResolvedContact, SystemUserClaims } from './resolve-contact.js';

/** The person that a verified token speaks of, in the product or the group that signed it. */
export function systemUserOf(owner: CustomerIdentityOwner, { externalUserId, email, displayName, companyName }: CustomerTokenClaims): SystemUserClaims {
  const person = { externalUserId, email, displayName, ...(companyName === undefined ? {} : { companyName }) };
  return owner.productId === undefined ? { groupId: owner.groupId, ...person } : { productId: owner.productId, ...person };
}

/**
 * The scope is the token's word AND a company to scope to, the one the token names if it names one: a company-wide view of nothing is no view at all, and one of another company is not what the
 * product gave.
 */
export const companyScopeOf = (claims: Pick<CustomerTokenClaims, 'companyScope'>, { companyId, claimedCompanyUnknown }: ResolvedContact): boolean =>
  claims.companyScope && companyId !== null && claimedCompanyUnknown !== true;
