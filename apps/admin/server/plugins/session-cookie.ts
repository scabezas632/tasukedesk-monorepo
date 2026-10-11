import type { H3Event } from 'h3';
import { securePanel } from '../utils/session-tenant';

const SESSION_COOKIE = 'nuxt-session';

/**
 * S9: on an https panel the session cookie is `__Host-nuxt-session` (Secure, on `/`, no Domain), so no other subdomain of the base domain can set or read it; local http keeps
 * today's name. nuxt-auth-utils reads its cookie settings from the runtime configuration of the first request it serves and keeps them, so they are set on every
 * request's own copy of the configuration (the shared one is read-only) before any handler runs. The choice depends on configuration only, never on the request.
 */
export default defineNitroPlugin((nitroApp) => {
  const apply = (config: ReturnType<typeof useRuntimeConfig>): void => {
    if (!securePanel(config)) return;
    const session = config.session as { name?: string; cookie?: Record<string, unknown> };
    session.name = `__Host-${SESSION_COOKIE}`;
    session.cookie = { ...session.cookie, secure: true, path: '/', domain: undefined }; // a __Host- cookie has no Domain
  };
  nitroApp.hooks.hook('request', (event: H3Event) => apply(useRuntimeConfig(event)));
});
