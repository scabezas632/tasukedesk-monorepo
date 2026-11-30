import { z } from 'zod';

/** A Linear id, as the API bounds it: letters, digits and hyphens. Whether the team exists is Linear's to say, through the API. */
const teamParams = z.object({ teamId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) });

/** ADR-0124 §6: the workflow states of a team of the connected workspace, for the status tables of a product's link. */
export default defineEventHandler((event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  return callApi(event, (client, options) => client.linearLookupsStates(teamId, options));
});
