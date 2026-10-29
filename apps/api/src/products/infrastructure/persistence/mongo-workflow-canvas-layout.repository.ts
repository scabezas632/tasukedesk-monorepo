import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { WorkflowCanvasLayout } from '../../domain/workflow-canvas-layout.js';
import type { CanvasPosition } from '../../domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../../domain/workflow-canvas-layout.repository.js';
import type { WorkflowCanvasLayoutDoc } from './workflow-canvas-layout.schema.js';

/** ADR-0093 §6 over the `workflow_canvas_layouts` collection of the tenant: one document per product, one node written per call with `$set` on its key, upserted. */
export class MongoWorkflowCanvasLayoutRepository implements WorkflowCanvasLayoutRepository {
  constructor(private readonly layouts: TenantScopedCollection<WorkflowCanvasLayoutDoc>) {}

  async findByProduct(productId: string): Promise<WorkflowCanvasLayout> {
    const product = canonicalUuid(productId);
    if (product === undefined) return WorkflowCanvasLayout.empty();
    const doc = await this.layouts.findOne({ _id: toBinary(product) }, { projection: { nodes: 1 } });
    if (doc === null) return WorkflowCanvasLayout.empty();
    return WorkflowCanvasLayout.of(new Map(Object.entries(doc.nodes).map(([statusId, node]) => [statusId, { x: node.x, y: node.y }])));
  }

  async placeNode(productId: string, statusId: string, position: CanvasPosition): Promise<void> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return;
    const write = (): Promise<unknown> => this.layouts.updateOne({ _id: toBinary(product) }, { $set: { [`nodes.${status}`]: { x: position.x, y: position.y } } }, { upsert: true });
    try {
      await write();
    } catch (error) {
      // Two first writes of the same product race to insert its document: the loser finds it on a second try (the filter carries the tenant, so the server does not retry it).
      if (!isDuplicateKey(error)) throw error;
      await write();
    }
  }
}
