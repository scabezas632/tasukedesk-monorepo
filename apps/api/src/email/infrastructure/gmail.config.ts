import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../config/env.js';
import { isTemplatePlaceholder } from '../../config/template-placeholder.js';
import { GOOGLE_ENDPOINTS } from './gmail/google-oauth.client.js';
import { parsePublicUrlEnv, publicUrlDerived } from '../../config/public-url.config.js';

/** The installation's OAuth client at Google (ADR-0048 §2: Internal, in the company's Google Cloud project). */
export interface GmailOAuthSettings {
  /** `GMAIL_OAUTH_CLIENT_ID`. */
  readonly clientId: string;
  /** `GMAIL_OAUTH_CLIENT_SECRET`: never logged, never returned. */
  readonly clientSecret: string;
  /** `GMAIL_OAUTH_REDIRECT_URI`: the panel's callback page, exactly as registered in the OAuth client (`<panel>/mailboxes/callback`); derived from `PUBLIC_URL` when unset. */
  readonly redirectUri: string;
}

export interface GmailEndpoints {
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly revokeUrl: string;
  readonly gmailApiUrl: string;
}

export interface GmailConfig {
  /** `undefined`: the installation has no OAuth client, so no mailbox can be connected (registered mailboxes wait, replies wait). */
  readonly oauth: GmailOAuthSettings | undefined;
  /**
   * Where Google returns after a consent, client or not: the client's own redirect URI, else `<PUBLIC_URL>/mailboxes/callback`. What a client saved from the panel uses
   * (ADR-0052 §5); `undefined` without either.
   */
  readonly redirectUri?: string | undefined;
  /** `GMAIL_POLL_INTERVAL_SECONDS`: how often each connected mailbox is read (ADR-0048 §2, 15 by default). */
  readonly pollIntervalSeconds: number;
  /**
   * ADR-0108 §8: the panel whose redirect page a reply's links lose before they reach the customer, in single mode `PUBLIC_URL` (ADR-0052). `undefined` in hosted mode,
   * where each organization's panel is its own subdomain of `PANEL_BASE_URL` (F82), and when the installation has no public address.
   */
  readonly panelUrl?: string | undefined;
  /** Google's endpoints. `GMAIL_API_URL` and `GMAIL_OAUTH_{AUTHORIZATION,TOKEN,REVOKE}_URL` replace them for tests only (a fake of Google). */
  readonly endpoints: GmailEndpoints;
}

export const DEFAULT_GMAIL_CONFIG: GmailConfig = { oauth: undefined, pollIntervalSeconds: 15, endpoints: { ...GOOGLE_ENDPOINTS } };

const read = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** https, or http on loopback (a panel or a fake on this machine); no credentials and no fragment. */
function urlOf(env: NodeJS.ProcessEnv, variable: string, fallback?: string): string {
  const raw = read(env, variable);
  if (raw === '' && fallback !== undefined) return fallback;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidEnvironmentError([variable]);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!secure || url.username !== '' || url.password !== '' || url.hash !== '' || raw.includes('#')) throw new InvalidEnvironmentError([variable]);
  return raw.endsWith('/') ? url.href : url.href.replace(/\/$/, ''); // as typed: a bare origin stays without its slash
}

/** The panel's page Google returns to after the consent of a mailbox, on the installation's public address (ADR-0052 §2). */
export const mailboxCallbackOf = (publicUrl: string): string => `${publicUrl}/mailboxes/callback`;

/**
 * The OAuth client: the id and the secret together, or neither. Its redirect URI is `GMAIL_OAUTH_REDIRECT_URI`, or, unset, the panel's callback on
 * `PUBLIC_URL` (ADR-0052 §2: the explicit variable wins). A client with neither is refused, naming the variable.
 */
function oauthOf(env: NodeJS.ProcessEnv): GmailOAuthSettings | undefined {
  const names = ['GMAIL_OAUTH_CLIENT_ID', 'GMAIL_OAUTH_CLIENT_SECRET'] as const;
  const values = names.map((name) => read(env, name));
  const explicitRedirect = read(env, 'GMAIL_OAUTH_REDIRECT_URI');
  if (values.every((value) => value === '') && explicitRedirect === '') return undefined;
  const missing = names.filter((_, index) => values[index] === '');
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  const [clientId = '', clientSecret = ''] = values;
  if (isTemplatePlaceholder(clientId)) throw new InvalidEnvironmentError(['GMAIL_OAUTH_CLIENT_ID']);
  if (isTemplatePlaceholder(clientSecret)) throw new InvalidEnvironmentError(['GMAIL_OAUTH_CLIENT_SECRET']);
  const redirect = publicUrlDerived(env, 'GMAIL_OAUTH_REDIRECT_URI', mailboxCallbackOf);
  if (redirect === undefined) throw new InvalidEnvironmentError(['GMAIL_OAUTH_REDIRECT_URI']);
  return { clientId, clientSecret, redirectUri: urlOf({ GMAIL_OAUTH_REDIRECT_URI: redirect }, 'GMAIL_OAUTH_REDIRECT_URI') };
}

export function parseGmailEnv(env: NodeJS.ProcessEnv): GmailConfig {
  const rawInterval = read(env, 'GMAIL_POLL_INTERVAL_SECONDS');
  const pollIntervalSeconds = rawInterval === '' ? 15 : /^\d+$/.test(rawInterval) ? Number(rawInterval) : Number.NaN;
  if (!Number.isSafeInteger(pollIntervalSeconds) || pollIntervalSeconds < 5 || pollIntervalSeconds > 3600) throw new InvalidEnvironmentError(['GMAIL_POLL_INTERVAL_SECONDS']);
  const oauth = oauthOf(env);
  const publicUrl = parsePublicUrlEnv(env);
  const derived = oauth?.redirectUri ?? (publicUrl === undefined ? undefined : publicUrlDerived(env, 'GMAIL_OAUTH_REDIRECT_URI', mailboxCallbackOf));
  return {
    oauth,
    panelUrl: read(env, 'TENANCY_MODE').toLowerCase() === 'hosted' ? undefined : publicUrl,
    redirectUri: derived === undefined ? undefined : urlOf({ GMAIL_OAUTH_REDIRECT_URI: derived }, 'GMAIL_OAUTH_REDIRECT_URI'),
    pollIntervalSeconds,
    endpoints: {
      authorizationUrl: urlOf(env, 'GMAIL_OAUTH_AUTHORIZATION_URL', GOOGLE_ENDPOINTS.authorizationUrl),
      tokenUrl: urlOf(env, 'GMAIL_OAUTH_TOKEN_URL', GOOGLE_ENDPOINTS.tokenUrl),
      revokeUrl: urlOf(env, 'GMAIL_OAUTH_REVOKE_URL', GOOGLE_ENDPOINTS.revokeUrl),
      gmailApiUrl: urlOf(env, 'GMAIL_API_URL', GOOGLE_ENDPOINTS.gmailApiUrl),
    },
  };
}

export const gmailConfig = registerAs('gmail', (): GmailConfig => parseGmailEnv(process.env));
