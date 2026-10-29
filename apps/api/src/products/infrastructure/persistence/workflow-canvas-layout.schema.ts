import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const WORKFLOW_CANVAS_LAYOUTS_COLLECTION = 'workflow_canvas_layouts';

export interface CanvasNodeDoc {
  x: number;
  y: number;
}

/**
 * ADR-0093 §6: one document per product, `_id` the product id (like `status_catalogs`), so no other index is needed. `nodes` maps a status id (canonical text) to where
 * its node sits; a node is written with an atomic `$set` on its own key, so moving one never overwrites another. No version and no events: it is presentation only.
 */
export interface WorkflowCanvasLayoutDoc {
  _id: Binary;
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  nodes: Record<string, CanvasNodeDoc>;
}

const CanvasNodeSchema = new Schema<CanvasNodeDoc>({ x: { type: Number, required: true }, y: { type: Number, required: true } }, { _id: false });

export const WorkflowCanvasLayoutSchema = new Schema<WorkflowCanvasLayoutDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    nodes: { type: Map, of: CanvasNodeSchema, default: {} },
  },
  { collection: WORKFLOW_CANVAS_LAYOUTS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
