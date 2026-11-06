import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { SecretSealer, SealedSecret } from '../../shared/application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { Err } from '../../shared/kernel/result.js';
import { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { EnvironmentOidcInput, EnvironmentProviderInput, OidcKind } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';
import type { DiscoveryFailureReason, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import { ClientAuthMethod } from '../domain/oidc-settings.js';
import type { ClientSecretMethod, JitSettings, ProviderEndpoints } from '../domain/oidc-settings.js';
import { providerSecretContext } from './oidc-provider-input.js';
import type { ProviderDiscovery } from './ports/provider-discovery.js';

/**
 * An OIDC or Google Workspace entry of `AGENT_IDENTITY_PROVIDERS` (F38), as the configuration read it: the client secret in the clear (from the variable the entry names),
 * sealed here before anything else sees it. Never logged.
 */
export interface EnvironmentOidcEntry {
  readonly kind: OidcKind;
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly clientAuthMethod: ClientSecretMethod;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: JitSettings;
  /** ADR-0102 §4.3: where the agent manages the account (https). */
  readonly accountManagementUrl?: string;
}

/** An entry of `AGENT_IDENTITY_PROVIDERS`: a bridge (no `kind`, as it always was) or an OIDC kind. */
export type EnvironmentEntry = EnvironmentProviderInput | EnvironmentOidcEntry;

/**
 * An OIDC entry whose issuer could not be discovered at this boot: a new one waits for the next boot (`kept: false`), a known one keeps the endpoints it had. A stored
 * provider whose entry now names another issuer is disabled until a boot discovers it (`disabled: true`, F55): it never keeps signing in through the old issuer.
 */
export interface UndiscoveredEntry {
  readonly slug: string;
  readonly reason: DiscoveryFailureReason;
  readonly kept: boolean;
  readonly disabled: boolean;
}

export interface SyncEnvironmentIdentityProvidersCommand {
  /** The tenant the installation's providers belong to: the default one of single mode. The work runs inside it. */
  readonly tenantId: TenantId;
  /** `AGENT_IDENTITY_PROVIDERS`, parsed, with the defaults applied. */
  readonly entries: readonly EnvironmentEntry[];
}

export interface EnvironmentSyncOutcome {
  readonly created: number;
  readonly updated: number;
  readonly disabled: number;
  readonly undiscovered: readonly UndiscoveredEntry[];
}

export type SyncEnvironmentIdentityProvidersError =
  | InvalidIdentityProviderDataError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError | ConcurrencyError | SecretSealingNotConfiguredError;

/**
 * An OIDC entry ready for the round: its endpoints discovered (or the stored ones kept), its secret still in the clear. It is sealed inside the round (F55), against the
 * provider the round reads, and goes no further than that sealing.
 */
interface PreparedOidcEntry {
  readonly input: Omit<EnvironmentOidcInput, 'credentials'>;
  readonly method: ClientSecretMethod;
  readonly clientSecret: string;
}

type PreparedEntry = EnvironmentProviderInput | PreparedOidcEntry;

const isPreparedOidc = (entry: PreparedEntry): entry is PreparedOidcEntry => 'clientSecret' in entry;

/** Two replicas booting at once write the same entries: the loser reads again and finds the winner's. A real clash answers the same on every round. */
const MAX_ROUNDS = 3;

/**
 * ADR-0046 §10: in single mode the providers of `AGENT_IDENTITY_PROVIDERS` are providers of the default tenant, managed by the environment. At every boot each entry is
 * created or brought in step, and a provider of the environment the entry list no longer names is disabled (never deleted: its identities stay linked and it comes
 * back with its entry). One unit of work, audited by the system of the tenant. A provider the organization manages is never touched: an entry with its slug or
 * its issuer is refused, and the caller fails the boot.
 *
 * F38: an OIDC or Google Workspace entry needs a master key (refused before anything is written otherwise). Its issuer is discovered under the installation's URL rule,
 * before the transaction. Its secret is sealed inside each round, against the provider that round reads (F55): the sealed value stored is kept when it opens to the same
 * secret, so a boot that changed nothing writes nothing, and a replica that lost a race finds the winner's secret the same, not changed (sealing is not deterministic). An
 * issuer that cannot be discovered does not keep the boot down: a provider already stored keeps the endpoints it had, a new one waits for the next boot (`undiscovered`),
 * and a stored one whose entry now names another issuer is disabled until a boot discovers it (F55: fail closed, never the old issuer).
 */
export class SyncEnvironmentIdentityProviders {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly sealer: SecretSealer,
    private readonly discovery: ProviderDiscovery,
  ) {}

  async execute(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>> {
    const oidcEntries = command.entries.filter((entry): entry is EnvironmentOidcEntry => 'kind' in entry);
    // F69: first, whatever discovery would answer and before any round: no OIDC kind boots without a master key, and nothing is retired or written before the refusal.
    if (oidcEntries.length > 0 && !this.sealer.available) return Err(new SecretSealingNotConfiguredError());
    const prepared: PreparedEntry[] = command.entries.filter((entry): entry is EnvironmentProviderInput => !('kind' in entry));
    const undiscovered: UndiscoveredEntry[] = [];
    const now = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'environment-identity-providers' } }).now;
    for (const entry of oidcEntries) {
      const { ready, missing } = await this.prepare(entry, now);
      if (missing !== undefined) undiscovered.push(missing);
      if (ready !== undefined) prepared.push(ready);
    }
    // A provider whose entry moved to an issuer that could not be discovered is retired like one the list no longer names (F55).
    const followed = new Set(command.entries.map((entry) => entry.slug).filter((slug) => !undiscovered.some((missing) => missing.slug === slug && missing.disabled)));
    let outcome: Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError> = Ok({ created: 0, updated: 0, disabled: 0, undiscovered });
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      outcome = await this.unitOfWork.run(() => this.round(command.tenantId, followed, prepared, undiscovered));
      if (outcome.isOk()) return outcome;
      const error = outcome.unwrapErr();
      const racy = error instanceof ConcurrencyError || error instanceof IdentityProviderSlugTakenError || error instanceof IdentityProviderIssuerTakenError;
      if (!racy) return outcome;
    }
    return outcome;
  }

  /** An OIDC entry with its endpoints discovered (or the stored ones kept); `ready` absent when it must wait. */
  private async prepare(entry: EnvironmentOidcEntry, now: Date): Promise<{ readonly ready?: PreparedOidcEntry; readonly missing?: UndiscoveredEntry }> {
    const stored = await this.providers.findBySlug(entry.slug);
    const current = stored.isSome() && stored.unwrap().managedBy === 'ENVIRONMENT' ? stored.unwrap().oidc() : undefined;
    let endpoints: ProviderEndpoints | undefined;
    let discoveredAt: Date | undefined; // kept endpoints keep the time they were discovered (F41)
    let missing: UndiscoveredEntry | undefined;
    const discovered = await this.discovery.discover(entry.issuer.trim(), entry.clientAuthMethod, 'INSTALLATION');
    if (discovered.isOk()) {
      endpoints = discovered.unwrap();
      discoveredAt = now;
    } else {
      const kept = current !== undefined && current.issuer === entry.issuer.trim();
      missing = { slug: entry.slug, reason: discovered.unwrapErr().reason, kept, disabled: current !== undefined && !kept };
      if (current !== undefined && kept) endpoints = { authorizationEndpoint: current.authorizationEndpoint, tokenEndpoint: current.tokenEndpoint, jwksUri: current.jwksUri };
    }
    if (endpoints === undefined) return missing === undefined ? {} : { missing };
    const ready: PreparedOidcEntry = {
      input: { kind: entry.kind, slug: entry.slug, displayName: entry.displayName, issuer: entry.issuer, clientId: entry.clientId, redirectUris: entry.redirectUris, allowedDomains: entry.allowedDomains, jit: entry.jit, endpoints, discoveredAt, ...(entry.accountManagementUrl === undefined ? {} : { accountManagementUrl: entry.accountManagementUrl }) },
      method: entry.clientAuthMethod,
      clientSecret: entry.clientSecret,
    };
    return missing === undefined ? { ready } : { ready, missing };
  }

  /**
   * The input of a prepared OIDC entry against `found`, the provider this round read: the sealed secret it stores when that opens to the entry's secret, a new sealing
   * otherwise (the secret changed, the stored one no longer opens, or there is none). Decided here, not before the rounds: a sealing differs each time, so a replica that
   * lost a race must compare the winner's stored secret with the plaintext, never with its own sealing.
   */
  private async sealedInput(tenantId: TenantId, entry: PreparedOidcEntry, found: AgentIdentityProvider | undefined): Promise<Result<EnvironmentOidcInput, SecretSealingNotConfiguredError>> {
    const context = providerSecretContext(tenantId, entry.input.slug, 'client-secret');
    const current = found?.managedBy === 'ENVIRONMENT' ? found.oidc() : undefined;
    let secret = current !== undefined && current.credentials.method !== ClientAuthMethod.PRIVATE_KEY_JWT ? await this.keptSecret(current.credentials.secret, entry.clientSecret, context) : undefined;
    if (secret === undefined) {
      const sealed = await this.sealer.seal(entry.clientSecret, context);
      if (sealed.isErr()) return sealed;
      secret = sealed.unwrap();
    }
    return Ok({ ...entry.input, credentials: { method: entry.method, secret } });
  }

  /** The stored sealed secret when it opens to `plaintext`; `undefined` when the secret changed or the stored one no longer opens (a master key retired): it is sealed again. */
  private async keptSecret(sealed: SealedSecret, plaintext: string, context: string): Promise<SealedSecret | undefined> {
    try {
      return (await this.sealer.unseal(sealed, context)) === plaintext ? sealed : undefined;
    } catch {
      return undefined;
    }
  }

  private async round(tenantId: TenantId, followed: ReadonlySet<string>, entries: readonly PreparedEntry[], undiscovered: readonly UndiscoveredEntry[]): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>> {
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'environment-identity-providers' } });
    const counts = { created: 0, updated: 0, disabled: 0 };
    // Retire first: a provider the environment no longer names frees its issuer, so an entry renamed with the same issuer can take it below (F26). So is one whose entry
    // moved to an issuer that could not be discovered (F55).
    for (const provider of await this.providers.list()) {
      if (followed.has(provider.slug) || !provider.retireFromEnvironment(ctx)) continue;
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
      counts.disabled += 1;
    }
    for (const prepared of entries) {
      const slug = isPreparedOidc(prepared) ? prepared.input.slug : prepared.slug;
      const found = await this.providers.findBySlug(slug);
      const sealed = isPreparedOidc(prepared) ? await this.sealedInput(tenantId, prepared, found.isSome() ? found.unwrap() : undefined) : Ok(prepared);
      if (sealed.isErr()) return sealed;
      const entry = sealed.unwrap();
      let provider: AgentIdentityProvider;
      if (found.isNone()) {
        const created = 'kind' in entry ? AgentIdentityProvider.fromEnvironmentOidc(entry, ctx) : AgentIdentityProvider.fromEnvironment(entry, ctx);
        if (created.isErr()) return created;
        provider = created.unwrap();
        counts.created += 1;
      } else {
        provider = found.unwrap();
        const changed = provider.syncFromEnvironment(entry, ctx);
        if (changed.isErr()) return changed;
        if (!changed.unwrap()) continue;
        counts.updated += 1;
      }
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
    }
    return Ok({ ...counts, undiscovered });
  }
}
