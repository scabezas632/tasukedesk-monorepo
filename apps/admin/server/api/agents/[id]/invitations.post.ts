import { invitationLink } from '../../../utils/agent-invitation';

/**
 * ADR-0069 §10: issues an invitation for the agent to link the account they sign in with, bound to one provider of the code flow (the API refuses any other). The answer is the
 * link to hand over, built here from the origin of the panel, and its expiry: the value exists in readable form only in this answer (the API keeps its digest). Every `/api/**`
 * answer is `no-store` (`routeRules`), so no cache keeps it, and it is never logged. Issuing again replaces the live one.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  const body = parseShape(issueInvitationBody, await readBody(event));
  const { invitation, expiresAt } = await callApi(event, (client, options) => client.agentsIssueInvitation(id, body, options));
  return { link: invitationLink(panelOrigin(event), body.provider, invitation), expiresAt };
});
