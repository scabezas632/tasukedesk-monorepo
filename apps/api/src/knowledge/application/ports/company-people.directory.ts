/** Who belongs to the company of a customer (ADR-0170 §10). Implemented by contacts. */
export interface CompanyPeopleDirectory {
  /** The name of everybody who belongs now to the company this person has now, themselves included, by id. Nobody when they have none. Never an address (golden rule 7). */
  colleaguesOf(contactId: string): Promise<ReadonlyMap<string, string>>;
}
