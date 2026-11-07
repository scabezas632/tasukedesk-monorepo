import { z } from 'zod';

/** ADR-0102 §2.10: why an administrator removes another agent's image, a closed set (the API keeps it in the audit and tells the agent). Shape only: the API decides. */
const removeAvatarBody = z.object({ reason: z.enum(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER']) }).strict();

/**
 * ADR-0102 §2.10: an organization administrator removes (never replaces) another agent's image, with a reason. Who may is the API's to decide (golden rule 9); a
 * refusal comes back as its problem, for the panel to word by its code. 204 either way when it is allowed: an agent without an image is a no-op.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  const body = parseShape(removeAvatarBody, await readBody(event));
  await callApi(event, (client, options) => client.agentAvatarsRemove(id, body, options));
  return noContent(event);
});
