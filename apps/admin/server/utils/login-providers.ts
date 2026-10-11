import type { H3Event } from 'h3';
import type { AgentProvider } from './agent-providers';
import { resolveSignInButtons } from './sign-in-options';

/** How long the API has to give the sign-in options before the login page falls back to `NUXT_AGENT_PROVIDERS`. */
const SIGN_IN_OPTIONS_TIMEOUT_MS = 3000;

/**
 * The providers the login page offers and a login may start with, asked of the API each time (`GET /v1/auth/sign-in-options`, its own lenient limit; single mode: no organization
 * named; a hosted panel names the organization of its subdomain, S9), with a deadline. See `resolveSignInButtons` for the fallback to `NUXT_AGENT_PROVIDERS`, which is read only when needed.
 */
export function signInProviders(event: H3Event): Promise<readonly AgentProvider[]> {
  return resolveSignInButtons({
    ask: async (signal) => {
      const tenant = signInTenant(event);
      return (await sessionClient().authSignInOptionsOf('tenant' in tenant ? { tenant: tenant.tenant } : undefined, { ...forwardedFor(clientAddressOf(event)), signal })).items;
    },
    fallback: () => loginProviders(event),
    timeoutMs: SIGN_IN_OPTIONS_TIMEOUT_MS,
  });
}
