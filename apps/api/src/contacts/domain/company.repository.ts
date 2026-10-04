import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Company } from './company.js';
import type { CompanyDomainTakenError, CompanyNameTakenError } from './company.errors.js';

export interface CompanyRepository {
  findById(id: string): Promise<Option<Company>>;
  /** The company that owns the e-mail domain. The domain is the normalized form (`normalizeDomain`); the match is on the whole domain. */
  findByDomain(domain: string): Promise<Option<Company>>;
  /** By name, however it is typed (`companyNameKey`). */
  findByName(name: string): Promise<Option<Company>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(CompanyNameTakenError)` / `Err(CompanyDomainTakenError)` when another
   * company has the name or a domain: the unique indexes decide, so two concurrent writers cannot both succeed.
   */
  save(company: Company): Promise<Result<void, ConcurrencyError | CompanyNameTakenError | CompanyDomainTakenError>>;
}
