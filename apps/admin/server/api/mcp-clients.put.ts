import { z } from 'zod';

/** ADR-0104 §7: the five kinds of ticket content a client may receive, each optional (left out: off). */
const contentPermissions = { conversation: z.boolean().optional(), internalNotes: z.boolean().optional(), escalationDialogue: z.boolean().optional(), ticketData: z.boolean().optional(), attachments: z.boolean().optional() };

/**
 * ADR-0153 §5, ADR-0156 §8: the actions a client may take, replying to tickets and the four groups of ADR-0156 (editing them, internal notes, escalating and the Linear
 * issue), each optional (left out: off). Whether a client may have them (never Slackbot, ADR-0153 §6, ADR-0156 §9) is the API's to say.
 */
const actionPermissions = { reply: z.boolean().optional(), editTicket: z.boolean().optional(), internalNote: z.boolean().optional(), escalate: z.boolean().optional(), linearIssue: z.boolean().optional() };

/**
 * The whole list of enabled clients, each by its id with its content permissions and its actions, and nothing else. Which ids exist, whether one can be enabled (Slackbot needs Slack) and who may change it
 * (the organization administrator) are the API's to say (golden rule 9): a client the API adds needs no change here.
 */
const configureMcpClientsBody = z.object({ clients: z.array(z.object({ client: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), ...contentPermissions, ...actionPermissions }).strict()).max(16) }).strict();

/** ADR-0103 §6: replaces the AI assistants the organization enables. Both install modes; the API audits the change. */
export default defineEventHandler(async (event) => {
  const body = parseShape(configureMcpClientsBody, await readBody(event));
  return callApi(event, (client, options) => client.mcpClientsConfigure(body as Parameters<typeof client.mcpClientsConfigure>[0], options));
});
