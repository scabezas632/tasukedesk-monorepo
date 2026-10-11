import type { DevIdpOptions } from './dev-idp.js';
import type { IdentityChoice } from './pages.js';
import type { OidcClient } from './oidc.js';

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

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** F81: a value still holding the placeholder of a copied template (`<shared dev OIDC client secret>`), which fails at start instead of at the first sign-in. */
const isTemplatePlaceholder = (value: string): boolean => {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('<') && trimmed.endsWith('>');
};

function parseOidcClients(raw: string | undefined): readonly OidcClient[] {
  if (raw === undefined || raw.trim() === '') return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return invalid('DEV_IDP_OIDC_CLIENTS');
  }
  if (!Array.isArray(json)) return invalid('DEV_IDP_OIDC_CLIENTS');
  return json.map((entry: unknown) => {
    const { clientId, secret, jwksUri, redirectUris } = (entry ?? {}) as Record<string, unknown>;
    const uris = Array.isArray(redirectUris) ? redirectUris : [];
    if (!isText(clientId) || uris.length === 0 || !uris.every((uri) => isText(uri) && URL.canParse(uri))) return invalid('DEV_IDP_OIDC_CLIENTS');
    if ((secret !== undefined && (!isText(secret) || isTemplatePlaceholder(secret))) || (jwksUri !== undefined && !(isText(jwksUri) && URL.canParse(jwksUri))) || (secret === undefined && jwksUri === undefined)) return invalid('DEV_IDP_OIDC_CLIENTS');
    return { clientId, redirectUris: uris as string[], ...(secret === undefined ? {} : { secret }), ...(jwksUri === undefined ? {} : { jwksUri }) };
  });
}

/**
 * `DEV_IDP_PORT` (default 4010), `DEV_IDP_ISSUER` (optional; defaults to the origin the server listens on) and
 * `DEV_IDP_IDENTITIES` (optional JSON `[{ label, subject, email }]`: ready choices next to the free entry) and `DEV_IDP_OIDC_CLIENTS` (optional JSON
 * `[{ clientId, secret?, jwksUri?, redirectUris }]`: the clients of the OpenID Connect flow, each with a secret or the URL of its public keys).
 */
export function parseDevIdpEnv(env: NodeJS.ProcessEnv): Pick<DevIdpOptions, 'port' | 'issuer' | 'identities' | 'oidcClients'> {
  const rawPort = env.DEV_IDP_PORT?.trim();
  const port = rawPort === undefined || rawPort === '' ? DEFAULT_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return invalid('DEV_IDP_PORT');
  const issuer = env.DEV_IDP_ISSUER?.trim();
  if (issuer !== undefined && issuer !== '' && !URL.canParse(issuer)) return invalid('DEV_IDP_ISSUER');
  const identities = parseIdentities(env.DEV_IDP_IDENTITIES);
  const oidcClients = parseOidcClients(env.DEV_IDP_OIDC_CLIENTS);
  const oidc = oidcClients.length === 0 ? {} : { oidcClients };
  return issuer === undefined || issuer === '' ? { port, identities, ...oidc } : { port, issuer, identities, ...oidc };
}
