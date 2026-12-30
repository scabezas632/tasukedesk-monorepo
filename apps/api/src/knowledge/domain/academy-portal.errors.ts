import { DomainError } from '../../shared/kernel/domain-error.js';

type Language = 'es' | 'en';
/** The fields of a portal as the API calls them; a link is named by its place in the header. */
export type AcademyPortalField = 'name' | 'domain' | 'accountName' | 'signInUrl' | 'headerColor' | `welcome.${'title' | 'text'}.${Language}` | 'links' | `links.${number}.label.${Language}` | `links.${number}.url`;

/** ADR-0176 §3: what somebody decides of a portal breaks a rule. Names the field and a fixed reason, never what was written. */
export class InvalidAcademyPortalError extends DomainError {
  readonly code = 'INVALID_ACADEMY_PORTAL';
  constructor(
    readonly field: AcademyPortalField,
    readonly reason: 'TOO_LONG' | 'INVALID' | 'REQUIRED',
  ) {
    super(`Invalid academy portal: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** What a portal cannot be on without. `identity`: how its owner signs its customers. */
export type AcademyPortalNeed = 'domain' | 'accountName' | 'signInUrl' | 'identity';

/** ADR-0176 §2, §4: a portal is not turned on, nor left on, without what it needs to let somebody in. Says everything that is missing at once. */
export class AcademyPortalNotReadyError extends DomainError {
  readonly code = 'ACADEMY_PORTAL_NOT_READY';
  constructor(readonly missing: readonly AcademyPortalNeed[]) {
    super('The portal does not have all it needs to be on', { problemMembers: { missing: [...missing] } });
  }
}

/** ADR-0176 §2, «Un dominio, un portal»: another portal is on there. */
export class AcademyPortalDomainTakenError extends DomainError {
  readonly code = 'ACADEMY_PORTAL_DOMAIN_TAKEN';
  constructor() {
    super('Another portal is on in that domain');
  }
}

/** The group does not exist in this organization. */
export class AcademyPortalNotFoundError extends DomainError {
  readonly code = 'ACADEMY_PORTAL_NOT_FOUND';
  constructor() {
    super('There is no such portal');
  }
}
