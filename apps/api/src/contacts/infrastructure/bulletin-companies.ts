import type { BulletinCompanies, BulletinCompany } from '../../bulletins/application/ports/bulletin-companies.js';
import type { CompanyReader } from '../application/ports/company.reader.js';
import type { ContactReader } from '../application/ports/contact.reader.js';

/** What the contacts context tells Shirase (ADR-0173 §2): the companies by their name, never their domains nor their people, and the one of whoever reads a bulletin. Nothing is logged. */
export class ContactsBulletinCompanies implements BulletinCompanies {
  constructor(
    private readonly contacts: Pick<ContactReader, 'findById'>,
    private readonly companies: Pick<CompanyReader, 'page' | 'namesOf'>,
  ) {}

  async page(criteria: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinCompany[]> {
    return (await this.companies.page(criteria)).map(({ id, name }) => ({ id, name }));
  }

  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.companies.namesOf(companyIds);
  }

  async companyOf(contactId: string): Promise<string | null> {
    const found = await this.contacts.findById(contactId);
    return found.isNone() ? null : found.unwrap().companyId;
  }
}
