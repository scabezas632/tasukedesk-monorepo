import { isClientRedirect, mcpCall, mcpCallOptions, mcpConsentSession, mcpRefusal, mcpRouteContext, sealedCsrfOf } from '../../../../utils/mcp-authorization';
/**
 * ADR-0103 §2 steps 4-5: the agent allows the AI client. The CSRF token of the consent is the one the BFF sealed for this transaction when the identity was bound;
 * the browser never held it. Answers only where to send the browser (the client, with its code); the token is forgotten once the decision is made.
 */
export default defineEventHandler(async (event) => {
  const { transaction, browser } = mcpRouteContext(event, 'approval');
  const csrfToken = await sealedCsrfOf(event, transaction);
  if (csrfToken === undefined) return mcpRefusal('approval', 'not_signed_in');
  await (await mcpConsentSession(event, transaction)).clear();
  const { redirectTo } = await mcpCall('approval', () => sessionClient().mcpAuthorizationTransactionsApprove(transaction, { csrfToken }, mcpCallOptions(event, browser)));
  if (!isClientRedirect(redirectTo)) return mcpRefusal('approval', 'redirect_not_absolute');
  return { redirectTo };
});
