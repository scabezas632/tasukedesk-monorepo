import type { Option } from '../../../shared/kernel/result.js';

/** What `OpenTicket` needs to know about the product a request came to, and nothing else of it. */
export interface ProductIntake {
  readonly productId: string;
  /** The product's prefix: the `IBU` of `IBU-1042` (ADR-0018). */
  readonly prefix: string;
  /** The product's level-1 team: the `ownerTeamId` of its tickets (ADR-0025). */
  readonly ownerTeamId: string;
  /** The default `NEW` status of the product (ADR-0020). */
  readonly statusId: string;
  /** The version of the product's workflow in force: the one new tickets run on for good. */
  readonly workflowVersion: number;
}

/**
 * What the ticketing context asks of the products context to open a ticket (ADR-0020, ADR-0025): is the product ready, which
 * team owns its tickets, in which status and on which workflow version they start. The products context implements it; this
 * one never imports its domain. `None` when the product takes no tickets: it does not exist, is inactive, has no level-1 team
 * or has no statuses or workflow (a product that did not come out of `CreateProduct`). The caller cannot, and need not, tell them apart.
 */
export interface ProductIntakeDirectory {
  intakeFor(productId: string): Promise<Option<ProductIntake>>;
}
