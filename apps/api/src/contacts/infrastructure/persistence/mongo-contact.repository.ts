import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { CONTACT_BOUNCE_CODES, Contact } from '../../domain/contact.js';
import type { BouncedAddress, ContactBounceCode, ExternalIdentity, GroupIdentity } from '../../domain/contact.js';
import { ContactAlreadyExistsError } from '../../domain/contact.errors.js';
import type { ContactIdPage, ContactRepository } from '../../domain/contact.repository.js';
import { normalizeDomain } from '../../domain/company-domain.js';
import { emailDomainOf, normalizeEmail } from '../../domain/email.js';
import { searchTokens } from '../../application/contact-search.js';
import { CONTACT_EMAIL_INDEX_KEY, CONTACT_GROUP_IDENTITY_INDEX_KEY, CONTACT_IDENTITY_INDEX_KEY } from './contact.schema.js';
import type { ContactDoc } from './contact.schema.js';

/** The flag as the aggregate holds it: only a whole one (date, known code and address) is a flag. */
const bouncedAddressOf = (doc: ContactDoc): BouncedAddress | null => {
  const { bounce } = doc;
  const email = doc.pii.bouncedEmail;
  if (bounce === undefined || bounce === null || typeof email !== 'string' || !CONTACT_BOUNCE_CODES.includes(bounce.code as ContactBounceCode)) return null;
  return { email, code: bounce.code as ContactBounceCode, at: bounce.at };
};

const toAggregate = (doc: ContactDoc): Contact =>
  Contact.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    email: doc.pii.email,
    displayName: doc.pii.displayName,
    companyId: doc.companyId === null ? null : fromBinary(doc.companyId),
    identities: doc.identities.map((i) => ({ productId: fromBinary(i.productId), externalUserId: i.externalUserId })),
    groupIdentities: (doc.groupIdentities ?? []).map((i) => ({ groupId: fromBinary(i.groupId), externalUserId: i.externalUserId })),
    bouncedAddress: bouncedAddressOf(doc),
    bounceClearedAt: doc.bounceClearedAt ?? null,
    lastActivityAt: doc.lastActivityAt ?? null,
    frozenAt: doc.frozenAt ?? null,
  });

// Each filter repeats the filter of the partial index that serves it: without it the planner cannot prove the index covers
// the query and scans (checked with explain). The tenant, the first key of both, is added by the TenantScopedCollection. `$elemMatch` keeps product and user id on the SAME identity: two separate
// conditions on an array of identities would match a product of one identity with the user id of another.
export const emailFilter = (email: string) => ({ 'pii.email': { $eq: email, $type: 'string' as const } });
export const identityFilter = (identity: ExternalIdentity) => ({
  identities: { $elemMatch: { productId: toBinary(identity.productId), externalUserId: identity.externalUserId } },
  'identities.externalUserId': { $exists: true },
});
export const groupIdentityFilter = (identity: GroupIdentity) => ({
  groupIdentities: { $elemMatch: { groupId: toBinary(identity.groupId), externalUserId: identity.externalUserId } },
  'groupIdentities.externalUserId': { $exists: true },
});

/** ADR-0092 §1: the contacts of a (normalized) domain that have no company, what the index on the domain of the address serves. The tenant is added by the chokepoint. */
export const withoutCompanyByDomainFilter = (domain: string) => ({ 'pii.emailDomain': domain, companyId: null });

const sameKeys = (keyPattern: unknown, key: Record<string, number>): boolean => typeof keyPattern === 'object' && keyPattern !== null && JSON.stringify(Object.keys(keyPattern)) === JSON.stringify(Object.keys(key));

export class MongoContactRepository implements ContactRepository {
  constructor(
    private readonly contacts: TenantScopedCollection<ContactDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Contact>> {
    const doc = await this.contacts.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByEmail(email: string): Promise<Option<Contact>> {
    const normalized = normalizeEmail(email);
    if (normalized === undefined) return None;
    const doc = await this.contacts.findOne(emailFilter(normalized));
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByIdentity(identity: ExternalIdentity): Promise<Option<Contact>> {
    const productId = canonicalUuid(identity.productId);
    if (productId === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.contacts.findOne(identityFilter({ productId, externalUserId: identity.externalUserId }));
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByGroupIdentity(identity: GroupIdentity): Promise<Option<Contact>> {
    const groupId = canonicalUuid(identity.groupId);
    if (groupId === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.contacts.findOne(groupIdentityFilter({ groupId, externalUserId: identity.externalUserId }));
    return doc === null ? None : Some(toAggregate(doc));
  }

  async idsWithoutCompanyByDomain(domain: string, page: ContactIdPage): Promise<string[]> {
    const normalized = normalizeDomain(domain);
    if (normalized === undefined) return [];
    const after = page.afterId === undefined ? undefined : canonicalUuid(page.afterId);
    if (page.afterId !== undefined && after === undefined) return []; // not an id: no page follows it, and a BSON UUID would throw on it
    const filter = { ...withoutCompanyByDomainFilter(normalized), ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) };
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$gt` on it, and the keyset needs it on `_id`.
    const docs = await this.contacts.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit: page.limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async countWithoutCompanyByDomain(domain: string): Promise<number> {
    const normalized = normalizeDomain(domain);
    return normalized === undefined ? 0 : this.contacts.driver.countDocuments(withoutCompanyByDomainFilter(normalized));
  }

  /**
   * The products of the identities are products that know the contact (ADR-0057): a new contact is written with them; a contact that already exists ADDS them (`$addToSet`,
   * after the versioned write and in the SAME unit of work, `AggregateWriter.atomically`), because the column also holds the products its tickets added and a `$set`
   * would erase them.
   */
  async save(contact: Contact): Promise<Result<void, ConcurrencyError | ContactAlreadyExistsError>> {
    const s = contact.toSnapshot();
    const identityProducts = [...new Set(s.identities.map((i) => i.productId))].map(toBinary);
    const isNew = contact.version === 0;
    const document = {
      _id: toBinary(s.id),
      companyId: s.companyId === null ? null : toBinary(s.companyId),
      identities: s.identities.map((i) => ({ productId: toBinary(i.productId), externalUserId: i.externalUserId })),
      // Written only when there is one: a contact without group identities keeps its document as it was (no empty array added to every contact).
      ...(s.groupIdentities.length === 0 ? {} : { groupIdentities: s.groupIdentities.map((i) => ({ groupId: toBinary(i.groupId), externalUserId: i.externalUserId })) }),
      bounce: s.bouncedAddress === null ? null : { at: s.bouncedAddress.at, code: s.bouncedAddress.code },
      bounceClearedAt: s.bounceClearedAt,
      lastActivityAt: s.lastActivityAt,
      frozenAt: s.frozenAt,
      pii: { email: s.email, displayName: s.displayName, nameTokens: searchTokens(s.displayName), bouncedEmail: s.bouncedAddress?.email ?? null, emailDomain: emailDomainOf(s.email) ?? null },
      ...(isNew ? { knownInProductIds: identityProducts } : {}),
    };
    try {
      // One unit of work (joining the caller's, if any): the versioned write, its outbox rows and the products added commit together or not at all.
      return await this.writer.atomically(async () => {
        const saved = await this.writer.saveAggregate(this.contacts, contact, { aggregateType: 'Contact', document });
        if (saved.isOk() && !isNew && identityProducts.length > 0) await this.contacts.updateOne({ _id: document._id }, { $addToSet: { knownInProductIds: { $each: identityProducts } } });
        return saved;
      });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the address and identity indexes mean.
      const keyPattern = (error as { keyPattern?: unknown }).keyPattern;
      if (isDuplicateKeyOn(error, ...(Object.keys(CONTACT_EMAIL_INDEX_KEY) as [string, string]))) return Err(new ContactAlreadyExistsError('EMAIL'));
      if (sameKeys(keyPattern, CONTACT_IDENTITY_INDEX_KEY) && isDuplicateKeyOn(error, ...(Object.keys(CONTACT_IDENTITY_INDEX_KEY) as [string, string, string]))) return Err(new ContactAlreadyExistsError('IDENTITY'));
      if (sameKeys(keyPattern, CONTACT_GROUP_IDENTITY_INDEX_KEY) && isDuplicateKeyOn(error, ...(Object.keys(CONTACT_GROUP_IDENTITY_INDEX_KEY) as [string, string, string]))) return Err(new ContactAlreadyExistsError('IDENTITY'));
      throw error;
    }
  }
}
