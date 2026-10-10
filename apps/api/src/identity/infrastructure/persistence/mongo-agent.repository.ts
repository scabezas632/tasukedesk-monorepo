import type { ActiveAgentAccess, AgentByIdentityQuery } from '../../application/ports/agent-by-identity.query.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import { PLATFORM_ADMIN_GUARD_ID } from './agent.schema.js';
import type { AgentDoc, PlatformAdminGuardDoc } from './agent.schema.js';

const memberships = (doc: AgentDoc) => doc.memberships.map((m) => ({ productId: fromBinary(m.productId), role: m.role as ProductRole }));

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
    private readonly guard: TenantScopedCollection<PlatformAdminGuardDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async lockPlatformAdminSet(): Promise<void> {
    // Joins the ambient transaction. Upsert: the first call creates the sentinel of the tenant; a concurrent first call
    // is a write conflict like any other, which the driver retries. The `_id` embeds the tenant: one sentinel per tenant.
    await this.guard.updateOne({ _id: `${PLATFORM_ADMIN_GUARD_ID}:${this.guard.tenantId()}` }, { $inc: { revision: 1 } }, { upsert: true });
  }

  async findById(id: string): Promise<Option<Agent>> {
    const doc = await this.agents.findOne({ _id: toBinary(id) });
    if (doc === null) return None;
    return Some(Agent.fromSnapshot({ id, version: doc.version, displayName: doc.displayName, email: doc.email, active: doc.active, platformAdmin: doc.platformAdmin, identities: doc.identities, memberships: memberships(doc) }));
  }

  countActivePlatformAdmins(): Promise<number> {
    return this.agents.countDocuments({ platformAdmin: true, active: true }); // joins the ambient transaction; the admins of the tenant only
  }

  async findActive(provider: string, subject: string): Promise<Option<ActiveAgentAccess>> {
    const doc = await this.agents.findOne({ active: true, identities: { $elemMatch: { provider, subject } } });
    return doc === null ? None : Some({ agentId: fromBinary(doc._id), platformAdmin: doc.platformAdmin, memberships: memberships(doc) });
  }

  async save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> {
    const s = agent.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      displayName: s.displayName,
      email: s.email,
      active: s.active,
      platformAdmin: s.platformAdmin,
      identities: s.identities.map((i) => ({ provider: i.provider, subject: i.subject })),
      memberships: s.memberships.map((m) => ({ productId: toBinary(m.productId), role: m.role })),
    };
    try {
      // The events stay on the aggregate until the (outermost) commit succeeded.
      return await this.writer.saveAggregate(this.agents, agent, { aggregateType: 'Agent', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what this one means.
      const conflict = identityConflict(error);
      if (conflict === undefined) throw error;
      return Err(conflict);
    }
  }
}
