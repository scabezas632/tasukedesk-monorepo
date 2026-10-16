import type { Option } from '../../../shared/kernel/result.js';

/** ADR-0060 §3: one company of the organization assigned one policy of a product. Ids only (golden rule 7). */
export interface CompanySlaAssignment {
  readonly companyId: string;
  readonly policyId: string;
}

export interface CompanySlaAssignmentCriteria {
  /** Only rows that name one of these policies: the live policies of the product, so a row of a policy deleted since (whose company has the default, §8.2) is left out. */
  readonly policyIds: readonly string[];
  /** Where the previous page ended: the id of its last company; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest company first. */
  readonly limit: number;
}

/**
 * ADR-0060 §3: which policy of a product each company has. Kept apart from the product, whose document is bounded, because the companies of an organization are many; one
 * row per (product, company), found by both through indexes. A row is written in the unit of work that saves the product's `products.company-sla-policy-assigned`, so it
 * joins its transaction. A row may name a policy deleted since: whoever reads it resolves it to the product's default (the policies are the product's to know).
 * Every id is canonical text; a value that is not an id reaches no store.
 */
export interface CompanySlaAssignments {
  /** The policy the company has in the product, `None` when it has none. */
  policyOf(productId: string, companyId: string): Promise<Option<string>>;
  /** Assigns `policyId` to the company in the product, replacing what it had; `null` removes the assignment. */
  assign(productId: string, companyId: string, policyId: string | null): Promise<void>;
  /** A page of the product's assignments, by company id, newest first. */
  page(productId: string, criteria: CompanySlaAssignmentCriteria): Promise<readonly CompanySlaAssignment[]>;
  /** The policy the company has in each of `productIds` that assigned it one, by product id, in one read. */
  ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
