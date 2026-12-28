/** Where the public status pages answer (ADR-0173 §8). */
export interface StatusPageLinks {
  /** The names of the domains that the installation has for these pages, in its order. */
  readonly domains: readonly string[];
  /** What the address of a page of the organization begins with, at one of those domains or without any (`null`). What its own ends in follows, unless it has that domain alone. */
  baseOf(tenantId: string, domain: string | null): Promise<string>;
}
