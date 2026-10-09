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

/**
 * A public key the product configured instead of a key set URL (ADR-0023, built by ADR-0044), as a JWK with its PUBLIC members only. `kid` tells the keys of a rotation
 * apart. An Ed25519 key (`OKP`) serves EdDSA, a P-256 key (`EC`) ES256 and an RSA key RS256.
 */
export interface CustomerPublicKey {
  readonly kid: string;
  readonly kty: 'RSA' | 'EC' | 'OKP';
  readonly crv?: string;
  readonly x?: string;
  readonly y?: string;
  readonly n?: string;
  readonly e?: string;
}

/**
 * How a product proves who its customers are (ADR-0023): its issuer, where its public keys are (exactly one source: a key set URL, or the keys themselves) and which
 * algorithms it signs with.
 */
export interface CustomerIdentity {
  readonly issuer: string;
  /** The key set URL, or `null` when the product configured its keys instead. */
  readonly jwksUri: string | null;
  /** The configured keys, empty when the product publishes a key set. */
  readonly publicKeys: readonly CustomerPublicKey[];
  readonly algorithms: readonly string[];
  /** The origins of the browser pages that may call the customer routes for this product (ADR-0044), normalized. Empty: none. */
  readonly allowedOrigins: readonly string[];
}

export interface CustomerIdentityInput {
  readonly issuer: string;
  /** One key source, and only one: a key set URL... */
  readonly jwksUri?: string | null | undefined;
  /** ...or one to five public keys (JWK), for a product that cannot publish a key set. */
  readonly publicKeys?: readonly unknown[] | undefined;
  /** Left out: every allowed algorithm. */
  readonly algorithms?: readonly string[] | undefined;
  /** Left out: none (ADR-0044). */
  readonly allowedOrigins?: readonly unknown[] | undefined;
}

/** ADR-0044: up to twenty origins per product. */
export const MAX_ALLOWED_ORIGINS = 20;
const MAX_ORIGIN_LENGTH = 300;
/** Plain http is for local development only (ADR-0044): the loopback names and addresses. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * One origin in the only form it is kept (`scheme://host[:port]`, lower case, no default port), or `undefined` when it is not an exact origin the ADR allows: no path,
 * query, fragment, credentials or wildcard; https, or http on loopback.
 */
export function parseOrigin(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_ORIGIN_LENGTH || raw.includes('*')) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.hostname === '') return undefined;
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) return undefined;
  // What was typed must be the origin itself (a path, even a trailing slash, is not), written with or without its default port.
  const typed = raw.toLowerCase();
  const origin = url.origin.toLowerCase();
  const defaultPort = url.protocol === 'https:' ? ':443' : ':80';
  return typed === origin || typed === `${origin}${defaultPort}` ? origin : undefined;
}

function parseAllowedOrigins(raw: unknown): string[] | undefined {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return undefined;
  const origins = (raw as unknown[]).map(parseOrigin);
  if (origins.some((origin) => origin === undefined)) return undefined;
  const unique = [...new Set(origins as string[])];
  return unique.length > MAX_ALLOWED_ORIGINS ? undefined : unique;
}

/** A rotation needs two keys at a time; five leaves room for a slow one without becoming a key store. */
export const MAX_CUSTOMER_PUBLIC_KEYS = 5;
const KID = /^[A-Za-z0-9._:-]{1,64}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
/** Members that make a JWK private or symmetric. A key that has any of them is refused, never stripped: it was pasted by mistake and must be rotated. */
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];
/** The algorithm each kind of key serves. */
const ALGORITHM_OF = { OKP: 'EdDSA', EC: 'ES256', RSA: 'RS256' } as const;

const base64urlOf = (value: unknown, min: number, max: number): string | undefined =>
  typeof value === 'string' && value.length >= min && value.length <= max && BASE64URL.test(value) ? value : undefined;

/** One configured key in the only form it is kept, or `undefined` when it is not a usable public signing key. Nothing of it is ever echoed. */
function parsePublicKey(raw: unknown): CustomerPublicKey | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const key = raw as Record<string, unknown>;
  if (PRIVATE_MEMBERS.some((member) => member in key)) return undefined;
  if (typeof key['kid'] !== 'string' || !KID.test(key['kid'])) return undefined;
  const kid = key['kid'];
  switch (key['kty']) {
    case 'OKP': {
      const x = base64urlOf(key['x'], 43, 43); // 32 bytes
      return key['crv'] === 'Ed25519' && x !== undefined ? { kid, kty: 'OKP', crv: 'Ed25519', x } : undefined;
    }
    case 'EC': {
      const [x, y] = [base64urlOf(key['x'], 43, 43), base64urlOf(key['y'], 43, 43)];
      return key['crv'] === 'P-256' && x !== undefined && y !== undefined ? { kid, kty: 'EC', crv: 'P-256', x, y } : undefined;
    }
    case 'RSA': {
      const [n, e] = [base64urlOf(key['n'], 342, 1366), base64urlOf(key['e'], 1, 8)]; // a modulus of 2048 to 8192 bits
      return n !== undefined && e !== undefined ? { kid, kty: 'RSA', n, e } : undefined;
    }
    default:
      return undefined;
  }
}

function parsePublicKeys(raw: unknown, algorithms: readonly string[]): CustomerPublicKey[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_CUSTOMER_PUBLIC_KEYS) return undefined;
  const keys = (raw as unknown[]).map(parsePublicKey);
  if (keys.some((key) => key === undefined)) return undefined;
  const parsed = keys as CustomerPublicKey[];
  if (new Set(parsed.map((key) => key.kid)).size !== parsed.length) return undefined;
  if (!parsed.every((key) => algorithms.includes(ALGORITHM_OF[key.kty]))) return undefined; // a key no allowed algorithm can use would never verify anything
  return parsed;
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
  const requested: unknown = input.algorithms ?? CUSTOMER_TOKEN_ALGORITHMS;
  if (!Array.isArray(requested) || requested.length === 0 || !requested.every((a) => typeof a === 'string' && CUSTOMER_TOKEN_ALGORITHMS.includes(a))) {
    return Err(new InvalidCustomerIdentityError('algorithms'));
  }
  const algorithms = [...new Set(requested as string[])];
  const allowedOrigins = parseAllowedOrigins(input.allowedOrigins);
  if (allowedOrigins === undefined) return Err(new InvalidCustomerIdentityError('allowedOrigins'));
  // Exactly one key source (ADR-0023): a key set URL, or the keys themselves. Never both, so there is no doubt which one verifies a token.
  const hasUri = input.jwksUri !== undefined && input.jwksUri !== null;
  const hasKeys = input.publicKeys !== undefined && input.publicKeys !== null && !(Array.isArray(input.publicKeys) && input.publicKeys.length === 0);
  if (hasUri === hasKeys) return Err(new InvalidCustomerIdentityError('keySource'));
  if (hasUri) {
    const jwksUri = parseJwksUri(input.jwksUri);
    if (jwksUri === undefined) return Err(new InvalidCustomerIdentityError('jwksUri'));
    return Ok({ issuer, jwksUri, publicKeys: [], algorithms, allowedOrigins });
  }
  const publicKeys = parsePublicKeys(input.publicKeys, algorithms);
  if (publicKeys === undefined) return Err(new InvalidCustomerIdentityError('publicKeys'));
  return Ok({ issuer, jwksUri: null, publicKeys, algorithms, allowedOrigins });
}
