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
import type { ClientCredentials, ClientCredentialsInput, JitSettings, UnpublishedClientKey, ProviderEndpoints, UrlRule } from '../domain/oidc-settings.js';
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

/** What turning a request into provider settings needs: the owner, the sealer, the discovery, the generator of client keys and the clock. */
export interface OidcInputParts {
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly sealer: SecretSealer;
  readonly discovery: ProviderDiscovery;
  readonly clientKeys: ClientKeyFactory;
  readonly clock: Clock;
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
 * Turns the request of a new provider into the input of the aggregate (ADR-0046 §1-§4): the client secret sealed or the first client key generated (refused without a master
 * key, before anything else is asked), the issuer's discovery read through the SSRF guard.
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
  const method = request.clientAuthMethod ?? ClientAuthMethod.CLIENT_SECRET_BASIC;
  if (!isClientAuthMethod(method)) return invalid('clientAuthMethod');
  const prepared = await prepareCredentials(method, request.clientSecret, undefined, parts);
  if (prepared.isErr()) return prepared;
  const credentials = credentialsOf(method, prepared.unwrap(), undefined);
  if (credentials === undefined) return invalid('clientSecret'); // unreachable: a new provider's credentials were all prepared above
  const endpoints = await parts.discovery.discover(issuer.trim(), method);
  if (endpoints.isErr()) return endpoints;
  return Ok({
    issuer, clientId: request.clientId, credentials, redirectUris: request.redirectUris, allowedDomains: request.allowedDomains ?? [], jit: request.jit ?? NO_JIT,
    endpoints: endpoints.unwrap(), discoveredAt: parts.clock.now(),
  });
}

/** What a request's credentials need before any transaction (F43): a new secret sealed, or a first client key generated. Nothing: what is stored is kept. */
interface PreparedCredentials {
  readonly sealedSecret?: SealedSecret;
  readonly firstKey?: UnpublishedClientKey;
}

/**
 * F57: the one set of rules for the credentials of a request, for a new provider (`from` absent) and an edit (`from`: the method as first read). `private_key_jwt` takes
 * no secret: a provider that already signs keeps its keys, one that moves to it (or a new one) gets its first key (ADR-0046 §3). A secret method takes a new secret, sealed
 * at once (write-only, ADR-0046 §4), or keeps the stored one, which only a provider that already holds a secret has.
 */
async function prepareCredentials(
  method: ClientAuthMethod,
  secret: string | undefined,
  from: ClientAuthMethod | undefined,
  parts: OidcInputParts,
): Promise<Result<PreparedCredentials, InvalidIdentityProviderDataError | SecretSealingNotConfiguredError>> {
  if (method === ClientAuthMethod.PRIVATE_KEY_JWT) {
    if (secret !== undefined) return invalid('clientSecret');
    if (from === ClientAuthMethod.PRIVATE_KEY_JWT) return Ok({});
    const key = await parts.clientKeys.create({ tenantId: parts.tenantId, slug: parts.slug }, parts.clock.now());
    if (key.isErr()) return key;
    return Ok({ firstKey: key.unwrap() });
  }
  if (secret === undefined) return from === undefined || from === ClientAuthMethod.PRIVATE_KEY_JWT ? invalid('clientSecret') : Ok({});
  if (typeof secret !== 'string' || secret === '' || secret.length > MAX_SECRET) return invalid('clientSecret');
  const sealed = await parts.sealer.seal(secret, providerSecretContext(parts.tenantId, parts.slug, 'client-secret'));
  if (sealed.isErr()) return sealed;
  return Ok({ sealedSecret: sealed.unwrap() });
}

/** The credentials of `method` from what was prepared and what is `stored` (absent for a new provider); `undefined` when they do not fit together (an edit's conflict). */
function credentialsOf(method: ClientAuthMethod, prepared: PreparedCredentials, stored: ClientCredentials | undefined): ClientCredentialsInput | undefined {
  if (method === ClientAuthMethod.PRIVATE_KEY_JWT) {
    if (stored?.method === ClientAuthMethod.PRIVATE_KEY_JWT) return stored;
    return prepared.firstKey === undefined ? undefined : { method, keys: [prepared.firstKey] };
  }
  if (prepared.sealedSecret !== undefined) return { method, secret: prepared.sealedSecret };
  return stored === undefined || stored.method === ClientAuthMethod.PRIVATE_KEY_JWT ? undefined : { method, secret: stored.secret };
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
  readonly firstKey?: UnpublishedClientKey;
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
  // A move from private_key_jwt to a secret needs the secret; a move to it gets a first key.
  const credentials = await prepareCredentials(method, request.clientSecret, preparedFrom, parts);
  if (credentials.isErr()) return credentials;
  const { sealedSecret, firstKey } = credentials.unwrap();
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
export function oidcEditInputOf(prepared: PreparedOidcEdit, current: OidcSettings, providerId: string): Result<OidcProviderInput, ConcurrencyError> {
  const stored = current.credentials;
  const credentials = stored.method === prepared.preparedFrom ? credentialsOf(prepared.method, prepared, stored) : undefined;
  if (credentials === undefined) return Err(new ConcurrencyError('AgentIdentityProvider', providerId));
  const endpoints = prepared.discovered?.endpoints ?? { authorizationEndpoint: current.authorizationEndpoint, tokenEndpoint: current.tokenEndpoint, jwksUri: current.jwksUri };
  return Ok({
    issuer: prepared.issuer, clientId: prepared.clientId, credentials, redirectUris: prepared.redirectUris, allowedDomains: prepared.allowedDomains, jit: prepared.jit, endpoints,
    ...(prepared.discovered === undefined ? {} : { discoveredAt: prepared.discovered.at }),
  });
}
