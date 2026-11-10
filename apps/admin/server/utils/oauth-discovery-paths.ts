/**
 * ADR-0103 §8: the two documents an MCP client (Claude) reads at the root of the organization's address to discover its authorization server: the RFC 8414
 * metadata and the RFC 9728 Protected Resource Metadata of `/v1/mcp`. The one list of them: `nuxt.config.ts` registers their routes from it, the auth gate exempts
 * exactly these paths and the handlers forward them (`oauth-discovery.ts`), so the routes and the exemption cannot drift apart. It imports nothing, because
 * `nuxt.config.ts` loads it before Nitro exists.
 */
export const OAUTH_DISCOVERY_PATHS = {
  authorizationServer: '/.well-known/oauth-authorization-server',
  protectedResource: '/.well-known/oauth-protected-resource/v1/mcp',
} as const;

export type OAuthDiscoveryPath = (typeof OAUTH_DISCOVERY_PATHS)[keyof typeof OAUTH_DISCOVERY_PATHS];

const DISCOVERY_PATHS: ReadonlySet<string> = new Set(Object.values(OAUTH_DISCOVERY_PATHS));

export const isOAuthDiscoveryPath = (pathname: string): pathname is OAuthDiscoveryPath => DISCOVERY_PATHS.has(pathname);
