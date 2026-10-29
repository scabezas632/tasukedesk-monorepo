import { z } from 'zod';

const id = z.uuid();
/** A coordinate on the canvas: any finite number. The bounded range is the domain's rule (422 `INVALID_WORKFLOW_DATA`, field `position`). */
const coordinate = z.number();

/** One stored node of the workflow canvas: where the node of that status sits (ADR-0093). */
const workflowCanvasNodeSchema = z.object({ statusId: id, x: coordinate, y: coordinate });

/**
 * `GET /v1/products/:productId/workflow-canvas` (ADR-0093 §3, §6): where the nodes of the workflow canvas sit, a presentation datum of the product shared by its admins and
 * separate from the workflow versions. Only the statuses someone placed: a client lays out the rest. Read by every member of the product (ADR-0038). An allowlist.
 */
export const workflowCanvasSchema = z.object({ productId: id, nodes: z.array(workflowCanvasNodeSchema) }).meta({ id: 'WorkflowCanvas' });
export type WorkflowCanvas = z.infer<typeof workflowCanvasSchema>;

/** `PUT /v1/products/:productId/workflow-canvas/nodes/:statusId` (ADR-0093 §6): the PRODUCT_ADMIN places one node; the last write wins. STRICT. */
export const moveWorkflowCanvasNodeRequestSchema = z.strictObject({ x: coordinate, y: coordinate }).meta({ id: 'MoveWorkflowCanvasNodeRequest' });
export type MoveWorkflowCanvasNodeRequest = z.infer<typeof moveWorkflowCanvasNodeRequestSchema>;
