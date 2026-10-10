import http from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createRemoteJWKSet, customFetch, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jwksUnavailableReason } from '../jose-errors.js';
import { createGuardedFetch, createJwksFetch, JwksTooLargeError, jwksFetchFailureKind, MAX_JWKS_BYTES } from '../guarded-jwks-fetch.js';
import { BlockedAddressError } from '../public-address.js';

const init = (timeoutMs = 3000) => ({ method: 'GET' as const, redirect: 'manual' as const, headers: new Headers({ accept: 'application/json, application/jwk-set+json', 'user-agent': 'jose-test' }), signal: AbortSignal.timeout(timeoutMs) });

describe('the key set fetch of ADR-0023 (https only in production; plain http here, to talk to a local server)', () => {
  let server: Server;
  let base = '';
  let respond: (request: IncomingMessage, response: ServerResponse) => void = () => undefined;
  let hits: string[] = [];
  /** Public-address check disabled: the server is on loopback. The blocking tests below use the default. */
  const open = (options: Parameters<typeof createJwksFetch>[0] = {}) => createJwksFetch({ transport: http, checkAddress: () => true, ...options });

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      hits.push(`${request.method ?? ''} ${request.url ?? ''} ${String(request.headers['accept'])}`);
      respond(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  beforeEach(() => {
    hits = [];
  });

  it('answers the status and the body of a key set, sending a GET with the headers it was given', async () => {
    respond = (_, response) => void response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"keys":[]}');
    const response = await open()(`${base}/jwks.json`, init());
    expect([response.status, await response.json()]).toEqual([200, { keys: [] }]);
    expect(hits).toEqual(['GET /jwks.json application/json, application/jwk-set+json']);
  });

  it('sends a POST with its text body, its length and its headers (a token endpoint of an OIDC provider, ADR-0046 §9)', async () => {
    let received = '';
    respond = (request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received = `${String(request.headers['content-type'])} ${String(request.headers['content-length'])} ${Buffer.concat(chunks).toString('utf8')}`;
        response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      });
    };
    const post = createGuardedFetch({ transport: http, checkAddress: () => true });
    const response = await post(`${base}/token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=authorization_code&code=ñ', signal: AbortSignal.timeout(3000) });
    expect([response.status, await response.json()]).toEqual([200, { ok: true }]);
    expect(hits).toEqual(['POST /token application/json']);
    expect(received).toBe(`application/x-www-form-urlencoded ${Buffer.byteLength('grant_type=authorization_code&code=ñ')} grant_type=authorization_code&code=ñ`);
  });

  it('keeps every guard for a POST: a private address is never connected to', async () => {
    const post = createGuardedFetch({ transport: http });
    const failure = await post(`${base}/token`, { method: 'POST', body: 'x=1', signal: AbortSignal.timeout(3000) }).catch((error: unknown) => error);
    expect(jwksFetchFailureKind(failure)).toBe('BLOCKED_ADDRESS');
    expect(hits).toEqual([]);
  });

  it('never follows a redirect: it answers it, and the target is not requested (a public name could redirect to a private one)', async () => {
    respond = (request, response) => void response.writeHead(302, { Location: `${base}/secret` }).end(request.url === '/secret' ? 'SECRET' : '');
    const response = await open()(`${base}/jwks.json`, init());
    expect(response.status).toBe(302);
    expect(hits).toHaveLength(1);
    expect(hits[0]).not.toContain('/secret');
  });

  it('answers a status without a body, such as 204, instead of failing to build the response', async () => {
    respond = (_, response) => void response.writeHead(204).end();
    expect((await open()(`${base}/jwks.json`, init())).status).toBe(204);
  });

  describe('size cap (a key set is a few kilobytes; nothing else is worth reading)', () => {
    it('accepts a body of exactly the cap', async () => {
      respond = (_, response) => void response.writeHead(200).end('a'.repeat(1024));
      expect((await (await open({ maxBytes: 1024 })(`${base}/jwks.json`, init())).text()).length).toBe(1024);
    });

    it('gives up on a body over the cap, however it is sent', async () => {
      respond = (_, response) => {
        response.writeHead(200); // no content length: the size is only known by reading
        response.write('a'.repeat(600));
        response.end('a'.repeat(600));
      };
      const failure = await open({ maxBytes: 1024 })(`${base}/jwks.json`, init()).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(TypeError);
      expect((failure as TypeError).message).toBe('fetch failed');
      expect((failure as TypeError).cause).toBeInstanceOf(JwksTooLargeError);
      expect(jwksFetchFailureKind(failure)).toBe('TOO_LARGE');
    });

    it('gives up at once on a body that declares itself over the cap', async () => {
      respond = (_, response) => void response.writeHead(200, { 'Content-Length': '999999' }).write('a');
      const failure = await open({ maxBytes: 1024 })(`${base}/jwks.json`, init()).catch((error: unknown) => error);
      expect(jwksFetchFailureKind(failure)).toBe('TOO_LARGE');
    });

    it('has a default cap far below what a hostile server could stream', () => {
      expect(MAX_JWKS_BYTES).toBe(64 * 1024);
    });
  });

  it('gives up when the server never answers, with the TimeoutError that jose turns into its own timeout', async () => {
    respond = () => undefined; // never ends
    const failure = await open()(`${base}/jwks.json`, init(150)).catch((error: unknown) => error);
    expect((failure as Error).name).toBe('TimeoutError');
  });

  it('turns a connection that drops into the "fetch failed" TypeError that the key set classification knows as an outage', async () => {
    const dropping = createNetServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => dropping.listen(0, '127.0.0.1', resolve));
    try {
      const failure = await open()(`http://127.0.0.1:${(dropping.address() as AddressInfo).port}/jwks.json`, init()).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(TypeError);
      expect(jwksUnavailableReason(failure)).toBe('JWKS_FETCH_FAILED');
    } finally {
      await new Promise<void>((resolve) => dropping.close(() => resolve()));
    }
  });

  // `transport.request` validates its arguments synchronously (header values, the target) and throws instead of emitting an
  // 'error': the fetch contract is a rejection in the shapes jose classifies, so that is an outage of the key set (a 503 that
  // points at the product's configuration), never a raw error that surfaces as a fault of ours.
  it('turns an error thrown by the transport itself into the "fetch failed" TypeError that the classification knows as an outage', async () => {
    const throwing = createJwksFetch({
      transport: {
        request: () => {
          throw new TypeError('Invalid character in header content ["accept"]');
        },
      },
      checkAddress: () => true,
    });
    const failure = await throwing(`${base}/jwks.json`, init()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TypeError);
    expect((failure as TypeError).message).toBe('fetch failed');
    expect((failure as TypeError).cause).toBeInstanceOf(TypeError);
    expect(jwksUnavailableReason(failure)).toBe('JWKS_FETCH_FAILED');
    expect(hits).toEqual([]);
  });

  // The default is what production uses: only public addresses are ever connected to.
  describe('by default it never connects to a private address', () => {
    const production = createJwksFetch({ transport: http });

    // What `parseJwksUri` cannot know: a name made of public-looking labels that resolves to a private address, or that did
    // when it was configured and no longer does (DNS rebinding). Only the address the socket is about to use settles it.
    it.each([
      ['loopback', '127.0.0.1'],
      ['a private range', '10.0.0.5'],
      ['the cloud metadata address', '169.254.169.254'],
      ['loopback written as an IPv4-mapped IPv6 address', '::ffff:127.0.0.1'],
    ])('refuses a name that looks public but resolves to %s, and the server sees no request', async (_, address) => {
      const resolve = (_hostname: string, _options: unknown, callback: (error: Error | null, addresses: Array<{ address: string; family: number }>) => void): void =>
        callback(null, [{ address, family: address.includes(':') ? 6 : 4 }]);
      const rebinding = createJwksFetch({ transport: http, resolve });
      const failure = await rebinding(`http://keys.acme.example.com:${new URL(base).port}/jwks.json`, init()).catch((error: unknown) => error);
      expect((failure as TypeError).cause).toBeInstanceOf(BlockedAddressError);
      expect(jwksFetchFailureKind(failure)).toBe('BLOCKED_ADDRESS');
      expect(hits).toEqual([]);
    });

    it('refuses a name when ANY of the addresses it resolves to is private: the socket may pick any of them', async () => {
      const resolve = (_hostname: string, _options: unknown, callback: (error: Error | null, addresses: Array<{ address: string; family: number }>) => void): void =>
        callback(null, [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]);
      const mixed = createJwksFetch({ transport: http, resolve });
      const failure = await mixed(`http://keys.acme.example.com:${new URL(base).port}/jwks.json`, init()).catch((error: unknown) => error);
      expect(jwksFetchFailureKind(failure)).toBe('BLOCKED_ADDRESS');
      expect(hits).toEqual([]);
    });

    it.each([
      ['an IPv4 literal on loopback', () => `${base}/jwks.json`],
      ['an IPv6 literal on loopback', () => `http://[::1]:${new URL(base).port}/jwks.json`],
      ['the cloud metadata address', () => 'http://169.254.169.254/latest/meta-data/'],
      ['a name that resolves to loopback (checked when the socket resolves it, so a rebinding name is caught too)', () => `http://localhost:${new URL(base).port}/jwks.json`],
    ])('refuses %s, and the server sees no request', async (_, url) => {
      const failure = await production(url(), init()).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(TypeError);
      expect((failure as TypeError).cause).toBeInstanceOf(BlockedAddressError);
      expect(jwksFetchFailureKind(failure)).toBe('BLOCKED_ADDRESS');
      expect(jwksUnavailableReason(failure)).toBe('JWKS_FETCH_FAILED');
      expect(hits).toEqual([]);
    });
  });

  // End to end with the real `jose` key set resolver: what the customer token verifier uses.
  describe('with the jose remote key set', () => {
    it('verifies a token against a key set it fetched', async () => {
      const { publicKey, privateKey } = await generateKeyPair('ES256');
      const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' }] };
      respond = (_, response) => void response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jwks));
      const keys = createRemoteJWKSet(new URL(`${base}/jwks.json`), { [customFetch]: open() });
      const token = await new SignJWT({ sub: 'u' }).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setExpirationTime('1m').sign(privateKey);
      expect((await jwtVerify(token, keys, { algorithms: ['ES256'] })).payload.sub).toBe('u');
    });

    it.each([
      ['a redirect', (_: IncomingMessage, response: ServerResponse) => void response.writeHead(301, { Location: '/elsewhere' }).end()],
      ['a server error', (_: IncomingMessage, response: ServerResponse) => void response.writeHead(503).end('down')],
      ['a body that is not JSON', (_: IncomingMessage, response: ServerResponse) => void response.writeHead(200).end('<html>')],
    ])('classifies %s as an outage of the issuer, not a bug of ours', async (_, handler) => {
      respond = handler;
      const keys = createRemoteJWKSet(new URL(`${base}/jwks.json`), { [customFetch]: open() });
      const { privateKey } = await generateKeyPair('ES256');
      const token = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).sign(privateKey);
      const failure = await jwtVerify(token, keys).catch((error: unknown) => error);
      expect(jwksUnavailableReason(failure)).toBe('JWKS_FETCH_FAILED');
    });
  });
});
