import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';
import { parsePublicHttpsUrl } from '../../shared/domain/public-https-url.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidIdentityProviderDataError } from './identity-provider.errors.js';
import type { IdentityProviderField } from './identity-provider.errors.js';

/** How Tasuke authenticates to the token endpoint of an OIDC provider (ADR-0046 §3): `private_key_jwt` where the provider takes it, a client secret otherwise. Values as OIDC names them. */
export const ClientAuthMethod = {
  CLIENT_SECRET_BASIC: 'client_secret_basic',
  CLIENT_SECRET_POST: 'client_secret_post',
  PRIVATE_KEY_JWT: 'private_key_jwt',
} as const;
export type ClientAuthMethod = (typeof ClientAuthMethod)[keyof typeof ClientAuthMethod];
export type ClientSecretMethod = Exclude<ClientAuthMethod, 'private_key_jwt'>;

/** Where an OIDC provider signs people in, redeems codes and publishes its keys: read from its discovery document, https on public DNS names (§9). */
export interface ProviderEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

/**
 * How long a client key's certificate is valid (F39): two years, the lifetime of the key itself. The key has no expiry of its own, so this is its lifetime: a provider that
 * trusts the certificate (Entra ID) stops accepting the key after it, and the organization rotates before then.
 */
export const CLIENT_KEY_CERTIFICATE_DAYS = 730;

/** The self-signed X.509 certificate of a client key (F39): what Entra ID wants uploaded, and the `x5c` of the published key. Public. */
export interface ClientKeyCertificate {
  /** The certificate, DER, base64 (not base64url: as `x5c` carries it, RFC 7517 §4.7). */
  readonly der: string;
  readonly notBefore: Date;
  readonly notAfter: Date;
}

/** A key pair Tasuke generated to sign its client assertions (`private_key_jwt`): the public half is published, the private half is sealed (ADR-0046 §4). */
export interface ClientKey {
  /** Random, not secret: the `kid` of the public JWK and of every assertion signed with it. */
  readonly kid: string;
  /** The public JWK as published (`kty`, `n`, `e`, `kid`, `alg`, `use`). */
  readonly publicJwk: Readonly<Record<string, string>>;
  readonly privateKey: SealedSecret;
  readonly createdAt: Date;
  /** Absent for a key made before certificates existed (F39). */
  readonly certificate?: ClientKeyCertificate;
  /** When a rotated key was published (F50): its signing starts a grace later. Absent on a provider's first key, published with the provider. */
  readonly publishedAt?: Date;
  /**
   * F71: when the key starts signing, set once as it is published (`withSignsFrom`, `rotatedKeySignsFrom`): the first key of a provider at its publication, a rotated one
   * when its grace ends. A fact of the key, never derived from its place in the list nor from its other dates (F76): every published key has it.
   */
  readonly signsFrom: Date;
}

/** A key just generated (`ClientKeyFactory`), not published yet: publishing it decides when it starts signing. */
export type UnpublishedClientKey = Omit<ClientKey, 'publishedAt' | 'signsFrom'>;

/** How long a provider may cache Tasuke's client key set: the `max-age` it is served with (F50). */
export const CLIENT_JWKS_MAX_AGE_SECONDS = 300;
/** F50: a rotated key signs only this long after it was published: twice the max-age, so a provider that cached the key set just before has fetched it again. */
export const CLIENT_KEY_PUBLISH_GRACE_SECONDS = 2 * CLIENT_JWKS_MAX_AGE_SECONDS;

/**
 * The key that signs client assertions at `now` (F50), from the published keys newest first: the newest one published at least `CLIENT_KEY_PUBLISH_GRACE_SECONDS` ago,
 * or, when none is, the oldest (a provider's first key signs at once: nobody cached anything of it yet). Until a rotated key's grace ends, the previous key keeps signing.
 */
export function signingClientKey(keys: readonly ClientKey[], now: Date): ClientKey | undefined {
  const ready = keys.find((key) => key.signsFrom.getTime() <= now.getTime());
  return ready ?? keys.at(-1);
}

/** When a rotated key published at `publishedAt` starts signing: its grace later (F50). */
export const rotatedKeySignsFrom = (publishedAt: Date): Date => new Date(publishedAt.getTime() + CLIENT_KEY_PUBLISH_GRACE_SECONDS * 1000);

/**
 * F71, F76: the keys of a provider being created or edited, each with when it starts signing. A published key keeps its own; a key published by this write (a provider's
 * first) signs from `publishedAt`, the moment it is published: nobody cached anything of it yet.
 */
export const withSignsFrom = (keys: ReadonlyArray<ClientKey | UnpublishedClientKey>, publishedAt: Date): readonly ClientKey[] =>
  keys.map((key) => ('signsFrom' in key ? key : { ...key, signsFrom: publishedAt }));

/** A published key as an administrator reads it (F64): when it signs from, and whether it is the key `signingClientKey` picks now. */
export interface ClientKeyStatus {
  readonly kid: string;
  readonly signsFrom: Date;
  readonly signing: boolean;
}

/**
 * F64: when each published key (newest first) starts signing, as stored on the key (F71: never from its place in the list), and `signing` for the one key that signs at
 * `now` (`signingClientKey`).
 */
export function clientKeySchedule(keys: readonly ClientKey[], now: Date): ClientKeyStatus[] {
  const signing = signingClientKey(keys, now);
  return keys.map((key) => ({ kid: key.kid, signsFrom: key.signsFrom, signing: key === signing }));
}

/**
 * The client credentials of an OIDC provider. A secret is kept sealed and never returned (write-only). With `private_key_jwt`, the FIRST key signs and the others stay
 * published until the organization removes them, so the provider can still verify while it picks up the new key (rotation).
 */
export type ClientCredentials =
  | { readonly method: ClientSecretMethod; readonly secret: SealedSecret }
  | { readonly method: typeof ClientAuthMethod.PRIVATE_KEY_JWT; readonly keys: readonly ClientKey[] };

/** The client credentials a create or an edit is given: the keys a provider already publishes, or its first key, generated for it and published by that write. */
export type ClientCredentialsInput =
  | { readonly method: ClientSecretMethod; readonly secret: SealedSecret }
  | { readonly method: typeof ClientAuthMethod.PRIVATE_KEY_JWT; readonly keys: ReadonlyArray<ClientKey | UnpublishedClientKey> };

/**
 * Which URL rule a provider's settings follow (ADR-0046 §9): `STRICT` for what an organization configures (https on public DNS names), `INSTALLATION` for the providers of
 * the installation's own configuration (single mode, §10): https, or plain http on this machine (the development identity provider). Also the fetch policy of its URLs.
 */
export type UrlRule = 'STRICT' | 'INSTALLATION';

const MAX_URL = 2048;

/** The URL rule of the installation's own providers (ADR-0046 §9): https, or plain http on this machine (local development: the dev identity provider). */
export function isSecureOrLoopbackUrl(value: string): boolean {
  if (typeof value !== 'string' || value.length > MAX_URL) return false;
  try {
    const { protocol, hostname } = new URL(value);
    return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'));
  } catch {
    return false;
  }
}

/** Whether `value` names this machine (`localhost` or `127.0.0.1`), on any scheme. */
function isLoopbackUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value.trim());
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

/**
 * The URL rule of the endpoints a provider's discovery document names, and the fetch policy of those endpoints (F53, ADR-0046 §9). The installation's relaxed rule is the
 * operator's choice for a provider on this machine (the development identity provider), so it holds only when the configured issuer itself is loopback. A public issuer's
 * document is remote content: were its endpoints read under the relaxed rule, whoever controls that document could point Tasuke at a loopback or internal host (SSRF).
 */
export function endpointRuleOf(issuer: string, rule: UrlRule): UrlRule {
  return rule === 'INSTALLATION' && isLoopbackUrl(issuer) ? 'INSTALLATION' : 'STRICT';
}

/** A URL under `rule`, in its normalized form, or `undefined`. The installation's rule refuses credentials and fragments too: nothing of the kind belongs in these URLs. */
export function urlUnder(raw: unknown, rule: UrlRule): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (rule === 'STRICT') return parsePublicHttpsUrl(raw);
  const typed = raw.trim();
  if (!isSecureOrLoopbackUrl(typed)) return undefined;
  const url = new URL(typed);
  return url.username !== '' || url.password !== '' || url.hash !== '' ? undefined : url.href;
}

/** ADR-0046 §13: off by default. On, a verified sign-in with an allowed domain and no linked agent creates one with no roles and no teams. */
export interface JitSettings {
  readonly enabled: boolean;
  readonly allowedDomains: readonly string[];
}

export const NO_JIT: JitSettings = Object.freeze({ enabled: false, allowedDomains: Object.freeze<string[]>([]) });

/** Google's issuer, the one of every Workspace (ADR-0046 §1). Its ID tokens may also say it without the scheme (`accounts.google.com`). */
export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GOOGLE_ISSUER_ALIASES: readonly string[] = [GOOGLE_ISSUER, 'accounts.google.com'];

/** Whether `raw` names Google's issuer in any spelling (with or without the scheme, a trailing slash, any letter case): what only the Google kinds may name (F52). */
export function isGoogleIssuer(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const typed = raw.trim();
  try {
    return new URL(typed.includes('://') ? typed : `https://${typed}`).hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}

/**
 * Public consumer e-mail domains (F52, ADR-0047): anybody can open an account there, so a domain of them proves no membership of an organization. JIT never provisions by
 * one of them, whatever the kind: such people enter only when an admin links their identity.
 */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = Object.freeze([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'zoho.com', 'hey.com', 'fastmail.com', 'tutanota.com', 'qq.com',
]);

export const MAX_REDIRECT_URIS = 10;
export const MAX_DOMAINS = 20;
/** A client may keep at most this many keys published at once: the signing one and those being retired. */
export const MAX_CLIENT_KEYS = 3;
const MAX_CLIENT_ID = 255;
const CLIENT_ID = /^[\x21-\x7e]+$/; // visible ASCII: what every provider issues
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const METHODS: readonly string[] = Object.values(ClientAuthMethod);

type Checked<T> = Result<T, InvalidIdentityProviderDataError>;
const invalid = (field: IdentityProviderField): Checked<never> => Err(new InvalidIdentityProviderDataError(field));

export function isClientAuthMethod(value: unknown): value is ClientAuthMethod {
  return typeof value === 'string' && METHODS.includes(value);
}

export function clientIdOf(raw: unknown): Checked<string> {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value === '' || value.length > MAX_CLIENT_ID || !CLIENT_ID.test(value) ? invalid('clientId') : Ok(value);
}

/**
 * The redirect URIs the organization registered at its provider (ADR-0046 §3): the sign-in names one, which must be among them EXACTLY. Each must be https on a public DNS
 * name (the panel of the organization), with no fragment; for a provider of the installation, the installation's rule (`rule`). Kept in their normalized form, and compared in it.
 */
export function redirectUrisOf(raw: unknown, rule: UrlRule = 'STRICT'): Checked<readonly string[]> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_REDIRECT_URIS) return invalid('redirectUris');
  const uris: string[] = [];
  for (const value of raw as unknown[]) {
    const uri = urlUnder(value, rule);
    if (uri === undefined || uris.includes(uri)) return invalid('redirectUris');
    uris.push(uri);
  }
  return Ok(uris);
}

/** DNS names in lowercase, each once. */
export function domainsOf(raw: unknown, field: 'allowedDomains' | 'jit'): Checked<readonly string[]> {
  if (!Array.isArray(raw) || raw.length > MAX_DOMAINS) return invalid(field);
  const domains: string[] = [];
  for (const value of raw as unknown[]) {
    const domain = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!DOMAIN.test(domain) || domains.includes(domain)) return invalid(field);
    domains.push(domain);
  }
  return Ok(domains);
}

export function endpointsOf(raw: ProviderEndpoints, rule: UrlRule = 'STRICT'): Checked<ProviderEndpoints> {
  const authorizationEndpoint = urlUnder(raw.authorizationEndpoint, rule);
  const tokenEndpoint = urlUnder(raw.tokenEndpoint, rule);
  const jwksUri = urlUnder(raw.jwksUri, rule);
  if (authorizationEndpoint === undefined || tokenEndpoint === undefined || jwksUri === undefined) return invalid('issuer');
  return Ok({ authorizationEndpoint, tokenEndpoint, jwksUri });
}

/** The domain of an e-mail address in lowercase, or `undefined`. Never logged: only compared. */
export function emailDomainOf(email: string): string | undefined {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return undefined;
  return email.slice(at + 1).toLowerCase();
}
