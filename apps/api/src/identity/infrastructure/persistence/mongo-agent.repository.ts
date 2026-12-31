import type { ActiveAgentAccess, AgentByIdentityQuery } from '../../application/ports/agent-by-identity.query.js';
import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import { TENANT_ADMIN_GUARD_ID } from './agent.schema.js';
import type { AgentDoc, TenantAdminGuardDoc } from './agent.schema.js';

const memberships = (doc: AgentDoc) => doc.memberships.map((m) => ({ productId: fromBinary(m.productId), role: m.role as ProductRole }));

const knowledgeMemberships = (doc: AgentDoc) => (doc.knowledgeMemberships ?? []).map((m) => ({ productId: fromBinary(m.productId), role: m.role as KnowledgeRole }));

/** Duplicate key on the identity index (and no other): the provider is safe to report, the subject is not. */
function identityConflict(error: unknown): IdentityAlreadyLinkedError | undefined {
  if (!isDuplicateKey(error)) return undefined;
  const { keyPattern, keyValue } = error as { keyPattern?: Record<string, unknown>; keyValue?: Record<string, unknown> };
  if (keyPattern === undefined || !('identities.provider' in keyPattern)) return undefined;
  const provider = keyValue?.['identities.provider'];
  return new IdentityAlreadyLinkedError(typeof provider === 'string' ? provider : 'unknown');
}

export class MongoAgentRepository implements AgentRepository, AgentByIdentityQuery {
  constructor(
    private readonly agents: TenantScopedCollection<AgentDoc>,
    private readonly guard: TenantScopedCollection<TenantAdminGuardDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the identities each agent holds, per tenant (Q1). */
    private readonly directory: Pick<DirectoryWriter, 'recordAgentIdentities'>,
  ) {}

  async lockTenantAdministration(): Promise<void> {
    // Joins the ambient transaction. Upsert: the first call creates the sentinel of the tenant; a concurrent first call
    // is a write conflict like any other, which the driver retries. The `_id` embeds the tenant: one sentinel per tenant.
    await this.guard.updateOne({ _id: `${TENANT_ADMIN_GUARD_ID}:${this.guard.tenantId()}` }, { $inc: { revision: 1 } }, { upsert: true });
  }

  async signInProvidersOfActiveTenantAdmins(exceptAgentId?: string): Promise<string[]> {
    // Joins the ambient transaction; the admins of the tenant only (a handful), read by the partial index of the admin mark.
    const except = exceptAgentId === undefined ? {} : { _id: { $ne: toBinary(exceptAgentId) } };
    const admins = await this.agents.find({ tenantAdmin: true, active: true, ...except }, { projection: { identities: 1 } });
    return [...new Set(admins.flatMap((doc) => doc.identities.map((identity) => identity.provider)))];
  }

  async findById(id: string): Promise<Option<Agent>> {
    const doc = await this.agents.findOne({ _id: toBinary(id) });
    if (doc === null) return None;
    return Some(Agent.fromSnapshot({
      id, version: doc.version, displayName: doc.displayName, email: doc.email, active: doc.active, tenantAdmin: doc.tenantAdmin, identities: doc.identities, memberships: memberships(doc), knowledgeMemberships: knowledgeMemberships(doc), bulletinPublisher: doc.bulletinPublisher === true, privacyOfficer: doc.privacyOfficer === true,
      avatar: doc.avatar == null ? null : { version: doc.avatar.version, ...(doc.avatar.storageId == null ? {} : { storageId: doc.avatar.storageId }) },
      preferences: doc.preferences, // the domain restores it leniently: absent or unknown values read as the defaults
    }));
  }

  countActiveTenantAdmins(): Promise<number> {
    return this.agents.countDocuments({ tenantAdmin: true, active: true }); // joins the ambient transaction; the admins of the tenant only
  }

  async findActive(provider: string, subject: string): Promise<Option<ActiveAgentAccess>> {
    const doc = await this.agents.findOne({ active: true, identities: { $elemMatch: { provider, subject } } });
    return doc === null ? None : Some({ agentId: fromBinary(doc._id), tenantAdmin: doc.tenantAdmin, memberships: memberships(doc), knowledgeMemberships: knowledgeMemberships(doc), bulletinPublisher: doc.bulletinPublisher === true, privacyOfficer: doc.privacyOfficer === true });
  }

  async save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> {
    const s = agent.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      displayName: s.displayName,
      email: s.email,
      active: s.active,
      tenantAdmin: s.tenantAdmin,
      identities: s.identities.map((i) => ({ provider: i.provider, subject: i.subject })),
      memberships: s.memberships.map((m) => ({ productId: toBinary(m.productId), role: m.role })),
      knowledgeMemberships: s.knowledgeMemberships.map((m) => ({ productId: toBinary(m.productId), role: m.role })),
      bulletinPublisher: s.bulletinPublisher,
      privacyOfficer: s.privacyOfficer,
      avatar: s.avatar === null ? null : { version: s.avatar.version, ...(s.avatar.storageId === undefined ? {} : { storageId: s.avatar.storageId }) },
      // A plain copy (the domain's objects are frozen); the notification choices are sparse, only what differs from the default.
      preferences: JSON.parse(JSON.stringify(s.preferences)) as Record<string, unknown>,
    };
    try {
      // The agent and its identities in the global directory in one unit of work. The events stay on the aggregate until the (outermost) commit succeeded.
      return await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> => {
        const saved = await this.writer.saveAggregate(this.agents, agent, { aggregateType: 'Agent', document });
        if (saved.isErr()) return saved;
        // The directory's per-tenant identity key (Q1) is a second guard of "one identity, one agent of a tenant": its refusal is the same answer as the
        // agents' own index, and the `Err` rolls the agent back (the store already aborted the transaction).
        const recorded = await this.directory.recordAgentIdentities({ agentId: s.id, identities: document.identities });
        return recorded.kind === 'IDENTITY_TAKEN' ? Err(new IdentityAlreadyLinkedError(recorded.provider)) : Ok(undefined);
      });
    } catch (error) {
      // The writer rethrows violations of the agents' indexes other than _id: only this repository knows what the identity one means.
      const conflict = identityConflict(error);
      if (conflict === undefined) throw error;
      return Err(conflict);
    }
  }
}
