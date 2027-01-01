import type { Option } from '../../../shared/kernel/result.js';

/**
 * A contact as the directory reads it (ADR-0057). The address is PERSONAL DATA that only some readers may receive: the store reads it, and `ContactReadPolicy` decides whether
 * it leaves (the HTTP adapter only serializes what the policy answers). `knownInProductIds` are the products that know the contact (ADR-0032).
 */
export interface ContactRow {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly companyId: string | null;
  readonly knownInProductIds: readonly string[];
  /** ADR-0191 §5: since when their data are frozen; absent when they are not. */
  readonly frozenAt?: Date;
}

export type FrozenContactRow = ContactRow & { readonly frozenAt: Date };

/**
 * What a text search compares (ADR-0057 §3), as alternatives: a contact matches when ANY of them does. Every word of `nameTerms` begins a word of the name (`searchTokens`); a
 * company of `companyIds` is one whose name the text begins; `emailPrefix` begins the address, and only of the contacts of `emailProductIds` (the products where the reader is
 * help desk). An empty search matches nothing.
 */
export interface ContactTextMatch {
  readonly nameTerms: readonly string[];
  readonly companyIds: readonly string[];
  readonly emailPrefix?: string;
}

export interface ContactListCriteria {
  /** The contacts known in at least one of these products: the reader's scope. Empty: nothing. */
  readonly productIds: readonly string[];
  /** The products where an address may be compared (a subset of `productIds`). */
  readonly emailProductIds: readonly string[];
  /** Only the contacts of this company. */
  readonly companyId?: string;
  /** Only the contacts that match the text. */
  readonly match?: ContactTextMatch;
  /** ADR-0191 §5: leaves out the contacts whose data are frozen, for who would find them by what is withheld from them. */
  readonly withoutFrozen?: true;
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the contacts (ADR-0057): the directory of the panel. The scope is part of the query, never applied after reading a page, so a page cannot leak by being
 * short. The order is the id of the contact, newest first (UUIDv7 is the order of creation, which no write changes). The contacts are those of the tenant of the context.
 */
export interface ContactReader {
  /** At most `limit` rows, with ids older than `after` when it is given. A cursor or a company that is not an id answers nothing. */
  page(criteria: ContactListCriteria): Promise<readonly ContactRow[]>;
  /** `None` for a contact that does not exist and for a value that is not an id. Scope is the caller's: it reads one contact by its id. */
  findById(id: string): Promise<Option<ContactRow>>;
  /** ADR-0170 §9: the contacts of these ids in one read, in any order; one that does not exist, or a value that is not an id, is left out. Scope is the caller's, as for `findById`. */
  findByIds(ids: readonly string[]): Promise<readonly ContactRow[]>;
  /** ADR-0170 §10: the name of everybody in the company whose data are not frozen (ADR-0191 §5), by id, whatever products know them; nobody for a value that is not an id. It reads no address. Scope is the caller's, as for `findById`. */
  namesInCompany(companyId: string): Promise<ReadonlyMap<string, string>>;
  /**
   * ADR-0127 §1: the contacts whose address is one of `emails` (each normalized as contacts are; what is not an address matches nothing), in any order, at most
   * `MAX_EMAIL_LOOKUP` addresses (the rest are not looked up). Scope is the caller's: it reads by address, for a reader who already holds the addresses.
   */
  findByEmails(emails: readonly string[]): Promise<readonly ContactRow[]>;
  /**
   * ADR-0191 §5: the contacts whose data are frozen, in whatever product: the latest first and then the newest, at most `limit`, after the one given. A cursor that is not an id answers
   * nothing. Scope is the caller's, as for `findByName`.
   */
  findFrozen(page: { readonly limit: number; readonly after?: { readonly id: string; readonly frozenAt: Date } | undefined }): Promise<readonly FrozenContactRow[]>;
  /**
   * ADR-0191 §1: the contacts whose name has every word of `name`, or the beginning of one, in whatever product: the newest first, at most `limit`. A name without a letter or a
   * number finds nobody. Scope is the caller's: only who attends the requests about personal data reads across products.
   */
  findByName(name: string, limit: number): Promise<readonly ContactRow[]>;
}

/** The most addresses `findByEmails` looks up in one call: the participants of one ticket (ADR-0048 §4). */
export const MAX_EMAIL_LOOKUP = 50;
