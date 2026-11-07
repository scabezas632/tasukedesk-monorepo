import { z } from 'zod';
import { statesMatch } from '../../../utils/login-flow';
import { oidcStateSession } from '../../../utils/oidc-state';
import { finishSignIn, loginPage } from '../../../utils/panel-session';
import { finishLink } from '../../../utils/identity-link';

const query = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) });

/**
 * The page an identity provider of the code flow sends the browser back to (`/auth/oidc/callback`, the `redirectUri` registered at the provider and in the API, docs/09), with `code`
 * and `state`. The state must be the one this browser was given (sealed cookie, used once: login CSRF); then the API redeems the code against its single-use attempt and opens the
 * session (ADR-0040), which is sealed as after any sign-in. A provider that answers with an error (the person cancelled, the provider refused) is said as such
 * (`SIGN_IN_CANCELLED`); a return that does not parse is a failed sign-in. The return of an invitation (ADR-0069 §7) whose account is already another agent's is the API's 409
 * `IDENTITY_LINKED_TO_ANOTHER_AGENT`: T4 sends it back to the invitation page (`finishSignIn`, from what the start sealed), where the person learns to open its link again and sign in with another account; the invitation stays alive. Neither the code nor the state is ever logged: a failure logs a constant key.
 */
export default defineEventHandler(async (event) => {
  const attempt = await oidcStateSession(event);
  const expected = attempt.data.state ?? '';
  const { returnTo, provider, invitation, link } = attempt.data; // T18, T4: only what the start sealed, never the return's query
  await attempt.clear();
  const received = getQuery(event);
  if (link === true) return finishLink(event, expected, received);
  if (received.error !== undefined) {
    console.warn('login_failed reason=provider_error');
    return sendRedirect(event, loginPage('SIGN_IN_CANCELLED'), 303);
  }
  const parsed = query.safeParse(received);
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
