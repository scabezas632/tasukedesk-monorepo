import type { FrozenContact, KnownContact, PersonDirectory } from '../../privacy/application/ports/person-directory.js';
import type { CompanyReader } from '../application/ports/company.reader.js';
import type { ContactReader, ContactRow } from '../application/ports/contact.reader.js';

/** What the contacts context tells whoever attends the requests about personal data (ADR-0191 §1): who may be the person, whatever products know them. Nothing is logged. */
export class ContactsPersonDirectory implements PersonDirectory {
  constructor(
    private readonly contacts: Pick<ContactReader, 'findByIds' | 'findByEmails' | 'findByName' | 'findFrozen'>,
    private readonly companies: Pick<CompanyReader, 'namesOf'>,
  ) {}

  async byEmail(email: string): Promise<readonly KnownContact[]> {
    return this.known(await this.contacts.findByEmails([email]));
  }

  async byName(name: string, limit: number): Promise<readonly KnownContact[]> {
    return this.known(await this.contacts.findByName(name, limit));
  }

  async byIds(contactIds: readonly string[]): Promise<readonly KnownContact[]> {
    return this.known(contactIds.length === 0 ? [] : await this.contacts.findByIds(contactIds));
  }

  async frozen({ limit, after }: Parameters<PersonDirectory['frozen']>[0]): Promise<readonly FrozenContact[]> {
    const rows = await this.contacts.findFrozen({ limit, ...(after === undefined ? {} : { after: { id: after.contactId, frozenAt: after.frozenAt } }) });
    const known = await this.known(rows);
    return rows.flatMap(({ frozenAt }, n) => (known[n] === undefined ? [] : [{ ...known[n], frozenAt }]));
  }

  private async known(rows: readonly ContactRow[]): Promise<readonly KnownContact[]> {
    const companyIds = [...new Set(rows.flatMap(({ companyId }) => companyId ?? []))];
    const names = companyIds.length === 0 ? new Map<string, string>() : await this.companies.namesOf(companyIds);
    return rows.map(({ id, displayName, email, companyId }) => ({ contactId: id, displayName, email, companyName: companyId === null ? null : (names.get(companyId) ?? null) }));
  }
}
