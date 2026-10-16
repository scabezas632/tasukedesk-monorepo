import type { SlaCompanyDirectory } from '../../src/products/application/ports/sla-company.directory.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** The companies of the organization the products context may name (ADR-0060 §3): set by the test, by canonical id. */
export class FakeSlaCompanyDirectory implements SlaCompanyDirectory {
  readonly companies = new Map<string, string>();

  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const found = companyIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined && this.companies.has(id));
    return Promise.resolve(new Map(found.map((id) => [id, this.companies.get(id) ?? ''])));
  }
}
