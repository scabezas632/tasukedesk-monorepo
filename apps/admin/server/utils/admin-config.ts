import type { H3Event } from 'h3';
import type { AgentProvider } from './agent-providers';
import { resolveClientAddress } from './client-address';
import { cachedProviders, parsePanelOrigin, parsePublicApiUrl, parseTrustedProxyHops } from './config-values';

/**
 * The private runtime configuration of the BFF, one reader per setting. Each one validates only what it needs, so a bad value fails the request that needs it, naming the variable and never
 * its value: a malformed `NUXT_AGENT_PROVIDERS` takes down the login routes (the only users of the list) and not the calls of an agent that is already signed in.
 */

/** The login providers (`NUXT_AGENT_PROVIDERS`): read by the login page, the start of a login only. */
export const loginProviders = (event: H3Event): readonly AgentProvider[] => cachedProviders(useRuntimeConfig(event).agentProviders);

/** The origin the browser sees: `NUXT_PANEL_ORIGIN` when set (behind a reverse proxy it must be), else what the request says. Used for the Origin check and the callback URL. */
export function panelOrigin(event: H3Event): string {
  return parsePanelOrigin(useRuntimeConfig(event).panelOrigin) ?? getRequestURL(event).origin;
}

/** The end user's address for the API's brake (docs/07): trusted proxies only through `NUXT_TRUSTED_PROXY_HOPS`, never blindly. Reads that setting alone. */
export function clientAddressOf(event: H3Event): string | undefined {
  return resolveClientAddress({
    socketAddress: event.node.req.socket.remoteAddress,
    forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
    trustedHops: parseTrustedProxyHops(useRuntimeConfig(event).trustedProxyHops),
  });
}

/** The address of the API as an identity provider reaches it (`NUXT_TASUKE_API_PUBLIC_URL`), or `null` when it is not configured. Read by the provider administration only. */
export const publicApiUrl = (event: H3Event): string | null => parsePublicApiUrl(useRuntimeConfig(event).tasukeApiPublicUrl) ?? null;
