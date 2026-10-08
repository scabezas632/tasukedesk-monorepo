import { request } from 'node:http';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import type { JWK } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { startDevIdp } from '../dev-idp.js';
import type { RunningDevIdp } from '../dev-idp.js';

const CALLBACK = 'http://localhost:3000/auth/callback';

let running: RunningDevIdp | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

async function start(options: Parameters<typeof startDevIdp>[0] = {}): Promise<RunningDevIdp> {
  running = await startDevIdp({ port: 0, ...options });
  return running;
}

function chooserUrl(idp: RunningDevIdp, params: Record<string, string>): string {
  return `${idp.origin}/tasuke/sso?${new URLSearchParams(params).toString()}`;
}

function submit(idp: RunningDevIdp, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${idp.origin}/tasuke/sso`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: idp.origin, ...headers },
    body: new URLSearchParams(fields),
  });
}

const validFields = { state: 'state-123', redirect_uri: CALLBACK, subject: 'dev-admin', email: 'admin@example.test' };

/** The hidden inputs of the auto-submitting form, by name. */
function hiddenInputs(html: string): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) inputs[match[1] ?? ''] = match[2] ?? '';
  return inputs;
}

async function verified(idp: RunningDevIdp, token: string) {
  const { keys } = (await (await fetch(`${idp.origin}/.well-known/jwks.json`)).json()) as { keys: JWK[] };
  return jwtVerify(token, createLocalJWKSet({ keys }), { issuer: idp.issuer, audience: 'tasuke-agent', algorithms: ['ES256'] });
}

describe('GET /.well-known/jwks.json', () => {
  it('publishes the public half of the signing key only', async () => {
    const idp = await start();
    const response = await fetch(`${idp.origin}/.well-known/jwks.json`);
    expect(response.status).toBe(200);
    const { keys } = (await response.json()) as { keys: Array<Record<string, unknown>> };
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
    expect(typeof keys[0]?.kid).toBe('string');
    expect(keys[0]).not.toHaveProperty('d');
  });

  it('generates a new key at every start', async () => {
    const first = await start();
    const firstKeys = (await (await fetch(`${first.origin}/.well-known/jwks.json`)).json()) as { keys: Array<{ x: string }> };
    await first.close();
    const second = await start();
    const secondKeys = (await (await fetch(`${second.origin}/.well-known/jwks.json`)).json()) as { keys: Array<{ x: string }> };
    expect(secondKeys.keys[0]?.x).not.toBe(firstKeys.keys[0]?.x);
  });
});

describe('GET /tasuke/sso (the identity chooser)', () => {
  it('shows a form that posts the identity back to the provider, carrying state and redirect_uri', async () => {
    const idp = await start();
    const response = await fetch(chooserUrl(idp, { state: 'abc_123-XYZ', redirect_uri: CALLBACK }));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/tasuke/sso"');
    expect(hiddenInputs(html)).toEqual({ state: 'abc_123-XYZ', redirect_uri: CALLBACK });
    expect(html).toContain('name="subject"');
    expect(html).toContain('name="email"');
  });

  it('offers the configured identities as ready choices', async () => {
    const idp = await start({ identities: [{ label: 'Bootstrap admin', subject: 'boot-admin', email: 'boot@example.test' }] });
    const html = await (await fetch(chooserUrl(idp, { state: 's', redirect_uri: CALLBACK }))).text();
    expect(html).toContain('Bootstrap admin');
    expect(html).toContain('value="boot-admin"');
    expect(html).toContain('value="boot@example.test"');
  });

  it('escapes what it echoes', async () => {
    const idp = await start({ identities: [{ label: '<b>x</b>', subject: 's"', email: 'a@b.test' }] });
    const html = await (await fetch(chooserUrl(idp, { state: 'a"><script>alert(1)</script>', redirect_uri: CALLBACK }))).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<b>x</b>');
  });

  it.each([
    ['another host', 'https://evil.example/cb'],
    ['a host that only starts with localhost', 'http://localhost.evil.example/cb'],
    ['userinfo that looks like localhost', 'http://localhost@evil.example/cb'],
    ['a protocol-relative URL', '//evil.example/cb'],
    ['a relative path', '/auth/callback'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a non-http scheme on localhost', 'ftp://localhost/cb'],
    ['a text that is not a URL', 'not a url'],
    ['an address of the local network', 'http://192.168.1.10:3000/cb'],
    ['a URL with a fragment', `${CALLBACK}#x`],
    ['an empty value', ''],
  ])('refuses a redirect_uri with %s', async (_label, redirectUri) => {
    const idp = await start();
    const response = await fetch(chooserUrl(idp, { state: 's', redirect_uri: redirectUri }));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('evil.example');
  });

  it.each([
    ['http://localhost:3000/auth/callback'],
    ['http://127.0.0.1:3000/api/auth/callback'],
    ['http://[::1]:3000/cb'],
    ['https://localhost:3443/cb'],
  ])('accepts the local redirect_uri %s', async (redirectUri) => {
    const idp = await start();
    const response = await fetch(chooserUrl(idp, { state: 's', redirect_uri: redirectUri }));
    expect(response.status).toBe(200);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['with a character outside the URL-safe set', 'a b'],
    ['longer than 256 characters', 'a'.repeat(257)],
  ])('refuses a state that is %s', async (_label, state) => {
    const idp = await start();
    const params: Record<string, string> = { redirect_uri: CALLBACK };
    if (state !== undefined) params.state = state;
    expect((await fetch(chooserUrl(idp, params))).status).toBe(400);
  });
});

describe('POST /tasuke/sso (the signed handoff)', () => {
  it('answers an auto-submitting form_post page: the token travels in the body, never in a URL', async () => {
    const idp = await start();
    const response = await submit(idp, validFields);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).toContain(`<form method="post" action="${CALLBACK}"`);
    const inputs = hiddenInputs(html);
    expect(inputs.state).toBe('state-123');
    expect(inputs.subject_token).toBeTruthy();
    expect(html).toMatch(/<noscript>[\s\S]*<button/);
    expect(html).toContain('.submit()');
    expect(html).not.toContain(`${CALLBACK}?`);
    // The inline script runs only with the nonce of this response, and the form can only post to the redirect origin.
    const csp = response.headers.get('content-security-policy') ?? '';
    const nonce = /nonce-([A-Za-z0-9+/=_-]+)/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('form-action http://localhost:3000');
  });

  it('signs a bridge token the API accepts: ES256, own issuer, staff audience, subject, email, jti, at most 60 seconds', async () => {
    const idp = await start();
    const token = hiddenInputs(await (await submit(idp, validFields)).text()).subject_token ?? '';
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: 'ES256' });
    const { payload } = await verified(idp, token);
    expect(payload.iss).toBe(idp.issuer);
    expect(payload.aud).toBe('tasuke-agent');
    expect(payload.sub).toBe('dev-admin');
    expect(payload.email).toBe('admin@example.test');
    expect(typeof payload.jti).toBe('string');
    expect(payload.exp).toBeDefined();
    expect(payload.iat).toBeDefined();
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBeLessThanOrEqual(60);
  });

  it('uses the clock it was given for iat and exp', async () => {
    const idp = await start({ now: () => new Date('2030-01-01T00:00:00Z') });
    const token = hiddenInputs(await (await submit(idp, validFields)).text()).subject_token ?? '';
    const { keys } = (await (await fetch(`${idp.origin}/.well-known/jwks.json`)).json()) as { keys: JWK[] };
    const { payload } = await jwtVerify(token, createLocalJWKSet({ keys }), { currentDate: new Date('2030-01-01T00:00:30Z') });
    expect(payload.iat).toBe(Date.parse('2030-01-01T00:00:00Z') / 1000);
    expect(payload.exp).toBe(Date.parse('2030-01-01T00:01:00Z') / 1000);
  });

  it('gives every token its own jti', async () => {
    const idp = await start();
    const jtis = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      const token = hiddenInputs(await (await submit(idp, validFields)).text()).subject_token ?? '';
      jtis.add((await verified(idp, token)).payload.jti ?? '');
    }
    expect(jtis.size).toBe(5);
  });

  it('uses the issuer it was told, so the API configuration can name it', async () => {
    const idp = await start({ issuer: 'http://127.0.0.1:4010' });
    const token = hiddenInputs(await (await submit(idp, validFields)).text()).subject_token ?? '';
    const { keys } = (await (await fetch(`${idp.origin}/.well-known/jwks.json`)).json()) as { keys: JWK[] };
    const { payload } = await jwtVerify(token, createLocalJWKSet({ keys }), { issuer: 'http://127.0.0.1:4010' });
    expect(payload.iss).toBe('http://127.0.0.1:4010');
  });

  it('refuses a redirect_uri that is not local, without signing anything', async () => {
    const idp = await start();
    const response = await submit(idp, { ...validFields, redirect_uri: 'https://evil.example/cb' });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('subject_token');
  });

  it('refuses a post that does not come from its own chooser page', async () => {
    const idp = await start();
    const foreign = await submit(idp, validFields, { origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    expect(await foreign.text()).not.toContain('subject_token');
  });

  // How the rule judges a post (see `isOwnPost`): a browser says where a request comes from in Sec-Fetch-Site, which a page cannot change, and sends `Origin: null` on a
  // same-origin POST when the page said no-referrer. Without Sec-Fetch-Site only an Origin of the provider itself (its loopback aliases included) is taken, and a post that
  // says neither is refused. Node's fetch strips Sec-* headers, so the tests that need them go through node:http.
  function postAsBrowser(idp: RunningDevIdp, headers: Record<string, string>): Promise<number> {
    const body = new URLSearchParams(validFields).toString();
    const target = new URL(idp.origin);
    return new Promise((resolve, reject) => {
      const req = request({ host: target.hostname, port: target.port, path: '/tasuke/sso', method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(Buffer.byteLength(body)), ...headers } }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('accepts what the browser says is a same-origin post even when it sends Origin: null (the page said no-referrer)', async () => {
    const idp = await start();
    expect(await postAsBrowser(idp, { 'sec-fetch-site': 'same-origin', origin: 'null' })).toBe(200);
  });

  // F26: the chooser reached as localhost:<port> (the panel is also served on localhost) posts with that Origin, not the 127.0.0.1 one the server listens on.
  it.each([['localhost'], ['127.0.0.1'], ['[::1]']])('accepts, without Sec-Fetch-Site, an Origin on its own port at the loopback alias %s', async (host) => {
    const idp = await start();
    const { port } = new URL(idp.origin);
    expect(await postAsBrowser(idp, { origin: `http://${host}:${port}` })).toBe(200);
  });

  it.each([
    ['another port of localhost', (port: string) => `http://localhost:${Number(port) + 1}`],
    ['another host on its own port', (port: string) => `http://evil.example:${port}`],
    ['https on its own port', (port: string) => `https://localhost:${port}`],
    ['a host that only starts like a loopback alias', (port: string) => `http://localhost.evil.example:${port}`],
  ])('refuses, without Sec-Fetch-Site, %s', async (_label, origin) => {
    const idp = await start();
    expect(await postAsBrowser(idp, { origin: origin(new URL(idp.origin).port) })).toBe(403);
  });

  it('refuses a post that says nothing about where it comes from: no Sec-Fetch-Site and no Origin', async () => {
    const idp = await start();
    expect(await postAsBrowser(idp, {})).toBe(403);
  });

  it('explains the refusal for what it is, not as a cross-origin request only', async () => {
    const idp = await start();
    const refused = await submit(idp, validFields, { origin: 'https://evil.example' });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('must be posted from this page');
  });

  it.each([['cross-site'], ['same-site'], ['none']])('refuses a post the browser says is %s, whatever its Origin claims', async (site) => {
    const idp = await start();
    expect(await postAsBrowser(idp, { 'sec-fetch-site': site, origin: idp.origin })).toBe(403);
  });

  it('refuses Origin: null when the browser does not say where the post comes from', async () => {
    const idp = await start();
    expect(await postAsBrowser(idp, { origin: 'null' })).toBe(403);
  });

  it.each([
    ['without a subject', { subject: '' }],
    ['with a subject longer than the API accepts', { subject: 'a'.repeat(256) }],
    ['without an email', { email: '' }],
    ['with something that is not an email', { email: 'not-an-email' }],
    ['without a state', { state: '' }],
  ])('refuses an identity %s', async (_label, override) => {
    const idp = await start();
    const response = await submit(idp, { ...validFields, ...override });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('subject_token');
  });
});

describe('everything else', () => {
  it('answers 404 for an unknown path and 405 for a method the path does not take', async () => {
    const idp = await start();
    expect((await fetch(`${idp.origin}/nope`)).status).toBe(404);
    expect((await fetch(`${idp.origin}/.well-known/jwks.json`, { method: 'POST' })).status).toBe(405);
  });
});
