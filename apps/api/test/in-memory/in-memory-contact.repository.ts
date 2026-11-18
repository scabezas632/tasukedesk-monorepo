import { Contact } from '../../src/contacts/domain/contact.js';
import type { ContactSnapshot, ExternalIdentity, GroupIdentity } from '../../src/contacts/domain/contact.js';
import { ContactAlreadyExistsError } from '../../src/contacts/domain/contact.errors.js';
import type { ContactIdPage, ContactRepository } from '../../src/contacts/domain/contact.repository.js';
import { normalizeDomain } from '../../src/contacts/domain/company-domain.js';
import { emailDomainOf, normalizeEmail } from '../../src/contacts/domain/email.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const sameIdentity = (a: ExternalIdentity, b: ExternalIdentity): boolean => a.productId === b.productId && a.externalUserId === b.externalUserId;
const sameGroupIdentity = (a: GroupIdentity, b: GroupIdentity): boolean => a.groupId === b.groupId && a.externalUserId === b.externalUserId;

/** Same contract as the Mongo repository, including the address and the external identities unique per tenant (ADR-0030 §6). */
export class InMemoryContactRepository implements ContactRepository {
  private readonly rows = new TenantRows<ContactSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Contact>> {
    return Promise.resolve(this.some(this.rows.get(id)));
  }

  findByEmail(email: string): Promise<Option<Contact>> {
    const normalized = normalizeEmail(email);
    return Promise.resolve(this.some(normalized === undefined ? undefined : [...this.rows.values()].find((r) => r.email === normalized)));
  }

  findByIdentity(identity: ExternalIdentity): Promise<Option<Contact>> {
    const productId = canonicalUuid(identity.productId); // as the Mongo repository: any spelling of a valid id is the same product, anything else is nobody's
    if (productId === undefined) return Promise.resolve(None);
    return Promise.resolve(this.some([...this.rows.values()].find((r) => r.identities.some((i) => sameIdentity(i, { ...identity, productId })))));
  }

  findByGroupIdentity(identity: GroupIdentity): Promise<Option<Contact>> {
    const groupId = canonicalUuid(identity.groupId);
    if (groupId === undefined) return Promise.resolve(None);
    return Promise.resolve(this.some([...this.rows.values()].find((r) => r.groupIdentities.some((i) => sameGroupIdentity(i, { ...identity, groupId })))));
  }

  idsWithoutCompanyByDomain(domain: string, page: ContactIdPage): Promise<string[]> {
    const after = page.afterId === undefined ? undefined : canonicalUuid(page.afterId);
    if (page.afterId !== undefined && after === undefined) return Promise.resolve([]);
    const ids = this.withoutCompany(domain).map((r) => r.id).sort();
    return Promise.resolve(ids.filter((id) => after === undefined || id > after).slice(0, page.limit));
  }

  countWithoutCompanyByDomain(domain: string): Promise<number> {
    return Promise.resolve(this.withoutCompany(domain).length);
  }

  save(contact: Contact): Promise<Result<void, ConcurrencyError | ContactAlreadyExistsError>> {
    const snapshot = contact.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Contact', snapshot.id)));
    const others = [...this.rows.values()].filter((r) => r.id !== snapshot.id);
    if (others.some((r) => r.email === snapshot.email)) return Promise.resolve(Err(new ContactAlreadyExistsError('EMAIL')));
    if (others.some((r) => r.identities.some((i) => snapshot.identities.some((mine) => sameIdentity(i, mine))))) return Promise.resolve(Err(new ContactAlreadyExistsError('IDENTITY')));
    if (others.some((r) => r.groupIdentities.some((i) => snapshot.groupIdentities.some((mine) => sameGroupIdentity(i, mine))))) return Promise.resolve(Err(new ContactAlreadyExistsError('IDENTITY')));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...contact.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** What is stored in the tenant of the context, as snapshots: the source of the in-memory reader. */
  snapshots(): ContactSnapshot[] {
    return this.rows.values();
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }

  /** As the Mongo index: the domain derived from the stored address, compared whole, and no company. */
  private withoutCompany(domain: string): ContactSnapshot[] {
    const normalized = normalizeDomain(domain);
    return normalized === undefined ? [] : this.rows.values().filter((r) => r.companyId === null && emailDomainOf(r.email) === normalized);
  }

  private some(row: ContactSnapshot | undefined): Option<Contact> {
    return row === undefined ? None : Some(Contact.fromSnapshot(row));
  }
}
