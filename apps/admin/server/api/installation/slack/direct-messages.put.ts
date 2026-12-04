import { z } from 'zod';

/** A flag and nothing else: who may change it (the organization administrator) is the API's decision (golden rule 9). */
const configureSlackDirectMessagesBody = z.object({ enabled: z.boolean() }).strict();

/** ADR-0140 §5: turns Slack direct messages on or off for the organization; the API audits the change. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(configureSlackDirectMessagesBody, await readBody(event));
  return callApi(event, (client, options) => client.installationSettingsConfigureSlackDirectMessages(body, options));
});
