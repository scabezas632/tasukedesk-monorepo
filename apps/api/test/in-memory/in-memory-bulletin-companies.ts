import type { BulletinCompanies, BulletinCompany } from '../../src/bulletins/application/ports/bulletin-companies.js';

/** Same contract as the contacts context: the companies of the organization by name. */
export class InMemoryBulletinCompanies implements BulletinCompanies {
  constructor(private readonly companies: readonly BulletinCompany[] = []) {}

  page({ limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinCompany[]> {
    const newest = [...this.companies].sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve(newest.filter(({ id }) => after === undefined || id < after).slice(0, limit));
  }

  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(new Map(this.companies.filter(({ id }) => companyIds.includes(id)).map(({ id, name }) => [id, name])));
  }
}
