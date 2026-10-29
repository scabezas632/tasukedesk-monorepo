import type { CanvasPosition } from '../../src/products/domain/workflow-canvas-layout.js';
import { WorkflowCanvasLayout } from '../../src/products/domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../../src/products/domain/workflow-canvas-layout.repository.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo store (ADR-0093 §6): one record per product, in the tenant of the context, written one node at a time. */
export class InMemoryWorkflowCanvasLayoutRepository implements WorkflowCanvasLayoutRepository {
  private readonly layouts = new TenantRows<ReadonlyMap<string, CanvasPosition>>();

  findByProduct(productId: string): Promise<WorkflowCanvasLayout> {
    const product = canonicalUuid(productId);
    const nodes = product === undefined ? undefined : this.layouts.get(product);
    return Promise.resolve(nodes === undefined ? WorkflowCanvasLayout.empty() : WorkflowCanvasLayout.of(nodes));
  }

  placeNode(productId: string, statusId: string, position: CanvasPosition): Promise<void> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return Promise.resolve();
    const nodes = new Map(this.layouts.get(product) ?? []);
    nodes.set(status, { x: position.x, y: position.y });
    this.layouts.set(product, nodes);
    return Promise.resolve();
  }

  clear(): void {
    this.layouts.clear();
  }
}
