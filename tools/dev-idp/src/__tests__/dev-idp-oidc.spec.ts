import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { CryptoKey, JWK } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startDevIdp } from '../dev-idp.js';
import type { RunningDevIdp } from '../dev-idp.js';

const CALLBACK = 'https://acme.desk.example.com/auth/callback';
const SECRET = 'dev-secret';

let running: RunningDevIdp | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

/** The public keys of a `private_key_jwt` client, served the way Tasuke publishes them. */
let clientKey: CryptoKey;
let keysServer: Server;
let keysUrl = '';
beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  clientKey = pair.privateKey;
  const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'tasuke-1', alg: 'RS256', use: 'sig' }] });
  keysServer = createServer((_, response) => void response.writeHead(200, { 'content-type': 'application/json' }).end(jwks));
  await new Promise<void>((resolve) => keysServer.listen(0, '127.0.0.1', resolve));
  keysUrl = `http://127.0.0.1:${(keysServer.address() as AddressInfo).port}/jwks`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => keysServer.close(() => resolve()));
});

async function start(): Promise<RunningDevIdp> {
  running = await startDevIdp({
    port: 0,
    oidcClients: [
      { clientId: 'basic', secret: SECRET, redirectUris: [CALLBACK] },
      { clientId: 'post', secret: SECRET, redirectUris: [CALLBACK] },
      { clientId: 'pkj', jwksUri: keysUrl, redirectUris: [CALLBACK] },
    ],
  });
  return running;
}

const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const challenge = createHash('sha256').update(verifier).digest('base64url');
const authorizeParams = (clientId: string, overrides: Record<string, string> = {}): Record<string, string> => ({
  response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'openid email profile', state: 'state-1', nonce: 'nonce-1', code_challenge: challenge, code_challenge_method: 'S256', ...overrides,
});

/** The person signs in on the provider's page: answers where the browser is sent back. */
async function signIn(idp: RunningDevIdp, clientId: string, overrides: Record<string, string> = {}): Promise<URL> {
  const response = await fetch(`${idp.origin}/oidc/authorize`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: idp.origin },
    body: new URLSearchParams({ ...authorizeParams(clientId, overrides), subject: 'dev-ada', email: 'ada@example.test' }),
  });
  expect(response.status).toBe(303);
  return new URL(response.headers.get('location') ?? '');
}

const redeem = (idp: RunningDevIdp, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${idp.origin}/oidc/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields) });
const basic = (id: string, secret: string): Record<string, string> => ({ authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` });

describe('the OpenID Connect flow of the dev identity provider (ADR-0046 §3)', () => {
  // F38: the OIDC face has an issuer of its own (`<issuer>/oidc`), so the API's environment can name both the bridge and the OIDC provider (one issuer per provider).
  it('publishes its discovery document under its own issuer: the code flow, PKCE S256 and the three client authentications', async () => {
    const idp = await start();
    expect(idp.oidcIssuer).toBe(`${idp.issuer}/oidc`);
    const doc = (await (await fetch(`${idp.oidcIssuer}/.well-known/openid-configuration`)).json()) as Record<string, unknown>;
    expect(doc).toMatchObject({
      issuer: idp.oidcIssuer, authorization_endpoint: `${idp.origin}/oidc/authorize`, token_endpoint: `${idp.origin}/oidc/token`, jwks_uri: `${idp.origin}/.well-known/jwks.json`,
      response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'],
    });
  });

  it('shows its sign-in page for a registered client and redirect URI, and refuses anything else before', async () => {
    const idp = await start();
    const page = await fetch(`${idp.origin}/oidc/authorize?${new URLSearchParams(authorizeParams('basic')).toString()}`);
    expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('name="code_challenge"') as string]);
    for (const params of [authorizeParams('unknown'), authorizeParams('basic', { redirect_uri: 'https://evil.example.com/cb' }), authorizeParams('basic', { code_challenge_method: 'plain' })]) {
      expect((await fetch(`${idp.origin}/oidc/authorize?${new URLSearchParams(params).toString()}`)).status).toBe(400);
    }
  });

  // F66: the page posts to this server, which answers with a 303 to the panel. Chrome applies form-action to the redirects of a form submission too, so `'self'` alone
  // blocks the way back: the policy allows this server and the origin of the (registered) redirect URI, nothing else.
  it('lets its sign-in form be redirected back to the registered redirect URI\'s origin only', async () => {
    const idp = await start();
    const page = await fetch(`${idp.origin}/oidc/authorize?${new URLSearchParams(authorizeParams('basic')).toString()}`);
    const csp = page.headers.get('content-security-policy') ?? '';
    const formAction = /form-action ([^;]+)/.exec(csp)?.[1]?.trim().split(/\s+/);
    expect(formAction).toEqual(["'self'", new URL(CALLBACK).origin]);
    expect(csp).toContain("default-src 'none'");
  });

  it.each<[string, (code: string) => [Record<string, string>, Record<string, string>]]>([
    ['client_secret_basic', (code) => [{ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier }, basic('basic', SECRET)]],
    ['client_secret_post', (code) => [{ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier, client_id: 'post', client_secret: SECRET }, {}]],
  ])('redeems a code with %s for an ID token bound to the nonce', async (method, fields) => {
    const idp = await start();
    const back = await signIn(idp, method === 'client_secret_basic' ? 'basic' : 'post');
    expect([back.origin + back.pathname, back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([CALLBACK, 'state-1', idp.oidcIssuer]);
    const [form, headers] = fields(back.searchParams.get('code') ?? '');
    const response = await redeem(idp, form, headers);
    expect(response.status).toBe(200);
    const { id_token: idToken } = (await response.json()) as { id_token: string };
    const { keys } = (await (await fetch(`${idp.origin}/.well-known/jwks.json`)).json()) as { keys: JWK[] };
    const { payload } = await jwtVerify(idToken, createLocalJWKSet({ keys }), { issuer: idp.oidcIssuer, audience: method === 'client_secret_basic' ? 'basic' : 'post' });
    expect(payload).toMatchObject({ sub: 'dev-ada', nonce: 'nonce-1', email: 'ada@example.test', email_verified: true });
  });

  it('redeems a code with private_key_jwt, verifying the assertion with the client\'s published keys, once', async () => {
    const idp = await start();
    const code = (await signIn(idp, 'pkj')).searchParams.get('code') ?? '';
    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({ jti: randomBytes(8).toString('hex') }).setProtectedHeader({ alg: 'RS256', kid: 'tasuke-1' }).setIssuer('pkj').setSubject('pkj').setAudience(`${idp.origin}/oidc/token`).setIssuedAt(now).setExpirationTime(now + 60).sign(clientKey);
    const form = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier, client_id: 'pkj', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion };
    expect((await redeem(idp, form)).status).toBe(200);
    const again = await redeem(idp, { ...form, code: (await signIn(idp, 'pkj')).searchParams.get('code') ?? '' });
    expect([again.status, ((await again.json()) as { error: string }).error]).toEqual([401, 'invalid_client']); // the same assertion twice
  });

  it.each<[string, (code: string) => Record<string, string>, Record<string, string>, number, string]>([
    ['a wrong secret', (code) => ({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier }), basic('basic', 'wrong'), 401, 'invalid_client'],
    ['a verifier that is not the challenge\'s', (code) => ({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: 'x'.repeat(43) }), basic('basic', SECRET), 400, 'invalid_grant'],
    ['another redirect URI', (code) => ({ grant_type: 'authorization_code', code, redirect_uri: 'https://acme.desk.example.com/other', code_verifier: verifier }), basic('basic', SECRET), 400, 'invalid_grant'],
    ['the code of another client', (code) => ({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier, client_id: 'post', client_secret: SECRET }), {}, 400, 'invalid_grant'],
  ])('refuses %s', async (_, fields, headers, status, error) => {
    const idp = await start();
    const code = (await signIn(idp, 'basic')).searchParams.get('code') ?? '';
    const response = await redeem(idp, fields(code), headers);
    expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([status, error]);
  });

  it('uses a code once', async () => {
    const idp = await start();
    const code = (await signIn(idp, 'basic')).searchParams.get('code') ?? '';
    const form = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: verifier };
    expect((await redeem(idp, form, basic('basic', SECRET))).status).toBe(200);
    expect((await redeem(idp, form, basic('basic', SECRET))).status).toBe(400);
  });

  it('signs in only from its own page', async () => {
    const idp = await start();
    const response = await fetch(`${idp.origin}/oidc/authorize`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example.com' },
      body: new URLSearchParams({ ...authorizeParams('basic'), subject: 'dev-ada', email: 'ada@example.test' }),
    });
    expect(response.status).toBe(403);
  });
});
