import { z } from 'zod';

const ownListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();

/** ADR-0131 §4, §8: the signed-in agent's own personal access tokens, with whether the organization lets them create more (`enabled`). Never a secret: the API returns a prefix only. */
export default defineEventHandler((event) => {
  const query = parseShape(ownListQuery, getQuery(event));
  return callApi(event, (client, options) => client.personalAccessTokensOwnList(query, options));
});
