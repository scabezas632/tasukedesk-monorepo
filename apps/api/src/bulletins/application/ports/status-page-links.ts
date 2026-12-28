/** Where the public status pages answer (ADR-0173 §8). */
export interface StatusPageLinks {
  /** What the address of every page of the organization begins with; what its own ends in follows. */
  baseOf(tenantId: string): Promise<string>;
}
