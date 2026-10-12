import type { H3Event } from 'h3';
import type { AgentProvider } from './agent-providers';
import { resolveClientAddress } from './client-address';
import { cachedProviders, configuredPanelOrigin, parseTrustedProxyHops } from './config-values';
import { panelContextOf } from './panel-context';

/**
 * The private runtime configuration of the BFF, one reader per setting. Each one validates only what it needs, so a bad value fails the request that needs it, naming the variable and never
 * its value: a malformed `NUXT_AGENT_PROVIDERS` takes down the login routes (the only users of the list) and not the calls of an agent that is already signed in.
 */

/** The login providers (`NUXT_AGENT_PROVIDERS`): read by the login page, the start of a login only. */
export const loginProviders = (event: H3Event): readonly AgentProvider[] => cachedProviders(useRuntimeConfig(event).agentProviders);

/**
 * The origin the browser sees: on a hosted panel (S9) the organization's own, rebuilt from `NUXT_PANEL_BASE_URL` and the slug of its subdomain; else `NUXT_PANEL_ORIGIN` when
 * set (behind a reverse proxy it must be), else `PUBLIC_URL` (ADR-0052), else what the request says. Used for the Origin check and every return address of a sign-in.
 */
export function panelOrigin(event: H3Event): string {
  const panel = panelContextOf(event);
  if (panel.mode === 'HOSTED') return panel.host === 'ORGANIZATION' ? panel.origin : panel.base.origin;
  return configuredPanelOrigin({ panelOrigin: useRuntimeConfig(event).panelOrigin }) ?? getRequestURL(event).origin;
}

/**
 * The organization a sign-in call names (S9): on a hosted panel the slug of this subdomain, sent as `tenant` on the sign-in options, the start of a code flow and the opening of
 * a bridge session; nothing in single mode, whose API signs in to its default organization.
 */
export function signInTenant(event: H3Event): { readonly tenant: string } | Record<string, never> {
  const panel = panelContextOf(event);
  return panel.mode === 'HOSTED' && panel.host === 'ORGANIZATION' ? { tenant: panel.organization.slug } : {};
}

/** The end user's address for the API's brake (docs/07): trusted proxies only through `NUXT_TRUSTED_PROXY_HOPS`, never blindly. Reads that setting alone. */
export function clientAddressOf(event: H3Event): string | undefined {
  return resolveClientAddress({
    socketAddress: event.node.req.socket.remoteAddress,
    forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
    trustedHops: parseTrustedProxyHops(useRuntimeConfig(event).trustedProxyHops),
  });
}
