import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** What a product deletion counts for the delete dialog (ADR-0115 §3), by kind: the keys of `toDelete` in `GET /v1/products/:productId/usages`. */
export const PRODUCT_DATA_KINDS = [
  'teams', 'statuses', 'topics', 'tags', 'workflowVersions', 'slaPolicies', 'automationRules', 'cannedResponses', 'reportDashboards', 'articles', 'courses', 'learningPaths', 'certificates', 'contacts', 'mailboxes', 'apiKeys', 'signatureFiles', 'widgetLogos',
] as const;
export type ProductDataKind = (typeof PRODUCT_DATA_KINDS)[number];
/** Counts only: never a name, a title or an address (golden rule 7). A kind an eraser does not count is left out. */
export type ProductDataCounts = Partial<Record<ProductDataKind, number>>;

/** The product being deleted: the tenant of the work in progress and the canonical id of the product. */
export interface ProductErasureTarget {
  readonly tenantId: TenantId;
  readonly productId: string;
}

/**
 * What an eraser does once the deletion committed: the bytes of stored files (widget logos, signature and quick-reply files), which no transaction can roll back.
 * It never throws: a store that fails leaves bytes nobody points to, which it logs by id.
 */
export type AfterProductErasure = () => Promise<void>;

/**
 * ADR-0115 §3: the data of ONE bounded context that exists only for a product. Each context implements it over its own collections only (products never reads or
 * writes another context's collections) and registers it in `ProductDataErasers`. Every read and write is scoped to the tenant of the work in progress AND to the product.
 */
export interface ProductDataEraser {
  /** For logs and tests: the context and what it erases. */
  readonly name: string;
  /** How much of each kind a deletion would take with it. */
  count(target: ProductErasureTarget): Promise<ProductDataCounts>;
  /**
   * Deletes (or detaches, for records other products share) what exists only for the product. Joins the unit of work it is called in, so the deletion is one
   * transaction; it may run more than once when that transaction is retried. Answers what to do with stored files once it committed, if anything.
   */
  erase(target: ProductErasureTarget): Promise<AfterProductErasure | undefined>;
}

/**
 * The erasers of every context, collected at boot: each context's module registers its own (a module of their own, `ProductErasureModule`, holds this registry, so
 * no context imports another to take part). `DeleteProduct` and `GetProductUsages` ask them all, in the order they registered.
 */
export class ProductDataErasers {
  private readonly erasers: ProductDataEraser[] = [];

  register(eraser: ProductDataEraser): void {
    if (this.erasers.some((known) => known.name === eraser.name)) throw new Error(`Product data eraser ${eraser.name} is registered twice`);
    this.erasers.push(eraser);
  }

  all(): readonly ProductDataEraser[] {
    return [...this.erasers];
  }
}
