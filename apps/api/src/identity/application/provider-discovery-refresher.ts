import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { ProviderDiscovery } from './ports/provider-discovery.js';

/** How old the discovery metadata of a provider may get before a sign-in reads the document again (F41). */
export const DISCOVERY_MAX_AGE_MS = 24 * 3_600_000;
/** The least time between two reads of one provider's document by this process, whatever started them and however they ended: no refresh storm. */
export const DISCOVERY_MIN_INTERVAL_MS = 5 * 60_000;

/**
 * F41: reads an OIDC provider's discovery document again when its metadata is older than `DISCOVERY_MAX_AGE_MS` (asked when a sign-in starts) or after its token endpoint or
 * key set failed (asked when a sign-in completes), always through the guarded `ProviderDiscovery` (the SSRF guard, the provider's URL rule). Bounded: one refresh per
 * provider at a time in this process (concurrent callers share it) and none again before `DISCOVERY_MIN_INTERVAL_MS` from the last attempt, success or not. A refresh that
 * worked persists the endpoints and the time (endpoints that moved are audited as an update by the system and logged by name); one that failed keeps what is stored and is
 * logged with its reason. Never fails the caller: the sign-in goes on with what it has, even when something throws (F57: the discovery, the unit of work, a read or a
 * write of the provider), which is logged by a closed code, never by the error's text. The memory of attempts holds one number per provider of the installation.
 */
export class ProviderDiscoveryRefresher {
  private readonly inFlight = new Map<string, Promise<AgentIdentityProvider>>();
  private readonly lastAttempt = new Map<string, number>();

  constructor(
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findById' | 'save'>,
    private readonly discovery: ProviderDiscovery,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  /** The provider, refreshed first when its metadata is stale (or its age unknown). */
  async refreshIfStale(provider: AgentIdentityProvider, tenantId: TenantId): Promise<AgentIdentityProvider> {
    const settings = provider.oidc();
    if (settings === undefined) return provider;
    const fresh = settings.discoveredAt !== null && this.clock.now().getTime() - settings.discoveredAt.getTime() <= DISCOVERY_MAX_AGE_MS;
    return fresh ? provider : this.refresh(provider, tenantId);
  }

  /** After the provider's token endpoint or key set failed: its endpoints or keys may have moved. */
  async refreshAfterFailure(provider: AgentIdentityProvider, tenantId: TenantId): Promise<void> {
    if (provider.oidc() === undefined) return;
    await this.refresh(provider, tenantId);
  }

  private async refresh(provider: AgentIdentityProvider, tenantId: TenantId): Promise<AgentIdentityProvider> {
    const running = this.inFlight.get(provider.id);
    if (running !== undefined) return running;
    const now = this.clock.now().getTime();
    const last = this.lastAttempt.get(provider.id);
    if (last !== undefined && now - last < DISCOVERY_MIN_INTERVAL_MS) return provider;
    this.lastAttempt.set(provider.id, now);
    const run = this.guardedRead(provider, tenantId).finally(() => this.inFlight.delete(provider.id));
    this.inFlight.set(provider.id, run);
    return run;
  }

  /** `read`, never rejecting (F57): whatever throws keeps the stored metadata and is logged by a code; its message may carry a URL or a person, so it is never logged. */
  private async guardedRead(provider: AgentIdentityProvider, tenantId: TenantId): Promise<AgentIdentityProvider> {
    try {
      return await this.read(provider, tenantId);
    } catch {
      this.logger.error('provider_discovery_refresh_failed', { provider: provider.slug, reason: 'UNEXPECTED_ERROR' });
      return provider;
    }
  }

  private async read(provider: AgentIdentityProvider, tenantId: TenantId): Promise<AgentIdentityProvider> {
    const settings = provider.oidc();
    if (settings === undefined) return provider;
    const discovered = await this.discovery.discover(settings.issuer, settings.credentials.method, provider.urlRule());
    if (discovered.isErr()) {
      this.logger.warn('provider_discovery_refresh_failed', { provider: provider.slug, reason: discovered.unwrapErr().reason });
      return provider;
    }
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'provider-discovery-refresh' } });
    let refreshed = provider;
    let moved: readonly string[] = [];
    const saved = await this.unitOfWork.run(async (): Promise<Result<void, DomainError>> => {
      const found = await this.providers.findById(provider.id);
      if (found.isNone()) return Ok(undefined);
      const current = found.unwrap();
      const changed = current.refreshDiscovery(discovered.unwrap(), ctx.now, ctx);
      if (changed.isErr()) return changed;
      const written = await this.providers.save(current);
      if (written.isErr()) return written;
      [refreshed, moved] = [current, changed.unwrap()];
      return Ok(undefined);
    });
    if (saved.isErr()) {
      // Another replica refreshed it first (a concurrency conflict), or the document named endpoints the provider's rule refuses: the stored ones stay.
      this.logger.warn('provider_discovery_refresh_failed', { provider: provider.slug, reason: saved.unwrapErr().code });
      return provider;
    }
    if (moved.length > 0) this.logger.warn('provider_discovery_changed', { provider: provider.slug, fields: moved.join(',') });
    return refreshed;
  }
}
