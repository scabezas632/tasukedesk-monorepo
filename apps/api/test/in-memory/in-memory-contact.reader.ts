import { searchTokens } from '../../src/contacts/application/contact-search.js';
import type { ContactKnownProducts } from '../../src/contacts/application/ports/contact-known-products.js';
import { MAX_EMAIL_LOOKUP } from '../../src/contacts/application/ports/contact.reader.js';
import type { ContactListCriteria, ContactReader, ContactRow, ContactTextMatch, FrozenContactRow } from '../../src/contacts/application/ports/contact.reader.js';
import { normalizeEmail } from '../../src/contacts/domain/email.js';
import type { ContactSnapshot } from '../../src/contacts/domain/contact.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/**
 * Same contract as the Mongo reader, over the rows of an in-memory contact repository. It is also the in-memory `ContactKnownProducts`: the products a ticket made know a
 * contact are kept here, per tenant, and joined with the products of the contact's identities, as the Mongo column holds both.
 */
export class InMemoryContactReader implements ContactReader, ContactKnownProducts {
  private readonly marked = new TenantRows<Set<string>>();

  constructor(private readonly source: { snapshots(): ContactSnapshot[] }) {}

  markKnownIn(contactId: string, productId: string): Promise<void> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined || !this.source.snapshots().some((s) => s.id === contact)) return Promise.resolve();
    this.marked.set(contact, new Set([...(this.marked.get(contact) ?? []), product]));
    return Promise.resolve();
  }

  page(criteria: ContactListCriteria): Promise<readonly ContactRow[]> {
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    const companyId = criteria.companyId === undefined ? undefined : canonicalUuid(criteria.companyId);
    if ((criteria.after !== undefined && after === undefined) || (criteria.companyId !== undefined && companyId === undefined)) return Promise.resolve([]);
    const rows = this.rows()
      .filter((row) => row.knownInProductIds.some((p) => criteria.productIds.includes(p)))
      .filter((row) => companyId === undefined || row.companyId === companyId)
      .filter((row) => criteria.withoutFrozen !== true || row.frozenAt === undefined)
      .filter((row) => after === undefined || row.id < after)
      .filter((row) => criteria.match === undefined || this.matches(row, criteria.match, criteria.emailProductIds))
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows);
  }

  findById(id: string): Promise<Option<ContactRow>> {
    const canonical = canonicalUuid(id);
    const found = canonical === undefined ? undefined : this.rows().find((row) => row.id === canonical);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  findByIds(ids: readonly string[]): Promise<readonly ContactRow[]> {
    const asked = new Set(ids.map(canonicalUuid));
    return Promise.resolve(this.rows().filter((row) => asked.has(row.id)));
  }

  namesInCompany(companyId: string): Promise<ReadonlyMap<string, string>> {
    const canonical = canonicalUuid(companyId);
    return Promise.resolve(new Map(canonical === undefined ? [] : this.rows().flatMap((row) => (row.companyId === canonical && row.frozenAt === undefined ? [[row.id, row.displayName] as const] : []))));
  }

  findByEmails(emails: readonly string[]): Promise<readonly ContactRow[]> {
    const normalized = new Set(emails.slice(0, MAX_EMAIL_LOOKUP).map(normalizeEmail).filter((email): email is string => email !== undefined));
    return Promise.resolve(this.rows().filter((row) => normalized.has(row.email)));
  }

  findFrozen({ limit, after }: Parameters<ContactReader['findFrozen']>[0]): Promise<readonly FrozenContactRow[]> {
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return Promise.resolve([]);
    const latestFirst = (a: Pick<FrozenContactRow, 'id' | 'frozenAt'>, b: Pick<FrozenContactRow, 'id' | 'frozenAt'>): number => b.frozenAt.getTime() - a.frozenAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const frozen = this.rows().flatMap((row) => (row.frozenAt === undefined ? [] : [{ ...row, frozenAt: row.frozenAt }]));
    const rest = after === undefined || afterId === undefined ? frozen : frozen.filter((row) => latestFirst({ id: afterId, frozenAt: after.frozenAt }, row) < 0);
    return Promise.resolve(rest.sort(latestFirst).slice(0, limit));
  }

  findByName(name: string, limit: number): Promise<readonly ContactRow[]> {
    const terms = searchTokens(name);
    const found = this.rows().filter((row) => terms.length > 0 && terms.every((term) => searchTokens(row.displayName).some((token) => token.startsWith(term))));
    return Promise.resolve(found.sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, limit));
  }

  private matches(row: ContactRow, match: ContactTextMatch, emailProductIds: readonly string[]): boolean {
    const tokens = searchTokens(row.displayName);
    const byName = match.nameTerms.length > 0 && match.nameTerms.every((term) => tokens.some((token) => token.startsWith(term)));
    const byCompany = row.companyId !== null && match.companyIds.includes(row.companyId);
    const byEmail = match.emailPrefix !== undefined && match.emailPrefix !== '' && row.knownInProductIds.some((p) => emailProductIds.includes(p)) && row.email.startsWith(match.emailPrefix);
    return byName || byCompany || byEmail;
  }

  private rows(): ContactRow[] {
    return this.source.snapshots().map((s) => ({
      id: s.id,
      displayName: s.displayName,
      email: s.email,
      companyId: s.companyId,
      knownInProductIds: [...new Set([...s.identities.map((i) => i.productId), ...(this.marked.get(s.id) ?? [])])],
      ...(s.frozenAt === null ? {} : { frozenAt: s.frozenAt }),
    }));
  }
}
