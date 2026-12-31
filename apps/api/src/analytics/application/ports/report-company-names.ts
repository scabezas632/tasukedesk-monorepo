/** Implemented by the contacts context: the name of each company, and nothing else of it. One the organization does not have is left out. */
export interface ReportCompanyNames {
  namesOf(companyIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
