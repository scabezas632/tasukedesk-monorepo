import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../config/env.js';
import { parsePublicUrlEnv, publicUrlDerived } from '../../config/public-url.config.js';
import { isTemplatePlaceholder } from '../../config/template-placeholder.js';

/** Linear's own endpoints (linear.app/developers/oauth-2-0-authentication); a test points them at a fake (`LINEAR_*_URL`, never in production). */
export const LINEAR_ENDPOINTS = {
  authorizationUrl: 'https://linear.app/oauth/authorize',
  tokenUrl: 'https://api.linear.app/oauth/token',
  revokeUrl: 'https://api.linear.app/oauth/revoke',
  graphqlUrl: 'https://api.linear.app/graphql',
} as const;

/** The installation's OAuth app at Linear (ADR-0124 §1). */
export interface LinearOAuthSettings {
  /** `LINEAR_OAUTH_CLIENT_ID`. */
  readonly clientId: string;
  /** `LINEAR_OAUTH_CLIENT_SECRET`: never logged, never returned. */
  readonly clientSecret: string;
  /** `LINEAR_OAUTH_REDIRECT_URI`: the panel's callback page as registered in the Linear app; derived from `PUBLIC_URL` when unset (single mode only). */
  readonly redirectUri: string;
}

export interface LinearEndpoints {
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly revokeUrl: string;
  readonly graphqlUrl: string;
}

export interface LinearConfig {
  /** `undefined`: the installation has no Linear OAuth app, so the integration is off (its endpoints answer `LINEAR_NOT_CONFIGURED`). */
  readonly oauth: LinearOAuthSettings | undefined;
  /**
   * `LINEAR_WEBHOOK_SECRET` (ADR-0124 §7): the signing secret of the webhook of the installation's OAuth app, which signs every delivery (`Linear-Signature`).
   * Server-only: never logged, never returned. `undefined`: the webhook endpoint answers 404 and nothing from Linear is taken in.
   */
  readonly webhookSecret?: string | undefined;
  /** `LINEAR_OAUTH_{AUTHORIZATION,TOKEN,REVOKE}_URL` and `LINEAR_API_URL` replace Linear's endpoints for tests only (a fake of Linear). */
  readonly endpoints: LinearEndpoints;
  /**
   * ADR-0124 §2: the panel the issues link their ticket to, in single mode `PUBLIC_URL` (ADR-0052). `undefined` in hosted mode, where each organization's
   * panel is its own subdomain of `PANEL_BASE_URL` (F82, built per organization by the panel links), and when the installation has no public address.
   */
  readonly panelUrl?: string | undefined;
}

export const DEFAULT_LINEAR_CONFIG: LinearConfig = { oauth: undefined, webhookSecret: undefined, endpoints: { ...LINEAR_ENDPOINTS }, panelUrl: undefined };

const read = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** https, or http on loopback (a panel or a fake on this machine); no credentials and no fragment. */
function urlOf(raw: string, variable: string): string {
  if (!URL.canParse(raw)) throw new InvalidEnvironmentError([variable]);
  const url = new URL(raw);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!secure || url.username !== '' || url.password !== '' || url.hash !== '' || raw.includes('#')) throw new InvalidEnvironmentError([variable]);
  return raw;
}

const endpointOf = (env: NodeJS.ProcessEnv, variable: string, fallback: string): string => {
  const raw = read(env, variable);
  return raw === '' ? fallback : urlOf(raw, variable);
};

/** The panel's page Linear returns to after the consent, on the installation's public address. */
export const linearCallbackOf = (publicUrl: string): string => `${publicUrl}/integrations/linear/callback`;

/**
 * The OAuth app: the id and the secret together, or neither. Its redirect URI is `LINEAR_OAUTH_REDIRECT_URI`, or, unset, the panel's callback on `PUBLIC_URL`.
 * In hosted mode `PUBLIC_URL` does not exist (each organization has its own panel address), so the variable is required there.
 */
function oauthOf(env: NodeJS.ProcessEnv): LinearOAuthSettings | undefined {
  const names = ['LINEAR_OAUTH_CLIENT_ID', 'LINEAR_OAUTH_CLIENT_SECRET'] as const;
  const values = names.map((name) => read(env, name));
  const explicitRedirect = read(env, 'LINEAR_OAUTH_REDIRECT_URI');
  if (values.every((value) => value === '') && explicitRedirect === '') return undefined;
  const missing = names.filter((_, index) => values[index] === '');
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  const [clientId = '', clientSecret = ''] = values;
  if (isTemplatePlaceholder(clientId)) throw new InvalidEnvironmentError(['LINEAR_OAUTH_CLIENT_ID']);
  if (isTemplatePlaceholder(clientSecret)) throw new InvalidEnvironmentError(['LINEAR_OAUTH_CLIENT_SECRET']);
  const hosted = read(env, 'TENANCY_MODE').toLowerCase() === 'hosted';
  const redirect = hosted ? explicitRedirect || undefined : publicUrlDerived(env, 'LINEAR_OAUTH_REDIRECT_URI', linearCallbackOf);
  if (redirect === undefined) throw new InvalidEnvironmentError(['LINEAR_OAUTH_REDIRECT_URI']);
  return { clientId, clientSecret, redirectUri: urlOf(redirect, 'LINEAR_OAUTH_REDIRECT_URI') };
}

/** The webhooks' signing secret, apart from the OAuth app: a template placeholder is refused, an empty value is none. */
function webhookSecretOf(env: NodeJS.ProcessEnv): string | undefined {
  const secret = read(env, 'LINEAR_WEBHOOK_SECRET');
  if (secret === '') return undefined;
  if (isTemplatePlaceholder(secret)) throw new InvalidEnvironmentError(['LINEAR_WEBHOOK_SECRET']);
  return secret;
}

export function parseLinearEnv(env: NodeJS.ProcessEnv): LinearConfig {
  const hosted = read(env, 'TENANCY_MODE').toLowerCase() === 'hosted';
  return {
    oauth: oauthOf(env),
    webhookSecret: webhookSecretOf(env),
    panelUrl: hosted ? undefined : parsePublicUrlEnv(env),
    endpoints: {
      authorizationUrl: endpointOf(env, 'LINEAR_OAUTH_AUTHORIZATION_URL', LINEAR_ENDPOINTS.authorizationUrl),
      tokenUrl: endpointOf(env, 'LINEAR_OAUTH_TOKEN_URL', LINEAR_ENDPOINTS.tokenUrl),
      revokeUrl: endpointOf(env, 'LINEAR_OAUTH_REVOKE_URL', LINEAR_ENDPOINTS.revokeUrl),
      graphqlUrl: endpointOf(env, 'LINEAR_API_URL', LINEAR_ENDPOINTS.graphqlUrl),
    },
  };
}

export const linearConfig = registerAs('linear', (): LinearConfig => parseLinearEnv(process.env));
