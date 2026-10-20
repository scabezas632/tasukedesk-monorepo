import { z } from 'zod';

/** A flag and nothing else: who may change it (the organization administrator) is the API's decision (golden rule 9). */
const configureIntegrationContentBody = z.object({ contentInIntegrations: z.boolean() }).strict();

/** ADR-0070: turns the message content in integrations on or off for the organization; the API audits the change and edits nothing already posted. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(configureIntegrationContentBody, await readBody(event));
  return callApi(event, (client, options) => client.installationSettingsConfigureIntegrationContent(body, options));
});
