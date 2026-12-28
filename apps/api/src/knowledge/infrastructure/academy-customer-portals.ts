import type { CustomerPortal, CustomerPortals } from '../../contacts/application/ports/customer-portals.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { AcademyPortalRepository } from '../domain/academy-portal.repository.js';

/** The portals of the academy (ADR-0176), for who lets their customers in. */
export class AcademyCustomerPortals implements CustomerPortals {
  constructor(private readonly portals: Pick<AcademyPortalRepository, 'atDomain'>) {}

  async onAt(domain: string): Promise<Option<CustomerPortal>> {
    const found = await this.portals.atDomain(domain);
    if (found.isNone()) return None;
    const { owner, signInUrl, onSince } = found.unwrap().toSnapshot();
    return signInUrl === null || onSince === null ? None : Some({ owner, signInUrl, onSince });
  }
}
