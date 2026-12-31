import { Agent } from '../../src/identity/domain/agent.js';
import type { AgentRepository } from '../../src/identity/domain/agent.repository.js';
import type { ActiveAgentAccess, AgentByIdentityQuery } from '../../src/identity/application/ports/agent-by-identity.query.js';
import { IdentityAlreadyLinkedError } from '../../src/identity/domain/identity.errors.js';
import type { AgentSnapshot } from '../../src/identity/domain/agent.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository, including identity uniqueness across the agents of a tenant (ADR-0030: each tenant sees only its rows). */
export class InMemoryAgentRepository implements AgentRepository, AgentByIdentityQuery {
  private readonly rows = new TenantRows<AgentSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Agent>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Agent.fromSnapshot(row)));
  }

  countActiveTenantAdmins(): Promise<number> {
    return Promise.resolve([...this.rows.values()].filter((row) => row.active && row.tenantAdmin).length);
  }

  signInProvidersOfActiveTenantAdmins(exceptAgentId?: string): Promise<string[]> {
    const admins = [...this.rows.values()].filter((row) => row.active && row.tenantAdmin && row.id !== exceptAgentId);
    return Promise.resolve([...new Set(admins.flatMap((row) => row.identities.map((identity) => identity.provider)))]);
  }

  /** No concurrent transactions here: nothing to serialize. */
  lockTenantAdministration(): Promise<void> {
    return Promise.resolve();
  }

  save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> {
    const snapshot = agent.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Agent', snapshot.id)));
    for (const identity of snapshot.identities) {
      const owner = [...this.rows.values()].find((r) => r.id !== snapshot.id && r.identities.some((i) => i.provider === identity.provider && i.subject === identity.subject));
      if (owner !== undefined) return Promise.resolve(Err(new IdentityAlreadyLinkedError(identity.provider)));
    }
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...agent.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read model (the reader of the agents is built over it). */
  snapshots(): AgentSnapshot[] {
    return [...this.rows.values()].map((row) => Agent.fromSnapshot(row).toSnapshot());
  }

  findActive(provider: string, subject: string): Promise<Option<ActiveAgentAccess>> {
    const row = [...this.rows.values()].find((r) => r.active && r.identities.some((i) => i.provider === provider && i.subject === subject));
    return Promise.resolve(row === undefined ? None : Some({ agentId: row.id, tenantAdmin: row.tenantAdmin, memberships: row.memberships, knowledgeMemberships: row.knowledgeMemberships, bulletinPublisher: row.bulletinPublisher, privacyOfficer: row.privacyOfficer }));
  }
}
