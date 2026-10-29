import { z } from 'zod';

/** A position on the canvas: two numbers. Whether they are in range, and whether the status is the product's, is the API's to say (ADR-0093 §6). */
const positionBody = z.strictObject({ x: z.number(), y: z.number() });

/** The PRODUCT_ADMIN places one node of the workflow canvas (ADR-0093): saved on drop, no version, the last write wins. A refusal goes back as the API said it. */
export default defineEventHandler(async (event) => {
  const { productId, statusId } = parseShape(statusParams, getRouterParams(event));
  const body = parseShape(positionBody, await readBody(event));
  await callApi(event, (client, options) => client.workflowCanvasMove(productId, statusId, body, options));
  return noContent(event);
});
