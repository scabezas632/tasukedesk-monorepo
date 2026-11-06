import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LookupAddress } from 'node:dns';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import type { Resolver } from '../../../../shared/infrastructure/jose/public-address.js';
import { ProviderPictureUnavailableError } from '../../../domain/agent-profile.errors.js';
import { GuardedProviderPictureFetcher } from '../guarded-provider-picture.fetcher.js';
import type { GuardedProviderPictureFetcherOptions } from '../guarded-provider-picture.fetcher.js';

const PICTURE = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 4]);

/** Where each name points: the test server's names to loopback, `internal.example.com` to a private address, anything else to nowhere. */
const resolve: Resolver = (hostname, _options, callback) => {
  const table: Record<string, LookupAddress[]> = {
    'pictures.example.com': [{ address: '127.0.0.1', family: 4 }],
    'cdn.example.com': [{ address: '127.0.0.1', family: 4 }],
    'internal.example.com': [{ address: '10.0.0.5', family: 4 }],
    'mixed.example.com': [{ address: '127.0.0.1', family: 4 }, { address: 'fd00::1', family: 6 }],
  };
  const found = table[hostname];
  if (found === undefined) callback(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }), []);
  else callback(null, found);
};

describe('GuardedProviderPictureFetcher (ADR-0102 §2.7: one bounded download from a public https address)', () => {
  let server: http.Server;
  let port: number;
  const requests: string[] = [];
  let logger: FakeAppLogger;
  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const path = request.url ?? '/';
      requests.push(path);
      const hop = /^\/hop\/(\d+)$/.exec(path);
      if (path === '/picture') return void response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(PICTURE.length) }).end(PICTURE);
      if (hop !== null) {
        const left = Number(hop[1]);
        return void response.writeHead(302, { location: left === 0 ? `http://cdn.example.com:${port}/picture` : `/hop/${left - 1}` }).end();
      }
      if (path === '/to-internal') return void response.writeHead(302, { location: `http://internal.example.com:${port}/picture` }).end();
      if (path === '/declared-huge') return void response.writeHead(200, { 'content-length': String(10 * 1024 * 1024) }).end();
      if (path === '/streamed-huge') {
        response.writeHead(200);
        const chunk = Buffer.alloc(64 * 1024, 1);
        let sent = 0;
        const pump = (): void => {
          while (sent < 2 * 1024 * 1024 && response.write(chunk)) sent += chunk.length;
          if (sent < 2 * 1024 * 1024) response.once('drain', pump);
          else response.end();
        };
        return pump();
      }
      if (path === '/silent') return; // never answers
      response.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  });
  beforeEach(() => {
    requests.length = 0;
    logger = new FakeAppLogger();
  });

  /** Plain http to the test server on loopback: the production fetcher speaks https only and refuses loopback. */
  const fetcher = (options: Partial<GuardedProviderPictureFetcherOptions> = {}) =>
    new GuardedProviderPictureFetcher(logger, { transport: http, scheme: 'http:', resolve, checkAddress: (address) => address === '127.0.0.1', totalTimeoutMs: 2000, ...options });
  const url = (path: string, host = 'pictures.example.com'): string => `http://${host}:${port}${path}`;
  const failed = async (promise: ReturnType<GuardedProviderPictureFetcher['fetch']>): Promise<void> => {
    expect(expectErr(await promise, ProviderPictureUnavailableError).reason).toBe('FETCH_FAILED');
  };

  it('downloads the picture', async () => {
    expect(Buffer.from(expectOk(await fetcher().fetch(url('/picture'), 1024)))).toEqual(PICTURE);
  });

  it('follows two redirects, each one checked again, and no third', async () => {
    expect(Buffer.from(expectOk(await fetcher().fetch(url('/hop/1'), 1024)))).toEqual(PICTURE);
    requests.length = 0;
    await failed(fetcher().fetch(url('/hop/2'), 1024));
    expect(requests).toEqual(['/hop/2', '/hop/1', '/hop/0']); // the third redirect is never followed
  });

  it('refuses a redirect to a name that resolves to a private address, never connecting there', async () => {
    await failed(fetcher().fetch(url('/to-internal'), 1024));
    expect(logger.warnings).toEqual([{ event: 'provider_picture_fetch_failed', fields: { reason: 'BLOCKED_ADDRESS' } }]);
  });

  it.each([
    ['a name that resolves to a private address', () => url('/picture', 'internal.example.com')],
    ['a name with one public and one private address (the socket may pick either)', () => url('/picture', 'mixed.example.com')],
    ['the cloud metadata address written in the URL', () => `http://169.254.169.254:${port}/picture`],
    ['an IPv6 loopback written in the URL', () => `http://[::1]:${port}/picture`],
    ['an IPv4-mapped IPv6 private address', () => `http://[::ffff:10.0.0.1]:${port}/picture`],
  ])('refuses %s', async (_, target) => {
    await failed(fetcher().fetch(target(), 1024));
    expect(requests).toEqual([]);
  });

  it.each([
    ['plain http to the production fetcher', () => new GuardedProviderPictureFetcher(new FakeAppLogger()), () => url('/picture')],
    ['credentials in the URL', () => fetcher(), () => `http://ada:secret@pictures.example.com:${port}/picture`],
    ['a value that is not a URL', () => fetcher(), () => 'not a url'],
  ])('refuses %s before any request', async (_, make, target) => {
    await failed(make().fetch(target(), 1024));
    expect(requests).toEqual([]);
  });

  it('refuses an answer that declares more than the cap, and one that streams past it', async () => {
    await failed(fetcher().fetch(url('/declared-huge'), 1024 * 1024));
    await failed(fetcher().fetch(url('/streamed-huge'), 1024 * 1024));
    expect(logger.warnings.map((line) => line.fields)).toEqual([{ reason: 'TOO_LARGE' }, { reason: 'TOO_LARGE' }]);
  });

  it('refuses an answer that is not a 200', async () => {
    await failed(fetcher().fetch(url('/missing'), 1024));
  });

  it('gives up on a server that does not answer within the total timeout', async () => {
    await failed(fetcher({ totalTimeoutMs: 150 }).fetch(url('/silent'), 1024));
    expect(logger.warnings).toEqual([{ event: 'provider_picture_fetch_failed', fields: { reason: 'TIMEOUT' } }]);
  });

  it('never writes the URL, the host or the path into a log line', async () => {
    await failed(fetcher().fetch(url('/to-internal'), 1024));
    expect(logger.warnings.map((line) => line.fields)).toEqual([{ reason: 'BLOCKED_ADDRESS' }]); // a closed code: no URL, host, path or address
  });
});
