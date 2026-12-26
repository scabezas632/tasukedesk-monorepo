import type { BulletinCompanies, BulletinCompany } from '../../src/bulletins/application/ports/bulletin-companies.js';

/** Same contract as the contacts context: the companies of the organization by name, and the one of each contact. */
export class InMemoryBulletinCompanies implements BulletinCompanies {
  /** The company of each contact that has one. */
  readonly ofContact = new Map<string, string>();
  /** The contacts whose company was asked. */
  readonly asked: string[] = [];

  constructor(private readonly companies: readonly BulletinCompany[] = []) {}

  page({ limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinCompany[]> {
    const newest = [...this.companies].sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve(newest.filter(({ id }) => after === undefined || id < after).slice(0, limit));
  }

  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(new Map(this.companies.filter(({ id }) => companyIds.includes(id)).map(({ id, name }) => [id, name])));
  }

  companyOf(contactId: string): Promise<string | null> {
    this.asked.push(contactId);
    return Promise.resolve(this.ofContact.get(contactId) ?? null);
  }
}
