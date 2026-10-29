import { z } from 'zod';

const id = z.uuid();
/** A coordinate on the canvas: any finite number. The bounded range is the domain's rule (422 `INVALID_WORKFLOW_DATA`, field `position`). */
const coordinate = z.number();

/** One stored node of the workflow canvas: where the node of that status sits (ADR-0093). */
const workflowCanvasNodeSchema = z.object({ statusId: id, x: coordinate, y: coordinate });

/** ADR-0094 §1: the twelve anchor points of a status node, three per side (top, right, bottom, left) at its start, centre and end. */
export const CANVAS_ANCHOR_VALUES = [
  'top-start', 'top-center', 'top-end',
  'right-start', 'right-center', 'right-end',
  'bottom-start', 'bottom-center', 'bottom-end',
  'left-start', 'left-center', 'left-end',
] as const;
/** ADR-0094 §2: how an arrow is drawn; `curved` by default. */
export const CANVAS_EDGE_SHAPE_VALUES = ['curved', 'straight'] as const;

const anchor = z.enum(CANVAS_ANCHOR_VALUES).meta({ id: 'WorkflowCanvasAnchor' });
const shape = z.enum(CANVAS_EDGE_SHAPE_VALUES).meta({ id: 'WorkflowCanvasEdgeShape' });
export type WorkflowCanvasAnchor = z.infer<typeof anchor>;
export type WorkflowCanvasEdgeShape = z.infer<typeof shape>;

/** How one arrow is drawn, named by its pair of statuses (ADR-0094 §3). A `null` anchor is automatic: the side facing the other status. */
const workflowCanvasEdgeSchema = z.object({ fromStatusId: id, toStatusId: id, shape, fromAnchor: anchor.nullable(), toAnchor: anchor.nullable() });
export type WorkflowCanvasEdge = z.infer<typeof workflowCanvasEdgeSchema>;

/**
 * `GET /v1/products/:productId/workflow-canvas` (ADR-0093 §3, §6, ADR-0094 §3): where the nodes of the workflow canvas sit and how its arrows are drawn, a presentation
 * datum of the product shared by its admins and separate from the workflow versions. Only the statuses someone placed and the arrows someone styled: a client lays out the
 * rest, and ignores the style of a pair its flow does not hold. Read by every member of the product (ADR-0038). An allowlist.
 */
export const workflowCanvasSchema = z.object({ productId: id, nodes: z.array(workflowCanvasNodeSchema), edges: z.array(workflowCanvasEdgeSchema) }).meta({ id: 'WorkflowCanvas' });
export type WorkflowCanvas = z.infer<typeof workflowCanvasSchema>;

/** `PUT /v1/products/:productId/workflow-canvas/nodes/:statusId` (ADR-0093 §6): the PRODUCT_ADMIN places one node; the last write wins. STRICT. */
export const moveWorkflowCanvasNodeRequestSchema = z.strictObject({ x: coordinate, y: coordinate }).meta({ id: 'MoveWorkflowCanvasNodeRequest' });
export type MoveWorkflowCanvasNodeRequest = z.infer<typeof moveWorkflowCanvasNodeRequestSchema>;

/**
 * `PUT /v1/products/:productId/workflow-canvas/edges/:fromStatusId/:toStatusId` (ADR-0094 §3): the PRODUCT_ADMIN sets how one arrow is drawn; the last write wins. A `null`
 * or missing anchor is automatic. STRICT.
 */
export const styleWorkflowCanvasEdgeRequestSchema = z
  .strictObject({ shape, fromAnchor: anchor.nullable().optional(), toAnchor: anchor.nullable().optional() })
  .meta({ id: 'StyleWorkflowCanvasEdgeRequest' });
export type StyleWorkflowCanvasEdgeRequest = z.infer<typeof styleWorkflowCanvasEdgeRequestSchema>;
