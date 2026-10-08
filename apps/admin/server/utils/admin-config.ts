import type { H3Event } from 'h3';
import { parseAgentProviders } from './agent-providers';
import type { AgentProvider } from './agent-providers';
import { resolveClientAddress } from './client-address';

/** The private runtime configuration of the BFF, validated. A bad value fails the request that needs it with the variable's name only. */
export function adminConfig(event?: H3Event): { apiUrl: string; providers: readonly AgentProvider[]; trustedProxyHops: number } {
  const config = useRuntimeConfig(event);
  return {
    apiUrl: config.tasukeApiUrl,
    providers: parseAgentProviders(config.agentProviders),
    trustedProxyHops: Number(config.trustedProxyHops) || 0,
  };
}

/** The origin the browser sees: `NUXT_PANEL_ORIGIN` when set (behind a reverse proxy it must be), else what the request says. Used for the Origin check and the callback URL. */
export function panelOrigin(event: H3Event): string {
  const configured = useRuntimeConfig(event).panelOrigin.trim();
  if (configured !== '') return new URL(configured).origin;
  return getRequestURL(event).origin;
}

/** The end user's address for the API's brake (docs/07): trusted proxies only through `trustedProxyHops`, never blindly. */
export function clientAddressOf(event: H3Event): string | undefined {
  return resolveClientAddress({
    socketAddress: event.node.req.socket.remoteAddress,
    forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
    trustedHops: adminConfig(event).trustedProxyHops,
  });
}
