import { mcpCall, mcpCallOptions, mcpRefusal, mcpRouteContext } from '../../../../utils/mcp-authorization';
import { z } from 'zod';
import { PROVIDER_SLUG } from '../../../../../shared/utils/agent-invitation-bounds';
import { isCodeFlow } from '../../../../utils/agent-providers';
import { authorizationState, newLoginState, oidcCallbackUrl, ssoRedirectUrl } from '../../../../utils/login-flow';
import { signInProviders } from '../../../../utils/login-providers';
import { oidcStateSession } from '../../../../utils/oidc-state';

const body = z.strictObject({ provider: z.string().regex(PROVIDER_SLUG) });

/**
 * ADR-0103 §2 step 2: the sign-in of an authorization, always through one of the organization's providers (even with a panel session open: the grant keeps the
 * provider it was authorized with), offered like the login page offers them. A provider of the code flow: the API opens the attempt with the purpose
 * `MCP_AUTHORIZATION` and the panel's registered callback (`/auth/oidc/callback`). A bridge: the panel sends the browser to its `ssoUrl` with a fresh state and the
 * bridge's panel callback (`/api/auth/callback`), as a login does. Either way the sealed state of the sign-in carries the MCP marker, which is what the callback
 * reads to bind the identity instead of opening a panel session. Answers where to send the browser; any refusal is the one generic error.
 */
export default defineEventHandler(async (event) => {
  const { transaction, browser } = mcpRouteContext(event, 'sign_in_start');
  const parsed = body.safeParse(await readBody(event));
  if (!parsed.success) return mcpRefusal('sign_in_start', 'body_malformed');
  const provider = (await signInProviders(event)).find((candidate) => candidate.name === parsed.data.provider);
  if (provider === undefined) return mcpRefusal('sign_in_start', 'unknown_provider');
  if (!isCodeFlow(provider)) {
    const state = newLoginState();
    await (await loginStateSession(event)).update({ state, returnTo: undefined, mcp: { state, transaction, browser } });
    return { location: ssoRedirectUrl(provider.ssoUrl, state, `${panelOrigin(event)}/api/auth/callback`) };
  }
  const { authorizationUrl } = await mcpCall('sign_in_start', () =>
    sessionClient().mcpAuthorizationTransactionsStartSignIn(transaction, { provider: provider.name, redirectUri: oidcCallbackUrl(panelOrigin(event)) }, mcpCallOptions(event, browser)),
  );
  const state = authorizationState(authorizationUrl);
  if (state === undefined) return mcpRefusal('sign_in_start', 'authorization_url_without_state');
  await (await oidcStateSession(event)).update({ state, returnTo: undefined, provider: provider.name, invitation: undefined, link: undefined, mcp: { state, transaction, browser } });
  return { location: authorizationUrl };
});
