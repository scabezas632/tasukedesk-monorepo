import { AgentIdentityProvider } from '../../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderSnapshot } from '../../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../../src/identity/domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../src/identity/domain/identity-provider.errors.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';
import { testTenants } from '../support/tenant.js';
import { TenantIsolationError } from '../../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';

/** Same contract as the Mongo repository: the slug unique in the tenant for ever, the issuer unique among the providers that hold one (`holdsIssuer`). */
export class InMemoryAgentIdentityProviderRepository implements AgentIdentityProviderRepository {
  private readonly rows = new TenantRows<AgentIdentityProviderSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<AgentIdentityProvider>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(AgentIdentityProvider.fromSnapshot(row)));
  }

  findBySlug(slug: string): Promise<Option<AgentIdentityProvider>> {
    const row = this.rows.values().find((r) => r.slug === slug);
    return Promise.resolve(row === undefined ? None : Some(AgentIdentityProvider.fromSnapshot(row)));
  }

  list(): Promise<AgentIdentityProvider[]> {
    return Promise.resolve(this.ordered().filter((r) => r.deletedAt === null).map((r) => AgentIdentityProvider.fromSnapshot(r)));
  }

  findEnabled(): Promise<AgentIdentityProvider[]> {
    return Promise.resolve(this.ordered().filter((r) => r.enabled && r.deletedAt === null).map((r) => AgentIdentityProvider.fromSnapshot(r)));
  }

  findEnabledOf(tenantId: TenantId): Promise<AgentIdentityProvider[]> {
    if (testTenants.current() !== tenantId) return Promise.reject(new TenantIsolationError('The providers of another tenant than the work in progress cannot be read'));
    return this.findEnabled();
  }

  findBySlugOf(tenantId: TenantId, slug: string): Promise<Option<AgentIdentityProvider>> {
    if (testTenants.current() !== tenantId) return Promise.reject(new TenantIsolationError('A provider of another tenant than the work in progress cannot be read'));
    return this.findBySlug(slug);
  }

  save(provider: AgentIdentityProvider): Promise<Result<void, ConcurrencyError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError>> {
    const snapshot = provider.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('AgentIdentityProvider', snapshot.id)));
    const others = this.rows.values().filter((r) => r.id !== snapshot.id);
    if (others.some((r) => r.slug === snapshot.slug)) return Promise.resolve(Err(new IdentityProviderSlugTakenError(snapshot.slug)));
    const holds = (row: AgentIdentityProviderSnapshot): boolean => AgentIdentityProvider.fromSnapshot(row).holdsIssuer();
    if (holds(snapshot) && others.some((r) => holds(r) && r.settings.issuer === snapshot.settings.issuer)) return Promise.resolve(Err(new IdentityProviderIssuerTakenError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...provider.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  private ordered(): AgentIdentityProviderSnapshot[] {
    return this.rows.values().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }
}
