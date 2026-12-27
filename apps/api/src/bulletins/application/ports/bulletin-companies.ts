/** A company of the organization, by its name and nothing else of it. */
export interface BulletinCompany {
  readonly id: string;
  readonly name: string;
}

/** Implemented by the contacts context, over the organization of the work in progress. */
export interface BulletinCompanies {
  /** Newest first, with ids older than `after`: what whoever writes a bulletin chooses from. */
  page(page: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinCompany[]>;
  /** The name of each; one that the organization does not have is left out. */
  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** The company Tasuke has now of a contact (ADR-0032 says who gives it); `null` without one. */
  companyOf(contactId: string): Promise<string | null>;
}
