import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { CryptoKey } from 'jose';
import { chooserPage, errorPage, handoffPage } from './pages.js';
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
  readonly now?: () => Date;
}

export interface RunningDevIdp {
  readonly origin: string;
  readonly issuer: string;
  close(): Promise<void>;
}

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
 * POST. The signing key lives in memory and changes at every start. It never reads Tasuke's database: who to log in as is typed in
 * (or picked from `identities`).
 */
export async function startDevIdp(options: DevIdpOptions = {}): Promise<RunningDevIdp> {
  const { publicKey, privateKey } = await generateKeyPair(ALGORITHM);
  const kid = randomUUID();
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: ALGORITHM, use: 'sig' };
  const now = options.now ?? (() => new Date());
  const identities = options.identities ?? [];
  let issuer = options.issuer ?? '';
  let origin = '';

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

  /**
   * A browser says where a post comes from in `Sec-Fetch-Site` and nothing a page can do changes it. `Origin` is no use alone: a page that asked for no-referrer sends
   * `Origin: null` even on a same-origin post. Without `Sec-Fetch-Site` (not a browser) only an exact `Origin` is taken.
   */
  const isOwnPost = (headers: IncomingMessage['headers']): boolean =>
    headers['sec-fetch-site'] !== undefined ? headers['sec-fetch-site'] === 'same-origin' : headers.origin === undefined || headers.origin === origin;

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', origin);
    const method = request.method ?? 'GET';
    if (url.pathname === '/.well-known/jwks.json') {
      if (method !== 'GET') throw new Refusal(405, 'Method not allowed.');
      return send(response, 200, 'application/json', JSON.stringify({ keys: [publicJwk] }), { 'cache-control': 'no-cache' });
    }
    if (url.pathname === '/tasuke/sso') {
      if (method === 'GET') {
        const state = stateOf(url.searchParams.get('state'));
        const redirect = redirectOf(url.searchParams.get('redirect_uri'));
        return sendHtml(response, 200, chooserPage({ state, redirectUri: redirect.href, identities }));
      }
      if (method === 'POST') {
        // Only the chooser page of this very server may ask for a token: a page of another site cannot post a chosen identity here.
        if (!isOwnPost(request.headers)) throw new Refusal(403, 'Cross-origin request refused.');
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
        server.closeAllConnections();
      }),
  };
}
