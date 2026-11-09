import { mcpCallOptions, mcpDecision, mcpRouteContext, sealedCsrfOf } from '../../../../utils/mcp-authorization';
/**
 * ADR-0103 §2: the agent cancels, before signing in (no CSRF token exists yet; the API cancels the transaction) or after (with the token the BFF sealed, forgotten
 * once the API answered). Answers only where to send the browser: the client, with `error=access_denied`.
 */
export default defineEventHandler(async (event) => {
  const { transaction, browser } = mcpRouteContext(event, 'denial');
  const csrfToken = await sealedCsrfOf(event, transaction);
  return mcpDecision(
    event,
    'denial',
    transaction,
    () => sessionClient().mcpAuthorizationTransactionsDeny(transaction, csrfToken === undefined ? {} : { csrfToken }, mcpCallOptions(event, browser)),
    { csrfTokenSealed: csrfToken !== undefined },
  );
});
