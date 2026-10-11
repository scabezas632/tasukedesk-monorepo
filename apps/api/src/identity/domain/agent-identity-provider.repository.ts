import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AgentIdentityProvider } from './agent-identity-provider.js';
import type { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from './identity-provider.errors.js';

/**
 * The agent identity providers of the organization of the work in progress (ADR-0046; tenant-scoped, ADR-0030). The finders answer deleted providers too, so a
 * caller can tell "never existed" from "deleted" (a deleted slug is reserved for ever); the lists leave them out.
 */
export interface AgentIdentityProviderRepository {
  findById(id: string): Promise<Option<AgentIdentityProvider>>;
  findBySlug(slug: string): Promise<Option<AgentIdentityProvider>>;
  /** Every provider that is not deleted, oldest first. An organization holds a handful (`MAX_PROVIDERS_PER_TENANT`). */
  list(): Promise<AgentIdentityProvider[]>;
  /** The providers whose tokens may sign somebody in (enabled, not deleted): what every sign-in reads (ADR-0046 §7). */
  findEnabled(): Promise<AgentIdentityProvider[]>;
  /**
   * `findEnabled` for a tenant the caller names (the tenant a sign-in was resolved to, which also keys its budget): it must be the tenant of the work in progress. Any
   * other is a bug and fails closed (it throws), so the providers read and the tenant used can never disagree (F28).
   */
  findEnabledOf(tenantId: TenantId): Promise<AgentIdentityProvider[]>;
  /** `findBySlug` for a tenant the caller names (F49: the organization a public URL names); any other than the tenant of the work in progress fails closed (it throws). */
  findBySlugOf(tenantId: TenantId, slug: string): Promise<Option<AgentIdentityProvider>>;
  /**
   * Aggregate + outbox rows, one transaction, on the version it was loaded with. The slug is unique in the organization for ever (deleted providers keep it) and the
   * issuer among the providers that hold one (`holdsIssuer`: not deleted, not retired by the environment): the unique indexes decide, so two concurrent writers cannot both win.
   */
  save(provider: AgentIdentityProvider): Promise<Result<void, ConcurrencyError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError>>;
}

/** ADR-0046: the list an organization keeps is read whole on every sign-in, so it stays small. */
export const MAX_PROVIDERS_PER_TENANT = 25;
