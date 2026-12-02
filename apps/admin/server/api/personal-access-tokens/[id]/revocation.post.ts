import { z } from 'zod';

const tokenParams = z.object({ id: uuid });

/** ADR-0131 §4: the organization's administrator revokes the token of any agent; it stops working at the next call. Idempotent. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(tokenParams, getRouterParams(event));
  await callApi(event, (client, options) => client.personalAccessTokensRevoke(id, options));
  return noContent(event);
});
