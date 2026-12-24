/** A topic of a product's tree (ADR-0042). */
export interface KnowledgeTopic {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly parentTopicId: string | null;
  readonly depth: number;
  readonly archived: boolean;
}

/** Implemented by the products context (ADR-0170 §11). */
export interface KnowledgeTopicDirectory {
  /** The whole tree of the product, archived topics included; empty for a product without one. */
  topicsOf(productId: string): Promise<readonly KnowledgeTopic[]>;
}
