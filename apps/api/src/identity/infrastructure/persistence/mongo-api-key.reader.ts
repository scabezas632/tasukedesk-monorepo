import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Scope } from '../../../shared/kernel/actor-ref.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ApiKeyListCriteria, ApiKeyReader, ApiKeyRow } from '../../application/ports/api-key.reader.js';
import type { ApiKeyDoc } from './api-key.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the keys. */
export const API_KEY_LIST_SORT = { _id: -1 } as const;

/**
 * What the store reads of a key: everything a platform admin sees and NEVER the hash of the secret (golden rule 10: it is not even read, so no mapping mistake can hand
 * it over). The prefix is the non-secret handle that identifies the key.
 */
export const API_KEY_LIST_PROJECTION = { productId: 1, label: 1, scopes: 1, prefix: 1, createdBy: 1, createdAt: 1, lastUsedAt: 1, revokedAt: 1 } as const;

type Clause = Record<string, unknown>;

/**
 * The query of a page, or `undefined` when nothing can match (a product or a cursor that is not an id, which the BSON conversion would throw on). The keyset is `_id`
 * descending: the keys older than the cursor.
 */
export function apiKeyListFilter(criteria: ApiKeyListCriteria): Clause | undefined {
  const filter: Clause = {};
  if (criteria.productId !== undefined) {
    const productId = canonicalUuid(criteria.productId);
    if (productId === undefined) return undefined;
    filter['productId'] = toBinary(productId);
  }
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    filter['_id'] = { $lt: toBinary(after) };
  }
  return filter;
}

const rowOf = (doc: ApiKeyDoc): ApiKeyRow => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  label: doc.label,
  scopes: doc.scopes as Scope[],
  prefix: doc.prefix,
  createdBy: fromBinary(doc.createdBy),
  createdAt: doc.createdAt,
  lastUsedAt: doc.lastUsedAt ?? null, // a key that was never used has none
  revokedAt: doc.revokedAt,
});

export class MongoApiKeyReader implements ApiKeyReader {
  constructor(private readonly keys: TenantScopedCollection<ApiKeyDoc>) {}

  async page(criteria: ApiKeyListCriteria): Promise<readonly ApiKeyRow[]> {
    const filter = apiKeyListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.keys.driver.find(filter, { projection: API_KEY_LIST_PROJECTION, sort: API_KEY_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }
}
