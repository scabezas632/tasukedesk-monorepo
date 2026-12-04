import { z } from 'zod';

const unfollowParams = z.object({ target: z.enum(['contacts', 'companies']), id: uuid });

/** ADR-0140 §1: the agent stops following a contact or a company. Idempotent: what was not followed changes nothing. */
export default defineEventHandler(async (event) => {
  const { target, id } = parseShape(unfollowParams, getRouterParams(event));
  await callApi(event, (client, options) => (target === 'contacts' ? client.mySubscriptionsUnfollowContact(id, options) : client.mySubscriptionsUnfollowCompany(id, options)));
  return noContent(event);
});
