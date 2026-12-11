import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/** A status of the product as a pass to the current workflow needs to know it (ADR-0142 §1, §4). */
export interface MigrationStatus {
  readonly statusId: string;
  readonly category: StatusCategory;
  /** Archived: it takes no new tickets, and the tickets in it need a destination. */
  readonly archived: boolean;
  /**
   * The status has a way out in the CURRENT version of the workflow: an edge that leaves it, or a sync role the system moves it by without edges
   * (`INTERNAL_REVIEW`, `PENDING_COMMUNICATION`, `REOPEN`, `INFORMATION_REQUESTED`, ADR-0035, ADR-0125).
   */
  readonly hasExit: boolean;
}

/** What a pass reads of the products context: the current version of the workflow and every status of the product, archived ones included. */
export interface WorkflowMigrationSource {
  readonly currentVersion: number;
  readonly statuses: readonly MigrationStatus[];
}

/** What the ticketing context asks of the products context for a pass of tickets to the current workflow (ADR-0142 §7). The products context implements it. */
export interface WorkflowMigrationDirectory {
  /** `None` for an unknown product, a product without a workflow and a value that is not an id. */
  sourceOf(productId: string): Promise<Option<WorkflowMigrationSource>>;
}
