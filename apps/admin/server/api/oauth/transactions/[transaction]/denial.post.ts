import { isClientRedirect, mcpCall, mcpCallOptions, mcpConsentSession, mcpRefusal, mcpRouteContext, sealedCsrfOf } from '../../../../utils/mcp-authorization';
/**
 * ADR-0103 §2: the agent cancels, before signing in (no CSRF token exists yet; the API cancels the transaction) or after (with the token the BFF sealed). Answers
 * only where to send the browser: the client, with `error=access_denied`.
 */
export default defineEventHandler(async (event) => {
  const { transaction, browser } = mcpRouteContext(event, 'denial');
  const csrfToken = await sealedCsrfOf(event, transaction);
  if (csrfToken !== undefined) await (await mcpConsentSession(event, transaction)).clear();
  const { redirectTo } = await mcpCall('denial', () =>
    sessionClient().mcpAuthorizationTransactionsDeny(transaction, csrfToken === undefined ? {} : { csrfToken }, mcpCallOptions(event, browser)),
  );
  if (!isClientRedirect(redirectTo)) return mcpRefusal('denial', 'redirect_not_absolute');
  return { redirectTo };
});
