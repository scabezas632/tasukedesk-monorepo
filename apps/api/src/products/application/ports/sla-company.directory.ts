/**
 * What the products context asks of the company registry (ADR-0060 §3, ADR-0030): whether companies exist in the organization and what they are called (a company name is not
 * personal data, ADR-0060 §7). Implemented over the contacts context; the products application never sees a `Company`.
 */
export interface SlaCompanyDirectory {
  /** The name of each company asked that exists, by its canonical id; a company that does not exist, or a value that is not an id, is left out. */
  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
