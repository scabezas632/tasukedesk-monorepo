import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Agent } from './agent.js';
import type { IdentityAlreadyLinkedError } from './identity.errors.js';

export interface AgentRepository {
  findById(id: string): Promise<Option<Agent>>;
  /**
   * How many ACTIVE agents carry the tenant admin mark. Read inside the unit of work that changes an admin
   * (the last one is protected, ADR-0026) and by the deployment bootstrap (none left: seed one, ADR-0017).
   */
  countActiveTenantAdmins(): Promise<number>;
  /**
   * The per-tenant administration lock: serializes every transaction that decides on what the tenant's administration
   * holds. Today that is the size of the tenant admin set (ADR-0026, ADR-0017), the providers its admins sign in
   * through (ADR-0046 §11) AND the number of identity providers of the tenant (`CreateIdentityProvider`, the cap of
   * ADR-0046). Every one of those callers takes this same lock, so narrowing it to one of them reopens the race of the
   * others. Call it inside the unit of work BEFORE counting: two concurrent transactions then write the same document,
   * one fails with a transient write conflict, is re-run by the driver and sees the other's outcome. Snapshot isolation
   * alone cannot (write skew: each one reads two admins and changes a different one).
   */
  lockTenantAdministration(): Promise<void>;
  /**
   * The providers (slugs) through which at least one ACTIVE tenant admin of the tenant can sign in: those of their linked identities, once each. Read inside the unit of
   * work that disables or deletes a provider, or changes an admin, after `lockTenantAdministration`, so no organization is left without an admin able to sign in (ADR-0046 §11).
   * `exceptAgentId`: leave that agent out (the one being changed).
   */
  signInProvidersOfActiveTenantAdmins(exceptAgentId?: string): Promise<string[]>;
  /**
   * Aggregate + outbox rows, one transaction. An identity (provider + subject) belongs to one agent only:
   * the repository enforces it with a unique index and answers `Err(IdentityAlreadyLinkedError)`.
   */
  save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>>;
}
