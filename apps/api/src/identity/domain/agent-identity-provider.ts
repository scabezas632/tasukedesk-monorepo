import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { parsePublicHttpsUrl } from '../../shared/domain/public-https-url.js';
import {
  ClientKeyInUseError,
  ClientKeyLimitReachedError,
  ClientKeyNotFoundError,
  IdentityProviderIssuerImmutableError,
  IdentityProviderManagedByEnvironmentError,
  IdentityProviderNotFoundError,
  IdentityProviderSlugTakenError,
  InvalidIdentityProviderDataError,
} from './identity-provider.errors.js';
import { ClientAuthMethod, clientIdOf, domainsOf, endpointRuleOf, endpointsOf, GOOGLE_ISSUER, rotatedKeySignsFrom, withSignsFrom, isGoogleIssuer, isSecureOrLoopbackUrl, MAX_CLIENT_KEYS, PUBLIC_EMAIL_DOMAINS, redirectUrisOf, signingClientKey } from './oidc-settings.js';
import type { ClientCredentials, ClientCredentialsInput, ClientKey, ClientKeyCertificate, UnpublishedClientKey, JitSettings, ProviderEndpoints, UrlRule } from './oidc-settings.js';

export { isSecureOrLoopbackUrl } from './oidc-settings.js';
import type { IdentityProviderField } from './identity-provider.errors.js';

/** The staff-only audience of a bridge token (ADR-0016, ADR-0046 §2, golden rule 10): never `tasuke-contact`. */
export const BRIDGE_AUDIENCE = 'tasuke-agent';
/** ADR-0046 §5: the token rules of a BRIDGE provider an organization creates are those of its kind, fixed: single use (`jti`) and issued for at most a minute. */
export const BRIDGE_MAX_TOKEN_AGE_SECONDS = 60;
/** The most the installation may let an environment provider's tokens live (`maxTokenAgeSeconds`). */
export const MAX_ENVIRONMENT_TOKEN_AGE_SECONDS = 86_400;

/** Who owns a provider (ADR-0046 §10): the installation's configuration (read-only through the API) or the organization. */
export const ProviderManagement = { ENVIRONMENT: 'ENVIRONMENT', TENANT: 'TENANT' } as const;
export type ProviderManagement = (typeof ProviderManagement)[keyof typeof ProviderManagement];

/**
 * The kinds of ADR-0046 §1: the signed handoff of the product users' bridge, a generic OIDC provider (issuer discovery) and Google Workspace (Google's issuer, `hd` required).
 * The two OIDC kinds sign people in only through the authorization code flow the API runs (§3): their ID tokens are never accepted by the token exchange.
 */
export const ProviderKind = { BRIDGE: 'BRIDGE', OIDC: 'OIDC', GOOGLE_WORKSPACE: 'GOOGLE_WORKSPACE', GOOGLE: 'GOOGLE' } as const;
export type ProviderKind = (typeof ProviderKind)[keyof typeof ProviderKind];

/**
 * F62: the family of every kind, the one place that says which kinds are OIDC (the domain, the store and the installation's configuration all ask `isOidcKind`). A kind
 * added to `ProviderKind` does not compile until it is given a family here.
 */
const FAMILY_OF_KIND = { BRIDGE: 'BRIDGE', OIDC: 'OIDC', GOOGLE_WORKSPACE: 'OIDC', GOOGLE: 'OIDC' } as const satisfies Record<ProviderKind, 'BRIDGE' | 'OIDC'>;
export type OidcKind = { [K in ProviderKind]: (typeof FAMILY_OF_KIND)[K] extends 'OIDC' ? K : never }[ProviderKind];
export const isOidcKind = (kind: unknown): kind is OidcKind => typeof kind === 'string' && Object.hasOwn(FAMILY_OF_KIND, kind) && FAMILY_OF_KIND[kind as ProviderKind] === 'OIDC';

/** The kinds on Google's issuer (F52): Workspace accounts (`hd` restricted) and personal accounts (ADR-0047). Exhaustive: a new kind must say whether it is one. */
export function isGoogleKind(kind: ProviderKind): kind is typeof ProviderKind.GOOGLE_WORKSPACE | typeof ProviderKind.GOOGLE {
  switch (kind) {
    case ProviderKind.GOOGLE_WORKSPACE:
    case ProviderKind.GOOGLE:
      return true;
    case ProviderKind.BRIDGE:
    case ProviderKind.OIDC:
      return false;
  }
}

/** ADR-0102 §3.2, §3.3: the kinds whose `name` claim is the agent's display name, synced at every sign-in. A GOOGLE (personal) identity never manages the name. */
export function managesDisplayName(kind: ProviderKind): boolean {
  switch (kind) {
    case ProviderKind.GOOGLE_WORKSPACE:
    case ProviderKind.OIDC:
    case ProviderKind.BRIDGE:
      return true;
    case ProviderKind.GOOGLE:
      return false;
  }
}

/** The signed handoff of the product users' bridge (docs/09): the panel sends the browser to `ssoUrl`, the product signs a token with `iss` = `issuer`, verified with `jwksUri`. */
export interface BridgeSettings {
  readonly kind: typeof ProviderKind.BRIDGE;
  /** Exactly as configured: it is compared with the `iss` of each token. */
  readonly issuer: string;
  readonly jwksUri: string;
  /** Where the panel sends the browser to sign in; `null` for a provider of the environment (the panel keeps its own list there). */
  readonly ssoUrl: string | null;
  readonly requireJti: boolean;
  readonly maxTokenAgeSeconds: number;
}

/**
 * An OIDC provider (ADR-0046 §1-§4, §13): the API is its confidential client. The audience of its ID tokens is the client id (§2). The credentials are sealed (never in the
 * clear, never returned), and the endpoints come from the issuer's discovery document. `allowedDomains` is Google's `hd` restriction (required there, empty for OIDC).
 */
export interface OidcSettings {
  readonly kind: OidcKind;
  readonly issuer: string;
  readonly clientId: string;
  readonly credentials: ClientCredentials;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: JitSettings;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  /** When the endpoints were last read from the discovery document (F41); `null` when unknown (stored before it was kept): stale. */
  readonly discoveredAt: Date | null;
}

/** Discriminated by `kind`: each kind brings its own settings. */
export type ProviderSettings = BridgeSettings | OidcSettings;

/** What an organization configures for an OIDC or Google Workspace provider, once its secret was sealed (or its key generated) and its issuer discovered. */
export interface OidcProviderInput {
  readonly issuer: string;
  readonly clientId: string;
  readonly credentials: ClientCredentialsInput;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: JitSettings;
  readonly endpoints: ProviderEndpoints;
  /** When `endpoints` were discovered (F41). Left out: now (creation), or the time already kept (an edit that did not read the document again). */
  readonly discoveredAt?: Date | undefined;
}

export interface CreateOidcProviderInput extends OidcProviderInput {
  readonly kind: OidcKind;
  readonly slug: string;
  readonly displayName: string;
}

export interface UpdateOidcProviderInput extends OidcProviderInput {
  readonly displayName: string;
  /** ADR-0102 §4.3: left out, kept; `null`, cleared. */
  readonly accountManagementUrl?: string | null | undefined;
}

export const isOidcSettings = (settings: ProviderSettings): settings is OidcSettings => settings.kind !== ProviderKind.BRIDGE;

export interface AgentIdentityProviderSnapshot {
  id: string;
  version: number;
  /** Unique in its organization forever (a deleted provider keeps it): the name agent identities are linked with (`Agent.identities[].provider`). */
  slug: string;
  displayName: string;
  managedBy: ProviderManagement;
  settings: ProviderSettings;
  enabled: boolean;
  createdAt: Date;
  deletedAt: Date | null;
  /**
   * ADR-0102 §4.3: where the agent manages the account at the provider (password, MFA), an https URL. Absent or `null`: none set (the Google kinds then answer
   * `GOOGLE_ACCOUNT_MANAGEMENT_URL`). Providers stored before it existed have none.
   */
  accountManagementUrl?: string | null;
}

export interface CreateBridgeProviderInput {
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly jwksUri: string;
  readonly ssoUrl: string;
}

export interface UpdateBridgeProviderInput {
  readonly displayName?: string | undefined;
  readonly issuer?: string | undefined;
  readonly jwksUri?: string | undefined;
  readonly ssoUrl?: string | undefined;
  /** ADR-0102 §4.3: left out, kept; `null`, cleared. */
  readonly accountManagementUrl?: string | null | undefined;
}

/** A BRIDGE entry of `AGENT_IDENTITY_PROVIDERS`, with the defaults applied. */
export interface EnvironmentProviderInput {
  readonly slug: string;
  /** F77: what the login page shows. Absent: the slug. */
  readonly displayName?: string | undefined;
  readonly issuer: string;
  readonly jwksUri: string;
  /** F77: where the login page sends the browser to sign in (the installation's URL rule). Absent: none. */
  readonly ssoUrl?: string | undefined;
  readonly requireJti: boolean;
  readonly maxTokenAgeSeconds: number;
  /** ADR-0102 §4.3: where the agent manages the account (https). Absent: none. */
  readonly accountManagementUrl?: string | undefined;
}

/**
 * An OIDC or Google Workspace entry of `AGENT_IDENTITY_PROVIDERS` (F38, single mode, ADR-0046 §10), once its secret was sealed and its issuer discovered: the settings of
 * an organization's provider under the installation's URL rule. The environment holds client secrets only (no `private_key_jwt`: its keys would have no owner to rotate them).
 */
export interface EnvironmentOidcInput extends OidcProviderInput {
  readonly kind: OidcKind;
  readonly slug: string;
  readonly displayName: string;
  /** ADR-0102 §4.3: where the agent manages the account (https). Absent: none (the Google kinds then answer Google's). */
  readonly accountManagementUrl?: string | undefined;
}

/** ADR-0102 §4.3: where a Google account (Workspace or personal) is managed, prefilled for the Google kinds. */
export const GOOGLE_ACCOUNT_MANAGEMENT_URL = 'https://myaccount.google.com';

export const IDENTITY_PROVIDER_CREATED = 'identity.identity-provider-created';
export const IDENTITY_PROVIDER_UPDATED = 'identity.identity-provider-updated';
export const IDENTITY_PROVIDER_ENABLED = 'identity.identity-provider-enabled';
export const IDENTITY_PROVIDER_DISABLED = 'identity.identity-provider-disabled';
export const IDENTITY_PROVIDER_DELETED = 'identity.identity-provider-deleted';
export const IDENTITY_PROVIDER_CLIENT_KEY_ADDED = 'identity.identity-provider-client-key-added';
export const IDENTITY_PROVIDER_CLIENT_KEY_REMOVED = 'identity.identity-provider-client-key-removed';

/** A slug, like the provider of an agent identity: keeps it free of personal data. */
export const PROVIDER_SLUG = /^[a-z][a-z0-9-]{1,31}$/;
const MAX_DISPLAY_NAME = 100;
const MAX_ISSUER = 255;

type Checked<T> = Result<T, InvalidIdentityProviderDataError>;

export const GOOGLE_ISSUER_HINT = "Google's issuer takes the kind GOOGLE (personal accounts) or GOOGLE_WORKSPACE (a Workspace's accounts, restricted by hd)";
const PUBLIC_DOMAIN_HINT = 'A public e-mail domain cannot provision agents: link such identities by hand';
const GOOGLE_JIT_HINT = 'JIT is not available on GOOGLE (personal accounts): link such identities by hand, or use GOOGLE_WORKSPACE';
const invalid = (field: IdentityProviderField): Checked<never> => Err(new InvalidIdentityProviderDataError(field));

function displayNameOf(raw: string): Checked<string> {
  const name = typeof raw === 'string' ? raw.trim() : '';
  return name === '' || name.length > MAX_DISPLAY_NAME ? invalid('displayName') : Ok(name);
}

/** An organization's issuer: the strict rule (https, public DNS name), kept exactly as typed (trimmed), because tokens are matched by it. */
function tenantIssuerOf(raw: string): Checked<string> {
  const issuer = typeof raw === 'string' ? raw.trim() : '';
  return issuer.length > MAX_ISSUER || parsePublicHttpsUrl(issuer) === undefined ? invalid('issuer') : Ok(issuer);
}

/** An issuer of the installation (§10): its URL rule, kept exactly as written (trimmed). */
function installationIssuerOf(raw: string): Checked<string> {
  const issuer = typeof raw === 'string' ? raw.trim() : '';
  return issuer.length > MAX_ISSUER || !isSecureOrLoopbackUrl(issuer) ? invalid('issuer') : Ok(issuer);
}

/** ADR-0102 §4.3: the longest account management link kept, the cap of a provider's other URLs. The environment schema reads it too. */
export const MAX_ACCOUNT_MANAGEMENT_URL_LENGTH = 2048;

/**
 * ADR-0102 §4.3: the installation's rule for an account management link: https on any host (it may name an intranet page), never credentials (every agent's browser
 * opens it) and at most {@link MAX_ACCOUNT_MANAGEMENT_URL_LENGTH} characters. The domain and the environment schema share it, so a boot never seeds what the domain refuses.
 */
export function isInstallationAccountManagementUrl(raw: string): boolean {
  return installationAccountManagementUrlOf(raw) !== undefined;
}

function installationAccountManagementUrlOf(raw: string): string | undefined {
  const typed = raw.trim();
  if (typed.length > MAX_ACCOUNT_MANAGEMENT_URL_LENGTH || !URL.canParse(typed)) return undefined;
  const url = new URL(typed);
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : undefined;
}

/** An organization's edit of the link: `undefined` keeps `current`, `null` or a blank text clears it, anything else follows the strict rule of its other URLs. */
function editedAccountManagementUrlOf(raw: string | null | undefined, current: string | null): Checked<string | null> {
  if (raw === undefined) return Ok(current);
  if (raw === null || raw.trim() === '') return Ok(null);
  return strictUrlOf(raw, 'accountManagementUrl');
}

/** The link an entry of the environment names: none when absent or blank, else the installation's rule. */
function environmentAccountManagementUrlOf(raw: string | undefined): Checked<string | null> {
  if (raw === undefined || raw.trim() === '') return Ok(null);
  const url = installationAccountManagementUrlOf(raw);
  return url === undefined ? invalid('accountManagementUrl') : Ok(url);
}

function strictUrlOf(raw: string, field: 'jwksUri' | 'ssoUrl' | 'accountManagementUrl'): Checked<string> {
  const url = parsePublicHttpsUrl(raw);
  return url === undefined ? invalid(field) : Ok(url);
}

/** A bridge entry of the environment, every rule checked under the installation's URL rule: its display name (F77: the slug when the entry names none) and its settings. */
function environmentBridgeOf(input: EnvironmentProviderInput): Checked<{ readonly displayName: string; readonly settings: BridgeSettings }> {
  if (!PROVIDER_SLUG.test(input.slug)) return invalid('slug');
  const displayName = input.displayName === undefined ? Ok(input.slug) : displayNameOf(input.displayName);
  if (displayName.isErr()) return displayName;
  if (!isSecureOrLoopbackUrl(input.issuer)) return invalid('issuer');
  if (!isSecureOrLoopbackUrl(input.jwksUri)) return invalid('jwksUri');
  if (input.ssoUrl !== undefined && !isSecureOrLoopbackUrl(input.ssoUrl)) return invalid('ssoUrl');
  if (typeof input.requireJti !== 'boolean') return invalid('requireJti');
  const age = input.maxTokenAgeSeconds;
  if (!Number.isInteger(age) || age < 1 || age > MAX_ENVIRONMENT_TOKEN_AGE_SECONDS) return invalid('maxTokenAgeSeconds');
  return Ok({
    displayName: displayName.unwrap(),
    settings: { kind: ProviderKind.BRIDGE, issuer: input.issuer, jwksUri: input.jwksUri, ssoUrl: input.ssoUrl ?? null, requireJti: input.requireJti, maxTokenAgeSeconds: age },
  });
}

/** An OIDC entry of the environment, every rule checked under the installation's URL rule (F38). */
function environmentOidcOf(input: EnvironmentOidcInput, discoveredAt: Date | null, now: Date): Checked<{ readonly displayName: string; readonly settings: OidcSettings }> {
  if (!isOidcKind(input.kind)) return invalid('kind');
  if (typeof input.slug !== 'string' || !PROVIDER_SLUG.test(input.slug)) return invalid('slug');
  const displayName = displayNameOf(input.displayName);
  if (displayName.isErr()) return displayName;
  const settings = oidcSettingsOf(input.kind, input, discoveredAt, now, 'INSTALLATION');
  if (settings.isErr()) return settings;
  return Ok({ displayName: displayName.unwrap(), settings: settings.unwrap() });
}

const sameSettings = (a: BridgeSettings, b: ProviderSettings): boolean =>
  b.kind === ProviderKind.BRIDGE && a.issuer === b.issuer && a.jwksUri === b.jwksUri && a.ssoUrl === b.ssoUrl && a.requireJti === b.requireJti && a.maxTokenAgeSeconds === b.maxTokenAgeSeconds;

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * The OIDC settings an input makes for `kind`, every rule checked (ADR-0046 §1-§3, §13), its URLs under `rule` (§9: the organization's, or the installation's). The client
 * keys it publishes (a provider's first) sign from `now` (F71).
 */
function oidcSettingsOf(kind: OidcKind, input: OidcProviderInput, discoveredAt: Date | null, now: Date, rule: UrlRule = 'STRICT'): Checked<OidcSettings> {
  const issuerOf = rule === 'STRICT' ? tenantIssuerOf : installationIssuerOf;
  // F52: Google's issuer belongs to the Google kinds only, so a generic OIDC provider cannot sign Google accounts in without the Workspace's `hd` (ADR-0047).
  if (kind === ProviderKind.OIDC && isGoogleIssuer(input.issuer)) return Err(new InvalidIdentityProviderDataError('issuer', GOOGLE_ISSUER_HINT));
  const issuer = isGoogleKind(kind) ? (input.issuer.trim() === GOOGLE_ISSUER ? Ok(GOOGLE_ISSUER) : invalid('issuer')) : issuerOf(input.issuer);
  if (issuer.isErr()) return issuer;
  const clientId = clientIdOf(input.clientId);
  if (clientId.isErr()) return clientId;
  const { credentials } = input;
  // The environment holds client secrets only (F38): a key Tasuke generated would have nobody to rotate it, the API refusing every change of the environment's providers.
  if (rule === 'INSTALLATION' && credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT) return invalid('clientAuthMethod');
  // Google takes a client secret only: it does not support private_key_jwt.
  if (isGoogleKind(kind) && credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT) return invalid('clientAuthMethod');
  if (credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT && credentials.keys.length === 0) return invalid('clientAuthMethod');
  const redirectUris = redirectUrisOf(input.redirectUris, rule);
  if (redirectUris.isErr()) return redirectUris;
  const allowedDomains = domainsOf(input.allowedDomains, 'allowedDomains');
  if (allowedDomains.isErr()) return allowedDomains;
  // Google Workspace: the `hd` of every sign-in must be one of the organization's domains, so there must be one. A generic OIDC provider is the organization's own issuer.
  if ((kind === ProviderKind.GOOGLE_WORKSPACE) !== (allowedDomains.unwrap().length > 0)) return invalid('allowedDomains');
  const jitDomains = domainsOf(input.jit.allowedDomains, 'jit');
  if (jitDomains.isErr()) return jitDomains;
  // F52: a public consumer domain proves no membership: JIT never provisions by one, whatever the kind (ADR-0047). An admin links such people.
  if (jitDomains.unwrap().some((domain) => PUBLIC_EMAIL_DOMAINS.includes(domain))) return Err(new InvalidIdentityProviderDataError('jit', PUBLIC_DOMAIN_HINT));
  if (typeof input.jit.enabled !== 'boolean' || (input.jit.enabled && jitDomains.unwrap().length === 0)) return invalid('jit');
  // F60, ADR-0047: anybody can open a personal Google account on a corporate address, and it keeps `email_verified` after they leave: its domain proves no membership.
  if (kind === ProviderKind.GOOGLE && input.jit.enabled) return Err(new InvalidIdentityProviderDataError('jit', GOOGLE_JIT_HINT));
  // A domain that can never sign in through Google cannot be provisioned through it either.
  if (kind === ProviderKind.GOOGLE_WORKSPACE && !jitDomains.unwrap().every((domain) => allowedDomains.unwrap().includes(domain))) return invalid('jit');
  const endpoints = endpointsOf(input.endpoints, endpointRuleOf(issuer.unwrap(), rule));
  if (endpoints.isErr()) return endpoints;
  return Ok({
    kind,
    issuer: issuer.unwrap(),
    clientId: clientId.unwrap(),
    credentials: credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? { method: credentials.method, keys: withSignsFrom(credentials.keys, now) } : credentials,
    redirectUris: redirectUris.unwrap(),
    allowedDomains: allowedDomains.unwrap(),
    jit: { enabled: input.jit.enabled, allowedDomains: jitDomains.unwrap() },
    ...endpoints.unwrap(),
    discoveredAt: input.discoveredAt ?? discoveredAt,
  });
}

/** The names of the OIDC settings that differ (never their values): what an update event says. A new secret or key always counts. */
function changedOidcFields(before: OidcSettings, after: OidcSettings): string[] {
  const secretOf = (credentials: ClientCredentials): string | undefined => (credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? undefined : credentials.secret);
  const secret = secretOf(after.credentials);
  return [
    ...(before.clientId === after.clientId ? [] : ['clientId']),
    ...(before.credentials.method === after.credentials.method ? [] : ['clientAuthMethod']),
    ...(secret !== undefined && secret !== secretOf(before.credentials) ? ['clientSecret'] : []),
    ...(sameList(before.redirectUris, after.redirectUris) ? [] : ['redirectUris']),
    ...(sameList(before.allowedDomains, after.allowedDomains) ? [] : ['allowedDomains']),
    ...(before.jit.enabled === after.jit.enabled && sameList(before.jit.allowedDomains, after.jit.allowedDomains) ? [] : ['jit']),
    ...(['authorizationEndpoint', 'tokenEndpoint', 'jwksUri'] as const).filter((field) => before[field] !== after[field]),
  ];
}

/**
 * An agent identity provider of an organization (ADR-0046): whose tokens may sign the organization's agents in. The organization (TENANT_ADMIN) creates, edits,
 * disables and deletes its own; a provider of the installation's configuration (single mode, §10) is kept in step with the environment and is read-only otherwise.
 * Deleting is final and keeps the slug (§6): the identities linked through it can never be revived by a new provider with the same name. Events carry ids, the
 * slug and facts only: never a URL (configuration may name internal hosts) or anything of a person.
 */
export class AgentIdentityProvider extends AggregateRoot<string> {
  private constructor(private state: AgentIdentityProviderSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateBridgeProviderInput, ctx: DomainContext): Result<AgentIdentityProvider, InvalidIdentityProviderDataError> {
    if (typeof input.slug !== 'string' || !PROVIDER_SLUG.test(input.slug)) return invalid('slug');
    const displayName = displayNameOf(input.displayName);
    if (displayName.isErr()) return displayName;
    const issuer = tenantIssuerOf(input.issuer);
    if (issuer.isErr()) return issuer;
    const jwksUri = strictUrlOf(input.jwksUri, 'jwksUri');
    if (jwksUri.isErr()) return jwksUri;
    const ssoUrl = strictUrlOf(input.ssoUrl, 'ssoUrl');
    if (ssoUrl.isErr()) return ssoUrl;
    const settings: BridgeSettings = {
      kind: ProviderKind.BRIDGE, issuer: issuer.unwrap(), jwksUri: jwksUri.unwrap(), ssoUrl: ssoUrl.unwrap(), requireJti: true, maxTokenAgeSeconds: BRIDGE_MAX_TOKEN_AGE_SECONDS,
    };
    return Ok(AgentIdentityProvider.created(input.slug, displayName.unwrap(), ProviderManagement.TENANT, settings, ctx));
  }

  /** ADR-0046 §1: an OIDC or Google Workspace provider of the organization, enabled at once. Its secret arrives sealed, its endpoints discovered. */
  static createOidc(input: CreateOidcProviderInput, ctx: DomainContext): Result<AgentIdentityProvider, InvalidIdentityProviderDataError> {
    if (!isOidcKind(input.kind)) return invalid('kind');
    if (typeof input.slug !== 'string' || !PROVIDER_SLUG.test(input.slug)) return invalid('slug');
    const displayName = displayNameOf(input.displayName);
    if (displayName.isErr()) return displayName;
    const settings = oidcSettingsOf(input.kind, input, ctx.now, ctx.now);
    if (settings.isErr()) return settings;
    return Ok(AgentIdentityProvider.created(input.slug, displayName.unwrap(), ProviderManagement.TENANT, settings.unwrap(), ctx));
  }

  /** An entry of `AGENT_IDENTITY_PROVIDERS` seen for the first time (§10): enabled, named by its slug, with the installation's URL and token rules. */
  static fromEnvironment(input: EnvironmentProviderInput, ctx: DomainContext): Result<AgentIdentityProvider, InvalidIdentityProviderDataError> {
    const checked = environmentBridgeOf(input);
    if (checked.isErr()) return checked;
    const account = environmentAccountManagementUrlOf(input.accountManagementUrl);
    if (account.isErr()) return account;
    const { displayName, settings } = checked.unwrap();
    return Ok(AgentIdentityProvider.created(input.slug, displayName, ProviderManagement.ENVIRONMENT, settings, ctx, account.unwrap()));
  }

  /** An OIDC or Google Workspace entry of `AGENT_IDENTITY_PROVIDERS` seen for the first time (F38, §10): enabled, with the installation's URL rule. */
  static fromEnvironmentOidc(input: EnvironmentOidcInput, ctx: DomainContext): Result<AgentIdentityProvider, InvalidIdentityProviderDataError> {
    const checked = environmentOidcOf(input, ctx.now, ctx.now);
    if (checked.isErr()) return checked;
    const account = environmentAccountManagementUrlOf(input.accountManagementUrl);
    if (account.isErr()) return account;
    const { displayName, settings } = checked.unwrap();
    return Ok(AgentIdentityProvider.created(input.slug, displayName, ProviderManagement.ENVIRONMENT, settings, ctx, account.unwrap()));
  }

  static fromSnapshot(snapshot: AgentIdentityProviderSnapshot): AgentIdentityProvider {
    return new AgentIdentityProvider({ ...snapshot, settings: { ...snapshot.settings } });
  }

  private static created(slug: string, displayName: string, managedBy: ProviderManagement, settings: ProviderSettings, ctx: DomainContext, accountManagementUrl: string | null = null): AgentIdentityProvider {
    const provider = new AgentIdentityProvider({ id: ctx.nextId(), version: 0, slug, displayName, managedBy, settings, enabled: true, createdAt: ctx.now, deletedAt: null, accountManagementUrl });
    provider.emit(IDENTITY_PROVIDER_CREATED, { kind: settings.kind, managedBy }, ctx);
    return provider;
  }

  get slug(): string {
    return this.state.slug;
  }

  get displayName(): string {
    return this.state.displayName;
  }

  get managedBy(): ProviderManagement {
    return this.state.managedBy;
  }

  get settings(): ProviderSettings {
    return this.state.settings;
  }

  /** ADR-0102 §4.3: where the agent manages the account at this provider: the one set, else Google's for the Google kinds, else none. */
  accountManagementUrl(): string | null {
    return this.storedAccountManagementUrl() ?? (isGoogleKind(this.state.settings.kind) ? GOOGLE_ACCOUNT_MANAGEMENT_URL : null);
  }

  private storedAccountManagementUrl(): string | null {
    return this.state.accountManagementUrl ?? null;
  }

  get kind(): ProviderKind {
    return this.state.settings.kind;
  }

  /** The URL rule of its settings, and the fetch policy of its URLs (ADR-0046 §9): the installation's for a provider of the environment, the strict one otherwise. */
  urlRule(): UrlRule {
    return this.state.managedBy === ProviderManagement.ENVIRONMENT ? 'INSTALLATION' : 'STRICT';
  }

  /**
   * The URL rule of its discovered endpoints, and the fetch policy of its token endpoint and key set (F53): the installation's only for a provider of the environment
   * whose issuer is on this machine, the strict one otherwise. Its redirect URIs keep `urlRule()`: they are the operator's, not the issuer's document.
   */
  endpointRule(): UrlRule {
    const { settings } = this.state;
    return settings.kind === ProviderKind.BRIDGE ? this.urlRule() : endpointRuleOf(settings.issuer, this.urlRule());
  }

  /** The audience its tokens must carry: per kind (ADR-0046 §2): `tasuke-agent` for a bridge, the client id for an OIDC provider. */
  audience(): string {
    const { settings } = this.state;
    return settings.kind === ProviderKind.BRIDGE ? BRIDGE_AUDIENCE : settings.clientId;
  }

  isDeleted(): boolean {
    return this.state.deletedAt !== null;
  }

  /**
   * Whether it holds its issuer in the organization (unique among the providers that hold one): every provider but a deleted one and one the environment retired
   * (single mode, §10: an entry renamed in `AGENT_IDENTITY_PROVIDERS` keeps its issuer, so the old provider must let the new one take it). A provider the organization
   * disabled keeps its issuer: it can be enabled again at any time.
   */
  holdsIssuer(): boolean {
    if (this.isDeleted()) return false;
    return this.state.managedBy === ProviderManagement.TENANT || this.state.enabled;
  }

  /** Whether its tokens may sign anybody in: enabled and not deleted. */
  isUsable(): boolean {
    return this.state.enabled && this.state.deletedAt === null;
  }

  /**
   * The organization edits its provider. Only the fields given change; nothing changes, nothing is recorded. The issuer is immutable (ADR-0046 §11): the identities linked through
   * the provider were vouched for by it, so an issuer given must be the same one once read by the rule of creation (F35: any spelling creation stores the same way is a no-op),
   * or nothing changes at all. An issuer that rule refuses (not a text, not a public https URL) is invalid data, not an attempt to change it.
   */
  update(
    input: UpdateBridgeProviderInput,
    ctx: DomainContext,
  ): Result<void, InvalidIdentityProviderDataError | IdentityProviderIssuerImmutableError | IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    const current = this.state.settings;
    if (current.kind !== ProviderKind.BRIDGE) return invalid('kind'); // an OIDC provider is edited with `updateOidc`
    if (input.issuer !== undefined) {
      const issuer = tenantIssuerOf(input.issuer);
      if (issuer.isErr()) return issuer;
      if (issuer.unwrap() !== current.issuer) return Err(new IdentityProviderIssuerImmutableError());
    }
    const next: { displayName: string; settings: BridgeSettings } = { displayName: this.state.displayName, settings: current };
    if (input.displayName !== undefined) {
      const displayName = displayNameOf(input.displayName);
      if (displayName.isErr()) return displayName;
      next.displayName = displayName.unwrap();
    }
    for (const field of ['jwksUri', 'ssoUrl'] as const) {
      const raw = input[field];
      if (raw === undefined) continue;
      const value = strictUrlOf(raw, field);
      if (value.isErr()) return value;
      next.settings = { ...next.settings, [field]: value.unwrap() };
    }
    const account = editedAccountManagementUrlOf(input.accountManagementUrl, this.storedAccountManagementUrl());
    if (account.isErr()) return account;
    const fields = [
      ...(next.displayName === this.state.displayName ? [] : ['displayName']),
      ...(['jwksUri', 'ssoUrl'] as const).filter((field) => next.settings[field] !== current[field]),
      ...(account.unwrap() === this.storedAccountManagementUrl() ? [] : ['accountManagementUrl']),
    ];
    if (fields.length === 0) return Ok(undefined);
    this.state = { ...this.state, displayName: next.displayName, settings: next.settings, accountManagementUrl: account.unwrap() };
    this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(undefined);
  }

  /**
   * The organization replaces the settings of its OIDC or Google Workspace provider (ADR-0046 §11): everything but the slug, the kind and the issuer, which must be the same
   * (409 otherwise). The credentials given replace the current ones (the caller keeps them when the request sends no new secret). Nothing changed, nothing recorded.
   */
  updateOidc(
    input: UpdateOidcProviderInput,
    ctx: DomainContext,
  ): Result<void, InvalidIdentityProviderDataError | IdentityProviderIssuerImmutableError | IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    const current = this.state.settings;
    if (current.kind === ProviderKind.BRIDGE) return invalid('kind');
    const sameIssuer = this.keepsIssuer(input.issuer);
    if (sameIssuer.isErr()) return sameIssuer;
    const displayName = displayNameOf(input.displayName);
    if (displayName.isErr()) return displayName;
    const settings = oidcSettingsOf(current.kind, input, current.discoveredAt, ctx.now);
    if (settings.isErr()) return settings;
    const account = editedAccountManagementUrlOf(input.accountManagementUrl, this.storedAccountManagementUrl());
    if (account.isErr()) return account;
    const fields = [
      ...(displayName.unwrap() === this.state.displayName ? [] : ['displayName']),
      ...changedOidcFields(current, settings.unwrap()),
      ...(account.unwrap() === this.storedAccountManagementUrl() ? [] : ['accountManagementUrl']),
    ];
    if (fields.length === 0) return Ok(undefined);
    this.state = { ...this.state, displayName: displayName.unwrap(), settings: settings.unwrap(), accountManagementUrl: account.unwrap() };
    this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0046 §11: whether `raw` names this provider's own issuer once read by the rule of its creation (F35). Asked before anything is fetched for an edit, so another issuer
   * is the 409 it is, never a discovery failure of the other issuer.
   */
  keepsIssuer(raw: string): Result<void, InvalidIdentityProviderDataError | IdentityProviderIssuerImmutableError> {
    const { settings } = this.state;
    const issuer = isGoogleKind(settings.kind) ? (typeof raw === 'string' ? Ok(raw.trim()) : invalid('issuer')) : tenantIssuerOf(raw);
    if (issuer.isErr()) return issuer;
    return issuer.unwrap() === settings.issuer ? Ok(undefined) : Err(new IdentityProviderIssuerImmutableError());
  }

  /**
   * ADR-0046 §3, `private_key_jwt`: a new key Tasuke generated is published at once and becomes the signing one after a grace (F50); the previous ones stay published, so the provider can still verify while it picks up the
   * new one, until the organization removes them. At most `MAX_CLIENT_KEYS` at once. Audited by its `kid` (public): never a key.
   */
  addClientKey(key: UnpublishedClientKey, ctx: DomainContext): Result<void, InvalidIdentityProviderDataError | ClientKeyLimitReachedError | IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    const { settings } = this.state;
    if (settings.kind === ProviderKind.BRIDGE || settings.credentials.method !== ClientAuthMethod.PRIVATE_KEY_JWT) return invalid('clientAuthMethod');
    if (settings.credentials.keys.length >= MAX_CLIENT_KEYS) return Err(new ClientKeyLimitReachedError(MAX_CLIENT_KEYS));
    // Published now (F50): it signs a grace later, while the provider fetches the key set again; the previous key signs until then.
    const published: ClientKey = { ...key, publishedAt: ctx.now, signsFrom: rotatedKeySignsFrom(ctx.now) };
    this.state = { ...this.state, settings: { ...settings, credentials: { method: ClientAuthMethod.PRIVATE_KEY_JWT, keys: [published, ...settings.credentials.keys] } } };
    this.emit(IDENTITY_PROVIDER_CLIENT_KEY_ADDED, { kid: key.kid }, ctx);
    return Ok(undefined);
  }

  /** Stops publishing a key that does not sign now. The signing key cannot be removed: rotate first, and wait for the new key's grace (F50). */
  removeClientKey(kid: string, ctx: DomainContext): Result<void, ClientKeyNotFoundError | ClientKeyInUseError | IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    const { settings } = this.state;
    const keys = settings.kind !== ProviderKind.BRIDGE && settings.credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? settings.credentials.keys : [];
    const index = keys.findIndex((key) => key.kid === kid);
    if (index < 0 || settings.kind === ProviderKind.BRIDGE) return Err(new ClientKeyNotFoundError());
    // F50: the key that signs NOW (the previous one during a rotation's grace) cannot be removed; a key still in its grace can be withdrawn.
    if (signingClientKey(keys, ctx.now)?.kid === kid) return Err(new ClientKeyInUseError());
    this.state = { ...this.state, settings: { ...settings, credentials: { method: ClientAuthMethod.PRIVATE_KEY_JWT, keys: keys.filter((key) => key.kid !== kid) } } };
    this.emit(IDENTITY_PROVIDER_CLIENT_KEY_REMOVED, { kid }, ctx);
    return Ok(undefined);
  }

  /**
   * The public keys Tasuke signs this provider's client assertions with (the signing one first): what the provider fetches. Empty unless it uses `private_key_jwt`. A key with
   * a certificate (F39) carries it as `x5c` (RFC 7517 §4.7), for a provider that pins the certificate rather than the key.
   */
  publishedClientKeys(): ReadonlyArray<Readonly<Record<string, string | readonly string[]>>> {
    return this.clientKeys().map((key) => (key.certificate === undefined ? key.publicJwk : { ...key.publicJwk, x5c: [key.certificate.der] }));
  }

  /** The certificate of a published client key (F39), or `undefined` for a key that is not published or was made before certificates. Public. */
  clientKeyCertificate(kid: string): ClientKeyCertificate | undefined {
    return this.clientKeys().find((key) => key.kid === kid)?.certificate;
  }

  private clientKeys(): readonly ClientKey[] {
    const { settings } = this.state;
    if (settings.kind === ProviderKind.BRIDGE || settings.credentials.method !== ClientAuthMethod.PRIVATE_KEY_JWT || this.isDeleted()) return [];
    return settings.credentials.keys;
  }

  /**
   * F41: the issuer's discovery document was read again (stale, or after an endpoint or key failure). The endpoints follow it under the provider's URL rule and the time is
   * kept; endpoints that moved are recorded as an update naming them (by whoever refreshed: the system), never their URLs. Works for a provider of the environment too: the
   * document is the issuer's, not the organization's configuration. Answers the names of the endpoints that moved.
   */
  refreshDiscovery(endpoints: ProviderEndpoints, at: Date, ctx: DomainContext): Result<readonly string[], InvalidIdentityProviderDataError> {
    const current = this.state.settings;
    if (current.kind === ProviderKind.BRIDGE || this.isDeleted()) return Ok([]);
    const checked = endpointsOf(endpoints, this.endpointRule());
    if (checked.isErr()) return checked;
    const next: OidcSettings = { ...current, ...checked.unwrap(), discoveredAt: at };
    const fields = (['authorizationEndpoint', 'tokenEndpoint', 'jwksUri'] as const).filter((field) => next[field] !== current[field]);
    this.state = { ...this.state, settings: next };
    if (fields.length > 0) this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(fields);
  }

  /** Idempotent. Its tokens stop signing anybody in; the sessions opened through it are revoked by the use case (§12). */
  disable(ctx: DomainContext): Result<void, IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    this.setEnabled(false, ctx);
    return Ok(undefined);
  }

  enable(ctx: DomainContext): Result<void, IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    const editable = this.editable();
    if (editable.isErr()) return editable;
    this.setEnabled(true, ctx);
    return Ok(undefined);
  }

  /** Final and idempotent: the provider is gone for everybody, its issuer is free again, its slug is kept for ever (§6). */
  delete(ctx: DomainContext): Result<void, IdentityProviderManagedByEnvironmentError> {
    if (this.state.managedBy === ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderManagedByEnvironmentError());
    if (this.isDeleted()) return Ok(undefined);
    this.state = { ...this.state, enabled: false, deletedAt: ctx.now };
    this.emit(IDENTITY_PROVIDER_DELETED, {}, ctx);
    return Ok(undefined);
  }

  /**
   * Single mode at boot (§10): the environment still lists this provider. Its settings follow the entry and it is enabled again if the entry came back. `true` when
   * something changed (the caller saves only then). A provider the organization manages is never taken over: its slug is taken.
   */
  syncFromEnvironment(input: EnvironmentProviderInput | EnvironmentOidcInput, ctx: DomainContext): Result<boolean, InvalidIdentityProviderDataError | IdentityProviderSlugTakenError> {
    if (this.state.managedBy !== ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderSlugTakenError(this.state.slug));
    const current = this.state.settings;
    // The kind of a provider never changes (F38): the identities linked through a bridge are subjects of the product, those of an OIDC provider subjects of that issuer.
    if ('kind' in input ? input.kind !== current.kind : current.kind !== ProviderKind.BRIDGE) return invalid('kind');
    const fields = 'kind' in input ? this.followOidcEntry(input, ctx) : this.followBridgeEntry(input, ctx);
    if (fields.isErr()) return fields;
    const changed = fields.unwrap();
    const reenabled = !this.state.enabled;
    if (reenabled) this.setEnabled(true, ctx);
    return Ok(changed || reenabled);
  }

  /** The display name and the settings of a bridge entry: `true` when they changed (recorded, naming the fields). */
  private followBridgeEntry(input: EnvironmentProviderInput, ctx: DomainContext): Result<boolean, InvalidIdentityProviderDataError> {
    const checked = environmentBridgeOf(input);
    if (checked.isErr()) return checked;
    const account = environmentAccountManagementUrlOf(input.accountManagementUrl);
    if (account.isErr()) return account;
    const { displayName, settings } = checked.unwrap();
    const current = this.state.settings;
    const sameAccount = account.unwrap() === this.storedAccountManagementUrl();
    if (current.kind !== ProviderKind.BRIDGE || (displayName === this.state.displayName && sameSettings(settings, current) && sameAccount)) return Ok(false);
    const fields = [
      ...(displayName === this.state.displayName ? [] : ['displayName']),
      ...(['issuer', 'jwksUri', 'ssoUrl', 'requireJti', 'maxTokenAgeSeconds'] as const).filter((field) => settings[field] !== current[field]),
      ...(sameAccount ? [] : ['accountManagementUrl']),
    ];
    this.state = { ...this.state, displayName, settings, accountManagementUrl: account.unwrap() };
    this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(true);
  }

  /** The settings of an OIDC entry (F38): `true` when they changed (recorded, naming the fields). The issuer may change: the environment owns the provider. */
  private followOidcEntry(input: EnvironmentOidcInput, ctx: DomainContext): Result<boolean, InvalidIdentityProviderDataError> {
    const current = this.state.settings;
    if (current.kind === ProviderKind.BRIDGE) return invalid('kind');
    const checked = environmentOidcOf(input, current.discoveredAt, ctx.now);
    if (checked.isErr()) return checked;
    const account = environmentAccountManagementUrlOf(input.accountManagementUrl);
    if (account.isErr()) return account;
    const { displayName, settings } = checked.unwrap();
    const fields = [
      ...(displayName === this.state.displayName ? [] : ['displayName']),
      ...(settings.issuer === current.issuer ? [] : ['issuer']),
      ...changedOidcFields(current, settings),
      ...(account.unwrap() === this.storedAccountManagementUrl() ? [] : ['accountManagementUrl']),
    ];
    if (fields.length === 0) {
      this.state = { ...this.state, settings: { ...current, discoveredAt: settings.discoveredAt } }; // a boot that read the document again: when, without an event
      return Ok(false);
    }
    this.state = { ...this.state, displayName, settings, accountManagementUrl: account.unwrap() };
    this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(true);
  }

  /** Single mode at boot (§10): the environment no longer lists this provider, so it is disabled. `true` when that changed something. Never touches an organization's provider. */
  retireFromEnvironment(ctx: DomainContext): boolean {
    if (this.state.managedBy !== ProviderManagement.ENVIRONMENT || !this.state.enabled) return false;
    this.setEnabled(false, ctx);
    return true;
  }

  toSnapshot(): AgentIdentityProviderSnapshot {
    return { ...this.state, version: this.version, settings: { ...this.state.settings } };
  }

  /** The OIDC settings, or `undefined` for a bridge. */
  oidc(): OidcSettings | undefined {
    const { settings } = this.state;
    return isOidcSettings(settings) ? settings : undefined;
  }

  private editable(): Result<void, IdentityProviderManagedByEnvironmentError | IdentityProviderNotFoundError> {
    if (this.state.managedBy === ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderManagedByEnvironmentError());
    if (this.isDeleted()) return Err(new IdentityProviderNotFoundError());
    return Ok(undefined);
  }

  private setEnabled(enabled: boolean, ctx: DomainContext): void {
    if (this.state.enabled === enabled) return;
    this.state = { ...this.state, enabled };
    this.emit(enabled ? IDENTITY_PROVIDER_ENABLED : IDENTITY_PROVIDER_DISABLED, {}, ctx);
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'AgentIdentityProvider', id: this.id, productId: null }, { providerId: this.id, slug: this.state.slug, ...payload }, ctx));
  }
}
