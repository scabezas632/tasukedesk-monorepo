import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { CryptoKey } from 'jose';
import { chooserPage, errorPage, handoffPage, oidcChooserPage } from './pages.js';
import { DevOidcProvider, OidcError } from './oidc.js';
import type { OidcClient } from './oidc.js';
import type { IdentityChoice } from './pages.js';
import { parseLocalRedirect } from './local-redirect.js';

/** What the API requires of an agent bridge token (ADR-0016, auth-and-identity skill). */
const AUDIENCE = 'tasuke-agent';
const ALGORITHM = 'ES256';
const TOKEN_LIFETIME_SECONDS = 60;
const MAX_SUBJECT_LENGTH = 255; // the API refuses a longer subject
const MAX_BODY_BYTES = 8 * 1024;
const STATE = /^[A-Za-z0-9._~-]{1,256}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface DevIdpOptions {
  /** 0 picks a free port (tests). */
  readonly port?: number;
  /** Loopback by default: this provider is never reachable from the network. */
  readonly host?: string;
  /** The `iss` claim and the issuer to configure in the API. Defaults to the origin the server listens on. */
  readonly issuer?: string;
  /** Ready choices in the chooser. Free entry is always available. */
  readonly identities?: readonly IdentityChoice[];
  /** The clients of the OpenID Connect flow (ADR-0046 §3). None: the flow refuses every client; the bridge handoff works as always. */
  readonly oidcClients?: readonly OidcClient[];
  readonly now?: () => Date;
}

export interface RunningDevIdp {
  readonly origin: string;
  readonly issuer: string;
  /**
   * The issuer of the OpenID Connect flow: `<issuer>/oidc`, distinct from the bridge's, because the API keeps one issuer per provider and local development names both in
   * `AGENT_IDENTITY_PROVIDERS` (F38). Its discovery document is at `<oidcIssuer>/.well-known/openid-configuration`.
   */
  readonly oidcIssuer: string;
  close(): Promise<void>;
}

/** The issuer of the OpenID Connect flow: the bridge's issuer with `/oidc` (see `RunningDevIdp.oidcIssuer`). */
const oidcIssuerOf = (issuer: string): string => `${issuer.replace(/\/$/, '')}/oidc`;

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const SECURITY_HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } as const;

function send(response: ServerResponse, status: number, contentType: string, body: string, extra: Record<string, string> = {}): void {
  response.writeHead(status, { ...SECURITY_HEADERS, 'content-type': contentType, ...extra });
  response.end(body);
}

const sendHtml = (response: ServerResponse, status: number, html: string, extra: Record<string, string> = {}): void =>
  send(response, status, 'text/html; charset=utf-8', html, { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", ...extra });

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Refusal(413, 'The request is too large.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/**
 * A development and CI identity provider that imitates the product-user bridge (auth-and-identity skill): it serves its public key
 * and, for a page that asks to log someone in, signs a short-lived token and hands it back with `state` by an auto-submitting form
 * POST. It also plays an OpenID provider for the authorization code flow the API runs (ADR-0046 §3: discovery, authorize, token, the
 * same key set) for the clients it is given. The signing key lives in memory and changes at every start. It never reads Tasuke's
 * database: who to log in as is typed in (or picked from `identities`).
 */
export async function startDevIdp(options: DevIdpOptions = {}): Promise<RunningDevIdp> {
  const { publicKey, privateKey } = await generateKeyPair(ALGORITHM);
  const kid = randomUUID();
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: ALGORITHM, use: 'sig' };
  const now = options.now ?? (() => new Date());
  const identities = options.identities ?? [];
  let issuer = options.issuer ?? '';
  let origin = '';
  const oidc = new DevOidcProvider(options.oidcClients ?? [], { key: privateKey, kid, alg: ALGORITHM }, now);

  const sendJson = (response: ServerResponse, status: number, body: unknown): void => send(response, status, 'application/json', JSON.stringify(body));
  /** RFC 6749 §5.2: the token endpoint answers its errors as JSON. */
  const oidcErrorOf = (error: unknown): OidcError => (error instanceof OidcError ? error : new OidcError('invalid_request', 400, 'The request is malformed.'));

  const sign = (subject: string, email: string, key: CryptoKey): Promise<string> => {
    const issuedAt = Math.floor(now().getTime() / 1000);
    return new SignJWT({ email })
      .setProtectedHeader({ alg: ALGORITHM, kid })
      .setIssuer(issuer)
      .setAudience(AUDIENCE)
      .setSubject(subject)
      .setJti(randomUUID())
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + TOKEN_LIFETIME_SECONDS)
      .sign(key);
  };

  const redirectOf = (value: string | null): URL => {
    const redirect = parseLocalRedirect(value ?? '');
    if (redirect === undefined) throw new Refusal(400, 'redirect_uri must be a page on this machine (localhost).');
    return redirect;
  };
  const stateOf = (value: string | null): string => {
    if (value === null || !STATE.test(value)) throw new Refusal(400, 'state is missing or malformed.');
    return value;
  };

  /** The origins this provider is reached at: its own port on each loopback name (the panel is served on `localhost`, the provider listens on `127.0.0.1`), and its issuer's origin. */
  const ownOrigins = (): ReadonlySet<string> => {
    const { port } = new URL(origin);
    const issuerOrigin = URL.canParse(issuer) ? new URL(issuer).origin : origin;
    return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`, origin, issuerOrigin]);
  };

  /**
   * The rule for the POST that signs a token, in the order it is applied:
   * 1. `Sec-Fetch-Site` present (a browser): the post must be `same-origin`. A page cannot change that header, and it is right even when `Origin` says `null`
   *    (a page served with no-referrer sends `Origin: null` on its own same-origin POST). `same-site`, `cross-site` and `none` are refused whatever `Origin` claims.
   * 2. Otherwise `Origin` must be one of this provider's own origins (`ownOrigins`: its port on `localhost`, `127.0.0.1` and `[::1]`, and its issuer).
   * 3. A post that says neither is refused. Every browser sends `Origin` on a POST, so one that sends nothing is a script; this tool signs tokens for whoever is typed in, and it
   *    is for a developer's machine, so it asks the caller to say where it comes from rather than guessing that silence is innocent.
   */
  const isOwnPost = (headers: IncomingMessage['headers']): boolean => {
    const site = headers['sec-fetch-site'];
    if (site !== undefined) return site === 'same-origin';
    return headers.origin !== undefined && ownOrigins().has(headers.origin);
  };

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', origin);
    const method = request.method ?? 'GET';
    if (url.pathname === '/.well-known/jwks.json') {
      if (method !== 'GET') throw new Refusal(405, 'Method not allowed.');
      return send(response, 200, 'application/json', JSON.stringify({ keys: [publicJwk] }), { 'cache-control': 'no-cache' });
    }
    if (url.pathname === '/oidc/.well-known/openid-configuration') {
      if (method !== 'GET') throw new Refusal(405, 'Method not allowed.');
      return sendJson(response, 200, oidc.discovery(oidcIssuerOf(issuer), origin));
    }
    if (url.pathname === '/oidc/authorize') {
      if (method === 'GET') {
        let asked;
        try {
          asked = oidc.authorizationRequest(url.searchParams);
        } catch (error) {
          throw new Refusal(400, oidcErrorOf(error).message);
        }
        // F66: the form posts here and is answered with a 303 to the redirect URI; Chrome applies form-action to that redirect too, so its origin (registered for the
        // client, checked above) is allowed next to this server, and nothing else.
        const policy = `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(asked.redirectUri).origin}`;
        return sendHtml(response, 200, oidcChooserPage({ fields: Object.fromEntries(url.searchParams), clientId: asked.client.clientId, identities }), { 'content-security-policy': policy });
      }
      if (method === 'POST') {
        if (!isOwnPost(request.headers)) throw new Refusal(403, 'Refused: the form must be posted from this page, on this provider\'s own origin.');
        const form = await readForm(request);
        let authorization;
        try {
          authorization = oidc.authorizationRequest(form);
        } catch (error) {
          throw new Refusal(400, oidcErrorOf(error).message);
        }
        const subject = form.get('subject') ?? '';
        const email = form.get('email') ?? '';
        if (subject === '' || subject.length > MAX_SUBJECT_LENGTH) throw new Refusal(400, 'The subject is missing or too long.');
        if (!EMAIL.test(email)) throw new Refusal(400, 'The email is missing or malformed.');
        const back = new URL(authorization.redirectUri);
        back.searchParams.set('code', oidc.issueCode(authorization, subject, email));
        back.searchParams.set('state', authorization.state);
        back.searchParams.set('iss', oidcIssuerOf(issuer)); // RFC 9207: the client can tell which provider answered
        response.writeHead(303, { ...SECURITY_HEADERS, location: back.href });
        response.end();
        return;
      }
      throw new Refusal(405, 'Method not allowed.');
    }
    if (url.pathname === '/oidc/token') {
      if (method !== 'POST') throw new Refusal(405, 'Method not allowed.');
      const form = await readForm(request);
      try {
        return sendJson(response, 200, await oidc.token(form, request.headers.authorization, `${origin}/oidc/token`, oidcIssuerOf(issuer)));
      } catch (error) {
        const refusal = oidcErrorOf(error);
        return sendJson(response, refusal.status, { error: refusal.error, error_description: refusal.message });
      }
    }
    if (url.pathname === '/tasuke/sso') {
      if (method === 'GET') {
        const state = stateOf(url.searchParams.get('state'));
        const redirect = redirectOf(url.searchParams.get('redirect_uri'));
        return sendHtml(response, 200, chooserPage({ state, redirectUri: redirect.href, identities }));
      }
      if (method === 'POST') {
        // Only the chooser page of this very server may ask for a token: a page of another site cannot post a chosen identity here (rule in `isOwnPost`).
        if (!isOwnPost(request.headers)) throw new Refusal(403, 'Refused: the form must be posted from this page, on this provider\'s own origin.');
        const form = await readForm(request);
        const state = stateOf(form.get('state'));
        const redirect = redirectOf(form.get('redirect_uri'));
        const subject = form.get('subject') ?? '';
        const email = form.get('email') ?? '';
        if (subject === '' || subject.length > MAX_SUBJECT_LENGTH) throw new Refusal(400, 'The subject is missing or too long.');
        if (!EMAIL.test(email)) throw new Refusal(400, 'The email is missing or malformed.');
        const nonce = randomBytes(16).toString('base64url');
        const token = await sign(subject, email, privateKey);
        const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action ${redirect.origin}`;
        return sendHtml(response, 200, handoffPage({ redirectUri: redirect.href, state, token, nonce }), { 'content-security-policy': policy });
      }
      throw new Refusal(405, 'Method not allowed.');
    }
    throw new Refusal(404, 'Not found.');
  }

  const server: Server = createServer((request, response) => {
    route(request, response).catch((error: unknown) => {
      const refusal = error instanceof Refusal ? error : new Refusal(500, 'Unexpected error.');
      if (!(error instanceof Refusal)) console.error('dev-idp: unexpected error', error instanceof Error ? error.message : 'unknown');
      if (!response.headersSent) sendHtml(response, refusal.status, errorPage(refusal.message));
      else response.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  origin = `http://${host}:${address.port}`;
  if (issuer === '') issuer = origin;

  return {
    origin,
    issuer,
    oidcIssuer: oidcIssuerOf(issuer),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
        server.closeAllConnections();
      }),
  };
}
