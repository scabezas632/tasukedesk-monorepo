import { z } from 'zod';
import type { LinearAuthorizer, LinearCodeExchange, LinearTokenRefresh, LinearUnavailable, LinearWorkspaceRead } from '../application/ports/linear-oauth.js';
import type { LinearEndpoints, LinearOAuthSettings } from './linear.config.js';

/** What the app asks for (ADR-0124 §1-§4): read the workspace, write issues, create issues and comments. Linear separates scopes with commas. */
export const LINEAR_SCOPES = 'read,write,issues:create,comments:create';

const TIMEOUT_MS = 10_000;

/** RFC 9110 `Retry-After`: seconds or an HTTP date; `undefined` when absent or unreadable. */
export function retryAfterOf(value: string | null, now: Date): Date | undefined {
  if (value === null || value.trim() === '') return undefined;
  if (/^\d+$/.test(value.trim())) return new Date(now.getTime() + Number(value.trim()) * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const unavailable = (retryAt: Date | undefined): LinearUnavailable => (retryAt === undefined ? { kind: 'UNAVAILABLE' } : { kind: 'UNAVAILABLE', retryAt });

const nonEmpty = z.string().min(1);
const tokenAnswerSchema = z.object({ access_token: nonEmpty, refresh_token: z.string().optional(), expires_in: z.number().positive().optional() });
const workspaceAnswerSchema = z.object({
  data: z.object({ viewer: z.object({ id: nonEmpty }), organization: z.object({ id: nonEmpty, name: nonEmpty, urlKey: nonEmpty }) }),
});
const oauthErrorSchema = z.object({ error: z.string() });
/** The OAuth `error` of an answer (RFC 6749 §5.2), when it has one. */
const errorOf = (body: unknown): string | undefined => {
  const parsed = oauthErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.error : undefined;
};
/** The 400s of the revocation endpoint that mean Linear does not hold the token (any more). */
const TOKEN_UNKNOWN_ERRORS: ReadonlySet<string> = new Set(['invalid_token', 'invalid_grant']);
const graphqlErrorsSchema = z.object({ errors: z.array(z.object({ extensions: z.object({ code: z.string().optional(), type: z.string().optional() }).optional() })) });

/** Linear's rate limit: a 429, or a GraphQL error `RATELIMITED` (which Linear may answer with another status). */
export function isRateLimited(status: number, body: unknown): boolean {
  if (status === 429) return true;
  const parsed = graphqlErrorsSchema.safeParse(body);
  return parsed.success && parsed.data.errors.some((error) => error.extensions?.code === 'RATELIMITED');
}

/**
 * Linear refusing the token in a GraphQL error, which it may answer with 200 or 400 instead of 401: the SDK (github.com/linear/linear,
 * packages/sdk/src/error.ts) reads the kind from `extensions.type`, «authentication error»; Linear's answers also carry `extensions.code`
 * `AUTHENTICATION_ERROR`. Any other error (a forbidden team, an invalid input) is not the connection's.
 */
export function isAuthenticationRefused(body: unknown): boolean {
  const parsed = graphqlErrorsSchema.safeParse(body);
  return parsed.success && parsed.data.errors.some(({ extensions }) => extensions?.code === 'AUTHENTICATION_ERROR' || extensions?.type?.toLowerCase() === 'authentication error');
}

/** About a day, when Linear does not say. */
const DEFAULT_EXPIRES_IN_SECONDS = 86_399;

const WORKSPACE_QUERY = 'query TasukeConnection { viewer { id } organization { id name urlKey } }';

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter: string | null;
}

/**
 * The installation's OAuth app at Linear (ADR-0124 §1; linear.app/developers/oauth-2-0-authentication and oauth-actor-authorization): the consent URL
 * (`actor=app`, PKCE S256, `prompt=consent`), the code exchange and the refresh (form-encoded, with the client secret), the revocation, and the read of the
 * app actor and the workspace over GraphQL. Nothing of a request or an answer is logged: they carry codes and tokens. A refused refresh token
 * (`invalid_grant`) is `REVOKED`; a refused client (`invalid_client`, 401) is `CLIENT_REJECTED`; a failure of Linear, a timeout or a rate limit
 * (`Retry-After`) is `UNAVAILABLE`.
 */
export class LinearOAuthClient implements LinearAuthorizer {
  constructor(
    private readonly config: { readonly oauth: LinearOAuthSettings | undefined; readonly endpoints: LinearEndpoints },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.oauth !== undefined;
  }

  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string }): string {
    const { clientId, redirectUri } = this.settings();
    const url = new URL(this.config.endpoints.authorizationUrl);
    const params: Record<string, string> = {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: LINEAR_SCOPES,
      state: input.state,
      actor: 'app',
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'consent',
    };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url.href;
  }

  async exchange(input: { readonly code: string; readonly codeVerifier: string }, now: Date): Promise<LinearCodeExchange> {
    const { clientId, clientSecret, redirectUri } = this.settings();
    const answer = await this.postForm(this.config.endpoints.tokenUrl, { grant_type: 'authorization_code', code: input.code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: input.codeVerifier });
    if (answer === undefined) return unavailable(undefined);
    if (isRateLimited(answer.status, answer.body) || answer.status >= 500) return unavailable(retryAfterOf(answer.retryAfter, now));
    if (answer.status !== 200) return { kind: 'REJECTED' };
    const parsed = tokenAnswerSchema.safeParse(answer.body);
    if (!parsed.success) return unavailable(undefined);
    const { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn } = parsed.data;
    return { kind: 'OK', accessToken, refreshToken: refreshToken === undefined || refreshToken === '' ? null : refreshToken, expiresInSeconds: expiresIn ?? DEFAULT_EXPIRES_IN_SECONDS };
  }

  async refresh(refreshToken: string, now: Date): Promise<LinearTokenRefresh> {
    const { clientId, clientSecret } = this.settings();
    const answer = await this.postForm(this.config.endpoints.tokenUrl, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
    if (answer === undefined) return unavailable(undefined);
    if (answer.status === 400 && errorOf(answer.body) === 'invalid_grant') return { kind: 'REVOKED' };
    // A wrong or rotated client secret: permanent until the installation is fixed, so never reported as an outage a caller would retry.
    if (answer.status === 401 || errorOf(answer.body) === 'invalid_client') return { kind: 'CLIENT_REJECTED' };
    if (answer.status !== 200) return unavailable(retryAfterOf(answer.retryAfter, now));
    const parsed = tokenAnswerSchema.safeParse(answer.body);
    // Linear rotates the refresh token on every refresh: an answer without the new one cannot be kept (the old one dies with it).
    if (!parsed.success || parsed.data.refresh_token === undefined || parsed.data.refresh_token === '') return unavailable(undefined);
    return { kind: 'OK', accessToken: parsed.data.access_token, refreshToken: parsed.data.refresh_token, expiresInSeconds: parsed.data.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS };
  }

  /**
   * 200: revoked. Linear answers 400 "unable to revoke token (e.g. token was already revoked)" (linear.app/developers/oauth-2-0-authentication), so a 400 is
   * success only when its `error` says the token is unknown (`invalid_token`, `invalid_grant`): a malformed request, an unsupported hint, a refused client or
   * a 400 without a reason may leave the token live, so they are not revoked. Linear documents no client authentication for this endpoint (only the token and
   * its hint), so none is sent. Anything else or no answer: not revoked. Never throws.
   */
  async revoke(token: string, hint: 'access_token' | 'refresh_token'): Promise<boolean> {
    const answer = await this.postForm(this.config.endpoints.revokeUrl, { token, token_type_hint: hint });
    if (answer === undefined) return false;
    if (answer.status === 200) return true;
    const error = errorOf(answer.body);
    return answer.status === 400 && error !== undefined && TOKEN_UNKNOWN_ERRORS.has(error);
  }

  async readWorkspace(accessToken: string, now: Date): Promise<LinearWorkspaceRead> {
    const answer = await this.send(this.config.endpoints.graphqlUrl, { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }, JSON.stringify({ query: WORKSPACE_QUERY }));
    if (answer === undefined) return unavailable(undefined);
    if (isRateLimited(answer.status, answer.body) || answer.status >= 500) return unavailable(retryAfterOf(answer.retryAfter, now));
    if (answer.status === 401 || answer.status === 403) return { kind: 'REJECTED' };
    const parsed = workspaceAnswerSchema.safeParse(answer.body);
    if (answer.status !== 200 || !parsed.success) return { kind: 'UNEXPECTED' };
    const { viewer, organization } = parsed.data.data;
    return { kind: 'OK', appActorId: viewer.id, workspace: { id: organization.id, name: organization.name, urlKey: organization.urlKey } };
  }

  private settings(): LinearOAuthSettings {
    const { oauth } = this.config;
    // The use cases never call it without an app (`configured`): a call here is a bug.
    if (oauth === undefined) throw new Error('The Linear OAuth app is not configured');
    return oauth;
  }

  private postForm(url: string, form: Record<string, string>): Promise<Answer | undefined> {
    return this.send(url, { 'content-type': 'application/x-www-form-urlencoded' }, new URLSearchParams(form).toString());
  }

  private async send(url: string, headers: Record<string, string>, body: string): Promise<Answer | undefined> {
    try {
      const response = await this.fetchImpl(url, { method: 'POST', headers: { accept: 'application/json', ...headers }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const parsed: unknown = await response.json().catch(() => ({}));
      return { status: response.status, body: parsed, retryAfter: response.headers.get('retry-after') };
    } catch {
      return undefined;
    }
  }
}
