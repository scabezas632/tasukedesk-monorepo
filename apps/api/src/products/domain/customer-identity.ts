import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidCustomerIdentityError } from './product.errors.js';

/**
 * The signature algorithms a product's customer tokens may use: asymmetric only, so no service that could VERIFY a token
 * can also forge one. `none` and the HMAC family are not in it and no configuration can add them (ADR-0023, golden rule 10).
 * Frozen: nothing widens it at runtime.
 */
export const CUSTOMER_TOKEN_ALGORITHMS: readonly string[] = Object.freeze(['RS256', 'ES256', 'EdDSA']);

/** The issuer of Tasuke's own agent tokens: a product cannot claim it for customers, or the two kinds of token would be interchangeable. */
export const RESERVED_CUSTOMER_ISSUER = 'tasuke';

/** How a product proves who its customers are (ADR-0023): its issuer, where its public keys are, and which algorithms it signs with. */
export interface CustomerIdentity {
  readonly issuer: string;
  readonly jwksUri: string;
  readonly algorithms: readonly string[];
}

export interface CustomerIdentityInput {
  readonly issuer: string;
  readonly jwksUri: string;
  /** Left out: every allowed algorithm. */
  readonly algorithms?: readonly string[];
}

const MAX_ISSUER = 255;
const MAX_URL = 2048;
const ISSUER = /^[^\s\p{Cc}]+$/u;
/** Names that never resolve on the public internet. The address check at fetch time is the real defense; this is the first one. */
const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa', '.lan', '.intranet'];
const PUBLIC_TLD = /\.(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * The key set URL a product configures, in its normalized form, or `undefined` when it must not be fetched. Tasuke's servers
 * fetch it on behalf of whoever configures it (SSRF, ADR-0023), so what it may name is narrow: https only, no credentials, no
 * fragment, the default port, and a public DNS name: no IP address in any notation (the URL parser turns `2130706433` and
 * `0x7f000001` into `127.0.0.1`, which is caught here), no single label, no internal suffix. A name that LOOKS public but
 * resolves to a private address is stopped when the keys are fetched, which checks the resolved addresses (the fetch's own
 * suite, `guarded-jwks-fetch.spec.ts`, plays names that resolve to loopback, a private range and the metadata address).
 */
export function parseJwksUri(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined; // the type says text; a caller that parsed nothing may hand over anything
  const typed = raw.trim();
  if (typed === '' || typed.length > MAX_URL) return undefined;
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '' || url.port !== '') return undefined;
  const host = url.hostname;
  if (host === '' || host.startsWith('[') || host.endsWith('.') || !host.includes('.')) return undefined;
  if (host === 'localhost' || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return undefined;
  if (!PUBLIC_TLD.test(host)) return undefined; // an address (digits) or a name whose last label is not a top level domain
  return url.href;
}

/** Validates what a PRODUCT_ADMIN configures. Nothing is echoed on failure: only the name of the field. */
export function parseCustomerIdentity(input: CustomerIdentityInput): Result<CustomerIdentity, InvalidCustomerIdentityError> {
  if (typeof input.issuer !== 'string') return Err(new InvalidCustomerIdentityError('issuer'));
  const issuer = input.issuer.trim();
  if (issuer === '' || issuer.length > MAX_ISSUER || !ISSUER.test(issuer) || issuer === RESERVED_CUSTOMER_ISSUER) return Err(new InvalidCustomerIdentityError('issuer'));
  const jwksUri = parseJwksUri(input.jwksUri);
  if (jwksUri === undefined) return Err(new InvalidCustomerIdentityError('jwksUri'));
  const requested: unknown = input.algorithms ?? CUSTOMER_TOKEN_ALGORITHMS;
  if (!Array.isArray(requested) || requested.length === 0 || !requested.every((a) => typeof a === 'string' && CUSTOMER_TOKEN_ALGORITHMS.includes(a))) {
    return Err(new InvalidCustomerIdentityError('algorithms'));
  }
  return Ok({ issuer, jwksUri, algorithms: [...new Set(requested as string[])] });
}
