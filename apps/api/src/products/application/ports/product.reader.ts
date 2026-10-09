import type { Option } from '../../../shared/kernel/result.js';

/**
 * What an administrator reads of a product (ADR-0017): its name, its immutable prefix, whether it takes tickets and HOW it verifies its customers: the issuer of their tokens,
 * the host that publishes the keys and the algorithms. Not the URL of the keys: it may carry a query string with a secret, and the host is what lets an administrator
 * recognize it. There is no secret in the configuration (the keys are public), so there is nothing else to hide, and nothing about the product's tickets or teams.
 */
export interface ProductRow {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly active: boolean;
  readonly customerIdentity: ProductCustomerIdentityRow | null;
}

/**
 * How a product verifies its customers, as an administrator reads it: the issuer, which key source (ADR-0023, ADR-0044), the host of the key set (empty when the product
 * configured its keys: there is no host) or the ids of the configured keys, and the algorithms. Never the URL, never the key material.
 */
export interface ProductCustomerIdentityRow {
  readonly issuer: string;
  readonly keySource: 'JWKS' | 'PUBLIC_KEYS';
  readonly jwksHost: string;
  readonly publicKeyIds: readonly string[];
  readonly algorithms: readonly string[];
  /** ADR-0044: the origins whose pages may call the customer routes for the product. Configuration, shown in full to its administrators. */
  readonly allowedOrigins: readonly string[];
}

export interface ProductListCriteria {
  /** Only these products; left out, every product. An empty list is an empty answer. */
  readonly productIds?: readonly string[];
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the products: a listing is a read with its own filter and projection, never a load of every aggregate. The order is the id of the product, newest first
 * (UUIDv7 is the order of creation, which no write changes), so a page is the same page whatever happens to the products meanwhile.
 */
export interface ProductReader {
  /** At most `limit` rows, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: ProductListCriteria): Promise<readonly ProductRow[]>;
  /** `None` for a product that does not exist and for a value that is not an id (the use case asks with the canonical id, but a reader must not throw on text). */
  findById(id: string): Promise<Option<ProductRow>>;
  /** ADR-0044: whether an ACTIVE product allows this exact (normalized) origin. The preflight of a browser cannot name the product, so it asks about all of them. */
  anyActiveProductAllows(origin: string): Promise<boolean>;
}
