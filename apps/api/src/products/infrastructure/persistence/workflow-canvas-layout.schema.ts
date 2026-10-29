import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const WORKFLOW_CANVAS_LAYOUTS_COLLECTION = 'workflow_canvas_layouts';

export interface CanvasNodeDoc {
  x: number;
  y: number;
}

/** ADR-0094 §3: how one arrow is drawn. Anchors are `side-slot` text or `null` (automatic); values are checked by the domain on write and again on read. */
export interface CanvasEdgeDoc {
  shape: string;
  fromAnchor: string | null;
  toAnchor: string | null;
}

/** The key of an arrow in `edges`: its origin and target status ids (canonical text), joined by `>` (a dot or a leading `$` would break a field path). */
export const canvasEdgeKey = (fromStatusId: string, toStatusId: string): string => `${fromStatusId}>${toStatusId}`;

/**
 * ADR-0093 §6: one document per product, `_id` the product id (like `status_catalogs`), so no other index is needed. `nodes` maps a status id (canonical text) to where
 * its node sits; a node is written with an atomic `$set` on its own key, so moving one never overwrites another. ADR-0094 §3: `edges` maps a pair of statuses
 * (`canvasEdgeKey`) to the style of its arrow, written the same way; a document stored before ADR-0094 has no `edges` and reads as having none. No version and no events:
 * it is presentation only.
 */
export interface WorkflowCanvasLayoutDoc {
  _id: Binary;
  /** ADR-0030: the tenant the document belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  nodes: Record<string, CanvasNodeDoc>;
  edges?: Record<string, CanvasEdgeDoc>;
}

const CanvasNodeSchema = new Schema<CanvasNodeDoc>({ x: { type: Number, required: true }, y: { type: Number, required: true } }, { _id: false });
const CanvasEdgeSchema = new Schema<CanvasEdgeDoc>(
  { shape: { type: String, required: true }, fromAnchor: { type: String, default: null }, toAnchor: { type: String, default: null } },
  { _id: false },
);

export const WorkflowCanvasLayoutSchema = new Schema<WorkflowCanvasLayoutDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    nodes: { type: Map, of: CanvasNodeSchema, default: {} },
    edges: { type: Map, of: CanvasEdgeSchema, default: {} },
  },
  { collection: WORKFLOW_CANVAS_LAYOUTS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
