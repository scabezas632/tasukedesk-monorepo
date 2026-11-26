/**
 * A fake of the Linear endpoints the connection uses (ADR-0124 §1): the token endpoint (code exchange with PKCE, rotating refresh), the revocation endpoint
 * and the GraphQL query of the app actor and the workspace. No real Linear endpoint is ever called by the tests. Node built-ins only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeLinearOptions {
  readonly clientId: string;
  readonly clientSecret: string;
}

const token = (prefix: string): string => `${prefix}_${randomBytes(12).toString('hex')}`;

export class FakeLinear {
  private server: Server | undefined;
  private readonly codes = new Map<string, { challenge: string; redirectUri: string }>();
  private readonly accessTokens = new Set<string>();
  private readonly refreshTokens = new Set<string>();
  /** Every token revoked, in order. */
  readonly revoked: string[] = [];
  /** Every token the fake ever issued (to prove none reached an answer, a document or an event). */
  readonly issued: string[] = [];
  workspace = { id: '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f', name: 'Acme', urlKey: 'acme' };
  appActorId = '2b9d6a3e-7c41-4f0e-8d2a-1a2b3c4d5e6f';
  /** While set, the token endpoint answers this instead (an outage or a rate limit of Linear). */
  tokenOutage: { readonly status: number; readonly headers?: Record<string, string> } | undefined;
  /** While set, the GraphQL endpoint answers this body with a 200 (an answer the integration does not expect). */
  graphqlOverride: unknown;

  constructor(private readonly options: FakeLinearOptions) {}

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server === undefined ? resolve() : this.server.close(() => resolve())));
  }

  /** The person consents on Linear's screen: the browser goes back to the redirect URI with `code` and `state`. */
  consent(authorizationUrl: string): { readonly code: string; readonly state: string } {
    const url = new URL(authorizationUrl);
    const params = url.searchParams;
    if (params.get('client_id') !== this.options.clientId || params.get('actor') !== 'app' || params.get('code_challenge_method') !== 'S256' || params.get('response_type') !== 'code') {
      throw new Error('FakeLinear: an authorization URL Linear would refuse');
    }
    const code = token('code');
    this.codes.set(code, { challenge: params.get('code_challenge') ?? '', redirectUri: params.get('redirect_uri') ?? '' });
    return { code, state: params.get('state') ?? '' };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await new Promise<string>((resolve) => {
      let data = '';
      request.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
      request.on('end', () => resolve(data));
    });
    const path = new URL(request.url ?? '/', 'http://fake').pathname;
    if (request.method === 'POST' && path === '/oauth/token') {
      if (this.tokenOutage !== undefined) return this.json(response, this.tokenOutage.status, {}, this.tokenOutage.headers);
      return this.token(new URLSearchParams(body), response);
    }
    if (request.method === 'POST' && path === '/oauth/revoke') {
      this.revoked.push(new URLSearchParams(body).get('token') ?? '');
      return this.json(response, 200, {});
    }
    if (request.method === 'POST' && path === '/graphql') {
      const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (bearer === undefined || !this.accessTokens.has(bearer)) return this.json(response, 401, { errors: [{ message: 'Authentication required' }] });
      return this.json(response, 200, this.graphqlOverride ?? { data: { viewer: { id: this.appActorId }, organization: this.workspace } });
    }
    return this.json(response, 404, {});
  }

  private token(form: URLSearchParams, response: ServerResponse): void {
    if (form.get('client_id') !== this.options.clientId || form.get('client_secret') !== this.options.clientSecret) return this.json(response, 401, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      const issued = this.codes.get(form.get('code') ?? '');
      this.codes.delete(form.get('code') ?? '');
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (issued === undefined || issued.challenge !== challenge || issued.redirectUri !== form.get('redirect_uri')) return this.json(response, 400, { error: 'invalid_grant' });
      return this.json(response, 200, this.pair());
    }
    if (form.get('grant_type') === 'refresh_token') {
      const refresh = form.get('refresh_token') ?? '';
      if (!this.refreshTokens.delete(refresh)) return this.json(response, 400, { error: 'invalid_grant' });
      return this.json(response, 200, this.pair());
    }
    return this.json(response, 400, { error: 'unsupported_grant_type' });
  }

  private pair(): Record<string, unknown> {
    const access = token('lin_oauth');
    const refresh = token('lin_refresh');
    this.accessTokens.add(access);
    this.refreshTokens.add(refresh);
    this.issued.push(access, refresh);
    return { access_token: access, token_type: 'Bearer', expires_in: 86_399, scope: ['read', 'write', 'issues:create', 'comments:create'], refresh_token: refresh };
  }

  private json(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  }
}
