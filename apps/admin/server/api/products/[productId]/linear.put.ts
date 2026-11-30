import { z } from 'zod';

const linearId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const statusId = z.uuid();

/**
 * ADR-0124 §1, §3, §4, §6: the whole link of the product (team, optional project, comment mode, the two content switches and both status tables). The shape
 * only; whether each team, project, state and status exists, and a row repeated in a table, are the API's to judge (422 `LINEAR_PRODUCT_LINK_INVALID`).
 */
const configureLinearLinkBody = z
  .object({
    teamId: linearId,
    projectId: linearId.nullable(),
    commentMode: z.enum(['INTERNAL_NOTE', 'PUBLIC_REPLY']),
    content: z.object({ publicMessages: z.boolean(), internalNotes: z.boolean() }).strict(),
    statusesFromLinear: z.array(z.object({ linearStateId: linearId, statusId }).strict()).max(200),
    statusesToLinear: z.array(z.object({ statusId, linearStateId: linearId }).strict()).max(200),
  })
  .strict();

/** Links the product to a team of the organization's workspace, or changes its link; the API answers the link from now on. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(configureLinearLinkBody, await readBody(event));
  return callApi(event, (client, options) => client.linearProductLinkConfigure(productId, body, options));
});
