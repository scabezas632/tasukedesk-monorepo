/**
 * How often one client may knock on `POST /v1/auth/exchange` (docs/07): 60 requests per 60 seconds, counted per client address in each API process. A panel BFF or a backoffice
 * exchanges a token once per session of a person (the token lasts 15 minutes) and the door is the one endpoint anyone can reach before authenticating, so this is generous for a
 * server and tight for a script. Every attempt counts, whatever its outcome. The table of clients is bounded (`maxKeys`). Per process: N replicas let through N times the limit; a
 * store shared by the replicas is a decision of the deployment (see `InMemoryRateLimiter`). Behind a reverse proxy the address is the proxy's unless the app is told to trust it
 * (`trust proxy`): that is a deployment setting, not built here.
 */
export const EXCHANGE_RATE_LIMIT = { limit: 60, windowSeconds: 60, maxKeys: 10_000 } as const;
