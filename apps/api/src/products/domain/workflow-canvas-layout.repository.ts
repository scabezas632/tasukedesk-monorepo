import type { CanvasPosition, WorkflowCanvasLayout } from './workflow-canvas-layout.js';

/**
 * ADR-0093 §6: the canvas layout of each product, one record per product. A node is written on its own, so two admins who move different nodes never overwrite each other;
 * the same node moved twice keeps the last position. Ids are canonical text; a value that is not an id reaches no store.
 */
export interface WorkflowCanvasLayoutRepository {
  /** The layout of the product: empty when nobody arranged its canvas yet. */
  findByProduct(productId: string): Promise<WorkflowCanvasLayout>;
  /** Places one node, leaving every other node of the product where it is. */
  placeNode(productId: string, statusId: string, position: CanvasPosition): Promise<void>;
}
