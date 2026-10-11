import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jwksFetchFailureKind } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { Resolver } from '../../../shared/infrastructure/jose/public-address.js';
import { createInstallationFetch } from '../oidc/oidc-fetches.js';

/** A resolver that answers `address` for any name, so a test plays where a name points with no network. */
const resolvingTo =
  (address: string): Resolver =>
  (_, __, callback) =>
    callback(null, [{ address, family: address.includes(':') ? 6 : 4 }]);

/** Why the fetch failed, as the guard classifies it: `BLOCKED_ADDRESS` when the guard itself refused the address, `undefined` for any other failure. */
async function refusalOf(request: Promise<Response>): Promise<string | undefined> {
  try {
    await request;
    return 'NONE';
  } catch (error) {
    return jwksFetchFailureKind(error);
  }
}

const signal = (): AbortSignal => AbortSignal.timeout(2000);

/** F54: the installation's fetch (F38, ADR-0046 §9) splits by scheme: plain http to loopback only, https to public or loopback addresses, never a private one. */
describe('createInstallationFetch (the fetch of the installation\'s providers, F38)', () => {
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    server = http.createServer((_, response) => response.end('{"ok":true}'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('reads plain http on this machine (the development identity provider)', async () => {
    const response = await createInstallationFetch({ resolve: resolvingTo('127.0.0.1') })(`http://localhost:${port}/.well-known/openid-configuration`, { signal: signal() });
    expect([response.status, await response.text()]).toEqual([200, '{"ok":true}']);
  });

  it.each([
    ['a public address', '93.184.216.34'],
    ['a private address', '10.0.0.5'],
    ['the cloud metadata address', '169.254.169.254'],
  ])('never sends plain http to %s', async (_, address) => {
    expect(await refusalOf(createInstallationFetch({ resolve: resolvingTo(address) })('http://idp.example.com/.well-known/openid-configuration', { signal: signal() }))).toBe('BLOCKED_ADDRESS');
  });

  it.each([
    ['a private address', '10.0.0.5'],
    ['a private IPv6 address', 'fd00::1'],
    ['the cloud metadata address', '169.254.169.254'],
  ])('never connects https to %s', async (_, address) => {
    expect(await refusalOf(createInstallationFetch({ resolve: resolvingTo(address) })('https://idp.example.com/.well-known/openid-configuration', { signal: signal() }))).toBe('BLOCKED_ADDRESS');
  });

  // The guard lets loopback through on https: the connection is attempted (and fails, the server speaks no TLS), so the failure is not the guard's refusal.
  it('lets https reach a loopback address', async () => {
    expect(await refusalOf(createInstallationFetch({ resolve: resolvingTo('127.0.0.1') })(`https://localhost:${port}/`, { signal: signal() }))).toBeUndefined();
  });
});
