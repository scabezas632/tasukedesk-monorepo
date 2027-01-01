import type { KnowledgeReaderNames, ReaderName } from '../../knowledge/application/ports/knowledge-reader-names.js';
import type { CompanyReader } from '../application/ports/company.reader.js';
import type { ContactReader } from '../application/ports/contact.reader.js';

/** What the contacts context tells the academy of whoever completed something in it (ADR-0170 §9): their name and their company now, never their address (golden rule 7). Nothing is logged. */
export class ContactsReaderNames implements KnowledgeReaderNames {
  constructor(
    private readonly contacts: Pick<ContactReader, 'findByIds'>,
    private readonly companies: Pick<CompanyReader, 'namesOf'>,
  ) {}

  async namesOf(contactIds: readonly string[]): Promise<ReadonlyMap<string, ReaderName>> {
    const rows = contactIds.length === 0 ? [] : await this.contacts.findByIds(contactIds);
    const companyIds = [...new Set(rows.flatMap(({ companyId }) => companyId ?? []))];
    const companies = companyIds.length === 0 ? new Map<string, string>() : await this.companies.namesOf(companyIds);
    return new Map(rows.map(({ id, displayName, companyId, frozenAt }) => [id, { name: displayName, company: (companyId === null ? undefined : companies.get(companyId)) ?? null, ...(frozenAt === undefined ? {} : { frozenAt }) }]));
  }
}
