import { TasukeApiError } from '@tasuke/sdk';
import { isCodeFlow } from '../../../utils/agent-providers';
import { authorizationState, newLoginState, oidcCallbackUrl, ssoRedirectUrl } from '../../../utils/login-flow';
import { oidcStateSession } from '../../../utils/oidc-state';
import { loginPage } from '../../../utils/panel-session';
import { safeReturnTo } from '../../../../shared/utils/return-to';
import { signInProviders } from '../../../utils/login-providers';
import { loginFailureLine, referenceFor } from '../../../utils/login-reference';

/** T4: the one value of `?account=` that asks for the provider's account chooser («Probar con otra cuenta»). Anything else, repeated or not, is a plain start. */
const CHOOSE_ACCOUNT = 'choose';

/**
 * Starts a login. A bridge: remembers a fresh `state` in a sealed cookie and sends the browser to the provider, with the callback it must hand the token to. A provider of the code
 * flow (ADR-0046 §3): the API opens the attempt and builds the authorization URL (the panel never holds a client secret); the panel keeps the attempt's `state` in a sealed cookie of
 * this browser and sends it there. T18: a safe `?returnTo=` (the page a signed-out agent was going to) is sealed with the state, and the callback lands there. Single mode: no organization is named, the API uses the default one; a hosted panel names the organization of its subdomain (S9). Only a provider the login page offers may start (`signInProviders`).
 * T4: `?account=choose` (that value only) asks a code-flow provider for its account chooser; a bridge has none and starts as always.
 */
export default defineEventHandler(async (event) => {
  const name = getRouterParam(event, 'provider');
  const provider = (await signInProviders(event)).find((candidate) => candidate.name === name);
  if (provider === undefined) throw createError({ statusCode: 404, data: { code: 'UNKNOWN_PROVIDER' } });
  const query = getQuery(event);
  const returnTo = safeReturnTo(query.returnTo);
  if (!isCodeFlow(provider)) {
    const state = newLoginState();
    await (await loginStateSession(event)).update({ state, returnTo });
    return sendRedirect(event, ssoRedirectUrl(provider.ssoUrl, state, `${panelOrigin(event)}/api/auth/callback`), 302);
  }
  try {
    // T4: only a yes travels, and the API writes the prompt itself (ADR-0046 §3: the panel never edits the URL it built).
    const selectAccount = query.account === CHOOSE_ACCOUNT;
    const { authorizationUrl } = await sessionClient().authStartOidc(
      { provider: provider.name, redirectUri: oidcCallbackUrl(panelOrigin(event)), ...(selectAccount ? { selectAccount: true } : {}), ...signInTenant(event) },
      forwardedFor(clientAddressOf(event)),
    );
    const state = authorizationState(authorizationUrl);
    if (state === undefined) throw new TasukeApiError({ status: 502, code: 'UNKNOWN' });
    // T4: the provider, so a refused return can offer its account chooser; not an invitation, whatever an abandoned one sealed.
    await (await oidcStateSession(event)).update({ state, returnTo, provider: provider.name, invitation: undefined });
    return sendRedirect(event, authorizationUrl, 302);
  } catch (error) {
    const code = loginFailureCode(error);
    // T4: a refused start has a reference too, on its log line; it names no provider (the API refused before any account was asked for, so another account would not help).
    const reference = referenceFor(code);
    console.warn(loginFailureLine('login_start_failed', code, { reference }));
    return sendRedirect(event, loginPage(code, error instanceof TasukeApiError ? error.retryAfterSeconds : undefined, returnTo, reference === undefined ? {} : { reference }), 303);
  }
});
