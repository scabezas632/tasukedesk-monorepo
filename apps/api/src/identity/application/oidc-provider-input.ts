import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { GOOGLE_ISSUER_HINT, isGoogleKind, ProviderKind } from '../domain/agent-identity-provider.js';
import type { OidcKind, OidcProviderInput, OidcSettings } from '../domain/agent-identity-provider.js';
import type { IdentityProviderDiscoveryFailedError } from '../domain/identity-provider.errors.js';
import { InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import type { IdentityProviderField } from '../domain/identity-provider.errors.js';
import { ClientAuthMethod, GOOGLE_ISSUER, isClientAuthMethod, isGoogleIssuer, NO_JIT } from '../domain/oidc-settings.js';
import type { ClientCredentials, ClientKey, JitSettings, ProviderEndpoints, UrlRule } from '../domain/oidc-settings.js';
import type { SealedSecret } from '../../shared/application/secret-sealer.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { ProviderDiscovery } from './ports/provider-discovery.js';
import type { ClientKeyFactory } from './ports/client-keys.js';
import type { Clock } from '../../shared/kernel/clock.js';

/** The fields of a provider request that belong to one family of kinds only: a request that mixes them is refused naming the first foreign one. */
export const BRIDGE_ONLY_FIELDS = ['jwksUri', 'ssoUrl'] as const;
export const OIDC_ONLY_FIELDS = ['clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris', 'allowedDomains', 'jit'] as const;

/** What a TENANT_ADMIN sends for an OIDC or Google Workspace provider (create or replace). The secret is plaintext only here: it is sealed before anything else sees it. */
export interface OidcProviderRequest {
  readonly issuer?: string | undefined;
  readonly clientId?: string | undefined;
  readonly clientAuthMethod?: ClientAuthMethod | undefined;
  /** Write-only: never logged, never returned, sealed at once (ADR-0046 §4). */
  readonly clientSecret?: string | undefined;
  readonly redirectUris?: readonly string[] | undefined;
  readonly allowedDomains?: readonly string[] | undefined;
  readonly jit?: JitSettings | undefined;
}

/** What turning a request into provider settings needs: the owner, the sealer, the discovery, the generator of client keys, the clock and the provider being replaced. */
export interface OidcInputParts {
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly sealer: SecretSealer;
  readonly discovery: ProviderDiscovery;
  readonly clientKeys: ClientKeyFactory;
  readonly clock: Clock;
  readonly current?: OidcSettings | undefined;
}

export type OidcInputError = InvalidIdentityProviderDataError | SecretSealingNotConfiguredError | IdentityProviderDiscoveryFailedError;

const MAX_SECRET = 1024;
const invalid = (field: IdentityProviderField): Result<never, InvalidIdentityProviderDataError> => Err(new InvalidIdentityProviderDataError(field));

/** The first field of `request` that the kind does not take, or `undefined`. */
export function foreignField(kind: ProviderKind, request: Readonly<Record<string, unknown>>): IdentityProviderField | undefined {
  const foreign = kind === ProviderKind.BRIDGE ? OIDC_ONLY_FIELDS : BRIDGE_ONLY_FIELDS;
  return foreign.find((field) => request[field] !== undefined);
}

/** What a sealed secret of a provider is bound to: the organization and the slug, which is unique in it for ever (ADR-0046 §6). */
export const providerSecretContext = (tenantId: TenantId, slug: string, purpose: string): string => `identity-provider:${tenantId}:${slug}:${purpose}`;

/**
 * Turns the request into the input of the aggregate (ADR-0046 §1-§4): the client secret sealed (refused without a master key, before anything else is asked), the
 * issuer's discovery read through the SSRF guard. `current` is the provider being replaced: without a new secret it keeps its own, as long as the method stays a secret one.
 */
export async function oidcInputOf(
  kind: OidcKind,
  request: OidcProviderRequest,
  parts: OidcInputParts,
): Promise<Result<OidcProviderInput, OidcInputError>> {
  // No master key, no OIDC provider (ADR-0046 §4): refused before anything is checked or asked, so the answer does not depend on the network.
  if (!parts.sealer.available) return Err(new SecretSealingNotConfiguredError());
  const issuer = isGoogleKind(kind) ? (request.issuer ?? GOOGLE_ISSUER) : request.issuer;
  if (issuer === undefined) return invalid('issuer');
  // F52: refused before anything is fetched, so the answer is the pointer to the Google kinds, never a discovery failure of some spelling of Google's issuer.
  if (kind === ProviderKind.OIDC && isGoogleIssuer(issuer)) return Err(new InvalidIdentityProviderDataError('issuer', GOOGLE_ISSUER_HINT));
  if (request.clientId === undefined) return invalid('clientId');
  if (request.redirectUris === undefined) return invalid('redirectUris');
  const method = request.clientAuthMethod ?? parts.current?.credentials.method ?? ClientAuthMethod.CLIENT_SECRET_BASIC;
  if (!isClientAuthMethod(method)) return invalid('clientAuthMethod');
  const credentials = await credentialsOf(method, request.clientSecret, parts);
  if (credentials.isErr()) return credentials;
  const endpoints = await parts.discovery.discover(issuer.trim(), method);
  if (endpoints.isErr()) return endpoints;
  return Ok({
    issuer, clientId: request.clientId, credentials: credentials.unwrap(), redirectUris: request.redirectUris, allowedDomains: request.allowedDomains ?? [], jit: request.jit ?? NO_JIT,
    endpoints: endpoints.unwrap(), discoveredAt: parts.clock.now(),
  });
}

async function credentialsOf(method: ClientAuthMethod, secret: string | undefined, parts: OidcInputParts): Promise<Result<ClientCredentials, InvalidIdentityProviderDataError | SecretSealingNotConfiguredError>> {
  if (method === ClientAuthMethod.PRIVATE_KEY_JWT) {
    // Tasuke's own key pair signs the assertions (ADR-0046 §3): a secret has no place here. A provider that already signs keeps its keys; one that moves to it gets its first.
    if (secret !== undefined) return invalid('clientSecret');
    const kept = parts.current?.credentials;
    if (kept?.method === ClientAuthMethod.PRIVATE_KEY_JWT) return Ok(kept);
    const key = await parts.clientKeys.create({ tenantId: parts.tenantId, slug: parts.slug }, parts.clock.now());
    if (key.isErr()) return key;
    return Ok({ method, keys: [key.unwrap()] });
  }
  if (secret === undefined) {
    const kept = parts.current?.credentials;
    if (kept === undefined || kept.method === ClientAuthMethod.PRIVATE_KEY_JWT) return invalid('clientSecret');
    return Ok(kept.method === method ? kept : { method, secret: kept.secret });
  }
  if (typeof secret !== 'string' || secret === '' || secret.length > MAX_SECRET) return invalid('clientSecret');
  const sealed = await parts.sealer.seal(secret, providerSecretContext(parts.tenantId, parts.slug, 'client-secret'));
  if (sealed.isErr()) return sealed;
  return Ok({ method, secret: sealed.unwrap() });
}

/**
 * F43: what an edit of an OIDC provider settles BEFORE its transaction, from the request and the provider as first read: the new secret sealed, a first client key generated
 * (a move to `private_key_jwt`), the discovery read. Nothing of the stored credentials: those are taken inside the transaction (`oidcEditInputOf`), from the provider it reads.
 */
export interface PreparedOidcEdit {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: JitSettings;
  readonly method: ClientAuthMethod;
  /** The method of the provider as first read: what the preparation was made for. */
  readonly preparedFrom: ClientAuthMethod;
  readonly sealedSecret?: SealedSecret;
  readonly firstKey?: ClientKey;
  /** Read again: the endpoints and when. Absent: the edit keeps the stored ones. */
  readonly discovered?: { readonly endpoints: ProviderEndpoints; readonly at: Date };
}

export async function prepareOidcEdit(
  kind: OidcKind,
  request: OidcProviderRequest,
  parts: OidcInputParts & { readonly current: OidcSettings; readonly urlRule?: UrlRule },
): Promise<Result<PreparedOidcEdit, OidcInputError>> {
  if (!parts.sealer.available) return Err(new SecretSealingNotConfiguredError());
  const issuer = isGoogleKind(kind) ? (request.issuer ?? GOOGLE_ISSUER) : request.issuer;
  if (issuer === undefined) return invalid('issuer');
  if (request.clientId === undefined) return invalid('clientId');
  if (request.redirectUris === undefined) return invalid('redirectUris');
  const preparedFrom = parts.current.credentials.method;
  const method = request.clientAuthMethod ?? preparedFrom;
  if (!isClientAuthMethod(method)) return invalid('clientAuthMethod');
  const secret = request.clientSecret;
  let sealedSecret: SealedSecret | undefined;
  let firstKey: ClientKey | undefined;
  if (method === ClientAuthMethod.PRIVATE_KEY_JWT) {
    if (secret !== undefined) return invalid('clientSecret');
    if (preparedFrom !== ClientAuthMethod.PRIVATE_KEY_JWT) {
      const key = await parts.clientKeys.create({ tenantId: parts.tenantId, slug: parts.slug }, parts.clock.now());
      if (key.isErr()) return key;
      firstKey = key.unwrap();
    }
  } else if (secret !== undefined) {
    if (typeof secret !== 'string' || secret === '' || secret.length > MAX_SECRET) return invalid('clientSecret');
    const sealed = await parts.sealer.seal(secret, providerSecretContext(parts.tenantId, parts.slug, 'client-secret'));
    if (sealed.isErr()) return sealed;
    sealedSecret = sealed.unwrap();
  } else if (preparedFrom === ClientAuthMethod.PRIVATE_KEY_JWT) {
    return invalid('clientSecret'); // a move from private_key_jwt to a secret needs the secret
  }
  // F45: an edit never depends on the discovery. The issuer never changes (§11), so the document is read again only when what it must allow changes: the client
  // authentication method. Staleness is refreshed at sign-in (F41); an outage of the issuer blocks no other edit.
  let discovered: PreparedOidcEdit['discovered'];
  if (method !== preparedFrom) {
    const endpoints = await parts.discovery.discover(issuer.trim(), method, parts.urlRule);
    if (endpoints.isErr()) return endpoints;
    discovered = { endpoints: endpoints.unwrap(), at: parts.clock.now() };
  }
  return Ok({
    issuer, clientId: request.clientId, redirectUris: request.redirectUris, allowedDomains: request.allowedDomains ?? [], jit: request.jit ?? NO_JIT, method, preparedFrom,
    ...(sealedSecret === undefined ? {} : { sealedSecret }), ...(firstKey === undefined ? {} : { firstKey }), ...(discovered === undefined ? {} : { discovered }),
  });
}

/**
 * F43: the input of an edit, inside its transaction, from the provider the transaction read (`current`): a secret or keys kept are the ones stored NOW, so an edit never
 * reverts a secret another edit rotated meanwhile (the version check of the save covers the rest). A provider whose method changed since the preparation is a conflict.
 */
export function oidcEditInputOf(prepared: PreparedOidcEdit, current: OidcSettings): Result<OidcProviderInput, ConcurrencyError> {
  const stored = current.credentials;
  const conflict = (): Result<never, ConcurrencyError> => Err(new ConcurrencyError('AgentIdentityProvider', current.clientId));
  if (stored.method !== prepared.preparedFrom) return conflict();
  let credentials: ClientCredentials;
  if (prepared.method === ClientAuthMethod.PRIVATE_KEY_JWT) {
    if (stored.method === ClientAuthMethod.PRIVATE_KEY_JWT) credentials = stored;
    else if (prepared.firstKey !== undefined) credentials = { method: ClientAuthMethod.PRIVATE_KEY_JWT, keys: [prepared.firstKey] };
    else return conflict();
  } else if (prepared.sealedSecret !== undefined) {
    credentials = { method: prepared.method, secret: prepared.sealedSecret };
  } else if (stored.method !== ClientAuthMethod.PRIVATE_KEY_JWT) {
    credentials = { method: prepared.method, secret: stored.secret };
  } else {
    return conflict();
  }
  const endpoints = prepared.discovered?.endpoints ?? { authorizationEndpoint: current.authorizationEndpoint, tokenEndpoint: current.tokenEndpoint, jwksUri: current.jwksUri };
  return Ok({
    issuer: prepared.issuer, clientId: prepared.clientId, credentials, redirectUris: prepared.redirectUris, allowedDomains: prepared.allowedDomains, jit: prepared.jit, endpoints,
    ...(prepared.discovered === undefined ? {} : { discoveredAt: prepared.discovered.at }),
  });
}
