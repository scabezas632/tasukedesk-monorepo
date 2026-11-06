import type { ClientRequest, IncomingMessage } from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isIP } from 'node:net';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { BlockedAddressError, createPublicOnlyLookup, isPublicAddress } from '../../../shared/infrastructure/jose/public-address.js';
import type { Resolver } from '../../../shared/infrastructure/jose/public-address.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { ProviderPictureFetcher } from '../../application/ports/agent-avatars.js';
import { ProviderPictureUnavailableError } from '../../domain/agent-profile.errors.js';

export interface GuardedProviderPictureFetcherOptions {
  /** `https` in production. Tests talk to a local server with `http`. */
  readonly transport: Pick<typeof https, 'request'>;
  /** The only scheme a URL (and every redirect) may have: `https:` in production. */
  readonly scheme: 'https:' | 'http:';
  /** Which addresses may be connected to: public ones only in production (no loopback, private, link-local, metadata or tunnelled IPv6 forms). */
  readonly checkAddress: (address: string) => boolean;
  /** How a name becomes addresses: the system resolver in production. */
  readonly resolve?: Resolver;
  readonly connectTimeoutMs: number;
  readonly totalTimeoutMs: number;
  readonly maxRedirects: number;
}

const DEFAULTS: GuardedProviderPictureFetcherOptions = {
  transport: https,
  scheme: 'https:',
  checkAddress: isPublicAddress,
  connectTimeoutMs: 3_000,
  totalTimeoutMs: 10_000,
  maxRedirects: 2,
};

/** Why a download failed, as a closed code: the only thing the log says (never the URL, the host or an address). */
type FailureReason = 'INVALID_URL' | 'BLOCKED_ADDRESS' | 'TOO_LARGE' | 'TIMEOUT' | 'TOO_MANY_REDIRECTS' | 'BAD_STATUS' | 'NETWORK';

class FetchFailure extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason);
    this.name = 'FetchFailure';
  }
}

type Hop = { readonly kind: 'BODY'; readonly bytes: Uint8Array } | { readonly kind: 'REDIRECT'; readonly location: string };

/**
 * `ProviderPictureFetcher` (ADR-0102 §2.7): the one download of the picture a trusted provider named, hardened as every URL Tasuke fetches on somebody else's
 * word (SSRF, ADR-0023, as `createGuardedFetch` does for key sets):
 *
 * - https only, and no credentials in the URL;
 * - every address the name resolves to must be public, checked by the socket's own `lookup`, so the address checked is the address connected to (DNS
 *   rebinding included); an IP written in the URL is judged the same way, IPv4 and IPv6;
 * - at most two redirects, each one a new URL checked again from the start;
 * - a connect timeout and a total timeout; the body is read up to `maxBytes`, refused at once when its declared length is larger, and the connection is
 *   destroyed as soon as the stream passes the cap; no connection is kept (`agent: false`).
 *
 * Every failure is `ProviderPictureUnavailableError('FETCH_FAILED')`; the log line carries a closed reason only.
 */
export class GuardedProviderPictureFetcher implements ProviderPictureFetcher {
  private readonly options: GuardedProviderPictureFetcherOptions;
  private readonly lookup: LookupFunction;

  constructor(
    private readonly logger: AppLogger,
    options: Partial<GuardedProviderPictureFetcherOptions> = {},
  ) {
    this.options = { ...DEFAULTS, ...options };
    this.lookup = createPublicOnlyLookup(this.options.resolve, this.options.checkAddress) as unknown as LookupFunction;
  }

  async fetch(url: string, maxBytes: number): Promise<Result<Uint8Array, ProviderPictureUnavailableError>> {
    const signal = AbortSignal.timeout(this.options.totalTimeoutMs);
    try {
      let target = this.checked(url);
      for (let redirects = 0; ; redirects += 1) {
        const hop = await this.get(target, maxBytes, signal);
        if (hop.kind === 'BODY') return Ok(hop.bytes);
        if (redirects >= this.options.maxRedirects) throw new FetchFailure('TOO_MANY_REDIRECTS');
        target = this.checked(hop.location, target);
      }
    } catch (error) {
      this.logger.warn('provider_picture_fetch_failed', { reason: reasonOf(error, signal) });
      return Err(new ProviderPictureUnavailableError('FETCH_FAILED'));
    }
  }

  /** A URL, or a redirect's location against the URL it came from, that may be requested: the scheme, no credentials, an allowed literal address. */
  private checked(value: string, base?: URL): URL {
    let target: URL;
    try {
      target = new URL(value, base);
    } catch {
      throw new FetchFailure('INVALID_URL');
    }
    if (target.protocol !== this.options.scheme || target.username !== '' || target.password !== '' || target.hostname === '') throw new FetchFailure('INVALID_URL');
    const literal = target.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) !== 0 && !this.options.checkAddress(literal)) throw new FetchFailure('BLOCKED_ADDRESS');
    return target;
  }

  private get(target: URL, maxBytes: number, signal: AbortSignal): Promise<Hop> {
    return new Promise<Hop>((resolve, reject) => {
      let request: ClientRequest;
      const fail = (error: Error): void => {
        request.destroy();
        reject(error);
      };
      const onResponse = (response: IncomingMessage): void => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && typeof location === 'string') {
          response.resume();
          resolve({ kind: 'REDIRECT', location });
          return;
        }
        if (status !== 200) return fail(new FetchFailure('BAD_STATUS'));
        const declared = Number(response.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) return fail(new FetchFailure('TOO_LARGE'));
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) fail(new FetchFailure('TOO_LARGE'));
          else chunks.push(chunk);
        });
        response.on('end', () => resolve({ kind: 'BODY', bytes: new Uint8Array(Buffer.concat(chunks)) }));
        response.on('error', fail);
      };
      try {
        request = this.options.transport.request(target, { method: 'GET', headers: { accept: 'image/png, image/jpeg, image/webp' }, signal, lookup: this.lookup, agent: false }, onResponse);
      } catch (error) {
        reject(error instanceof Error ? error : new FetchFailure('NETWORK'));
        return;
      }
      request.on('error', (error) => reject(error.cause instanceof Error ? error.cause : error));
      request.on('socket', (socket) => {
        const timer = setTimeout(() => fail(new FetchFailure('TIMEOUT')), this.options.connectTimeoutMs);
        const connected = (): void => clearTimeout(timer);
        socket.once('connect', connected);
        socket.once('close', connected);
      });
      request.end();
    });
  }
}

function reasonOf(error: unknown, signal: AbortSignal): FailureReason {
  if (error instanceof FetchFailure) return error.reason;
  if (signal.aborted) return 'TIMEOUT';
  if (error instanceof BlockedAddressError) return 'BLOCKED_ADDRESS';
  return 'NETWORK';
}
