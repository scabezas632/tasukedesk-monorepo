import { z } from 'zod';

const followParams = z.object({ target: z.enum(['contacts', 'companies']), id: uuid });

/** ADR-0140 §1: the agent follows a contact or a company for themself. Following twice changes nothing; what the agent cannot read is the API's 404, and past 200 its 422. */
export default defineEventHandler(async (event) => {
  const { target, id } = parseShape(followParams, getRouterParams(event));
  await callApi(event, (client, options) => (target === 'contacts' ? client.mySubscriptionsFollowContact(id, options) : client.mySubscriptionsFollowCompany(id, options)));
  return noContent(event);
});
