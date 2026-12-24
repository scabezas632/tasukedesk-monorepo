/** What Dojo says of a product: enough to choose it. Its prefix, its teams and how it verifies its customers are Desk's (ADR-0170 §9). */
export interface KnowledgeProduct {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

/** Implemented by the products context. */
export interface KnowledgeProductDirectory {
  /** The products that exist among `productIds`, in no order; the others are left out. */
  findMany(productIds: readonly string[]): Promise<readonly KnowledgeProduct[]>;
}
