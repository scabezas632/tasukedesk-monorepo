import { InvalidEnvironmentError } from './env.js';

/** ADR-0052 §2: the one public address of a self-hosted installation, shared by the API and the panel. */
export const PUBLIC_URL_VARIABLE = 'PUBLIC_URL';

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/**
 * `PUBLIC_URL` (ADR-0052): the origin a self-hosted installation is reached at (`https://desk.example.com`), where the panel is served and `/v1` is routed to the API.
 * Optional, and an origin (`parseOriginEnv`). Single mode only: hosted mode refuses it (`parseTenancyEnv`).
 */
export const parsePublicUrlEnv = (env: NodeJS.ProcessEnv): string | undefined => parseOriginEnv(env, PUBLIC_URL_VARIABLE);

/** `undefined` when the variable is not set or blank; a value that is no origin (`originOf`) fails the boot naming the variable only. */
export function parseOriginEnv(env: NodeJS.ProcessEnv, variable: string): string | undefined {
  const raw = env[variable]?.trim() ?? '';
  if (raw === '') return undefined;
  const origin = originOf(raw);
  if (origin === undefined) throw new InvalidEnvironmentError([variable]);
  return origin;
}

/**
 * An origin only (no path but `/`, no credentials, query or fragment), https, or plain http on this machine (`kubectl port-forward`, local development): the rule of the hosted
 * panel's base URL. `undefined` for anything else.
 */
export function originOf(raw: string): string | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  const originOnly = url.username === '' && url.password === '' && url.pathname === '/' && url.search === '' && url.hash === '' && !raw.includes('?') && !raw.includes('#');
  return secure && originOnly ? url.origin : undefined;
}

/**
 * An address of the installation that `PUBLIC_URL` gives when its own variable does not (ADR-0052 §2: the explicit variable always wins). `undefined` when neither is set.
 * The explicit value is returned as written (trimmed): its own parser validates it.
 */
export function publicUrlDerived(env: NodeJS.ProcessEnv, variable: string, derive: (origin: string) => string): string | undefined {
  const explicit = env[variable]?.trim() ?? '';
  if (explicit !== '') return explicit;
  const origin = parsePublicUrlEnv(env);
  return origin === undefined ? undefined : derive(origin);
}
