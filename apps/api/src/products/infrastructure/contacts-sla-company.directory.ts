import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { SlaCompanyDirectory } from '../application/ports/sla-company.directory.js';

/**
 * Implements the products port `SlaCompanyDirectory` (ADR-0060 §3) over the contacts' company registry of the tenant, the way contacts reads the products' teams
 * (`ProductsHelpDeskDirectory`): the products application never sees a `Company`. One read per company asked: a page asks at most 100.
 */
export class ContactsSlaCompanyDirectory implements SlaCompanyDirectory {
  constructor(private readonly companies: CompanyRepository) {}

  async namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(companyIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined))]; // BSON UUIDs would throw on the rest
    const found = await Promise.all(ids.map(async (id) => [id, await this.companies.findById(id)] as const));
    return new Map(found.filter(([, company]) => company.isSome()).map(([id, company]) => [id, company.unwrap().toSnapshot().name]));
  }
}
