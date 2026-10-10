import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isIP } from 'node:net';
import type { FetchImplementation } from 'jose';
import { BlockedAddressError, createPublicOnlyLookup, isPublicAddress } from './public-address.js';
import type { Resolver } from './public-address.js';

/** A key set is a few kilobytes. Nothing else is worth reading from a server that somebody else chose. */
export const MAX_JWKS_BYTES = 64 * 1024;

/** The key set is bigger than the cap. The message carries neither the URL nor the size. */
export class JwksTooLargeError extends Error {
  constructor() {
    super('The key set is larger than the allowed size');
    this.name = 'JwksTooLargeError';
  }
}

export interface JwksFetchOptions {
  /** `https` in production. Tests talk to a local server with `http`. */
  readonly transport?: Pick<typeof https, 'request'>;
  readonly maxBytes?: number;
  /** Which addresses may be connected to. Production: public ones only. Replaced in tests, whose server is on loopback. */
  readonly checkAddress?: (address: string) => boolean;
  /** How a name becomes addresses. Production: the system resolver. Replaced in tests to play a name that resolves to a private address, with no network. */
  readonly resolve?: Resolver;
}

/** What `fetch` throws for a refused connection, a DNS or a TLS failure: the platform's own `TypeError('fetch failed')`, the cause attached. The key set classification knows it as an outage of the issuer. */
const failure = (cause: unknown): TypeError => new TypeError('fetch failed', { cause });

/** Why the fetch was refused by one of Tasuke's own guards, for the log of the verifier (never the URL or the address). */
export function jwksFetchFailureKind(error: unknown): 'BLOCKED_ADDRESS' | 'TOO_LARGE' | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof BlockedAddressError) return 'BLOCKED_ADDRESS';
  if (cause instanceof JwksTooLargeError) return 'TOO_LARGE';
  return undefined;
}

const NO_BODY = new Set([204, 205, 304]);

/** Why the signal ended the request: jose's timeout is a `TimeoutError`, which it recognizes by name. */
const abortReason = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : new Error('The request was aborted'));

/**
 * The `fetch` that `jose` uses to read a product's key set (`customFetch`), hardened because the URL is configured by
 * whoever administers a product and fetched by Tasuke's servers (SSRF, ADR-0023). What it enforces:
 *
 * - the request is made over the transport it is given (https), and only a GET (or, through `createGuardedFetch`, a POST with a text body);
 * - it connects to PUBLIC addresses only: the check runs when the socket resolves the name (so DNS rebinding is caught, and
 *   a name that resolves to loopback, a private range or the cloud metadata address never gets a connection), and an IP
 *   address written in the URL is judged the same way;
 * - a redirect is never followed: the answer is handed back as it is, and `jose` accepts only a 200;
 * - the body is read up to a cap and the request ends with the signal `jose` provides (its timeout);
 * - the connection is not kept (`agent: false`): a key set is fetched rarely, and a new connection is a new check.
 *
 * Errors come out in the shapes `jose` and `jwksUnavailableReason` expect: the signal's `TimeoutError`, or the platform's
 * `TypeError('fetch failed')` with the real cause attached. What it cannot do: stop a public server from answering with
 * something hostile (the size cap and the key set parser limit that), or filter at the network (use egress rules too).
 */
export function createJwksFetch(options: JwksFetchOptions = {}): FetchImplementation {
  return createGuardedFetch(options);
}

/** What a guarded request may say: a GET, or a POST with a text body (a form to a token endpoint). Never a redirect, never another method. */
export interface GuardedFetchInit {
  readonly method?: 'GET' | 'POST';
  readonly headers?: Headers | Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
}

/** A `fetch` with the guards below; the key set fetch of `jose` is one use, the discovery and the token endpoint of an OIDC provider are others (ADR-0046 §9). */
export type GuardedFetch = (url: string, init: GuardedFetchInit) => Promise<Response>;

/**
 * The guarded fetch itself, for every URL somebody other than the operator configures: the rules of `createJwksFetch` (public addresses checked at connect, no
 * redirect, a capped answer, the caller's signal), for a GET or a POST with a body.
 */
export function createGuardedFetch(options: JwksFetchOptions = {}): GuardedFetch {
  const transport = options.transport ?? https;
  const maxBytes = options.maxBytes ?? MAX_JWKS_BYTES;
  const isAllowed = options.checkAddress ?? isPublicAddress;
  const lookup = createPublicOnlyLookup(options.resolve, isAllowed) as unknown as LookupFunction;

  return (url, init) =>
    new Promise<Response>((resolve, reject) => {
      let target: URL;
      try {
        target = new URL(url);
      } catch (error) {
        reject(failure(error));
        return;
      }
      const literal = target.hostname.replace(/^\[|\]$/g, '');
      if (isIP(literal) !== 0 && !isAllowed(literal)) {
        reject(failure(new BlockedAddressError()));
        return;
      }
      const onResponse = (response: IncomingMessage): void => {
        const declared = Number(response.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          response.destroy();
          reject(failure(new JwksTooLargeError()));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            reject(failure(new JwksTooLargeError()));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const status = response.statusCode ?? 502;
          resolve(new Response(NO_BODY.has(status) ? null : Buffer.concat(chunks), { status }));
        });
        response.on('error', (error) => reject(init.signal.aborted ? abortReason(init.signal) : failure(error)));
      };
      // `request` checks its arguments synchronously and throws instead of emitting 'error'. That is a refused request like
      // any other, in the shape the classification knows (an outage of the key set), not a raw error that reads as our bug.
      try {
        const method = init.method ?? 'GET';
        const headers = Object.fromEntries(new Headers(init.headers).entries());
        const body = method === 'POST' && init.body !== undefined ? Buffer.from(init.body, 'utf8') : undefined;
        if (body !== undefined) headers['content-length'] = String(body.length);
        const request = transport.request(target, { method, headers, signal: init.signal, lookup, agent: false }, onResponse);
        request.on('error', (error) => reject(init.signal.aborted ? abortReason(init.signal) : failure(error.cause ?? error)));
        request.end(body);
      } catch (error) {
        reject(failure(error));
      }
    });
}
