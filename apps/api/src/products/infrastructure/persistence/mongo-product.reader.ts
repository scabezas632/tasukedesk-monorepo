import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ProductCustomerIdentityRow, ProductListCriteria, ProductReader, ProductRow } from '../../application/ports/product.reader.js';
import type { ProductDoc } from './product.schema.js';

/** The order of the list: newest first by id (UUIDv7 is the order of creation), which no write changes, so a page is the same page whatever happens to the products. */
export const PRODUCT_LIST_SORT = { _id: -1 } as const;

/** What the store reads of a product: what an administrator sees. The version and the like are not read; of the key set only what the host is computed from. */
export const PRODUCT_LIST_PROJECTION = {
  name: 1,
  prefix: 1,
  active: 1,
  'customerIdentity.issuer': 1,
  'customerIdentity.jwksUri': 1,
  'customerIdentity.publicKeys.kid': 1, // the ids of the configured keys, never their material
  'customerIdentity.algorithms': 1,
  'customerIdentity.allowedOrigins': 1,
} as const;

type Clause = Record<string, unknown>;

/**
 * The query of a page, or `undefined` when nothing can match (a product or a cursor that is not an id, which the BSON conversion would throw on). The products it is
 * limited to (possibly none) and the keyset (`_id` descending: the products older than the cursor) share the one `_id` clause, so the `_id` index answers both.
 */
export function productListFilter(criteria: ProductListCriteria): Clause | undefined {
  const idClause: Clause = {};
  if (criteria.productIds !== undefined) {
    const ids = criteria.productIds.map(canonicalUuid);
    if (ids.some((id) => id === undefined)) return undefined;
    idClause['$in'] = ids.map((id) => toBinary(id as string));
  }
  if (criteria.after !== undefined) {
    const after = canonicalUuid(criteria.after);
    if (after === undefined) return undefined;
    idClause['$lt'] = toBinary(after);
  }
  return Object.keys(idClause).length === 0 ? {} : { _id: idClause };
}

/** The host of the key set: an administrator recognizes the key set by it, and the rest of the URL (a query string can hold a secret) never leaves the store's reader. */
const hostOf = (uri: string): string => {
  try {
    return new URL(uri).host;
  } catch {
    return 'unknown'; // a stored URL is validated at configuration, so this is a corrupt document; the row still reads
  }
};

/** A product with a key set URL is read by its host; one that configured its keys by their ids, with no host (ADR-0023, ADR-0044). */
export const identityRowOf = (identity: {
  issuer: string;
  jwksUri?: string | null;
  publicKeys?: ReadonlyArray<{ kid: string }>;
  algorithms: readonly string[];
  allowedOrigins?: readonly string[];
}): ProductCustomerIdentityRow => {
  const common = { issuer: identity.issuer, algorithms: [...identity.algorithms], allowedOrigins: [...(identity.allowedOrigins ?? [])] };
  return identity.jwksUri !== null && identity.jwksUri !== undefined
    ? { ...common, keySource: 'JWKS', jwksHost: hostOf(identity.jwksUri), publicKeyIds: [] }
    : { ...common, keySource: 'PUBLIC_KEYS', jwksHost: '', publicKeyIds: (identity.publicKeys ?? []).map((key) => key.kid) };
};

const rowOf = (doc: ProductDoc): ProductRow => ({
  id: fromBinary(doc._id),
  name: doc.name,
  prefix: doc.prefix,
  active: doc.active,
  customerIdentity:
    doc.customerIdentity === null || doc.customerIdentity === undefined
      ? null
      : identityRowOf(doc.customerIdentity),
});

export class MongoProductReader implements ProductReader {
  constructor(private readonly products: TenantScopedCollection<ProductDoc>) {}

  async page(criteria: ProductListCriteria): Promise<readonly ProductRow[]> {
    const filter = productListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.products.driver.find(filter, { projection: PRODUCT_LIST_PROJECTION, sort: PRODUCT_LIST_SORT, limit: criteria.limit });
    return docs.map(rowOf);
  }

  /** Asked by the preflight of a browser, before any tenant is known: across tenants, a yes or a no (ADR-0044; the global directory will answer it). */
  async anyActiveProductAllows(origin: string): Promise<boolean> {
    return this.products.existsInAnyTenant({ 'customerIdentity.allowedOrigins': origin, active: true });
  }

  async findById(id: string): Promise<Option<ProductRow>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.products.driver.findOne({ _id: toBinary(canonical) }, { projection: PRODUCT_LIST_PROJECTION });
    return doc === null ? None : Some(rowOf(doc));
  }
}
