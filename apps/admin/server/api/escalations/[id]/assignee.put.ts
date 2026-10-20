import { z } from 'zod';

/** ADR-0071 §8: the agent who holds the escalation from now on. Shape only: who may assign it, and to whom, is the API's to decide (golden rule 9). */
const escalationAssigneeBody = z.object({ agentId: uuid }).strict();

/** Assigning an escalation to a member of the team it is at (ADR-0071 §2): its members and the supervisors of the product. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationAssigneeBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsAssign(id, body, options));
});
