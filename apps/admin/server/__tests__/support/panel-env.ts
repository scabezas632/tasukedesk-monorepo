/**
 * The environment the built panel runs with in the integration tests. The build loads the developer's own `apps/admin/.env` into the process, and the server inherits it, so a local
 * `NUXT_PANEL_ORIGIN` or `NUXT_TRUSTED_PROXY_HOPS` used to change what the tests see. Every setting of `runtimeConfig` the BFF reads is therefore given a value here, neutral unless the
 * test says otherwise, and nothing local can reach the tests.
 */
const NEUTRAL: Readonly<Record<string, string>> = {
  NUXT_TASUKE_API_URL: 'http://127.0.0.1:1',
  NUXT_AGENT_PROVIDERS: '',
  NUXT_PANEL_ORIGIN: '',
  NUXT_PANEL_BASE_URL: '',
  PUBLIC_URL: '', // ADR-0052: read from the process environment, not runtimeConfig
  NUXT_TRUSTED_PROXY_HOPS: '0',
  NUXT_SESSION_PASSWORD: 'a-test-password-of-at-least-32-characters-long',
  NUXT_SESSION_MAX_AGE: '36000',
  NUXT_SESSION_COOKIE_SECURE: 'true',
};

/**
 * How long one integration file may take to build and start the panel. Each file builds it, and the pre-commit hook runs every package's suite at once, so on
 * a loaded machine a build that takes a minute alone took more than four; the limit only says how long to wait, never what is tested.
 */
export const PANEL_SETUP_TIMEOUT_MS = 600_000;

export function panelTestEnv(overrides: Record<string, string>): Record<string, string> {
  return { ...NEUTRAL, ...overrides };
}
