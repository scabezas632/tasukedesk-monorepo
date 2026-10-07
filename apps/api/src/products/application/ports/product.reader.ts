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
  readonly customerIdentity: { readonly issuer: string; readonly jwksHost: string; readonly algorithms: readonly string[] } | null;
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
}
