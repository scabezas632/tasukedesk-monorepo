/** ADR-0091 §3: the tags one company of the organization has in one product, by id (golden rule 7). Never empty: a company without tags has no row. */
export interface CompanyTagAssignment {
  readonly companyId: string;
  readonly tagIds: readonly string[];
}

export interface CompanyTagAssignmentCriteria {
  /** Where the previous page ended: the id of its last company; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest company first. */
  readonly limit: number;
}

/**
 * ADR-0091 §3: which tags of a product's catalog each company has in that product. Kept apart from the catalog, whose document is bounded, because the companies of an
 * organization are many; one row per (product, company), found by both through indexes, like the SLA policy assignments (ADR-0060 §3). A row is written in the unit of work
 * that saves the catalog's `products.company-tags-changed`, so it joins its transaction. A row may name a tag archived since: it stays until the admin removes it.
 * Every id is canonical text; a value that is not an id reaches no store.
 */
export interface CompanyTagAssignments {
  /** The tags the company has in the product, in the order they were set; empty when it has none. */
  tagsOf(productId: string, companyId: string): Promise<readonly string[]>;
  /** Replaces the whole set of the company in the product; an empty set removes the row. */
  assign(productId: string, companyId: string, tagIds: readonly string[]): Promise<void>;
  /** A page of the companies with tags in the product, by company id, newest first. */
  page(productId: string, criteria: CompanyTagAssignmentCriteria): Promise<readonly CompanyTagAssignment[]>;
  /** The tags the company has in each of `productIds` where it has any, by product id, in one read. */
  ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
}
