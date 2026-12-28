import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AcademyPortalDomainTakenError } from './academy-portal.errors.js';
import type { AcademyPortal, AcademyPortalOwner } from './academy-portal.js';

/** The `academy_portals` collection (ADR-0176 §1), in the organization of the context. */
export interface AcademyPortalRepository {
  /** That of the product or of the group, or the initial one while nobody set it up. */
  of(owner: AcademyPortalOwner): Promise<AcademyPortal>;
  /** The one that is on in that domain. One that is off holds no domain. */
  atDomain(domain: string): Promise<Option<AcademyPortal>>;
  /** Every domain where one is on, with the id of its owner. */
  takenDomains(): Promise<ReadonlyMap<string, string>>;
  /** Writes it with its events (ADR-0021), conditional on the version it was loaded with. Of two that are turned on in one domain, the second is refused. Never inside an enclosing unit of work. */
  save(portal: AcademyPortal): Promise<Result<void, ConcurrencyError | AcademyPortalDomainTakenError>>;
  /** Its owner is gone, and it goes without an event of its own. Idempotent. */
  forget(owner: AcademyPortalOwner): Promise<void>;
}
