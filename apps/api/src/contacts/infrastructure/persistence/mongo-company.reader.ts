import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CompanyListCriteria, CompanyReader, CompanyRow } from '../../application/ports/company.reader.js';
import { companyNameKey } from '../../domain/company.js';
import type { CompanyDoc } from './company.schema.js';
import { literalPrefix } from './literal-prefix.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the companies. The companies are those of the tenant of the context (ADR-0030 §6). */
export const COMPANY_LIST_SORT = { _id: -1 } as const;

/** What the store reads of a company: what a tenant admin sees. The version and the key the unique index compares are not read. */
export const COMPANY_LIST_PROJECTION = { name: 1, domains: 1 } as const;

type Clause = Record<string, unknown>;

/** The query of a page, or `undefined` when nothing can match (a cursor that is not an id, which the BSON conversion would throw on). The keyset is `_id` descending: the companies older than the cursor. */
export function companyListFilter(criteria: CompanyListCriteria): Clause | undefined {
  if (criteria.after === undefined) return {};
  const after = canonicalUuid(criteria.after);
  return after === undefined ? undefined : { _id: { $lt: toBinary(after) } };
}

const rowOf = (doc: CompanyDoc): CompanyRow => ({ id: fromBinary(doc._id), name: doc.name, domains: [...doc.domains] });

export class MongoCompanyReader implements CompanyReader {
  constructor(private readonly companies: TenantScopedCollection<CompanyDoc>) {}

  async page(criteria: CompanyListCriteria): Promise<readonly CompanyRow[]> {
    const filter = companyListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.companies.driver.find(filter, { projection: COMPANY_LIST_PROJECTION, sort: COMPANY_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async findById(id: string): Promise<Option<CompanyRow>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.companies.driver.findOne({ _id: toBinary(canonical) }, { projection: COMPANY_LIST_PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }

  /** The beginning of `nameKey`, an anchored literal prefix the unique `tenantId, nameKey` index serves as a range. */
  async idsByNamePrefix(text: string, limit: number): Promise<readonly string[]> {
    const key = companyNameKey(text);
    if (key === '') return [];
    const docs = await this.companies.driver.find({ nameKey: { $regex: literalPrefix(key) } }, { projection: { _id: 1 }, sort: COMPANY_LIST_SORT, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  /** One read through the `_id` index, the name only. */
  async namesOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const canonical = [...new Set(ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined))];
    if (canonical.length === 0) return new Map();
    const docs = await this.companies.driver.find({ _id: { $in: canonical.map(toBinary) } }, { projection: { name: 1 } });
    return new Map(docs.map((doc) => [fromBinary(doc._id), doc.name]));
  }
}
