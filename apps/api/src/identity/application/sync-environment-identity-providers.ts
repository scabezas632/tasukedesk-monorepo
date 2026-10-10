import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { EnvironmentProviderInput } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../domain/identity-provider.errors.js';
import type { InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';

export interface SyncEnvironmentIdentityProvidersCommand {
  /** The tenant the installation's providers belong to: the default one of single mode. The work runs inside it. */
  readonly tenantId: TenantId;
  /** `AGENT_IDENTITY_PROVIDERS`, parsed, with the defaults applied. */
  readonly entries: readonly EnvironmentProviderInput[];
}

export interface EnvironmentSyncOutcome {
  readonly created: number;
  readonly updated: number;
  readonly disabled: number;
}

export type SyncEnvironmentIdentityProvidersError = InvalidIdentityProviderDataError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError | ConcurrencyError;

/** Two replicas booting at once write the same entries: the loser reads again and finds the winner's. A real clash answers the same on every round. */
const MAX_ROUNDS = 3;

/**
 * ADR-0046 §10: in single mode the providers of `AGENT_IDENTITY_PROVIDERS` are providers of the default tenant, managed by the environment. At every boot each entry is
 * created or brought in step, and a provider of the environment the entry list no longer names is disabled (never deleted: its identities stay linked and it comes
 * back with its entry). One unit of work, audited by the system of the tenant. A provider the organization manages is never touched: an entry with its slug or
 * its issuer is refused, and the caller fails the boot.
 */
export class SyncEnvironmentIdentityProviders {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>> {
    let outcome: Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError> = Ok({ created: 0, updated: 0, disabled: 0 });
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      outcome = await this.unitOfWork.run(() => this.round(command));
      if (outcome.isOk()) return outcome;
      const error = outcome.unwrapErr();
      const racy = error instanceof ConcurrencyError || error instanceof IdentityProviderSlugTakenError || error instanceof IdentityProviderIssuerTakenError;
      if (!racy) return outcome;
    }
    return outcome;
  }

  private async round(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>> {
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'environment-identity-providers' } });
    const counts = { created: 0, updated: 0, disabled: 0 };
    const named = new Set(command.entries.map((entry) => entry.slug));
    // Retire first: a provider the environment no longer names frees its issuer, so an entry renamed with the same issuer can take it below (F26).
    for (const provider of await this.providers.list()) {
      if (named.has(provider.slug) || !provider.retireFromEnvironment(ctx)) continue;
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
      counts.disabled += 1;
    }
    for (const entry of command.entries) {
      const found = await this.providers.findBySlug(entry.slug);
      let provider: AgentIdentityProvider;
      if (found.isNone()) {
        const created = AgentIdentityProvider.fromEnvironment(entry, ctx);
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
    return Ok(counts);
  }
}
