/** What the file says of who answers, in the organization of the work in progress. */
export interface OrganizationFacts {
  /** `timeZone`: the one of that officer, or UTC. `filesKeptDays`: `null` while nobody set a limit. */
  factsFor(officerId: string): Promise<{ readonly name: string; readonly timeZone: string; readonly filesKeptDays: number | null }>;
}
