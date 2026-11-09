import { z } from 'zod';
import { statesMatch } from '../../utils/login-flow';
import { finishSignIn, loginPage } from '../../utils/panel-session';
import { failMcpSignIn, finishMcpSignIn, mcpMarkerOf } from '../../utils/mcp-authorization';

const form = z.object({ state: z.string().min(1).max(256), subject_token: z.string().min(1).max(8192) });

/**
 * The identity provider hands the token over here with an auto-submitting form POST (OIDC form_post style, docs/09): `state` and `subject_token`. The state must be the
 * one this browser was given (sealed cookie, used once), then the token opens an API session (ADR-0040) and its tokens go into the sealed session; the browser gets only
 * a redirect. Cross-site by design, so it is outside the Origin check; the state is what protects it.
 * ADR-0103 §2 («El puente funciona igual, con su propio callback»): the return of a bridge sign-in started for an MCP authorization (known from the sealed state alone,
 * `mcpMarkerOf`) binds the token's identity to its transaction and opens NO panel session; any failure of it is the one generic error page.
 */
export default defineEventHandler(async (event) => {
  const login = await loginStateSession(event);
  const expected = login.data.state ?? '';
  const { returnTo } = login.data;
  const mcp = mcpMarkerOf(login.data);
  await login.clear();
  const parsed = form.safeParse(await readBody(event));
  if (mcp !== undefined) {
    if (!parsed.success || !statesMatch(expected, parsed.data.state)) return failMcpSignIn(event, 'bridge_sign_in', 'state_mismatch');
    const token = parsed.data.subject_token;
    return finishMcpSignIn(event, mcp, 'bridge_sign_in', (options) => sessionClient().mcpAuthorizationTransactionsBindBridgeSignIn(mcp.transaction, { token }, options));
  }
  if (!parsed.success || !statesMatch(expected, parsed.data.state)) {
    console.warn('login_failed reason=state_mismatch');
    return sendRedirect(event, loginPage('LOGIN_STATE_INVALID'), 303);
  }
  const { subject_token: subjectToken } = parsed.data;
  await finishSignIn(event, () => sessionClient().authOpenSession({ subjectToken, ...signInTenant(event) }, forwardedFor(clientAddressOf(event))), returnTo);
});
