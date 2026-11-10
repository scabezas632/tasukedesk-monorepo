import { serveOAuthDiscovery } from '../utils/oauth-discovery';
import { OAUTH_DISCOVERY_PATHS } from '../utils/oauth-discovery-paths';

/** RFC 9728 Protected Resource Metadata of `/v1/mcp` (ADR-0103 §4, §8): the API's document, forwarded as it answered it. Registered in `nuxt.config.ts`. */
export default defineEventHandler((event) => serveOAuthDiscovery(event, OAUTH_DISCOVERY_PATHS.protectedResource));
