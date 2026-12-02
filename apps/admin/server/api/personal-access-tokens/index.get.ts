import { z } from 'zod';

const listQuery = z.object({ agentId: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();

/** ADR-0131 §4: the tokens of every agent of the organization, or of one (`agentId`), for its administrator. Never a secret: the API returns a prefix only. */
export default defineEventHandler((event) => {
  const query = parseShape(listQuery, getQuery(event));
  return callApi(event, (client, options) => client.personalAccessTokensList(query, options));
});
