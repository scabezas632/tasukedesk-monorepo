import { mcpCall, mcpCallOptions, mcpRouteContext } from '../../../utils/mcp-authorization';
/**
 * ADR-0103 §7: what the consent screen shows of one authorization (the client, the host it returns to, the organization, the agent once signed in, the scopes), read
 * from the API with this browser's binding. Anonymous by design: the agent may have no panel session. Any refusal is the one generic error (§8).
 */
export default defineEventHandler(async (event) => {
  const { transaction, browser } = mcpRouteContext(event, 'consent');
  return mcpCall('consent', () => sessionClient().mcpAuthorizationTransactionsConsent(transaction, mcpCallOptions(event, browser)));
});
