import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { parsePublicHttpsUrl } from '../../shared/domain/public-https-url.js';
import { IdentityProviderIssuerImmutableError, IdentityProviderManagedByEnvironmentError, IdentityProviderNotFoundError, IdentityProviderSlugTakenError, InvalidIdentityProviderDataError } from './identity-provider.errors.js';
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

/** The kinds of ADR-0046 §1. Only BRIDGE exists yet; `OIDC` and `GOOGLE_WORKSPACE` arrive with the authorization code flow (S8b) as more variants of `ProviderSettings`. */
export const ProviderKind = { BRIDGE: 'BRIDGE' } as const;
export type ProviderKind = (typeof ProviderKind)[keyof typeof ProviderKind];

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

/** Discriminated by `kind`: each kind brings its own settings. */
export type ProviderSettings = BridgeSettings;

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
}

/** An entry of `AGENT_IDENTITY_PROVIDERS`, with the defaults applied. */
export interface EnvironmentProviderInput {
  readonly slug: string;
  readonly issuer: string;
  readonly jwksUri: string;
  readonly requireJti: boolean;
  readonly maxTokenAgeSeconds: number;
}

export const IDENTITY_PROVIDER_CREATED = 'identity.identity-provider-created';
export const IDENTITY_PROVIDER_UPDATED = 'identity.identity-provider-updated';
export const IDENTITY_PROVIDER_ENABLED = 'identity.identity-provider-enabled';
export const IDENTITY_PROVIDER_DISABLED = 'identity.identity-provider-disabled';
export const IDENTITY_PROVIDER_DELETED = 'identity.identity-provider-deleted';

/** A slug, like the provider of an agent identity: keeps it free of personal data. */
export const PROVIDER_SLUG = /^[a-z][a-z0-9-]{1,31}$/;
const MAX_DISPLAY_NAME = 100;
const MAX_ISSUER = 255;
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

type Checked<T> = Result<T, InvalidIdentityProviderDataError>;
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

function strictUrlOf(raw: string, field: 'jwksUri' | 'ssoUrl'): Checked<string> {
  const url = parsePublicHttpsUrl(raw);
  return url === undefined ? invalid(field) : Ok(url);
}

function environmentSettingsOf(input: EnvironmentProviderInput): Checked<BridgeSettings> {
  if (!PROVIDER_SLUG.test(input.slug)) return invalid('slug');
  if (!isSecureOrLoopbackUrl(input.issuer)) return invalid('issuer');
  if (!isSecureOrLoopbackUrl(input.jwksUri)) return invalid('jwksUri');
  if (typeof input.requireJti !== 'boolean') return invalid('requireJti');
  const age = input.maxTokenAgeSeconds;
  if (!Number.isInteger(age) || age < 1 || age > MAX_ENVIRONMENT_TOKEN_AGE_SECONDS) return invalid('maxTokenAgeSeconds');
  return Ok({ kind: ProviderKind.BRIDGE, issuer: input.issuer, jwksUri: input.jwksUri, ssoUrl: null, requireJti: input.requireJti, maxTokenAgeSeconds: age });
}

const sameSettings = (a: ProviderSettings, b: ProviderSettings): boolean =>
  a.kind === b.kind && a.issuer === b.issuer && a.jwksUri === b.jwksUri && a.ssoUrl === b.ssoUrl && a.requireJti === b.requireJti && a.maxTokenAgeSeconds === b.maxTokenAgeSeconds;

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

  /** An entry of `AGENT_IDENTITY_PROVIDERS` seen for the first time (§10): enabled, named by its slug, with the installation's URL and token rules. */
  static fromEnvironment(input: EnvironmentProviderInput, ctx: DomainContext): Result<AgentIdentityProvider, InvalidIdentityProviderDataError> {
    const settings = environmentSettingsOf(input);
    if (settings.isErr()) return settings;
    return Ok(AgentIdentityProvider.created(input.slug, input.slug, ProviderManagement.ENVIRONMENT, settings.unwrap(), ctx));
  }

  static fromSnapshot(snapshot: AgentIdentityProviderSnapshot): AgentIdentityProvider {
    return new AgentIdentityProvider({ ...snapshot, settings: { ...snapshot.settings } });
  }

  private static created(slug: string, displayName: string, managedBy: ProviderManagement, settings: ProviderSettings, ctx: DomainContext): AgentIdentityProvider {
    const provider = new AgentIdentityProvider({ id: ctx.nextId(), version: 0, slug, displayName, managedBy, settings, enabled: true, createdAt: ctx.now, deletedAt: null });
    provider.emit(IDENTITY_PROVIDER_CREATED, { kind: settings.kind, managedBy }, ctx);
    return provider;
  }

  get slug(): string {
    return this.state.slug;
  }

  get managedBy(): ProviderManagement {
    return this.state.managedBy;
  }

  get settings(): ProviderSettings {
    return this.state.settings;
  }

  /** The audience its tokens must carry: per kind (ADR-0046 §2). */
  audience(): string {
    return BRIDGE_AUDIENCE;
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
    if (input.issuer !== undefined) {
      const issuer = tenantIssuerOf(input.issuer);
      if (issuer.isErr()) return issuer;
      if (issuer.unwrap() !== this.state.settings.issuer) return Err(new IdentityProviderIssuerImmutableError());
    }
    const next = { displayName: this.state.displayName, settings: this.state.settings };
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
    const fields = [
      ...(next.displayName === this.state.displayName ? [] : ['displayName']),
      ...(['jwksUri', 'ssoUrl'] as const).filter((field) => next.settings[field] !== this.state.settings[field]),
    ];
    if (fields.length === 0) return Ok(undefined);
    this.state = { ...this.state, displayName: next.displayName, settings: next.settings };
    this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    return Ok(undefined);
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
  syncFromEnvironment(input: EnvironmentProviderInput, ctx: DomainContext): Result<boolean, InvalidIdentityProviderDataError | IdentityProviderSlugTakenError> {
    if (this.state.managedBy !== ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderSlugTakenError(this.state.slug));
    const settings = environmentSettingsOf(input);
    if (settings.isErr()) return settings;
    const changed = !sameSettings(settings.unwrap(), this.state.settings);
    if (changed) {
      const fields = (['issuer', 'jwksUri', 'requireJti', 'maxTokenAgeSeconds'] as const).filter((field) => settings.unwrap()[field] !== this.state.settings[field]);
      this.state = { ...this.state, settings: settings.unwrap() };
      this.emit(IDENTITY_PROVIDER_UPDATED, { fields }, ctx);
    }
    const reenabled = !this.state.enabled;
    if (reenabled) this.setEnabled(true, ctx);
    return Ok(changed || reenabled);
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
