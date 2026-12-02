import { z } from 'zod';

const tokenParams = z.object({ id: uuid });

/** ADR-0131 §4: the agent revokes one of their own tokens; it stops working at the next call. Idempotent; the API answers 404 for the token of another agent. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(tokenParams, getRouterParams(event));
  await callApi(event, (client, options) => client.personalAccessTokensOwnRevoke(id, options));
  return noContent(event);
});
