import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyRepository } from '../domain/company.repository.js';

/**
 * ADR-0121 §6: the company of the organization a reader names by its id, or else by its exact name, compared as the registry's uniqueness compares it
 * (`companyNameKey`, ADR-0032): letter case, surrounding blanks and the Unicode form do not count; a part of a name never matches. `None` when nobody has it.
 * It answers an id only: the name stays with the company (tenant-scoped, like the repository it reads).
 */
export class RepositoryCompanyLookup {
  constructor(private readonly companies: CompanyRepository) {}

  async idOf(idOrName: string): Promise<Option<string>> {
    const id = canonicalUuid(idOrName.trim());
    if (id !== undefined) {
      const byId = await this.companies.findById(id);
      if (byId.isSome()) return byId.map((company) => company.id);
    }
    if (idOrName.trim() === '') return None;
    return (await this.companies.findByName(idOrName)).map((company) => company.id);
  }
}
