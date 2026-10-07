import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** One edge of a published version, as a PRODUCT_ADMIN reads it: between which statuses, who may run it, and what must hold (ADR-0002, golden rule 6). Ids only. */
export interface WorkflowTransitionRow {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly conditions: { readonly minimumRole: ProductRole | null; readonly assigneeOnly: boolean; readonly teamIds: readonly string[] };
  readonly validators: readonly string[];
}

/** What a list of versions says of each: which one it is and how big, not its edges (a version holds up to a thousand of them). */
export interface WorkflowVersionSummary {
  readonly id: string;
  readonly productId: string;
  /** 1, 2, ...: what a ticket stores in `workflowVersion`. */
  readonly number: number;
  readonly publishedAt: Date;
  readonly transitionCount: number;
}

/** One published version in full. Versions are immutable (ADR-0027), so a row never changes once it is read. */
export interface WorkflowVersionRow {
  readonly id: string;
  readonly productId: string;
  readonly number: number;
  readonly publishedAt: Date;
  readonly transitions: readonly WorkflowTransitionRow[];
}

export interface WorkflowVersionListCriteria {
  /** The versions of this product. */
  readonly productId: string;
  /** Where the previous page ended: the number of its last row; the first page has none. */
  readonly after?: number;
  /** The most rows to answer, newest (highest number) first. */
  readonly limit: number;
}

/**
 * The read side of the workflow versions (docs/04 "Administración de la configuración"): a listing is a read with its own projection, never a load of every version with all
 * its edges. The order is the number of the version, newest first: the number is the domain's own order, guarded by a unique index per product, and no write changes it.
 */
export interface WorkflowReader {
  /** At most `limit` summaries of the product, with numbers lower than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: WorkflowVersionListCriteria): Promise<readonly WorkflowVersionSummary[]>;
  /** `None` for a version that does not exist in the product and for a product that is not an id (a reader must not throw on text). */
  findVersion(productId: string, number: number): Promise<Option<WorkflowVersionRow>>;
}
