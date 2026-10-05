import type { ApiKeyListCriteria, ApiKeyReader, ApiKeyRow } from '../../src/identity/application/ports/api-key.reader.js';
import type { ApiKeySnapshot } from '../../src/identity/domain/api-key.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: ApiKeySnapshot): ApiKeyRow => ({
  id: s.id,
  productId: s.productId,
  label: s.label,
  scopes: [...s.scopes],
  prefix: s.prefix,
  createdBy: s.createdBy,
  createdAt: s.createdAt,
  lastUsedAt: s.lastUsedAt,
  revokedAt: s.revokedAt, // the hash of the secret is not part of what is read
});

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryApiKeyReader implements ApiKeyReader {
  constructor(private readonly source: { snapshots(): ApiKeySnapshot[] }) {}

  page(criteria: ApiKeyListCriteria): Promise<readonly ApiKeyRow[]> {
    const productId = criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if ((criteria.productId !== undefined && productId === undefined) || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => productId === undefined || s.productId === productId)
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }
}
