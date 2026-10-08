import { newLoginState, ssoRedirectUrl } from '../../../utils/login-flow';

/** Starts a login: remembers a fresh `state` in a sealed cookie and sends the browser to the provider, with the callback it must hand the token to. */
export default defineEventHandler(async (event) => {
  const name = getRouterParam(event, 'provider');
  const provider = adminConfig(event).providers.find((candidate) => candidate.name === name);
  if (provider === undefined) throw createError({ statusCode: 404, data: { code: 'UNKNOWN_PROVIDER' } });
  const state = newLoginState();
  await (await loginStateSession(event)).update({ state });
  return sendRedirect(event, ssoRedirectUrl(provider.ssoUrl, state, `${panelOrigin(event)}/api/auth/callback`), 302);
});
