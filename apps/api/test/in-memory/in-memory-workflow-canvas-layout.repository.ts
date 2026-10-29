import type { CanvasEdge, CanvasEdgeStyle, CanvasPosition } from '../../src/products/domain/workflow-canvas-layout.js';
import { WorkflowCanvasLayout } from '../../src/products/domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../../src/products/domain/workflow-canvas-layout.repository.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

interface StoredLayout {
  readonly nodes: ReadonlyMap<string, CanvasPosition>;
  /** Keyed by `from>to`, like the Mongo document. */
  readonly edges: ReadonlyMap<string, CanvasEdge>;
}

const EMPTY: StoredLayout = { nodes: new Map(), edges: new Map() };

/** Same contract as the Mongo store (ADR-0093 §6, ADR-0094 §3): one record per product, in the tenant of the context, written one node or one arrow at a time. */
export class InMemoryWorkflowCanvasLayoutRepository implements WorkflowCanvasLayoutRepository {
  private readonly layouts = new TenantRows<StoredLayout>();

  findByProduct(productId: string): Promise<WorkflowCanvasLayout> {
    const product = canonicalUuid(productId);
    const stored = product === undefined ? undefined : this.layouts.get(product);
    return Promise.resolve(stored === undefined ? WorkflowCanvasLayout.empty() : WorkflowCanvasLayout.of(stored.nodes, [...stored.edges.values()]));
  }

  placeNode(productId: string, statusId: string, position: CanvasPosition): Promise<void> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return Promise.resolve();
    const stored = this.layouts.get(product) ?? EMPTY;
    this.layouts.set(product, { ...stored, nodes: new Map(stored.nodes).set(status, { x: position.x, y: position.y }) });
    return Promise.resolve();
  }

  styleEdge(productId: string, fromStatusId: string, toStatusId: string, style: CanvasEdgeStyle): Promise<void> {
    const [product, from, to] = [canonicalUuid(productId), canonicalUuid(fromStatusId), canonicalUuid(toStatusId)];
    if (product === undefined || from === undefined || to === undefined) return Promise.resolve();
    const stored = this.layouts.get(product) ?? EMPTY;
    this.layouts.set(product, { ...stored, edges: new Map(stored.edges).set(`${from}>${to}`, { fromStatusId: from, toStatusId: to, style: { ...style } }) });
    return Promise.resolve();
  }

  clear(): void {
    this.layouts.clear();
  }
}
