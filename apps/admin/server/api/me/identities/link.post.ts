import { TasukeApiError } from '@tasuke/sdk';
import { authorizationState, oidcCallbackUrl } from '../../../utils/login-flow';
import { oidcStateSession } from '../../../utils/oidc-state';

/**
 * ADR-0102 §4.4: starts linking an identity of another provider of the organization. The API builds the attempt, bound to this agent, with the account chooser; its
 * redirect URI is the panel's own code-flow callback (the one every provider already registers), never one the browser names. The attempt's `state` is sealed in this
 * browser as for a sign-in, marked as a link, so the callback finishes it for the agent of the session instead of opening another. The browser gets only where to go.
 */
export default defineEventHandler(async (event) => {
  const { provider } = parseShape(startLinkBody, await readBody(event));
  const { authorizationUrl } = await callApi(event, (client, options) => client.profileStartLink({ provider, redirectUri: oidcCallbackUrl(panelOrigin(event)) }, options));
  const state = authorizationState(authorizationUrl);
  if (state === undefined) return throwProblem(event, new TasukeApiError({ status: 502, code: 'UNKNOWN' }));
  await (await oidcStateSession(event)).update({ state, returnTo: undefined, provider, invitation: undefined, link: true, mcp: undefined });
  return { authorizationUrl };
});
