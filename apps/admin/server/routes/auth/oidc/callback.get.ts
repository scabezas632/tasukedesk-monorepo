import { oidcCallbackQuery, statesMatch } from '../../../utils/login-flow';
import { oidcStateSession } from '../../../utils/oidc-state';
import { finishSignIn, loginPage } from '../../../utils/panel-session';
import { finishLink } from '../../../utils/identity-link';
import { failMcpSignIn, finishMcpSignIn, mcpMarkerOf } from '../../../utils/mcp-authorization';

/**
 * The page an identity provider of the code flow sends the browser back to (`/auth/oidc/callback`, the `redirectUri` registered at the provider and in the API, docs/09), with `code`
 * and `state`. The state must be the one this browser was given (sealed cookie, used once: login CSRF); then the API redeems the code against its single-use attempt and opens the
 * session (ADR-0040), which is sealed as after any sign-in. A provider that answers with an error (the person cancelled, the provider refused) is said as such
 * (`SIGN_IN_CANCELLED`); a return that does not parse is a failed sign-in. The return of an invitation (ADR-0069 §7) whose account is already another agent's is the API's 409
 * `IDENTITY_LINKED_TO_ANOTHER_AGENT`: T4 sends it back to the invitation page (`finishSignIn`, from what the start sealed), where the person learns to open its link again and sign in with another account; the invitation stays alive. Neither the code nor the state is ever logged: a failure logs a constant key.
 * ADR-0103 §2: the return of a sign-in started for an MCP authorization (known from the sealed state alone, `mcpMarkerOf`, never from the query) binds the identity to its
 * transaction and opens NO panel session; any failure of it is the one generic error page.
 */
export default defineEventHandler(async (event) => {
  const attempt = await oidcStateSession(event);
  const expected = attempt.data.state ?? '';
  const { returnTo, provider, invitation, link } = attempt.data; // T18, T4: only what the start sealed, never the return's query
  const mcp = mcpMarkerOf(attempt.data);
  await attempt.clear();
  const received = getQuery(event);
  if (mcp !== undefined) {
    if (received.error !== undefined) return failMcpSignIn(event, 'sign_in', 'provider_error');
    const returned = oidcCallbackQuery.safeParse(received);
    if (!returned.success || !statesMatch(expected, returned.data.state)) return failMcpSignIn(event, 'sign_in', 'state_mismatch');
    const { state, code } = returned.data;
    return finishMcpSignIn(event, mcp, 'sign_in', (options) => sessionClient().mcpAuthorizationTransactionsBindSignIn(mcp.transaction, { state, code }, options));
  }
  // ADR-0102 §4.4: the return of a link. An MCP marker bound to this state means the last start was the MCP one, so it is read first: the purposes never mix (ADR-0103 §2).
  if (link === true) return finishLink(event, expected, received);
  if (received.error !== undefined) {
    console.warn('login_failed reason=provider_error');
    return sendRedirect(event, loginPage('SIGN_IN_CANCELLED'), 303);
  }
  const parsed = oidcCallbackQuery.safeParse(received);
  if (!parsed.success || !statesMatch(expected, parsed.data.state)) {
    console.warn('login_failed reason=state_mismatch');
    return sendRedirect(event, loginPage('LOGIN_STATE_INVALID'), 303);
  }
  const { state, code } = parsed.data;
  await finishSignIn(event, () => sessionClient().authCompleteOidc({ state, code }, forwardedFor(clientAddressOf(event))), returnTo, {
    ...(provider === undefined ? {} : { provider }),
    ...(invitation === true ? { invitation: true } : {}),
  });
});
