import type { DevIdpOptions } from './dev-idp.js';
import type { IdentityChoice } from './pages.js';

const DEFAULT_PORT = 4010;

function invalid(variable: string): never {
  throw new Error(`Invalid environment: ${variable}`); // never the value
}

function parseIdentities(raw: string | undefined): readonly IdentityChoice[] {
  if (raw === undefined || raw.trim() === '') return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return invalid('DEV_IDP_IDENTITIES');
  }
  if (!Array.isArray(json)) return invalid('DEV_IDP_IDENTITIES');
  return json.map((entry: unknown) => {
    const candidate = entry as Partial<Record<keyof IdentityChoice, unknown>> | null;
    const { label, subject, email } = candidate ?? {};
    if (typeof label !== 'string' || typeof subject !== 'string' || typeof email !== 'string' || label === '' || subject === '' || email === '') return invalid('DEV_IDP_IDENTITIES');
    return { label, subject, email };
  });
}

/**
 * `DEV_IDP_PORT` (default 4010), `DEV_IDP_ISSUER` (optional; defaults to the origin the server listens on) and
 * `DEV_IDP_IDENTITIES` (optional JSON `[{ label, subject, email }]`: ready choices next to the free entry).
 */
export function parseDevIdpEnv(env: NodeJS.ProcessEnv): Pick<DevIdpOptions, 'port' | 'issuer' | 'identities'> {
  const rawPort = env.DEV_IDP_PORT?.trim();
  const port = rawPort === undefined || rawPort === '' ? DEFAULT_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return invalid('DEV_IDP_PORT');
  const issuer = env.DEV_IDP_ISSUER?.trim();
  if (issuer !== undefined && issuer !== '' && !URL.canParse(issuer)) return invalid('DEV_IDP_ISSUER');
  const identities = parseIdentities(env.DEV_IDP_IDENTITIES);
  return issuer === undefined || issuer === '' ? { port, identities } : { port, issuer, identities };
}
