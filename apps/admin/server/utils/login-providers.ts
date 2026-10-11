import type { H3Event } from 'h3';
import type { AgentProvider } from './agent-providers';
import { signInButtons } from './sign-in-options';

/**
 * The providers the login page offers and a login may start with, asked of the API each time (`GET /v1/auth/sign-in-options`, its own lenient limit; single mode: no organization
 * named). Any failure to ask (unreachable, a 5xx, its limit) falls back to `NUXT_AGENT_PROVIDERS` and logs a constant key: the login page never depends on that call alone.
 */
export async function signInProviders(event: H3Event): Promise<readonly AgentProvider[]> {
  const fallback = loginProviders(event);
  let options;
  try {
    options = (await sessionClient().authSignInOptionsOf(undefined, forwardedFor(clientAddressOf(event)))).items;
  } catch {
    console.warn('sign_in_options_unavailable');
  }
  return signInButtons(options, fallback);
}
