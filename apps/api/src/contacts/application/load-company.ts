import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Company } from '../domain/company.js';
import { CompanyNotFoundError } from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';

/**
 * `Option` to `Result` for an id that arrives from outside: any spelling of a valid id finds the company, and a value that
 * is not an id answers "not found" without asking the store, which would throw on it.
 */
export async function loadCompany(companies: CompanyRepository, companyId: string): Promise<Result<Company, CompanyNotFoundError>> {
  const id = canonicalUuid(companyId);
  const found = id === undefined ? undefined : await companies.findById(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new CompanyNotFoundError(id ?? 'unknown'));
}
