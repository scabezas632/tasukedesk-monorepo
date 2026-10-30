/**
 * What the ticketing context asks of the products context about the tags of a company (ADR-0091 §3, §4): the tags a company of the organization has in one product, by id
 * (golden rule 7). The products context keeps them (`company_tags`) and implements it. It is read inside the caller's unit of work, so that the read and the write of the
 * inbox's read field (`companyTagIds`) see one state of the store.
 */
export interface CompanyTagDirectory {
  /** The tags the company has in the product now, in the order they were set; empty when it has none, or for a value that is not an id. */
  tagsOf(productId: string, companyId: string): Promise<readonly string[]>;
}
