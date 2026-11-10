import { serveOAuthDiscovery } from '../utils/oauth-discovery';
import { OAUTH_DISCOVERY_PATHS } from '../utils/oauth-discovery-paths';

/** RFC 8414 metadata of the organization's authorization server (ADR-0103 §4, §8): the API's document, forwarded as it answered it. Registered in `nuxt.config.ts`. */
export default defineEventHandler((event) => serveOAuthDiscovery(event, OAUTH_DISCOVERY_PATHS.authorizationServer));
