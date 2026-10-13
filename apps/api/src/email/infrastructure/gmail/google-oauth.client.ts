/** Google's own endpoints; a test points them at a fake (`GMAIL_*_URL`, never in production). */
export const GOOGLE_ENDPOINTS = {
  authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
  gmailApiUrl: 'https://gmail.googleapis.com',
} as const;

export interface GoogleOAuthCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Google's endpoints and the client: fixed, or read when it is used (`credentials`, ADR-0052 §5: the client saved from the panel), once per call. */
export type GoogleOAuthConfig = { readonly authorizationUrl: string; readonly tokenUrl: string; readonly revokeUrl: string } & (GoogleOAuthCredentials | { readonly credentials: () => GoogleOAuthCredentials });

export type TokenRefresh = { readonly kind: 'OK'; readonly accessToken: string; readonly expiresInSeconds: number } | { readonly kind: 'REVOKED' } | { readonly kind: 'UNAVAILABLE'; readonly retryAt?: Date };

export type CodeExchange =
  | { readonly kind: 'OK'; readonly refreshToken: string | null; readonly accessToken: string; readonly scope: string }
  | { readonly kind: 'REJECTED' }
  | { readonly kind: 'UNAVAILABLE' };

const TIMEOUT_MS = 10_000;

/** RFC 9110 `Retry-After`: seconds or an HTTP date; `undefined` when absent or unreadable. */
export function retryAfterOf(value: string | null, now: Date): Date | undefined {
  if (value === null || value.trim() === '') return undefined;
  if (/^\d+$/.test(value.trim())) return new Date(now.getTime() + Number(value.trim()) * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * The installation's OAuth client at Google (ADR-0048 §2: an Internal client of the company's Google Cloud project): the consent URL, the code exchange (with
 * the PKCE verifier and the client secret), the refresh of an access token and the revocation. Nothing of a request or an answer is logged: they carry codes
 * and tokens. A refused refresh (`invalid_grant`: the password changed, the grant was revoked) is `REVOKED`; a failure of Google is `UNAVAILABLE`.
 */
export class GoogleOAuthClient {
  constructor(
    private readonly config: GoogleOAuthConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** The consent screen: offline access (a refresh token), the consent asked again (so a reconnection gets a new refresh token), the mailbox suggested. */
  authorizationUrl(input: { readonly redirectUri: string; readonly state: string; readonly codeChallenge: string; readonly scope: string; readonly loginHint: string }): string {
    const url = new URL(this.config.authorizationUrl);
    const params: Record<string, string> = {
      response_type: 'code',
      client_id: this.credentials().clientId,
      redirect_uri: input.redirectUri,
      scope: input.scope,
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
      login_hint: input.loginHint,
    };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url.href;
  }

  async exchange(input: { readonly code: string; readonly redirectUri: string; readonly codeVerifier: string }): Promise<CodeExchange> {
    const { clientId, clientSecret } = this.credentials();
    const answer = await this.post(this.config.tokenUrl, { grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri, code_verifier: input.codeVerifier, client_id: clientId, client_secret: clientSecret });
    if (answer === undefined || answer.status >= 500) return { kind: 'UNAVAILABLE' };
    if (answer.status !== 200) return { kind: 'REJECTED' };
    const accessToken = answer.body['access_token'];
    const refreshToken = answer.body['refresh_token'];
    const scope = answer.body['scope'];
    if (typeof accessToken !== 'string' || accessToken === '') return { kind: 'UNAVAILABLE' };
    return { kind: 'OK', accessToken, refreshToken: typeof refreshToken === 'string' && refreshToken !== '' ? refreshToken : null, scope: typeof scope === 'string' ? scope : '' };
  }

  async refresh(refreshToken: string, now: Date): Promise<TokenRefresh> {
    const { clientId, clientSecret } = this.credentials();
    const answer = await this.post(this.config.tokenUrl, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
    if (answer === undefined) return { kind: 'UNAVAILABLE' };
    if (answer.status === 400 && answer.body['error'] === 'invalid_grant') return { kind: 'REVOKED' };
    if (answer.status !== 200) {
      const retryAt = retryAfterOf(answer.retryAfter, now);
      return retryAt === undefined ? { kind: 'UNAVAILABLE' } : { kind: 'UNAVAILABLE', retryAt };
    }
    const accessToken = answer.body['access_token'];
    const expiresIn = answer.body['expires_in'];
    if (typeof accessToken !== 'string' || accessToken === '') return { kind: 'UNAVAILABLE' };
    return { kind: 'OK', accessToken, expiresInSeconds: typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 3600 };
  }

  /** Best effort: Google forgets the grant. A failure changes nothing here (the token is dropped anyway). */
  async revoke(token: string): Promise<void> {
    await this.post(this.config.revokeUrl, { token });
  }

  /** The id and the secret of ONE client, read once per call: a client changed meanwhile never mixes with the one before. */
  private credentials(): GoogleOAuthCredentials {
    return 'credentials' in this.config ? this.config.credentials() : this.config;
  }

  private async post(url: string, form: Record<string, string>): Promise<{ status: number; body: Record<string, unknown>; retryAfter: string | null } | undefined> {
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body: unknown = await response.json().catch(() => ({}));
      return { status: response.status, body: typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}, retryAfter: response.headers.get('retry-after') };
    } catch {
      return undefined;
    }
  }
}
