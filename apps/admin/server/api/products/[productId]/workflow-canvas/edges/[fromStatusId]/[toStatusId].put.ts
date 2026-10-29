import type { WorkflowCanvasAnchor, WorkflowCanvasEdgeShape } from '@tasuke/sdk';
import { z } from 'zod';

/** The product and the two statuses an arrow joins. Whether the statuses are the product's is the API's to say (ADR-0094 §3). */
const edgeParams = z.object({ productId: uuid, fromStatusId: uuid, toStatusId: uuid });
/** The closed lists of ADR-0094: three anchors per side and two shapes. A `null` or missing anchor is automatic. */
const ANCHORS = [
  'top-start', 'top-center', 'top-end', 'right-start', 'right-center', 'right-end',
  'bottom-start', 'bottom-center', 'bottom-end', 'left-start', 'left-center', 'left-end',
] as const satisfies readonly WorkflowCanvasAnchor[];
const SHAPES = ['curved', 'straight'] as const satisfies readonly WorkflowCanvasEdgeShape[];
const anchor = z.enum(ANCHORS).nullable();
const styleBody = z.strictObject({ shape: z.enum(SHAPES), fromAnchor: anchor.optional(), toAnchor: anchor.optional() });

/** The PRODUCT_ADMIN styles one arrow of the workflow canvas (ADR-0094): saved on drop or on change, no version, the last write wins. A refusal goes back as the API said it. */
export default defineEventHandler(async (event) => {
  const { productId, fromStatusId, toStatusId } = parseShape(edgeParams, getRouterParams(event));
  const body = parseShape(styleBody, await readBody(event));
  await callApi(event, (client, options) => client.workflowCanvasStyle(productId, fromStatusId, toStatusId, body, options));
  return noContent(event);
});
