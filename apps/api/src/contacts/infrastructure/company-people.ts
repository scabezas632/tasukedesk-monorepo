import type { CompanyPeopleDirectory } from '../../knowledge/application/ports/company-people.directory.js';
import type { ContactReader } from '../application/ports/contact.reader.js';

/** What the contacts context tells the academy of the company of whoever follows its training (ADR-0170 §10): who belongs to it now, by name, never their address (golden rule 7). Nothing is logged. */
export class ContactsCompanyPeople implements CompanyPeopleDirectory {
  constructor(private readonly contacts: Pick<ContactReader, 'findById' | 'namesInCompany'>) {}

  async colleaguesOf(contactId: string): Promise<ReadonlyMap<string, string>> {
    const found = await this.contacts.findById(contactId);
    const companyId = found.isNone() ? null : found.unwrap().companyId;
    return companyId === null ? new Map() : this.contacts.namesInCompany(companyId);
  }
}
