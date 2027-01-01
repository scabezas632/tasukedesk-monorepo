import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { searchTokens } from '../../application/contact-search.js';
import { MAX_EMAIL_LOOKUP } from '../../application/ports/contact.reader.js';
import type { ContactListCriteria, ContactReader, ContactRow, ContactTextMatch, FrozenContactRow } from '../../application/ports/contact.reader.js';
import { normalizeEmail } from '../../domain/email.js';
import type { ContactDoc } from './contact.schema.js';
import { literalPrefix } from './literal-prefix.js';

/** The order of the directory: newest first by id (UUIDv7 is the order of creation), which no write changes. The contacts are those of the tenant of the context (ADR-0030 §6). */
export const CONTACT_LIST_SORT = { _id: -1 } as const;
/** ADR-0191 §5: the latest frozen first, as its index is. */
const CONTACT_FROZEN_SORT = { frozenAt: -1, _id: -1 } as const;

/** What the store reads of a contact for the directory: never its identities (external user ids), its search keys nor its version. */
export const CONTACT_LIST_PROJECTION = { 'pii.displayName': 1, 'pii.email': 1, companyId: 1, knownInProductIds: 1, frozenAt: 1 } as const;

type Clause = Record<string, unknown>;

const nameClause = (terms: readonly string[]): Clause => ({ 'pii.nameTokens': { $all: terms.map((term) => new RegExp(literalPrefix(term))) } });

const binaries = (ids: readonly string[]) => ids.map(canonicalUuid).filter((id): id is string => id !== undefined).map(toBinary);

/** The alternatives of a text search, or `undefined` when none can match. Each repeats what lets its index serve it (the partial filter of the address index). */
function matchClause(match: ContactTextMatch, emailProductIds: readonly string[]): Clause | undefined {
  const alternatives: Clause[] = [];
  if (match.nameTerms.length > 0) alternatives.push(nameClause(match.nameTerms));
  const companies = binaries(match.companyIds);
  if (companies.length > 0) alternatives.push({ companyId: { $in: companies } });
  const emailProducts = binaries(emailProductIds);
  if (match.emailPrefix !== undefined && match.emailPrefix !== '' && emailProducts.length > 0) {
    alternatives.push({ knownInProductIds: { $in: emailProducts }, 'pii.email': { $regex: literalPrefix(match.emailPrefix), $type: 'string' } });
  }
  if (alternatives.length === 0) return undefined;
  return alternatives.length === 1 ? alternatives[0] : { $or: alternatives };
}

/**
 * The query of a page, or `undefined` when nothing can match: no product in scope, a cursor or a company that is not an id (the BSON conversion would throw on it), a search
 * with nothing to compare. The scope leads (`knownInProductIds`), so the index `tenantId, knownInProductIds, _id` serves a plain page in its order; a search adds its alternatives.
 */
export function contactListFilter(criteria: ContactListCriteria): Clause | undefined {
  const products = binaries(criteria.productIds);
  if (products.length === 0) return undefined;
  const filter: Clause = { knownInProductIds: { $in: products } };
  if (criteria.companyId !== undefined) {
    const companyId = canonicalUuid(criteria.companyId);
    if (companyId === undefined) return undefined;
    filter['companyId'] = toBinary(companyId);
  }
  if (criteria.withoutFrozen === true) filter['frozenAt'] = null;
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  if (criteria.match !== undefined) {
    const match = matchClause(criteria.match, criteria.emailProductIds);
    if (match === undefined) return undefined;
    const clashes = Object.keys(match).some((key) => key in filter); // a key of the search that the scope or a filter already holds must not replace it
    Object.assign(filter, clashes ? { $and: [match] } : match);
  }
  return filter;
}

const rowOf = (doc: ContactDoc): ContactRow => ({
  id: fromBinary(doc._id),
  displayName: doc.pii.displayName,
  email: doc.pii.email,
  companyId: doc.companyId === null ? null : fromBinary(doc.companyId),
  knownInProductIds: (doc.knownInProductIds ?? []).map(fromBinary),
  ...(doc.frozenAt instanceof Date ? { frozenAt: doc.frozenAt } : {}),
});

/** ADR-0057: the directory of contacts over the `contacts` collection, through the driver (Mongoose casts a BSON UUID and refuses `$lt` on it, which the keyset needs). */
export class MongoContactReader implements ContactReader {
  constructor(private readonly contacts: TenantScopedCollection<ContactDoc>) {}

  async page(criteria: ContactListCriteria): Promise<readonly ContactRow[]> {
    const filter = contactListFilter(criteria);
    if (filter === undefined) return [];
    const docs = await this.contacts.driver.find(filter, { projection: CONTACT_LIST_PROJECTION, sort: CONTACT_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async findById(id: string): Promise<Option<ContactRow>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.contacts.driver.findOne({ _id: toBinary(canonical) }, { projection: CONTACT_LIST_PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }

  async findByIds(ids: readonly string[]): Promise<readonly ContactRow[]> {
    const asked = [...new Set(ids.map(canonicalUuid).filter((id): id is string => id !== undefined))].map(toBinary);
    if (asked.length === 0) return [];
    return (await this.contacts.driver.find({ _id: { $in: asked } }, { projection: CONTACT_LIST_PROJECTION })).map(rowOf);
  }

  async namesInCompany(companyId: string): Promise<ReadonlyMap<string, string>> {
    const canonical = canonicalUuid(companyId);
    if (canonical === undefined) return new Map(); // BSON UUIDs would throw on it
    const docs = await this.contacts.driver.find({ companyId: toBinary(canonical), frozenAt: null }, { projection: { 'pii.displayName': 1 } });
    return new Map(docs.map(({ _id, pii }) => [fromBinary(_id), pii.displayName]));
  }

  /** One query on the address index (`tenantId, pii.email`), which serves it only because the filter repeats the type the index is partial by. */
  async findByEmails(emails: readonly string[]): Promise<readonly ContactRow[]> {
    const normalized = [...new Set(emails.slice(0, MAX_EMAIL_LOOKUP).map(normalizeEmail).filter((email): email is string => email !== undefined))];
    if (normalized.length === 0) return [];
    const docs = await this.contacts.driver.find({ 'pii.email': { $in: normalized, $type: 'string' } }, { projection: CONTACT_LIST_PROJECTION, limit: normalized.length });
    return docs.map(rowOf);
  }

  /** By the index of the frozen ones, which serves it only because the filter repeats the type it is partial by; the range after the cursor bounds it. */
  async findFrozen({ limit, after }: Parameters<ContactReader['findFrozen']>[0]): Promise<readonly FrozenContactRow[]> {
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return []; // BSON UUIDs would throw on it
    const from = after === undefined || afterId === undefined ? {} : { $lte: after.frozenAt };
    const rest = after === undefined || afterId === undefined ? {} : { $or: [{ frozenAt: { $lt: after.frozenAt } }, { frozenAt: after.frozenAt, _id: { $lt: toBinary(afterId) } }] };
    const docs = await this.contacts.driver.find({ frozenAt: { $type: 'date', ...from }, ...rest }, { projection: CONTACT_LIST_PROJECTION, sort: CONTACT_FROZEN_SORT, limit });
    return docs.flatMap((doc) => (doc.frozenAt instanceof Date ? [{ ...rowOf(doc), frozenAt: doc.frozenAt }] : []));
  }

  async findByName(name: string, limit: number): Promise<readonly ContactRow[]> {
    const terms = searchTokens(name);
    if (terms.length === 0) return [];
    return (await this.contacts.driver.find(nameClause(terms), { projection: CONTACT_LIST_PROJECTION, sort: CONTACT_LIST_SORT, limit })).map(rowOf);
  }
}
