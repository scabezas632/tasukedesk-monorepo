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

/** A key pair Tasuke generated to sign its client assertions (`private_key_jwt`): the public half is published, the private half is sealed (ADR-0046 §4). */
export interface ClientKey {
  /** Random, not secret: the `kid` of the public JWK and of every assertion signed with it. */
  readonly kid: string;
  /** The public JWK as published (`kty`, `n`, `e`, `kid`, `alg`, `use`). */
  readonly publicJwk: Readonly<Record<string, string>>;
  readonly privateKey: SealedSecret;
  readonly createdAt: Date;
}

/**
 * The client credentials of an OIDC provider. A secret is kept sealed and never returned (write-only). With `private_key_jwt`, the FIRST key signs and the others stay
 * published until the organization removes them, so the provider can still verify while it picks up the new key (rotation).
 */
export type ClientCredentials =
  | { readonly method: ClientSecretMethod; readonly secret: SealedSecret }
  | { readonly method: typeof ClientAuthMethod.PRIVATE_KEY_JWT; readonly keys: readonly ClientKey[] };

/** ADR-0046 §13: off by default. On, a verified sign-in with an allowed domain and no linked agent creates one with no roles and no teams. */
export interface JitSettings {
  readonly enabled: boolean;
  readonly allowedDomains: readonly string[];
}

export const NO_JIT: JitSettings = Object.freeze({ enabled: false, allowedDomains: Object.freeze<string[]>([]) });

/** Google's issuer, the one of every Workspace (ADR-0046 §1). Its ID tokens may also say it without the scheme (`accounts.google.com`). */
export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GOOGLE_ISSUER_ALIASES: readonly string[] = [GOOGLE_ISSUER, 'accounts.google.com'];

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
 * name (the panel of the organization), with no fragment. Kept in their normalized form, and compared in it.
 */
export function redirectUrisOf(raw: unknown): Checked<readonly string[]> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_REDIRECT_URIS) return invalid('redirectUris');
  const uris: string[] = [];
  for (const value of raw as unknown[]) {
    const uri = typeof value === 'string' ? parsePublicHttpsUrl(value) : undefined;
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

export function endpointsOf(raw: ProviderEndpoints): Checked<ProviderEndpoints> {
  const authorizationEndpoint = parsePublicHttpsUrl(raw.authorizationEndpoint);
  const tokenEndpoint = parsePublicHttpsUrl(raw.tokenEndpoint);
  const jwksUri = parsePublicHttpsUrl(raw.jwksUri);
  if (authorizationEndpoint === undefined || tokenEndpoint === undefined || jwksUri === undefined) return invalid('issuer');
  return Ok({ authorizationEndpoint, tokenEndpoint, jwksUri });
}

/** The domain of an e-mail address in lowercase, or `undefined`. Never logged: only compared. */
export function emailDomainOf(email: string): string | undefined {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return undefined;
  return email.slice(at + 1).toLowerCase();
}
