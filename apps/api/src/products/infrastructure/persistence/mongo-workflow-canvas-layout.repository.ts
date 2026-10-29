import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { canvasEdgeStyle, WorkflowCanvasLayout } from '../../domain/workflow-canvas-layout.js';
import type { CanvasEdge, CanvasEdgeStyle, CanvasPosition } from '../../domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../../domain/workflow-canvas-layout.repository.js';
import { canvasEdgeKey } from './workflow-canvas-layout.schema.js';
import type { CanvasEdgeDoc, WorkflowCanvasLayoutDoc } from './workflow-canvas-layout.schema.js';

/** A stored arrow back to the domain, or nothing when its key is not a pair of ids or its values left the closed lists: one bad row never hides the whole layout. */
function toEdge(key: string, doc: CanvasEdgeDoc | null | undefined): CanvasEdge[] {
  // The document is written only through `styleEdge`, but a row edited by hand may hold anything: what is not an object is skipped like any other unreadable row.
  if (typeof doc !== 'object' || doc === null) return [];
  const [from, to, ...rest] = key.split('>').map((id) => canonicalUuid(id));
  const style = canvasEdgeStyle(doc);
  if (from === undefined || to === undefined || rest.length > 0 || style.isErr()) return [];
  return [{ fromStatusId: from, toStatusId: to, style: style.unwrap() }];
}

/**
 * ADR-0093 §6, ADR-0094 §3 over the `workflow_canvas_layouts` collection of the tenant: one document per product, one node or one arrow written per call with `$set` on its
 * key, upserted.
 */
export class MongoWorkflowCanvasLayoutRepository implements WorkflowCanvasLayoutRepository {
  constructor(private readonly layouts: TenantScopedCollection<WorkflowCanvasLayoutDoc>) {}

  async findByProduct(productId: string): Promise<WorkflowCanvasLayout> {
    const product = canonicalUuid(productId);
    if (product === undefined) return WorkflowCanvasLayout.empty();
    const doc = await this.layouts.findOne({ _id: toBinary(product) }, { projection: { nodes: 1, edges: 1 } });
    if (doc === null) return WorkflowCanvasLayout.empty();
    return WorkflowCanvasLayout.of(
      new Map(Object.entries(doc.nodes).map(([statusId, node]) => [statusId, { x: node.x, y: node.y }])),
      Object.entries(doc.edges ?? {}).flatMap(([key, edge]) => toEdge(key, edge)),
    );
  }

  async placeNode(productId: string, statusId: string, position: CanvasPosition): Promise<void> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return;
    await this.setOne(product, `nodes.${status}`, { x: position.x, y: position.y });
  }

  async styleEdge(productId: string, fromStatusId: string, toStatusId: string, style: CanvasEdgeStyle): Promise<void> {
    const [product, from, to] = [canonicalUuid(productId), canonicalUuid(fromStatusId), canonicalUuid(toStatusId)];
    if (product === undefined || from === undefined || to === undefined) return;
    const doc: CanvasEdgeDoc = { shape: style.shape, fromAnchor: style.fromAnchor, toAnchor: style.toAnchor };
    await this.setOne(product, `edges.${canvasEdgeKey(from, to)}`, doc);
  }

  /** One atomic `$set` of one key of the product's document, upserted. */
  private async setOne(product: string, path: string, value: unknown): Promise<void> {
    const write = (): Promise<unknown> => this.layouts.updateOne({ _id: toBinary(product) }, { $set: { [path]: value } }, { upsert: true });
    try {
      await write();
    } catch (error) {
      // Two first writes of the same product race to insert its document: the loser finds it on a second try (the filter carries the tenant, so the server does not retry it).
      if (!isDuplicateKey(error)) throw error;
      await write();
    }
  }
}
