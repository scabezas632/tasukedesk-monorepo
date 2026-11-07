import { z } from 'zod';

/**
 * The whole list of enabled clients, each by its id, and nothing else. Which ids exist, whether one can be enabled (Slackbot needs Slack) and who may change it
 * (the organization administrator) are the API's to say (golden rule 9): a client the API adds needs no change here.
 */
const configureMcpClientsBody = z.object({ clients: z.array(z.object({ client: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/) }).strict()).max(16) }).strict();

/** ADR-0103 §6: replaces the AI assistants the organization enables. Both install modes; the API audits the change. */
export default defineEventHandler(async (event) => {
  const body = parseShape(configureMcpClientsBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpClientsConfigure(body as Parameters<typeof client.mcpClientsConfigure>[0], options));
});
